/**
 * Parallel HLS segment downloader.
 *
 * Why this exists: ffmpeg's HLS demuxer is strictly serial. It opens segment N, reads it to
 * the end, then opens N+1, so exactly one request is ever in flight and every segment costs a
 * full time-to-first-byte before any bytes move. On a high-latency path that idle time
 * dominates, which is why a download crawls on the same link where playback is fine — hls.js
 * keeps several segments in flight at once.
 *
 * So we do what the browser does: parse the playlist ourselves, pull segments with a pool of
 * concurrent requests, then hand the assembled file to ffmpeg purely to remux (which is a
 * local stream copy and essentially free).
 *
 * Handled: master playlists, relative URLs, AES-128, EXT-X-MAP (fMP4 init), byte ranges,
 * retries with backoff, and 429 Retry-After. Anything it cannot parse throws, and the caller
 * falls back to letting ffmpeg do the fetching.
 */

import { createDecipheriv } from 'crypto';
import { createWriteStream, existsSync, mkdirSync, rmSync, promises as fsp } from 'fs';
import { join } from 'path';
import http from 'http';
import https from 'https';
import axios from 'axios';
import { net } from 'electron';
import log from './logger';
import { headersForUrl, cookieHeaderForUrl } from './streamExtractor';

// Connections are reused across segments; without keep-alive every segment would pay a fresh
// TCP + TLS handshake and we would lose most of what the concurrency buys us.
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });

export interface HlsProgress {
  /** 0-100, based on segments finished */
  percent: number;
  downloadedBytes: number;
  /** Estimated from the average segment size so far; exact only at the end. */
  totalBytes: number;
  completedSegments: number;
  totalSegments: number;
  /** True while requests are stalled on a lost network connection; clears itself on recovery. */
  waitingForNetwork: boolean;
}

interface KeyInfo {
  method: string;
  uri: string;
  iv?: Buffer;
}

interface Segment {
  url: string;
  /** Byte range from EXT-X-BYTERANGE, when the playlist uses one. */
  range?: { offset: number; length: number };
  key?: KeyInfo;
  /** Media sequence number — the implicit AES IV when the playlist gives none. */
  seq: number;
}

/**
 * Headers for a given CDN URL.
 *
 * This is the whole reason downloads used to 429 where playback did not: the player's session
 * rewrites Referer/Origin/User-Agent per host via headersForUrl() (some hosts, e.g. VidLink's
 * hakunaymatata, 429 on ANY Referer), while the downloader sent one fixed referer to everything.
 * Routing every request through the same rules makes the download speak exactly what the player
 * speaks. `referer` is only a fallback base for hosts with no specific rule.
 */
