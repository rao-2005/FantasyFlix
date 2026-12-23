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

import { audioTrackLabel } from '../../src/utils/audioTrackLabel';
import { createDecipheriv } from 'crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, promises as fsp } from 'fs';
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
  /** EXTINF duration in seconds; part of the fingerprint that decides whether a saved part still fits. */
  dur?: number;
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
const NETWORK_GIVE_UP_MS = Number(process.env.FLIX_NET_GIVE_UP_MS) || 15 * 60 * 1000;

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
        if (!back || Date.now() > deadline) { finish(); throw Object.assign(new Error('Network connection lost'), { gaveUp: true }); }
        await sleep(1000);                                   // just reconnected: let the route settle
      } else {
        if (Date.now() > deadline) { finish(); throw Object.assign(new Error('Network connection lost'), { gaveUp: true }); }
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
    signal: ctx.abort,
    transformResponse: [(d) => d],
  }), ctx.watch, ctx.isCancelled);
  return String(res.data);
}

const LANG_ALIASES: Record<string, string> = {
  en: 'english', eng: 'english', hi: 'hindi', hin: 'hindi', ta: 'tamil', tam: 'tamil',
  te: 'telugu', tel: 'telugu', ml: 'malayalam', mal: 'malayalam', kn: 'kannada', kan: 'kannada',
  bn: 'bengali', ben: 'bengali', mr: 'marathi', mar: 'marathi', pa: 'punjabi', pan: 'punjabi',
  ur: 'urdu', urd: 'urdu', es: 'spanish', spa: 'spanish', fr: 'french', fra: 'french', fre: 'french',
  de: 'german', deu: 'german', ger: 'german', it: 'italian', ita: 'italian', ja: 'japanese', jpn: 'japanese',
  ko: 'korean', kor: 'korean', pt: 'portuguese', por: 'portuguese', ru: 'russian', rus: 'russian',
};

function canonAudioLang(val?: string): string {
  if (!val) return '';
  const cleaned = val
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(5\.1|7\.1|2\.0|stereo|surround|audio|aac|ac3|eac3|dts|dub|dubbed|original)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (LANG_ALIASES[cleaned]) return LANG_ALIASES[cleaned];
  for (const tok of cleaned.split(/[\s_/|,;-]+/)) {
    if (LANG_ALIASES[tok]) return LANG_ALIASES[tok];
  }
  return cleaned;
}

interface AudioRendition {
  groupId: string;
  name: string;
  lang: string;
  channels: number;
  isDefault: boolean;
  uri: string;
}

function pickBestAudioRendition(renditions: AudioRendition[], preferredLanguage?: string): AudioRendition | null {
  if (renditions.length === 0) return null;
  const want = canonAudioLang(preferredLanguage);
  if (want) {
    const same = renditions.filter((r) => audioTrackLabel(r.name, r.lang) === preferredLanguage);
    const matches = same.length > 0 ? same : renditions.filter(
      (r) => canonAudioLang(r.name) === want || canonAudioLang(r.lang) === want
    );
    if (matches.length > 0) {
      // Prefer stereo (2ch) for broad MP4/browser compatibility when multiple channel layouts exist
      return matches.find((r) => r.channels <= 2) || matches[0];
    }
  }
  return renditions.find((r) => r.isDefault && r.channels <= 2) || renditions.find((r) => r.isDefault) || renditions[0];
}

/** The variant for a chosen picture height: exact, else the closest below, else the closest above. */
function pickByHeight<T extends { height: number }>(variants: T[], wanted?: number): T | undefined {
  if (!wanted) return undefined;
  const sameOrLower = variants.filter(v => v.height > 0 && v.height <= wanted).sort((a, b) => b.height - a.height)[0];
  return sameOrLower || variants.filter(v => v.height > wanted).sort((a, b) => a.height - b.height)[0];
}

/**
 * Follow a master playlist down to a media playlist (single-playlist mode for non-Vidora servers).
 * Picks the highest-bandwidth variant, matching what ffmpeg would have chosen.
 */
