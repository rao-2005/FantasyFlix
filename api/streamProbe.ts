/**
 * Does this extracted stream actually play, and how good is it really?
 *
 * On the `desktop` branch both questions are answered by the Electron main process
 * (`probeStream` / `measureStreamQuality` in `src/api/streamApi.ts` call into native code). React
 * Native has no main process, but it also does not enforce the browser's forbidden-header rules,
 * so `fetch` can send the `Referer`/`Origin`/`User-Agent` a video CDN demands. That makes a pure
 * TypeScript probe possible, and this module is it — same contract, same meanings, no native
 * module.
 *
 * Why probe at all: extraction succeeding is not the same as playback working. A server can hand
 * back perfectly well-formed URLs on a host that is dead, geo-blocked, or 403ing hotlinks. Without
 * this check, such a server wins the parallel search and the viewer gets a spinner.
 */
import { resolvePlayerBaseUrl, type ExtractedStreamData } from './streamExtraction';
import { CHROME_UA, rulesForUrl } from '../utils/streamHeaders';

export function isHlsStreamUrl(url: string): boolean {
  return (
    url.includes('.m3u8') ||
    url.includes('/playlist/') ||
    url.includes('/pl/') ||
    url.includes('/hls/') ||
    url.includes('/tou/bp/') ||
    url.includes('totallyacdn.')
  );
}

/** Result of verifying that an extracted stream can really be played. */
export interface StreamProbeResult {
  ok: boolean;
  reason?: string;
  ms: number;
  /** Which mirror actually played, as an index into `streamUrls`. */
  index?: number;
  url?: string;
}

/**
 * Put the mirror that the probe proved playable first, so playback never starts on a dead
 * mirror that was listed ahead of it. No-op when the probe gave no hint.
 */
export function applyProbeOrder(res: ExtractedStreamData, pr: StreamProbeResult): void {
  const urls = res.streamUrls;
  if (!pr.ok || !urls || urls.length < 2) return;
  let i = -1;
  if (typeof pr.index === 'number' && pr.index > 0 && pr.index < urls.length) i = pr.index;
  else if (pr.url) i = urls.indexOf(pr.url);
  if (i > 0) res.streamUrls = [urls[i], ...urls.slice(0, i), ...urls.slice(i + 1)];
}

/**
 * The header sets to try for `streamUrl`, in order.
 *
 * A single header set is not enough to tell "this host is dead" from "this host did not want that
 * Referer", and getting that wrong makes the probe reject a server that would have played fine.
 * So when the host is not in the rules table, the request is tried bare first (the measurement
 * above shows an unexpected Referer is what causes the 403), and only then with the provider's
 * own embed origin, which is what the hosts that *do* want a Referer expect.
 *
 * A host the table recognises gets exactly what the table says and no second guess — those rules
 * are known-good, including the one that removes the Referer entirely.
 */
function headerAttempts(res: ExtractedStreamData, streamUrl: string): Record<string, string>[] {
  const base: Record<string, string> = {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent': CHROME_UA,
  };
  const { headers, matched } = rulesForUrl(streamUrl, base, res.embedUrl);
  const sniffed = sniffedHeadersFor(res, streamUrl);
  const withSniffed = (h: Record<string, string>) => (sniffed ? { ...h, ...sniffed } : h);

  if (matched) return [withSniffed(headers)];

  const origin = resolvePlayerBaseUrl(res.providerId, streamUrl, res.embedUrl);
  return [
    withSniffed(base),
    withSniffed({
      ...base,
      Referer: origin.endsWith('/') ? origin : `${origin}/`,
      Origin: origin,
    }),
  ];
}

/** Headers the sniffer captured from the page's own request; they carry session tokens. */
function sniffedHeadersFor(
  res: ExtractedStreamData,
  streamUrl: string
): Record<string, string> | null {
  const captured = res.languages?.find(l => l.url === streamUrl)?.headers;
  if (!captured) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(captured)) {
    if (['content-type', 'content-length'].includes(k.toLowerCase())) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The single best header set for `streamUrl` — the first of `headerAttempts`. Used for the
 * follow-up requests (variant playlist, segment) once the first attempt has settled which header
 * set this host accepts; `probeOne` threads the winning set through instead of guessing again.
 */
function headersFor(res: ExtractedStreamData, streamUrl: string): Record<string, string> {
  return headerAttempts(res, streamUrl)[0];
}

/** fetch with a hard deadline; rejects rather than hanging on a stalled CDN. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve a (possibly relative) playlist/segment URI against its playlist. */
function resolveUri(base: string, uri: string): string {
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    const b = new URL(base);
    if (uri.startsWith('/')) return `${b.protocol}//${b.host}${uri}`;
    const dir = b.pathname.replace(/\/[^/]*$/, '/');
    return `${b.protocol}//${b.host}${dir}${uri}`;
  } catch {
    return uri;
  }
}

interface Variant { uri: string; bandwidth: number; width: number; height: number }

/** Variant streams declared by a master playlist, best-declared-bandwidth first. */
function parseMaster(text: string, playlistUrl: string): Variant[] {
  const out: Variant[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const attrs = lines[i];
    const uri = (lines[i + 1] || '').trim();
    if (!uri || uri.startsWith('#')) continue;
    const bw = /BANDWIDTH=(\d+)/.exec(attrs);
    const resn = /RESOLUTION=(\d+)x(\d+)/.exec(attrs);
    out.push({
      uri: resolveUri(playlistUrl, uri),
      bandwidth: bw ? Number(bw[1]) : 0,
      width: resn ? Number(resn[1]) : 0,
      height: resn ? Number(resn[2]) : 0,
    });
  }
  return out.sort((a, b) => b.bandwidth - a.bandwidth);
}