const headersFor = (url: string, referer: string): Record<string, string> => {
  const h = headersForUrl(url, { Referer: referer, Accept: '*/*' });
  const out: Record<string, string> = {};
  for (const k of Object.keys(h)) out[k] = String(h[k]);
  // Cookies the sniffer session held when it captured this stream; some CDNs 403 without them.
  const cookie = cookieHeaderForUrl(url);
  if (cookie) out.Cookie = cookie;
  return out;
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ─── Network loss ─────────────────────────────────────────────────────────────
// Switching Wi-Fi, waking from sleep or a router blip kills in-flight requests with no HTTP
// status at all. That is not the server refusing us, so it must not burn a retry attempt or
// fail the download: we wait for connectivity and carry on, with the segments already on disk
// untouched. Only a loss that outlasts NETWORK_GIVE_UP_MS is treated as fatal.
const NETWORK_GIVE_UP_MS = 15 * 60 * 1000;

const NETWORK_CODES = new Set([
  'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'ENETUNREACH',
  'ENETDOWN', 'EHOSTUNREACH', 'ECONNREFUSED', 'EPIPE', 'ERR_NETWORK', 'ERR_SOCKET_CONNECTION_TIMEOUT',
]);

/** A failure with no HTTP response: the connection itself broke. */
function isNetworkError(err: any): boolean {
  if (err?.response) return false;
  if (NETWORK_CODES.has(err?.code)) return true;
  return /network|socket hang up|timeout|ENOTFOUND|ECONN/i.test(String(err?.message ?? ''));
}

/** Tracks how many requests are currently waiting on the network, and tells the caller when that flips. */
class NetworkWatch {
  /** How many requests had to be retried because a connection broke or went quiet. */
  retries = 0;
  private waiting = 0;
  constructor(private onChange: (waiting: boolean) => void) {}
  begin() { if (this.waiting++ === 0) this.onChange(true); }
  end() { if (this.waiting > 0 && --this.waiting === 0) this.onChange(false); }
  get isWaiting() { return this.waiting > 0; }
}

async function waitUntilOnline(isCancelled: () => boolean, deadline: number): Promise<boolean> {
  while (!isCancelled()) {
    let online = true;
    try { online = net.isOnline(); } catch { /* assume online and let the request decide */ }
    if (online) return true;
    if (Date.now() > deadline) return false;
    await sleep(1000);
  }
  return false;
}

/**
 * Run `fn`, riding out network loss. Network failures wait for connectivity and retry without
 * counting against `fn`'s own attempt budget; everything else is rethrown for `fn`'s caller.
 */
async function ridingOutNetworkLoss<T>(
  fn: () => Promise<T>,
  watch: NetworkWatch,
  isCancelled: () => boolean,
): Promise<T> {
  // A request that errors with no HTTP status is either a genuine loss of connection (offline) or
  // just one slow or dead connection among many. Only the first deserves a "waiting for
  // connection" banner; the second should be retried straight away and go unnoticed. Treating
  // both alike made every straggler look like an outage and held each retry for 1.5 s.
  const SHOW_AFTER_MS = 6000;
  let firstFailureAt = 0;
  let failures = 0;
  let announced = false;
  const finish = () => { if (announced) { watch.end(); announced = false; } };

  for (;;) {
    try {
      const out = await fn();
      finish();
      return out;
    } catch (err: any) {
      if (isCancelled()) { finish(); throw new Error('cancelled'); }
      if (!isNetworkError(err)) { finish(); throw err; }

      if (!firstFailureAt) firstFailureAt = Date.now();
      failures++;
      watch.retries++;
      const deadline = firstFailureAt + NETWORK_GIVE_UP_MS;

      let online = true;
      try { online = net.isOnline(); } catch { /* assume online */ }

      if (!online || Date.now() - firstFailureAt > SHOW_AFTER_MS) {
        if (!announced) { watch.begin(); announced = true; }
      }

      if (!online) {
        const back = await waitUntilOnline(isCancelled, deadline);
        if (isCancelled()) { finish(); throw new Error('cancelled'); }
        if (!back || Date.now() > deadline) { finish(); throw new Error('Network connection lost'); }
        await sleep(1000);                                   // just reconnected: let the route settle
      } else {
        if (Date.now() > deadline) { finish(); throw new Error('Network connection lost'); }
        await sleep(Math.min(250 * 2 ** Math.min(failures - 1, 4), 3000));   // quick, then backing off
      }
    }
  }
}

function resolveUrl(base: string, rel: string): string {
  try {
    return new URL(rel, base).toString();
  } catch {
    return rel;
  }
}

/** Parse the quoted/bare attribute list on an EXT-X tag. */
function parseAttrs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = line.slice(line.indexOf(':') + 1);
  // Split on commas that are not inside quotes
  const parts = body.match(/(?:[^,"]|"[^"]*")+/g) || [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    let v = part.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out[k] = v;
  }
  return out;
}

async function fetchText(url: string, referer: string, ctx: Ctx): Promise<string> {
  const res = await ridingOutNetworkLoss(() => axios.get(url, {
    responseType: 'text',
    timeout: 20000,
    headers: headersFor(url, referer),
    httpAgent,
    httpsAgent,
    transformResponse: [(d) => d],
  }), ctx.watch, ctx.isCancelled);
  return String(res.data);
}

/**
 * Follow a master playlist down to a media playlist.
 * Picks the highest-bandwidth variant, matching what ffmpeg would have chosen.
 */
async function resolveMediaPlaylist(url: string, referer: string, ctx: Ctx): Promise<{ url: string; body: string }> {
  let currentUrl = url;
  for (let depth = 0; depth < 3; depth++) {
    const body = await fetchText(currentUrl, referer, ctx);
    if (!body.includes('#EXTM3U')) throw new Error('Not an M3U8 playlist');
    if (!body.includes('#EXT-X-STREAM-INF')) return { url: currentUrl, body };

    const lines = body.split(/\r?\n/);

    // Audio renditions that live in their own playlists (EXT-X-MEDIA TYPE=AUDIO with a URI).
    const audioGroups = new Map<string, number>();
    for (const l of lines) {
      if (!l.startsWith('#EXT-X-MEDIA')) continue;
      const a = parseAttrs(l);
      if ((a.TYPE || '').toUpperCase() === 'AUDIO' && a.URI) {
        audioGroups.set(a['GROUP-ID'] || '', (audioGroups.get(a['GROUP-ID'] || '') || 0) + 1);
      }
    }

    let best: { bandwidth: number; uri: string; audio?: string } | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const attrs = parseAttrs(lines[i]);
      const bandwidth = parseInt(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || '0', 10);
      const uri = (lines[i + 1] || '').trim();
      if (!uri || uri.startsWith('#')) continue;
      if (!best || bandwidth > best.bandwidth) best = { bandwidth, uri, audio: attrs.AUDIO };
    }
    if (!best) throw new Error('Master playlist has no usable variant');

    // The chosen video variant leans on a separate audio playlist. This downloader only fetches
    // one playlist, so it would save the video with NO sound. Hand the job to ffmpeg, which
    // fetches and muxes the audio rendition itself.
    if (best.audio && audioGroups.has(best.audio)) {
      log.info(`[HlsParallel] ${audioGroups.get(best.audio)} separate audio rendition(s) (group "${best.audio}"): not handled here, deferring to ffmpeg`);
      throw new Error('Separate audio renditions');
    }
    log.info(`[HlsParallel] audio is muxed into the video playlist (${audioGroups.size ? 'extra audio groups ignored' : 'no separate audio'})`);
    currentUrl = resolveUrl(currentUrl, best.uri);
  }
  throw new Error('Too many playlist redirects');
}

interface ParsedPlaylist {
  segments: Segment[];
  /** EXT-X-MAP init segment, for fMP4 playlists. */
  initSegment?: Segment;
  isLive: boolean;
}

function parseMediaPlaylist(playlistUrl: string, body: string): ParsedPlaylist {
  const lines = body.split(/\r?\n/);
  const segments: Segment[] = [];
  let initSegment: Segment | undefined;
  let currentKey: KeyInfo | undefined;
  let pendingRange: { offset: number; length: number } | undefined;
  let seq = 0;
  let nextByteOffset = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE')) {
      seq = parseInt(line.split(':')[1] || '0', 10) || 0;
      continue;
    }

    if (line.startsWith('#EXT-X-KEY')) {
      const attrs = parseAttrs(line);
      const method = (attrs.METHOD || 'NONE').toUpperCase();
      if (method === 'NONE') {
        currentKey = undefined;
      } else {
        currentKey = {
          method,
          uri: resolveUrl(playlistUrl, attrs.URI || ''),
          iv: attrs.IV ? Buffer.from(attrs.IV.replace(/^0[xX]/, ''), 'hex') : undefined,
        };
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MAP')) {
      const attrs = parseAttrs(line);
      let range: { offset: number; length: number } | undefined;
      if (attrs.BYTERANGE) {
        const [len, off] = attrs.BYTERANGE.split('@');
        range = { length: parseInt(len, 10), offset: parseInt(off || '0', 10) };
      }
      initSegment = { url: resolveUrl(playlistUrl, attrs.URI || ''), range, key: currentKey, seq: 0 };
      continue;
    }

    if (line.startsWith('#EXT-X-BYTERANGE')) {
      const spec = line.split(':')[1] || '';
      const [len, off] = spec.split('@');
      const length = parseInt(len, 10);
      const offset = off !== undefined ? parseInt(off, 10) : nextByteOffset;
      pendingRange = { offset, length };
      nextByteOffset = offset + length;
      continue;
    }

    if (line.startsWith('#')) continue;

    segments.push({
      url: resolveUrl(playlistUrl, line),
      range: pendingRange,
      key: currentKey,
      seq: seq + segments.length,
    });
    pendingRange = undefined;
  }

  return {
    segments,
    initSegment,
    // No ENDLIST means the playlist is still growing; we only download complete VOD assets.
    isLive: !body.includes('#EXT-X-ENDLIST'),
  };
}