async function resolveMediaPlaylist(url: string, referer: string, ctx: Ctx, height?: number): Promise<{ url: string; body: string }> {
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
    const all: Array<{ bandwidth: number; uri: string; audio?: string; height: number }> = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const attrs = parseAttrs(lines[i]);
      const bandwidth = parseInt(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || '0', 10);
      const uri = (lines[i + 1] || '').trim();
      if (!uri || uri.startsWith('#')) continue;
      const hm = (attrs.RESOLUTION || '').match(/\d+x(\d+)/);
      all.push({ bandwidth, uri, audio: attrs.AUDIO, height: hm ? parseInt(hm[1], 10) : 0 });
      if (!best || bandwidth > best.bandwidth) best = { bandwidth, uri, audio: attrs.AUDIO };
    }
    const chosen = pickByHeight(all, height);
    if (chosen) best = chosen;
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

/**
 * Resolve video + optional separate audio media playlists (used for Vidora multi-language / audio_aac).
 */
async function resolveVidoraMediaPlaylists(
  url: string,
  referer: string,
  preferredLanguage: string | undefined,
  ctx: Ctx,
  height?: number,
): Promise<{ video: { url: string; body: string }; audio?: { url: string; body: string; name?: string } }> {
  let currentUrl = url;
  for (let depth = 0; depth < 3; depth++) {
    const body = await fetchText(currentUrl, referer, ctx);
    if (!body.includes('#EXTM3U')) throw new Error('Not an M3U8 playlist');
    if (!body.includes('#EXT-X-STREAM-INF')) return { video: { url: currentUrl, body } };

    const lines = body.split(/\r?\n/);
    const audioByGroup = new Map<string, AudioRendition[]>();
    for (const l of lines) {
      if (!l.startsWith('#EXT-X-MEDIA')) continue;
      const a = parseAttrs(l);
      if ((a.TYPE || '').toUpperCase() === 'AUDIO' && a.URI) {
        const gid = a['GROUP-ID'] || '';
        const list = audioByGroup.get(gid) || [];
        list.push({
          groupId: gid,
          name: a.NAME || a.LANGUAGE || 'Audio',
          lang: a.LANGUAGE || '',
          channels: parseInt(a.CHANNELS || '2', 10) || 2,
          isDefault: (a.DEFAULT || '').toUpperCase() === 'YES',
          uri: resolveUrl(currentUrl, a.URI),
        });
        audioByGroup.set(gid, list);
      }
    }

    const variants: Array<{ bandwidth: number; height: number; codecs: string; uri: string; audio?: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const attrs = parseAttrs(lines[i]);
      const bandwidth = parseInt(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || '0', 10);
      const resMatch = (attrs.RESOLUTION || '').match(/(\d+)x(\d+)/);
      const height = resMatch ? parseInt(resMatch[2], 10) : 0;
      const uri = (lines[i + 1] || '').trim();
      if (!uri || uri.startsWith('#')) continue;
      variants.push({ bandwidth, height, codecs: (attrs.CODECS || '').toLowerCase(), uri, audio: attrs.AUDIO });
    }
    if (variants.length === 0) throw new Error('Master playlist has no usable variant');

    // Prefer highest resolution, preferring AAC (mp4a) over ec-3 at the same resolution for MP4 compatibility
    variants.sort((a, b) => {
      if (b.height !== a.height) return b.height - a.height;
      const aAac = a.codecs.includes('mp4a') || a.audio === 'audio_aac' ? 1 : 0;
      const bAac = b.codecs.includes('mp4a') || b.audio === 'audio_aac' ? 1 : 0;
      if (bAac !== aAac) return bAac - aAac;
      return b.bandwidth - a.bandwidth;
    });
    const wantedH = pickByHeight(variants, height)?.height;
    const best = (wantedH && variants.find(v => v.height === wantedH)) || variants[0];
    const videoUrl = resolveUrl(currentUrl, best.uri);
    const groupRenditions = best.audio ? audioByGroup.get(best.audio) : undefined;

    if (groupRenditions && groupRenditions.length > 0) {
      const pickedAudio = pickBestAudioRendition(groupRenditions, preferredLanguage);
      if (pickedAudio) {
        log.info(`[HlsParallel] Vidora separate audio: "${pickedAudio.name}" (${pickedAudio.lang || 'default'}, ch=${pickedAudio.channels})`);
        const [vBody, aBody] = await Promise.all([
          fetchText(videoUrl, referer, ctx),
          fetchText(pickedAudio.uri, referer, ctx),
        ]);
        if (!vBody.includes('#EXTM3U') || !aBody.includes('#EXTM3U')) {
          throw new Error('Invalid media playlist');
        }
        return {
          video: { url: videoUrl, body: vBody },
          audio: { url: pickedAudio.uri, body: aBody, name: pickedAudio.name },
        };
      }
    }

    currentUrl = videoUrl;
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
  let pendingDur: number | undefined;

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

    if (line.startsWith('#EXTINF:')) {
      pendingDur = parseFloat(line.slice(8)) || 0;
      continue;
    }

    if (line.startsWith('#')) continue;

    segments.push({
      url: resolveUrl(playlistUrl, line),
      range: pendingRange,
      key: currentKey,
      seq: seq + segments.length,
      dur: pendingDur,
    });
    pendingRange = undefined;
    pendingDur = undefined;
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
  const MAX_ATTEMPTS = 8;   // a rate-limited (429) host needs longer than 8 s to recover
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
        signal: ctx.abort,
        maxRedirects: 5,
        validateStatus: (s) => s >= 200 && s < 300,
      }), ctx.watch, signal);
      return Buffer.from(res.data);
    } catch (err: any) {
      lastErr = err;
      if (signal()) throw new Error('cancelled');
      if (err?.gaveUp) throw err;               // the wait for the connection already ran out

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
interface Ctx { isCancelled: () => boolean; watch: NetworkWatch; abort?: AbortSignal }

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

// ─── Pause / resume ──────────────────────────────────────────────────────────
// A download keeps its finished segments in `tempDir` between runs. Each is written under a
// temporary name and renamed when complete, so a segment that exists was fully written. A
// manifest holds the fingerprint of what those segments belong to (server, quality, audio track
// and, per track, the segment count, init segment and rounded durations). If the playlists fetched
// on resume no longer match it, the old parts are thrown away: two different streams are never mixed.

async function writeAtomic(path: string, data: Buffer): Promise<void> {
  await fsp.writeFile(`${path}.dl`, data);
  await fsp.rename(`${path}.dl`, path);
}

export interface ResumeInfo {
  /** Segments (both tracks) that were already on disk and are not fetched again. */
  skippedSegments: number;
  totalSegments: number;
  /** True when parts from an earlier run existed but belonged to a different stream and were deleted. */
  restarted: boolean;
}

function trackFingerprint(p: ParsedPlaylist) {
  return {
    n: p.segments.length,
    init: Boolean(p.initSegment),
    d: p.segments.map((s) => Math.round((s.dur ?? 0) * 10) / 10),
  };
}

/** Keep the temp folder when its manifest matches `fingerprint`; otherwise empty it. */
function prepareTemp(tempDir: string, fingerprint: string): { restarted: boolean } {
  const manifest = join(tempDir, 'manifest.json');
  let restarted = false;
  if (existsSync(tempDir)) {
    let old: string | null = null;
    try { old = readFileSync(manifest, 'utf8'); } catch { /* none */ }
    if (old === fingerprint) {
      // Resume: drop writes that were interrupted half way.
      try { for (const f of readdirSync(tempDir)) if (f.endsWith('.dl') || f.endsWith('.tmp')) rmSync(join(tempDir, f), { force: true }); } catch { /* best effort */ }
      return { restarted: false };
    }
    restarted = old !== null;
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  mkdirSync(tempDir, { recursive: true });
  writeFileSync(manifest, fingerprint);
  return { restarted };
}

async function sizeIfPresent(path: string): Promise<number> {
  try { const st = await fsp.stat(path); return st.isFile() ? st.size : 0; } catch { return 0; }
}

/** Append `parts` (and the init segment) into `joinedPath` through a temporary name, then drop the parts. */
async function joinInto(joinedPath: string, initPath: string | null, parts: string[]): Promise<void> {
  const tmp = `${joinedPath}.tmp`;
  const out = createWriteStream(tmp);
  let failed: Error | null = null;
  out.on('error', (e) => { failed = e; });
  const put = (buf: Buffer) =>
    new Promise<void>((resolve, reject) => {
      if (failed) return reject(failed);
      if (out.write(buf)) resolve();
      else out.once('drain', resolve);
      out.once('error', reject);
    });
  try {
    if (initPath) await put(await fsp.readFile(initPath));
    for (const part of parts) await put(await fsp.readFile(part));
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject);
      out.end(resolve);
    });
  } catch (err) {
    out.destroy();
    throw err;
  }
  await fsp.rename(tmp, joinedPath);
  // Only now that the joined file is in place are the parts expendable: a stop or crash while
  // joining leaves every part where it was.
  for (const part of parts) { try { rmSync(part, { force: true }); } catch { /* best effort */ } }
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
  /** Picture height to take from a master playlist; the highest when unset. */
  height?: number;
  /** Aborts requests in flight the moment the download is paused or cancelled. */
  abort?: AbortSignal;
  /** Server + quality + language the saved parts belong to (part of the resume fingerprint). */
  identity?: string;
  /** Called once, before any segment is fetched, with how much of the download was already on disk. */
  onResume?: (info: ResumeInfo) => void;
}

