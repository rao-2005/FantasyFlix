/**
 * Stage HLS parts with the same worker-pool approach as FantasyFlix, then join
 * the parts in playlist order. Keep completed parts during retry and rate limiting.
 */
import { createDecipheriv } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { traceDevStep } from './trace';
import { StreamHttpError, StreamRetries, requestPlaylist, requestStream, withRequestTimeout } from './http';
import type { HlsMediaPlaylist, HlsSegment } from './m3u8';
import type { StreamSource } from './types';

export interface TransferProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface StagedMedia {
  path: string;
  mpegTs: boolean;
}

async function fetchBytes(source: StreamSource, url: string, signal: AbortSignal, range?: HlsSegment['byteRange']) {
  const response = await requestStream(url, source.request, withRequestTimeout(signal), range
    ? { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` }
    : undefined);
  if (range && (response.status !== 206 || !response.headers.get('content-range')?.startsWith(`bytes ${range.offset}-`))) {
    void response.body?.cancel().catch(() => {});
    throw new Error('The provider did not return the requested media range');
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || (range && bytes.length !== range.length)
    || /^\s*(?:<!doctype\b|<html\b|\{"(?:error|message)")/i.test(bytes.toString('utf8', 0, 128))) {
    throw new Error('The provider returned an invalid media segment');
  }
  return bytes;
}

async function mediaPlaylist(source: StreamSource, signal: AbortSignal, retries: StreamRetries): Promise<HlsMediaPlaylist> {
  let current = source;
  for (let depth = 0; depth < 3; depth++) {
    const { playlist } = await retries.run(signal, () => requestPlaylist(current, withRequestTimeout(signal)));
    if (!playlist.isMaster) {
      if (!playlist.segments.length) throw new Error('The playlist contains no media segments');
      return playlist;
    }
    if (!playlist.variants.length) break;
    traceDevStep('Following the selected HLS media playlist', { variants: playlist.variants.length, height: playlist.variants[0].height });
    current = { ...current, url: playlist.variants[0].url };
  }
  throw new Error('The provider returned an unusable media playlist');
}

export async function downloadHlsParallel(
  source: StreamSource,
  output: string,
  signal: AbortSignal,
  retries: StreamRetries,
  onProgress: (progress: TransferProgress) => void,
): Promise<StagedMedia> {
  const playlist = await mediaPlaylist(source, signal, retries);
  const { segments, initSegment } = playlist;
  traceDevStep('Preparing HLS segment transfer', {
    segments: segments.length, initializationSegment: Boolean(initSegment), format: playlist.isFmp4 ? 'fMP4' : 'MPEG-TS',
  });
  const dir = await fs.mkdtemp(`${output}.segments-`);
  const keys = new Map<string, Promise<Buffer>>();
  const done = new Set<number>();
  const part = (index: number) => join(dir, String(index));
  let downloadedBytes = 0;

  const downloadPart = async (segment: HlsSegment, requestSignal: AbortSignal) => {
    const key = segment.key;
    if (key && (key.method !== 'AES-128' || !key.uri)) {
      throw new Error(`Unsupported HLS encryption: ${key.method}`);
    }
    const bytes = await retries.run(requestSignal, () =>
      fetchBytes(source, segment.url, requestSignal, segment.byteRange));
    if (!key?.uri) return bytes;

    const keyUrl = key.uri;
    let pending = keys.get(keyUrl);
    if (!pending) {
      traceDevStep('Loading HLS decryption key', { method: key.method });
      pending = retries.run(requestSignal, () => fetchBytes(source, keyUrl, requestSignal));
      keys.set(keyUrl, pending);
    }
    const secret = await pending;
    const iv = Buffer.alloc(16);
    if (key.iv) {
      Buffer.from(key.iv.replace(/^0x/i, '').padStart(32, '0'), 'hex').copy(iv);
    } else {
      iv.writeBigUInt64BE(BigInt(segment.sequence), 8);
    }
    const decipher = createDecipheriv('aes-128-cbc', secret, iv);
    return Buffer.concat([decipher.update(bytes), decipher.final()]);
  };

  const report = () => onProgress({
    percent: done.size / segments.length * 100,
    downloadedBytes,
    totalBytes: done.size ? Math.round(downloadedBytes * segments.length / done.size) : 0,
  });

  const runWorkers = async (concurrency: number) => {
    const pending = segments.map((_, index) => index).filter(index => !done.has(index));
    traceDevStep('Starting HLS workers', { workers: Math.min(concurrency, pending.length), remainingSegments: pending.length });
    const abort = new AbortController();
    const requestSignal = AbortSignal.any([signal, abort.signal]);
    // Each worker can have one pending abortable retry timer.
    setMaxListeners(Math.max(10, concurrency + 1), requestSignal);
    let next = 0;
    let failure: unknown;

    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
      try {
        while (next < pending.length) {
          requestSignal.throwIfAborted();
          const index = pending[next++];
          const bytes = await downloadPart(segments[index], requestSignal);
          requestSignal.throwIfAborted();
          await fs.writeFile(part(index), bytes);
          done.add(index);
          downloadedBytes += bytes.length;
          report();
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          failure = error;
          abort.abort();
        }
      }
    }));
    signal.throwIfAborted();
    if (failure) throw failure;
  };

  try {
    if (initSegment) {
      traceDevStep('Downloading HLS initialization segment');
      const bytes = await downloadPart(initSegment, signal);
      await fs.writeFile(part(-1), bytes);
      downloadedBytes += bytes.length;
    }

    try {
      await runWorkers(playlist.ended ? 12 : 2);
    } catch (error) {
      if (!playlist.ended || !(error instanceof StreamHttpError) || error.status !== 429) throw error;
      traceDevStep('Reducing HLS concurrency after rate limiting', { workers: 2, completedSegments: done.size });
      keys.clear();
      await runWorkers(2);
    }

    async function* orderedParts() {
      for (let index = initSegment ? -1 : 0; index < segments.length; index++) {
        signal.throwIfAborted();
        yield await fs.readFile(part(index));
        await fs.rm(part(index));
      }
    }
    traceDevStep('Joining downloaded HLS segments in playlist order', { segments: done.size, bytes: downloadedBytes });
    await pipeline(orderedParts(), createWriteStream(output), { signal });
    return { path: output, mpegTs: !playlist.isFmp4 };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