/** Fetch bytes with retries. Honours Retry-After on 429 instead of hammering. */
async function fetchSegmentBytes(
  seg: Segment,
  referer: string,
  ctx: Ctx,
): Promise<Buffer> {
  const signal = ctx.isCancelled;
  const MAX_ATTEMPTS = 5;
  let lastErr: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (signal()) throw new Error('cancelled');
    try {
      const headers: Record<string, string> = headersFor(seg.url, referer);
      if (seg.range) {
        headers.Range = `bytes=${seg.range.offset}-${seg.range.offset + seg.range.length - 1}`;
      }
      // Network loss is ridden out inside this call and never counts as one of the attempts
      // below; those are reserved for the server actually answering with an error.
      const res = await ridingOutNetworkLoss(() => axios.get(seg.url, {
        responseType: 'arraybuffer',
        // Inactivity limit, not a total limit. A connection that has gone quiet is dead weight\n        // for one of the pool's workers; 45 s of waiting on it stalled the whole download.\n        timeout: 10000,
        headers,
        httpAgent,
        httpsAgent,
        maxRedirects: 5,
        validateStatus: (s) => s >= 200 && s < 300,
      }), ctx.watch, signal);
      return Buffer.from(res.data);
    } catch (err: any) {
      lastErr = err;
      if (signal()) throw new Error('cancelled');

      const status = err?.response?.status;
      // 4xx other than 408/429 will not improve by retrying.
      if (status && status < 500 && status !== 408 && status !== 429) throw err;

      let waitMs = Math.min(500 * 2 ** (attempt - 1), 8000);
      const retryAfter = err?.response?.headers?.['retry-after'];
      if (status === 429 && retryAfter) {
        const asSeconds = Number(retryAfter);
        if (Number.isFinite(asSeconds)) waitMs = Math.min(asSeconds * 1000, 30000);
      }
      if (attempt < MAX_ATTEMPTS) await sleep(waitMs);
    }
  }
  throw lastErr ?? new Error('Segment download failed');
}