/** Shared worker pool + sequential join for a single parsed media playlist. */
async function downloadParsedPlaylist(params: {
  parsed: ParsedPlaylist;
  tempDir: string;
  prefix: string;
  referer: string;
  concurrency: number;
  ctx: Ctx;
  onChunk: (bytes: number) => void;
  onSkipped: (n: number) => void;
}): Promise<string> {
  const { parsed, tempDir, prefix, referer, concurrency, ctx, onChunk, onSkipped } = params;
  const { segments, initSegment } = parsed;
  const partPath = (i: number) => join(tempDir, `${prefix}_seg_${String(i).padStart(6, '0')}.part`);
  const initPath = join(tempDir, `${prefix}_init.part`);
  const joinedPath = join(tempDir, `${prefix}_joined.bin`);

  // Joined by an earlier run: nothing left to fetch.
  const joinedSize = await sizeIfPresent(joinedPath);
  if (joinedSize > 0) {
    for (let i = 0; i < segments.length; i++) onChunk(Math.round(joinedSize / segments.length));
    onSkipped(segments.length);
    return joinedPath;
  }

  if (initSegment && !(await sizeIfPresent(initPath))) {
    const raw = await fetchSegmentBytes(initSegment, referer, ctx);
    await writeAtomic(initPath, await decryptSegment(raw, initSegment, referer, ctx));
  }

  // Segments finished in an earlier run are kept, counted and skipped.
  const done: boolean[] = new Array(segments.length).fill(false);
  let skipped = 0;
  for (let i = 0; i < segments.length; i++) {
    const size = await sizeIfPresent(partPath(i));
    if (size > 0) { done[i] = true; skipped++; onChunk(size); }
  }
  onSkipped(skipped);

  let nextIndex = 0;
  const worker = async () => {
    for (;;) {
      if (ctx.isCancelled()) throw new Error('cancelled');
      const i = nextIndex++;
      if (i >= segments.length) return;
      if (done[i]) continue;

      const seg = segments[i];
      const raw = await fetchSegmentBytes(seg, referer, ctx);
      const data = await decryptSegment(raw, seg, referer, ctx);
      if (ctx.isCancelled()) throw new Error('cancelled');
      await writeAtomic(partPath(i), data);
      onChunk(data.length);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (ctx.isCancelled()) throw new Error('cancelled');

  await joinInto(
    joinedPath,
    initSegment ? initPath : null,
    segments.map((_, i) => partPath(i)),
  );
  if (initSegment) { try { rmSync(initPath, { force: true }); } catch { /* best effort */ } }

  return joinedPath;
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
  const ctx: Ctx = { isCancelled, watch, abort: opts.abort };

  const { url: mediaUrl, body } = await resolveMediaPlaylist(url, referer, ctx, opts.height);
  const parsed = parseMediaPlaylist(mediaUrl, body);
  const { segments, isLive } = parsed;

  if (segments.length === 0) throw new Error('Playlist contains no segments');
  if (isLive) throw new Error('Playlist is live (no EXT-X-ENDLIST)');

  const { restarted } = prepareTemp(tempDir, JSON.stringify({ id: opts.identity ?? '', tracks: [trackFingerprint(parsed)] }));

  log.info(`[HlsParallel] ${segments.length} segments, concurrency=${concurrency}`);

  let completed = 0;
  let downloadedBytes = 0;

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

  let announced = false;
  const joinedPath = await downloadParsedPlaylist({
    parsed,
    tempDir,
    prefix: 'main',
    referer,
    concurrency,
    ctx,
    onChunk: (bytes) => {
      completed++;
      downloadedBytes += bytes;
      if (announced && (completed % 2 === 0 || completed === segments.length)) report();
    },
    onSkipped: (n) => {
      announced = true;
      if (n > 0) log.info(`[HlsParallel] resuming: ${n} of ${segments.length} segments already on disk, skipped`);
      opts.onResume?.({ skippedSegments: n, totalSegments: segments.length, restarted });
      report();
    },
  });

  log.info(`[HlsParallel] all ${segments.length} segments downloaded (${(downloadedBytes / 1048576).toFixed(0)} MB, ${watch.retries} request retries)`);
  return joinedPath;
}

/**
 * Vidora-specific parallel HLS downloader that also handles separate audio renditions
 * (selecting the requested language) so Vidora downloads don't stall in serial ffmpeg.
 *
 * Runs video and audio segments through ONE shared worker pool (interleaved) so all workers
 * stay active through 100% instead of leaving video workers idle during a slow audio tail,
 * and estimates totalBytes per-track so mixed segment sizes don't skew ETA/size.
 */
export async function downloadVidoraHlsParallel(
  opts: ParallelHlsOptions & { language?: string }
): Promise<{ videoPath: string; audioPath?: string }> {
  const { url, tempDir, referer, language, onProgress, isCancelled } = opts;
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 12, 24));

  let lastReport: () => void = () => {};
  const watch = new NetworkWatch(() => lastReport());
  const ctx: Ctx = { isCancelled, watch, abort: opts.abort };

  const { video, audio } = await resolveVidoraMediaPlaylists(url, referer, language, ctx, opts.height);
  const vParsed = parseMediaPlaylist(video.url, video.body);
  if (vParsed.segments.length === 0) throw new Error('Playlist contains no segments');
  if (vParsed.isLive) throw new Error('Playlist is live (no EXT-X-ENDLIST)');

  let aParsed: ParsedPlaylist | undefined;
  if (audio) {
    const ap = parseMediaPlaylist(audio.url, audio.body);
    if (ap.segments.length > 0 && !ap.isLive) aParsed = ap;
  }

  const { restarted } = prepareTemp(tempDir, JSON.stringify({
    id: opts.identity ?? '',
    audio: aParsed ? (audio?.name ?? '') : null,
    tracks: [trackFingerprint(vParsed), aParsed ? trackFingerprint(aParsed) : null],
  }));

  const vTotal = vParsed.segments.length;
  const aTotal = aParsed ? aParsed.segments.length : 0;
  const totalSegments = vTotal + aTotal;
  const poolSize = aParsed ? Math.min(16, Math.max(concurrency, 12)) : concurrency;
  log.info(`[HlsParallel] Vidora parallel: ${vTotal} video + ${aTotal} audio segments, concurrency=${poolSize}`);

  let vDone = 0;
  let aDone = 0;
  let vBytes = 0;
  let aBytes = 0;
  let announced = false;

  const report = () => {
    const vEst = vDone > 0 ? (vBytes / vDone) * vTotal : 0;
    const aEst = aParsed && aDone > 0 ? (aBytes / aDone) * aTotal : 0;
    const downloadedBytes = vBytes + aBytes;
    const totalBytes = Math.round(vEst + aEst);
    const completed = vDone + aDone;
    onProgress({
      percent: (completed / totalSegments) * 100,
      downloadedBytes,
      totalBytes: totalBytes > downloadedBytes ? totalBytes : downloadedBytes,
      completedSegments: completed,
      totalSegments,
      waitingForNetwork: watch.isWaiting,
    });
  };
  lastReport = report;

  const partPath = (kind: 'vid' | 'aud', i: number) =>
    join(tempDir, `${kind}_seg_${String(i).padStart(6, '0')}.part`);
  const joinedOf = (kind: 'vid' | 'aud') => join(tempDir, `${kind}_joined.bin`);

  // What an earlier run already finished. A track that was joined is complete as a whole.
  const doneV: boolean[] = new Array(vTotal).fill(false);
  const doneA: boolean[] = new Array(aTotal).fill(false);
  let skipped = 0;
  for (const [kind, total, done] of [['vid', vTotal, doneV], ['aud', aTotal, doneA]] as const) {
    if (total === 0) continue;
    const joinedSize = await sizeIfPresent(joinedOf(kind));
    for (let i = 0; i < total; i++) {
      const size = joinedSize > 0 ? Math.round(joinedSize / total) : await sizeIfPresent(partPath(kind, i));
      if (size > 0) {
        done[i] = true; skipped++;
        if (kind === 'vid') { vDone++; vBytes += size; } else { aDone++; aBytes += size; }
      }
    }
  }
  if (skipped > 0) log.info(`[HlsParallel] resuming: ${skipped} of ${totalSegments} segments already on disk, skipped`);
  opts.onResume?.({ skippedSegments: skipped, totalSegments, restarted });
  announced = true;

  if (vParsed.initSegment && !(await sizeIfPresent(join(tempDir, 'vid_init.part'))) && !(await sizeIfPresent(joinedOf('vid')))) {
    const raw = await fetchSegmentBytes(vParsed.initSegment, referer, ctx);
    await writeAtomic(join(tempDir, 'vid_init.part'), await decryptSegment(raw, vParsed.initSegment, referer, ctx));
  }
  if (aParsed?.initSegment && !(await sizeIfPresent(join(tempDir, 'aud_init.part'))) && !(await sizeIfPresent(joinedOf('aud')))) {
    const raw = await fetchSegmentBytes(aParsed.initSegment, referer, ctx);
    await writeAtomic(join(tempDir, 'aud_init.part'), await decryptSegment(raw, aParsed.initSegment, referer, ctx));
  }

  // Proportionally interleave video & audio tasks so both tracks finish together across all workers
  type Task = { kind: 'vid' | 'aud'; index: number; seg: Segment };
  const tasks: Task[] = [];
  let vi = 0;
  let ai = 0;
  while (vi < vTotal || ai < aTotal) {
    if (vi < vTotal && (!aParsed || ai >= aTotal || vi * aTotal <= ai * vTotal)) {
      if (!doneV[vi]) tasks.push({ kind: 'vid', index: vi, seg: vParsed.segments[vi] });
      vi++;
    } else if (aParsed && ai < aTotal) {
      if (!doneA[ai]) tasks.push({ kind: 'aud', index: ai, seg: aParsed.segments[ai] });
      ai++;
    }
  }

  let nextTask = 0;
  const worker = async () => {
    for (;;) {
      if (isCancelled()) throw new Error('cancelled');
      const idx = nextTask++;
      if (idx >= tasks.length) return;
      const t = tasks[idx];
      const raw = await fetchSegmentBytes(t.seg, referer, ctx);
      const data = await decryptSegment(raw, t.seg, referer, ctx);
      if (isCancelled()) throw new Error('cancelled');
      await writeAtomic(partPath(t.kind, t.index), data);
      if (t.kind === 'vid') { vDone++; vBytes += data.length; }
      else { aDone++; aBytes += data.length; }
      if (announced && ((vDone + aDone) % 2 === 0 || vDone + aDone === totalSegments)) report();
    }
  };

  report();
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  if (isCancelled()) throw new Error('cancelled');

  const joinParts = async (kind: 'vid' | 'aud', count: number, hasInit: boolean): Promise<string> => {
    const joinedPath = joinedOf(kind);
    if (await sizeIfPresent(joinedPath)) return joinedPath;       // joined in an earlier run
    const initPath = join(tempDir, `${kind}_init.part`);
    await joinInto(
      joinedPath,
      hasInit ? initPath : null,
      Array.from({ length: count }, (_, i) => partPath(kind, i)),
    );
    if (hasInit) { try { rmSync(initPath, { force: true }); } catch { /* best effort */ } }
    return joinedPath;
  };

  const [videoPath, audioPath] = await Promise.all([
    joinParts('vid', vTotal, Boolean(vParsed.initSegment)),
    aParsed ? joinParts('aud', aTotal, Boolean(aParsed.initSegment)) : Promise.resolve(undefined),
  ]);

  log.info(`[HlsParallel] Vidora downloaded ${totalSegments} segments (${((vBytes + aBytes) / 1048576).toFixed(0)} MB)`);
  return { videoPath, audioPath };
}