/**
 * First media segment of a media playlist, with the duration EXTINF claims for it.
 *
 * A fragmented-MP4 playlist carries its initialisation segment as `#EXT-X-MAP:URI="..."`, which
 * is a comment line and so would otherwise be skipped — leaving a playlist whose only fetchable
 * thing was never fetched. It is returned as a last resort so the probe always ends up pulling
 * real bytes from the CDN rather than passing on the strength of a parsed manifest alone.
 */
function firstSegment(
  text: string,
  playlistUrl: string
): { uri: string; duration: number; isInit?: boolean } | null {
  const lines = text.split(/\r?\n/);
  let duration = 0;
  let initUri: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const inf = /^#EXTINF:([\d.]+)/.exec(line);
    if (inf) { duration = Number(inf[1]) || 0; continue; }
    if (!initUri) {
      const map = /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(line);
      if (map) { initUri = resolveUri(playlistUrl, map[1]); continue; }
    }
    if (!line || line.startsWith('#')) continue;
    return { uri: resolveUri(playlistUrl, line), duration };
  }
  return initUri ? { uri: initUri, duration: 0, isInit: true } : null;
}

/** Can the first bytes of this URL be read with the player's own header rules? */
async function bytesReachable(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; bytes: number }> {
  const res = await fetchWithTimeout(
    url,
    { method: 'GET', headers: { ...headers, Range: 'bytes=0-65535' } },
    timeoutMs
  );
  if (!res.ok && res.status !== 206) return { ok: false, status: res.status, bytes: 0 };
  const buf = await res.arrayBuffer();
  // Dead mirrors answer 200 with a 70-byte image; a real segment is far larger.
  return { ok: buf.byteLength >= 512, status: res.status, bytes: buf.byteLength };
}

/** Probe one mirror: playlist reachable, and its first segment's first bytes reachable. */
async function probeOne(
  res: ExtractedStreamData,
  url: string,
  timeoutMs: number
): Promise<{ ok: boolean; reason?: string }> {
  const attempts = headerAttempts(res, url);
  let lastReason = 'unreachable';

  for (const headers of attempts) {
    // `authFailure` means the host answered, but refused THESE headers. Only then is another
    // header set worth trying; a 404 or a timeout says the same thing whatever we send.
    const authFailure = (status: number) => status === 401 || status === 403 || status === 429;

    if (!isHlsStreamUrl(url)) {
      // Progressive MP4: the first bytes are the whole test.
      const got = await bytesReachable(url, headers, timeoutMs);
      if (got.ok) return { ok: true };
      lastReason = `HTTP ${got.status}`;
      if (!authFailure(got.status)) return { ok: false, reason: lastReason };
      continue;
    }

    const pl = await fetchWithTimeout(url, { method: 'GET', headers }, timeoutMs);
    if (!pl.ok) {
      lastReason = `playlist HTTP ${pl.status}`;
      if (!authFailure(pl.status)) return { ok: false, reason: lastReason };
      continue;
    }
    let text = await pl.text();
    if (!text.includes('#EXTM3U')) return { ok: false, reason: 'not a playlist' };

    // The playlist accepted these headers, so its own variants and segments get the same set
    // rather than being re-guessed per URL.
    let mediaUrl = url;
    if (text.includes('#EXT-X-STREAM-INF')) {
      const variants = parseMaster(text, url);
      if (variants.length === 0) return { ok: false, reason: 'master lists no variants' };
      mediaUrl = variants[0].uri;
      const media = await fetchWithTimeout(mediaUrl, { method: 'GET', headers }, timeoutMs);
      if (!media.ok) return { ok: false, reason: `variant HTTP ${media.status}` };
      text = await media.text();
    }

    const seg = firstSegment(text, mediaUrl);
    // A live/event playlist that lists nothing yet is not proof of failure.
    if (!seg) return { ok: true, reason: 'no segment listed' };
    const got = await bytesReachable(seg.uri, headers, timeoutMs);
    return got.ok ? { ok: true } : { ok: false, reason: `segment HTTP ${got.status}` };
  }

  return { ok: false, reason: lastReason };
}

/**
 * Is this extracted result actually playable? Mirrors are tried in order and the first one that
 * passes wins, so `applyProbeOrder` can promote it ahead of dead mirrors listed before it.
 *
 * A thrown error is NOT treated as playable — unlike the desktop version, which forgives a missing
 * native probe because there the absence of support is indistinguishable from a failure. Here the
 * probe always runs, so a failure means something.
 */
export async function probeStream(
  res: ExtractedStreamData,
  timeoutMs = 6000
): Promise<StreamProbeResult> {
  const t0 = Date.now();
  const urls = res.streamUrls || [];
  if (urls.length === 0) return { ok: false, reason: 'no stream urls', ms: 0 };

  // Only the first few mirrors are worth the wall-clock time; the race has other servers running.
  const toTry = urls.slice(0, 3);
  let lastReason = 'unreachable';
  for (let i = 0; i < toTry.length; i++) {
    try {
      const out = await probeOne(res, toTry[i], timeoutMs);
      if (out.ok) return { ok: true, ms: Date.now() - t0, index: i, url: toTry[i] };
      lastReason = out.reason || 'unreachable';
    } catch (e: any) {
      lastReason = e?.name === 'AbortError' ? 'timeout' : String(e?.message || e);
    }
  }
  return { ok: false, reason: lastReason, ms: Date.now() - t0 };
}