/** Per-download plumbing shared by every request: cancellation and the network-loss watcher. */
interface Ctx { isCancelled: () => boolean; watch: NetworkWatch }

const keyCache = new Map<string, Buffer>();

async function getKey(uri: string, referer: string, ctx: Ctx): Promise<Buffer> {
  const cached = keyCache.get(uri);
  if (cached) return cached;
  const res = await ridingOutNetworkLoss(() => axios.get(uri, {
    responseType: 'arraybuffer',
    timeout: 20000,
    headers: headersFor(uri, referer),
    httpAgent,
    httpsAgent,
  }), ctx.watch, ctx.isCancelled);
  const key = Buffer.from(res.data);
  keyCache.set(uri, key);
  return key;
}

function ivForSequence(seq: number): Buffer {
  // Per RFC 8216: when no IV is given, use the segment's media sequence number
  // as a 128-bit big-endian value.
  const iv = Buffer.alloc(16, 0);
  iv.writeUInt32BE(seq >>> 0, 12);
  return iv;
}

async function decryptSegment(data: Buffer, seg: Segment, referer: string, ctx: Ctx): Promise<Buffer> {
  if (!seg.key) return data;
  if (seg.key.method !== 'AES-128') {
    // SAMPLE-AES and friends need the demuxer to do it; let the caller fall back to ffmpeg.
    throw new Error(`Unsupported HLS encryption: ${seg.key.method}`);
  }
  const key = await getKey(seg.key.uri, referer, ctx);
  const iv = seg.key.iv ?? ivForSequence(seg.seq);
  const decipher = createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export interface ParallelHlsOptions {
  url: string;
  /** Where the assembled (still un-remuxed) file is written. */
  tempDir: string;
  referer: string;
  concurrency?: number;
  onProgress: (p: HlsProgress) => void;
  /** Returns true once the download has been cancelled. */
  isCancelled: () => boolean;
}

/**
 * Downloads every segment in parallel and concatenates them in playlist order.
 * Returns the path of the assembled file, ready to be remuxed.
 */
export async function downloadHlsParallel(opts: ParallelHlsOptions): Promise<string> {
  const { url, tempDir, referer, onProgress, isCancelled } = opts;
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 12, 24));

  // Announces a network loss / recovery the moment it happens, not on the next progress tick,
  // so the UI can say "waiting for connection" instead of looking frozen.
  let lastReport: () => void = () => {};
  const watch = new NetworkWatch(() => lastReport());
  const ctx: Ctx = { isCancelled, watch };

  const { url: mediaUrl, body } = await resolveMediaPlaylist(url, referer, ctx);
  const { segments, initSegment, isLive } = parseMediaPlaylist(mediaUrl, body);

  if (segments.length === 0) throw new Error('Playlist contains no segments');
  if (isLive) throw new Error('Playlist is live (no EXT-X-ENDLIST)');

  if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });

  log.info(`[HlsParallel] ${segments.length} segments, concurrency=${concurrency}`);

  const partPath = (i: number) => join(tempDir, `seg_${String(i).padStart(6, '0')}.part`);

  let completed = 0;
  let downloadedBytes = 0;
  let nextIndex = 0;

  const report = () => {
    const avg = completed > 0 ? downloadedBytes / completed : 0;
    onProgress({
      percent: (completed / segments.length) * 100,
      downloadedBytes,
      totalBytes: Math.round(avg * segments.length),
      completedSegments: completed,
      totalSegments: segments.length,
      waitingForNetwork: watch.isWaiting,
    });
  };
  lastReport = report;

  // Init segment first; fMP4 parts are meaningless without it.
  if (initSegment) {
    const raw = await fetchSegmentBytes(initSegment, referer, ctx);
    await fsp.writeFile(join(tempDir, 'init.part'), await decryptSegment(raw, initSegment, referer, ctx));
  }

  // Worker pool: each worker pulls the next index until the list is exhausted. Segments are
  // written to their own numbered file, so completion order does not matter.
  const worker = async () => {
    for (;;) {
      if (isCancelled()) throw new Error('cancelled');
      const i = nextIndex++;
      if (i >= segments.length) return;

      const seg = segments[i];
      const raw = await fetchSegmentBytes(seg, referer, ctx);
      const data = await decryptSegment(raw, seg, referer, ctx);
      await fsp.writeFile(partPath(i), data);   // async: a synchronous write here blocked the whole app

      completed++;
      downloadedBytes += data.length;
      if (completed % 2 === 0 || completed === segments.length) report();
    }
  };

  report();
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (isCancelled()) throw new Error('cancelled');
  log.info(`[HlsParallel] all ${segments.length} segments downloaded (${(downloadedBytes / 1048576).toFixed(0)} MB, ${watch.retries} request retries)`);

  // Concatenate in playlist order. Appending the raw bytes is correct for both MPEG-TS and
  // fMP4 (init + parts); ffmpeg then remuxes the result into a clean MP4 container.
  const joinedPath = join(tempDir, 'joined.bin');
  const out = createWriteStream(joinedPath);

  // Respect backpressure: write() returning false means the kernel buffer is full, and
  // ploughing on regardless would hold the whole film in memory.
  const put = (buf: Buffer) =>
    new Promise<void>((resolve, reject) => {
      if (out.write(buf)) resolve();
      else out.once('drain', resolve);
      out.once('error', reject);
    });

  try {
    if (initSegment) await put(await fsp.readFile(join(tempDir, 'init.part')));
    for (let i = 0; i < segments.length; i++) {
      await put(await fsp.readFile(partPath(i)));
      // Free each part as it is folded in, so a long film never needs two full copies on disk.
      try { rmSync(partPath(i), { force: true }); } catch { /* best effort */ }
    }
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject);
      out.end(resolve);
    });
  } catch (err) {
    out.destroy();
    throw err;
  }

  return joinedPath;
}
