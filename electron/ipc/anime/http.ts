import { setTimeout as delay } from 'node:timers/promises';
import { net } from 'electron';
import { traceDevStep } from './trace';
import { animeHeadersForUrl as headersForUrl } from './animeHosts';
import { parseM3U8 } from './m3u8';
import type { StreamRequestContext, StreamSource } from './types';

export class StreamHttpError extends Error {
  constructor(readonly status: number, readonly retryAfter: number = 0) {
    super(`HTTP ${status}`);
  }
}

export function parseRetryAfter(value: string | null): number {
  if (value === null) return 0;
  const retryMs = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Math.max(0, retryMs || 0);
}

export function isExpiredStream(error: unknown): boolean {
  return error instanceof StreamHttpError && (error.status === 401 || error.status === 403);
}

function requestHeaders(url: URL, context: StreamRequestContext, extra?: Record<string, string>): Headers {
  const capturedReferer = Object.entries(context.candidate.headers ?? {})
    .find(([name]) => name.toLowerCase() === 'referer')?.[1];
  // The media request can originate in an iframe with its own referrer.
  const page = new URL(capturedReferer && /^https?:\/\//i.test(capturedReferer) && URL.canParse(capturedReferer)
    ? capturedReferer : context.pageUrl);
  const referer = url.origin === page.origin ? page.href : `${page.origin}/`;
  const headers = new Headers(headersForUrl(url.href, {
    'User-Agent': context.userAgent,
    Accept: '*/*',
    Referer: referer,
    Origin: page.origin,
  }, referer));
  const sameOrigin = (candidateUrl: string) => new URL(candidateUrl).origin === url.origin;
  const captured = context.candidates.find(candidate => candidate.url === url.href)
    ?? (sameOrigin(context.candidate.url) ? context.candidate : undefined)
    ?? context.candidates.find(candidate => sameOrigin(candidate.url));

  for (const [name, value] of Object.entries(captured?.headers ?? {})) {
    if (/^(accept|user-agent|referer|origin|cookie|authorization)$/i.test(name)) {
      headers.set(name, value);
    }
  }
  for (const [name, value] of Object.entries(extra ?? {})) headers.set(name, value);
  return headers;
}

/** Resolve relative redirects and recalculate credentials for every request origin. */
export async function requestStream(
  input: string,
  context: StreamRequestContext,
  signal: AbortSignal,
  extra?: Record<string, string>,
): Promise<Response> {
  let url = new URL(input);
  for (let remaining = 5; remaining >= 0; remaining--) {
    signal.throwIfAborted();
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new Error('The provider returned an invalid media URL');
    }
    const response = await fetch(url, {
      signal,
      headers: requestHeaders(url, context, extra),
      redirect: 'manual',
    });
    if (response.ok) return response;

    void response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      const next = new URL(location, url);
      traceDevStep('Following media redirect', { status: response.status, from: url.hostname, to: next.hostname });
      url = next;
      continue;
    }
    traceDevStep('Media request returned an error', { host: url.hostname, status: response.status, range: extra?.Range });
    throw new StreamHttpError(response.status, parseRetryAfter(response.headers.get('retry-after')));
  }
  throw new Error('Too many media redirects');
}

export function withRequestTimeout(signal: AbortSignal, milliseconds = 15_000): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]);
}

const PLAYLIST_PROBE_BYTES = 32 * 1024;

export async function readStreamText(
  response: Response,
  limit = 8 * 1024 * 1024,
  sampleMediaPlaylist = false,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The provider returned an empty response');
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('The provider returned an oversized text response');
      chunks.push(value);
      if (sampleMediaPlaylist && size >= PLAYLIST_PROBE_BYTES) {
        sampleMediaPlaylist = false;
        const prefix = Buffer.concat(chunks, PLAYLIST_PROBE_BYTES).toString('utf8');
        const completeLines = prefix.slice(0, prefix.lastIndexOf('\n') + 1);
        // Keep complete master playlists so the quality, audio, and subtitle lists stay intact.
        if (/^#EXTINF:/m.test(completeLines) && !completeLines.includes('#EXT-X-STREAM-INF') &&
            /^[^\s#][^\r\n]*$/m.test(completeLines)) return completeLines;
      }
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function requestPlaylist(source: StreamSource, signal: AbortSignal, mode: 'probe' | 'complete' = 'complete') {
  const response = await requestStream(source.url, source.request, signal);
  const url = response.url || source.url;
  const text = await readStreamText(response, undefined, mode === 'probe');
  const playlist = parseM3U8(text, url);
  if (playlist.isMaster) {
    traceDevStep('Parsed HLS master playlist', {
      mode, variants: playlist.variants.length, audio: playlist.audio.length, subtitles: playlist.subtitles.length,
    });
  } else {
    traceDevStep('Parsed HLS media playlist', {
      mode, segments: playlist.segments.length, durationSeconds: Math.round(playlist.totalDuration), complete: playlist.ended,
    });
  }
  return { url, playlist };
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError'
    || /fetch failed|terminated|socket hang up|network|ECONN|EPIPE|ETIMEDOUT|ENOTFOUND/i.test(error.message);
}

/** Share connection-wait state across the workers of one download. */
export class StreamRetries {
  private waiting = 0;

  constructor(private readonly onNetworkWait: (waiting: boolean) => void) {}

  async run<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T> {
    let attempts = 0;
    let failures = 0;
    let disconnectedAt = 0;
    let announced = false;

    try {
      for (;;) {
        signal.throwIfAborted();
        try {
          return await request();
        } catch (error) {
          signal.throwIfAborted();
          if (isNetworkError(error)) {
            disconnectedAt ||= Date.now();
            const elapsed = Date.now() - disconnectedAt;
            if (elapsed >= 15 * 60_000) throw new Error('Network connection lost');
            if (!announced && (!net.isOnline() || elapsed >= 6000)) {
              announced = true;
              if (++this.waiting === 1) this.onNetworkWait(true);
            }
            const timeout = Math.min(250 * 2 ** Math.min(failures++, 4), 3000);
            traceDevStep('Retrying a network failure', { attempt: failures, delayMs: timeout, reason: String(error) });
            await delay(timeout, undefined, { signal });
            while (!net.isOnline()) {
              if (Date.now() - disconnectedAt >= 15 * 60_000) throw new Error('Network connection lost');
              await delay(1000, undefined, { signal });
            }
            continue;
          }

          if (!(error instanceof StreamHttpError) ||
              (error.status !== 408 && error.status !== 429 && error.status < 500) ||
              ++attempts >= 5) throw error;
          const timeout = Math.min(error.retryAfter || 500 * 2 ** (attempts - 1), 30_000);
          traceDevStep('Retrying media request', { status: error.status, attempt: attempts, delayMs: timeout });
          await delay(timeout, undefined, { signal });
        }
      }
    } finally {
      if (announced && --this.waiting === 0) this.onNetworkWait(false);
    }
  }
}
