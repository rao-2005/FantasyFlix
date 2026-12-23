/**
 * Parallel HLS downloader: the phone port of `electron/ipc/hlsParallel.ts` on the `desktop` branch.
 *
 * Why parallel: fetching one segment at a time means every segment pays a full time-to-first-byte
 * before any bytes move, which is why a serial download crawls on the same link where playback is
 * fine (the player keeps several segments in flight). So, as on desktop, we parse the playlist
 * ourselves and pull segments through a pool of concurrent requests.
 *
 * What differs from desktop: there is no ffmpeg on a phone, so nothing is remuxed. The segments
 * stay as files in one folder and we write a local playlist next to them (a master playlist when
 * the audio lives in its own rendition), which the offline player (VLC) plays with the right
 * duration and seeking. Encrypted segments are decrypted before they are written, so the local
 * playlist never needs a key.
 *
 * Handled, as on desktop: master playlists, relative URLs, AES-128, EXT-X-MAP (fMP4 init), byte
 * ranges, retries with backoff, 429 Retry-After, separate audio renditions picked by language, and
 * riding out a lost connection without failing the download. Phone-only extras: EXT-X-DISCONTINUITY
 * is kept, and a broken top variant falls back to the next one instead of failing.
 *
 * All file and network access goes through `HlsIo`, so this module has no React Native imports
 * and is exercised end to end in Node by `scripts/test-phone-downloads.ts`.
 */

import { aes128CbcDecrypt, ivForSequence, parseHexIv } from './aes128';
import { audioTrackLabel } from './audioTrackLabel';

// ─── I/O seam ─────────────────────────────────────────────────────────────────

/** A transport failure (no HTTP answer at all). The io layer tags these with `network: true`. */

export interface NetworkError extends Error { network: true }

export function networkError(message: string): NetworkError {
  const e = new Error(message) as NetworkError;
  e.network = true;
  return e;
}

export function isNetworkError(err: any): boolean {
  return !!err && err.network === true;
}

/**
 * An HTTP answer we did not want. `httpStatus` drives the retry policy. A plain tagged Error, not
 * a subclass: `instanceof` on Error subclasses is unreliable under Babel's class transform.
 */
export interface HttpError extends Error { httpStatus: number; retryAfter?: string | null }

export function httpError(status: number, message: string, retryAfter?: string | null): HttpError {
  const e = new Error(message) as HttpError;
  e.httpStatus = status;
  e.retryAfter = retryAfter;
  return e;
}

function isHttpError(err: any): err is HttpError {
  return !!err && typeof err.httpStatus === 'number';
}

export interface HlsIo {
  /** GET as text. Throws a `networkError` when the request never got an answer. */
  fetchText(url: string, headers: Record<string, string>): Promise<{ status: number; text: string }>;
  /** GET as bytes (encryption keys). Same error contract as fetchText. */
  fetchBytes(url: string, headers: Record<string, string>): Promise<{ status: number; bytes: Uint8Array }>;
  /**
   * Stream a response body straight to `path`, natively where possible. Resolves with the HTTP
   * status even for errors (the body may have been written; the caller removes it). Throws a
   * `networkError` on a broken or silent connection, and anything else for a local failure.
   */
  downloadFile(
    url: string,
    path: string,
    headers: Record<string, string>,
  ): Promise<{ status: number; size: number; retryAfter?: string | null }>;
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  writeText(path: string, text: string): Promise<void>;
  makeDir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Rename a file (a segment is written under a temporary name and renamed once complete). */
  move(from: string, to: string): Promise<void>;
  /** Files directly inside `path` with their sizes; empty when the folder does not exist. */
  list(path: string): Promise<{ name: string; size: number }[]>;
  /** A text file's content, or null when it is not there. */
  readText(path: string): Promise<string | null>;
  /** Optional connectivity hint; when missing, a failed request is simply retried with backoff. */
  isOnline?: () => Promise<boolean> | boolean;
}

export interface HlsProgress {
  /** 0-100, based on segments finished */
  percent: number;
  downloadedBytes: number;
  /** Estimated from the average segment size so far; exact only at the end. */
  totalBytes: number;
  completedSegments: number;
  totalSegments: number;
  /** True while requests are stalled on a lost connection; clears itself on recovery. */
  waitingForNetwork: boolean;
}

export interface HlsDownloadOptions {
  url: string;
  io: HlsIo;
  /** Headers for any URL this download touches (playlist, key, segment, possibly other hosts). */
  headersFor: (url: string) => Record<string, string>;
  /** Folder the files are written to while downloading. Must end with '/'. */
  workDir: string;
  /**
   * `file://` URI of the folder the files will live in once finished (they are moved there after
   * the download). The local playlists point at it. Must end with '/'.
   */
  finalDirUri: string;
  concurrency?: number;
  /** Preferred audio language when the stream offers several renditions, e.g. "Hindi" or "hi". */
  language?: string;
  /** Fewer segments than this is a preview/placeholder, not the title. */
  minSegments?: number;
  /** Highest video height wanted (e.g. 720). Fitting variants are tried first, taller ones only as a fallback. */
  maxHeight?: number;
  isCancelled: () => boolean;
  onProgress: (p: HlsProgress) => void;
  log?: (msg: string) => void;
  /**
   * Continue a kept part: finished segments in `workDir` are skipped when its manifest matches what
   * the stream lists now. When it does not, the part is deleted and the download starts over
   * (`onRestarted` fires), never mixing the two. A failure keeps the part.
   */
  resume?: boolean;
  /** Part of the manifest (server and chosen language), so a part is only continued by the same choice. */
  manifestTag?: string;
  onRestarted?: () => void;
}

export interface HlsDownloadResult {
  /** Name of the playlist to play, inside the final folder (always "index.m3u8"). */
  playlistName: string;
  durationSeconds: number;
  totalBytes: number;
  hasSeparateAudio: boolean;
  audioName?: string;
  height?: number;
}

// ─── URL helpers ──────────────────────────────────────────────────────────────

/**
 * RFC 3986 reference resolution.
 *
 * Do NOT use `new URL(ref, base)` here: React Native's built-in URL does not resolve references.
 * It glues the reference onto the end of the base ("…/master.m3u8" + "720/a.m3u8" becomes
 * "…/master.m3u8/720/a.m3u8") and appends a "/" to absolute URLs without a query, which turns
 * "…/seg1.ts" into "…/seg1.ts/". Both produce URLs that 404.
 */
export function resolveUrl(base: string, ref: string): string {
  ref = ref.trim();
  if (!ref) return base;
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return ref;                     // absolute
  const m = /^([a-z][a-z0-9+.-]*:)(\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?/i.exec(base);
  if (!m) return ref;
  const scheme = m[1];
  const authority = m[2] || '';
  const basePath = m[3] || '';
  const baseQuery = m[4] || '';
  if (ref.startsWith('//')) return scheme + ref;                          // scheme-relative
  if (ref.startsWith('#')) return scheme + authority + basePath + baseQuery + ref;
  if (ref.startsWith('?')) return scheme + authority + basePath + ref;

  const qIdx = ref.search(/[?#]/);
  const refPath = qIdx >= 0 ? ref.slice(0, qIdx) : ref;
  const refTail = qIdx >= 0 ? ref.slice(qIdx) : '';

  let merged: string;
  if (refPath.startsWith('/')) merged = refPath;
  else if (refPath === '') return scheme + authority + basePath + (refTail || baseQuery);
  else {
    const dir = basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/') + 1) : (authority ? '/' : '');
    merged = dir + refPath;
  }

  // Remove dot segments.
  const out: string[] = [];
  const parts = merged.split('/');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === '.') { if (i === parts.length - 1) out.push(''); continue; }
    if (p === '..') {
      if (out.length > 1) out.pop();
      if (i === parts.length - 1) out.push('');
      continue;
    }
    out.push(p);
  }
  let path = out.join('/');
  if (merged.startsWith('/') && !path.startsWith('/')) path = '/' + path;
  return scheme + authority + path + refTail;
}

/** Host of a URL, without relying on React Native's URL class. */
export function hostOf(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^:/?#]+)/i.exec(url);
  return m ? m[1].toLowerCase() : '';
}

/** Absolute, percent-encoded `file://` URI for a local path (with or without the scheme). */
export function toFileUri(path: string): string {
  const disk = path.replace(/^file:\/\//, '');
  let decoded = disk;
  try { decoded = decodeURIComponent(disk); } catch { /* already plain */ }
  return 'file://' + decoded.split('/').map((s) => encodeURIComponent(s)).join('/');
}

// ─── Playlist parsing ─────────────────────────────────────────────────────────

/** Parse the quoted/bare attribute list on an EXT-X tag. */
export function parseAttrs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = line.slice(line.indexOf(':') + 1);
  const parts = body.match(/(?:[^,"]|"[^"]*")+/g) || [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim().toUpperCase();
    let v = part.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out[k] = v;
  }
  return out;
}

interface KeyInfo { method: string; uri: string; iv?: Uint8Array }

interface Segment {
  url: string;
  duration: number;
  range?: { offset: number; length: number };
  key?: KeyInfo;
  /** Media sequence number: the implicit AES IV when the playlist gives none. */
  seq: number;
  discontinuity: boolean;
}

export interface ParsedMediaPlaylist {
  segments: Segment[];
  initSegment?: Segment;
  isLive: boolean;
  durationSeconds: number;
}

export function parseMediaPlaylist(playlistUrl: string, body: string): ParsedMediaPlaylist {
  const lines = body.split(/\r?\n/);
  const segments: Segment[] = [];
  let initSegment: Segment | undefined;
  let currentKey: KeyInfo | undefined;
  let pendingRange: { offset: number; length: number } | undefined;
  let pendingDur = 0;
  let pendingDisc = false;
  let seq = 0;
  let nextByteOffset = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE')) {
      seq = parseInt(line.split(':')[1] || '0', 10) || 0;
      continue;
    }
    if (line.startsWith('#EXTINF')) {
      const m = /^#EXTINF:\s*([\d.]+)/i.exec(line);
      pendingDur = m ? parseFloat(m[1]) : 0;
      continue;
    }
    if (line.startsWith('#EXT-X-DISCONTINUITY') && !line.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE')) {
      pendingDisc = true;
      continue;
    }
    if (line.startsWith('#EXT-X-KEY')) {
      const attrs = parseAttrs(line);
      const method = (attrs.METHOD || 'NONE').toUpperCase();
      currentKey = method === 'NONE'
        ? undefined
        : { method, uri: resolveUrl(playlistUrl, attrs.URI || ''), iv: attrs.IV ? parseHexIv(attrs.IV) : undefined };
      continue;
    }
    if (line.startsWith('#EXT-X-MAP')) {
      const attrs = parseAttrs(line);
      let range: { offset: number; length: number } | undefined;
      if (attrs.BYTERANGE) {
        const [len, off] = attrs.BYTERANGE.split('@');
        range = { length: parseInt(len, 10), offset: parseInt(off || '0', 10) };
      }
      if (!initSegment) {
        initSegment = { url: resolveUrl(playlistUrl, attrs.URI || ''), duration: 0, range, key: currentKey, seq: 0, discontinuity: false };
      }
      continue;
    }
    if (line.startsWith('#EXT-X-BYTERANGE')) {
      const [len, off] = (line.split(':')[1] || '').split('@');
      const length = parseInt(len, 10);
      const offset = off !== undefined ? parseInt(off, 10) : nextByteOffset;
      pendingRange = { offset, length };
      nextByteOffset = offset + length;
      continue;
    }
    if (line.startsWith('#')) continue;

    segments.push({
      url: resolveUrl(playlistUrl, line),
      duration: pendingDur,
      range: pendingRange,
      key: currentKey,
      seq: seq + segments.length,
      discontinuity: pendingDisc && segments.length > 0,
    });
    pendingRange = undefined;
    pendingDur = 0;
    pendingDisc = false;
  }

  let durationSeconds = 0;
  for (const s of segments) durationSeconds += s.duration;
  // No ENDLIST means the playlist is still growing; we only download complete VOD assets.
  return { segments, initSegment, isLive: !/#EXT-X-ENDLIST/i.test(body), durationSeconds };
}

// ─── Audio language matching (same rules as desktop) ─────────────────────────

const LANG_ALIASES: Record<string, string> = {
  en: 'english', eng: 'english', hi: 'hindi', hin: 'hindi', ta: 'tamil', tam: 'tamil',
  te: 'telugu', tel: 'telugu', ml: 'malayalam', mal: 'malayalam', kn: 'kannada', kan: 'kannada',
  bn: 'bengali', ben: 'bengali', mr: 'marathi', mar: 'marathi', pa: 'punjabi', pan: 'punjabi',
  ur: 'urdu', urd: 'urdu', es: 'spanish', spa: 'spanish', fr: 'french', fra: 'french', fre: 'french',
  de: 'german', deu: 'german', ger: 'german', it: 'italian', ita: 'italian', ja: 'japanese', jpn: 'japanese',
  ko: 'korean', kor: 'korean', pt: 'portuguese', por: 'portuguese', ru: 'russian', rus: 'russian',
  ar: 'arabic', ara: 'arabic', id: 'indonesian', ind: 'indonesian', zh: 'chinese', zho: 'chinese', chi: 'chinese',
  tr: 'turkish', tur: 'turkish', th: 'thai', tha: 'thai', vi: 'vietnamese', vie: 'vietnamese',
  pl: 'polish', pol: 'polish', nl: 'dutch', nld: 'dutch', dut: 'dutch', gu: 'gujarati', guj: 'gujarati',
  ms: 'malay', msa: 'malay', may: 'malay', fa: 'persian', fas: 'persian', per: 'persian', he: 'hebrew', heb: 'hebrew',
  el: 'greek', ell: 'greek', gre: 'greek', sv: 'swedish', swe: 'swedish', ro: 'romanian', ron: 'romanian', rum: 'romanian',
  hu: 'hungarian', hun: 'hungarian', cs: 'czech', ces: 'czech', cze: 'czech', uk: 'ukrainian', ukr: 'ukrainian',
  fil: 'filipino', tl: 'filipino', tgl: 'filipino', da: 'danish', dan: 'danish', fi: 'finnish', fin: 'finnish',
  no: 'norwegian', nor: 'norwegian', nb: 'norwegian', bg: 'bulgarian', bul: 'bulgarian', hr: 'croatian', hrv: 'croatian',
  sr: 'serbian', srp: 'serbian',
};

export function canonAudioLang(val?: string): string {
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
  const stereoFirst = (list: AudioRendition[]) => list.find((r) => r.channels <= 2) || list[0];
  if (preferredLanguage) {
    // The exact track picked ("Russian (SET Russia)") wins over another dub of the same language.
    const exact = renditions.filter((r) => audioTrackLabel(r.name, r.lang).toLowerCase() === preferredLanguage.toLowerCase());
    if (exact.length > 0) return stereoFirst(exact);
  }
  if (want) {
    const matches = renditions.filter((r) => canonAudioLang(r.name) === want || canonAudioLang(r.lang) === want);
    // Prefer stereo where several channel layouts exist: it plays everywhere.
    if (matches.length > 0) return stereoFirst(matches);
  }
  // Nothing asked for (or not offered): English when there is an English track, else the default.
  const english = renditions.filter((r) => canonAudioLang(r.name) === 'english' || canonAudioLang(r.lang) === 'english');
  if (english.length > 0) return english.find((r) => r.isDefault && r.channels <= 2) || stereoFirst(english);
  return renditions.find((r) => r.isDefault && r.channels <= 2) || renditions.find((r) => r.isDefault) || renditions[0];
}

interface Variant {
  bandwidth: number;
  /** AVERAGE-BANDWIDTH, when the playlist gives it: a closer guide to file size than the peak. */
  avgBandwidth?: number;
  height: number;
  codecs: string;
  resolution?: string;
  uri: string;
  audio?: string;
}

interface MasterPlaylist { variants: Variant[]; audioByGroup: Map<string, AudioRendition[]> }

export function parseMasterPlaylist(masterUrl: string, body: string): MasterPlaylist {
  const lines = body.split(/\r?\n/);
  const audioByGroup = new Map<string, AudioRendition[]>();
  for (const l of lines) {
    if (!l.startsWith('#EXT-X-MEDIA:') && !l.startsWith('#EXT-X-MEDIA ')) continue;
    const a = parseAttrs(l);
    if ((a.TYPE || '').toUpperCase() !== 'AUDIO' || !a.URI) continue;
    const gid = a['GROUP-ID'] || '';
    const list = audioByGroup.get(gid) || [];
    list.push({
      groupId: gid,
      name: a.NAME || a.LANGUAGE || 'Audio',
      lang: a.LANGUAGE || '',
      channels: parseInt(a.CHANNELS || '2', 10) || 2,
      isDefault: (a.DEFAULT || '').toUpperCase() === 'YES',
      uri: resolveUrl(masterUrl, a.URI),
    });
    audioByGroup.set(gid, list);
  }

  const variants: Variant[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const attrs = parseAttrs(lines[i]);
    const bandwidth = parseInt(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || '0', 10) || 0;
    const resMatch = (attrs.RESOLUTION || '').match(/(\d+)x(\d+)/);
    let uri = '';
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (!t) continue;
      if (t.startsWith('#')) { if (t.startsWith('#EXT-X-STREAM-INF')) break; continue; }
      uri = t;
      break;
    }
    if (!uri) continue;
    variants.push({
      bandwidth,
      avgBandwidth: parseInt(attrs['AVERAGE-BANDWIDTH'] || '0', 10) || undefined,
      height: resMatch ? parseInt(resMatch[2], 10) : 0,
      codecs: (attrs.CODECS || '').toLowerCase(),
      resolution: attrs.RESOLUTION,
      uri: resolveUrl(masterUrl, uri),
      audio: attrs.AUDIO,
    });
  }

  // Highest resolution first; at equal resolution prefer AAC (mp4a) over ec-3, which more
  // decoders handle; then the higher bitrate.
  variants.sort((a, b) => {
    if (b.height !== a.height) return b.height - a.height;
    const aAac = a.codecs.includes('mp4a') || a.audio === 'audio_aac' ? 1 : 0;
    const bAac = b.codecs.includes('mp4a') || b.audio === 'audio_aac' ? 1 : 0;
    if (bAac !== aAac) return bAac - aAac;
    return b.bandwidth - a.bandwidth;
  });
  return { variants, audioByGroup };
}

// ─── Network loss ─────────────────────────────────────────────────────────────
// Switching Wi-Fi, a lift, a tunnel or the app going to the background kills in-flight requests
// with no HTTP status. That is not the server refusing us, so it must not burn a retry attempt or
// fail the download: we wait and carry on, with the segments already on disk untouched. Only a loss
// that outlasts NETWORK_GIVE_UP_MS is fatal.
const NETWORK_GIVE_UP_MS = 15 * 60 * 1000;
const SHOW_WAITING_AFTER_MS = 6000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class NetworkWatch {
  retries = 0;
  private waiting = 0;
  private onChange: () => void;
  constructor(onChange: () => void) { this.onChange = onChange; }
  begin() { if (this.waiting++ === 0) this.onChange(); }
  end() { if (this.waiting > 0 && --this.waiting === 0) this.onChange(); }
  get isWaiting() { return this.waiting > 0; }
}

interface Ctx {
  io: HlsIo;
  headersFor: (url: string) => Record<string, string>;
  isCancelled: () => boolean;
  watch: NetworkWatch;
  keyCache: Map<string, Uint8Array>;
  log: (msg: string) => void;
}

const CANCELLED = 'cancelled';
function throwIfCancelled(ctx: Ctx) { if (ctx.isCancelled()) throw new Error(CANCELLED); }

async function checkOnline(io: HlsIo): Promise<boolean> {
  if (!io.isOnline) return true;
  try { return await io.isOnline(); } catch { return true; }
}

/**
 * Run `fn`, riding out network loss. Transport failures wait and retry without counting against
 * `fn`'s caller's attempt budget; anything else is rethrown.
 */
async function ridingOutNetworkLoss<T>(fn: () => Promise<T>, ctx: Ctx): Promise<T> {
  let firstFailureAt = 0;
  let failures = 0;
  let announced = false;
  const finish = () => { if (announced) { ctx.watch.end(); announced = false; } };

  for (;;) {
    try {
      const out = await fn();
      finish();
      return out;
    } catch (err: any) {
      if (ctx.isCancelled()) { finish(); throw new Error(CANCELLED); }
      if (!isNetworkError(err)) { finish(); throw err; }

      if (!firstFailureAt) firstFailureAt = Date.now();
      failures++;
      ctx.watch.retries++;
      const deadline = firstFailureAt + NETWORK_GIVE_UP_MS;
      const online = await checkOnline(ctx.io);

      // One slow connection among many should be retried quietly; only a real outage (offline, or
      // failing for a while) earns the "waiting for connection" state.
      if ((!online || Date.now() - firstFailureAt > SHOW_WAITING_AFTER_MS) && !announced) {
        ctx.watch.begin();
        announced = true;
      }
      if (Date.now() > deadline) { finish(); throw new Error('Network connection lost'); }
      if (!online) {
        while (!ctx.isCancelled() && !(await checkOnline(ctx.io)) && Date.now() < deadline) await sleep(1000);
        if (ctx.isCancelled()) { finish(); throw new Error(CANCELLED); }
        await sleep(1000);                     // just reconnected: let the route settle
      } else {
        await sleep(Math.min(250 * 2 ** Math.min(failures - 1, 4), 3000));
      }
    }
  }
}

async function fetchText(url: string, ctx: Ctx): Promise<string> {
  const res = await ridingOutNetworkLoss(() => ctx.io.fetchText(url, ctx.headersFor(url)), ctx);
  if (res.status < 200 || res.status >= 300) throw httpError(res.status, `Playlist request failed (${res.status})`);
  return res.text;
}

async function getKey(uri: string, ctx: Ctx): Promise<Uint8Array> {
  const cached = ctx.keyCache.get(uri);
  if (cached) return cached;
  const res = await ridingOutNetworkLoss(() => ctx.io.fetchBytes(uri, ctx.headersFor(uri)), ctx);
  if (res.status < 200 || res.status >= 300) throw httpError(res.status, `Key request failed (${res.status})`);
  if (res.bytes.length !== 16) throw new Error(`HLS key is ${res.bytes.length} bytes, expected 16`);
  ctx.keyCache.set(uri, res.bytes);
  return res.bytes;
}

/**
 * Download one segment to `path` (decrypted, exactly its byte range). Up to 5 attempts for server
 * errors, honouring Retry-After on 429; 4xx other than 408/429 will not improve and fail at once.
 */
async function fetchSegmentToFile(seg: Segment, finalPath: string, ctx: Ctx): Promise<number> {
  const MAX_ATTEMPTS = 5;
  // Written under a temporary name and renamed when complete: a half-written segment is never
  // taken for a finished one when a download is resumed.
  const path = `${finalPath}.part`;
  let lastErr: any = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    throwIfCancelled(ctx);
    try {
      const headers = { ...ctx.headersFor(seg.url) };
      if (seg.range) headers.Range = `bytes=${seg.range.offset}-${seg.range.offset + seg.range.length - 1}`;
      const res = await ridingOutNetworkLoss(() => ctx.io.downloadFile(seg.url, path, headers), ctx);
      throwIfCancelled(ctx);
      if (res.status < 200 || res.status >= 300) {
        await ctx.io.remove(path).catch(() => {});
        throw httpError(res.status, `Segment request failed (${res.status})`, res.retryAfter);
      }

      let size = res.size;
      // The server ignored the Range header and sent the whole resource: cut our slice out.
      if (seg.range && res.status === 200 && size > seg.range.length) {
        const all = await ctx.io.readBytes(path);
        const slice = all.subarray(seg.range.offset, seg.range.offset + seg.range.length);
        await ctx.io.writeBytes(path, slice);
        size = slice.length;
      }
      if (seg.key) {
        if (seg.key.method !== 'AES-128') throw new Error(`Unsupported HLS encryption: ${seg.key.method}`);
        const key = await getKey(seg.key.uri, ctx);
        const plain = aes128CbcDecrypt(await ctx.io.readBytes(path), key, seg.key.iv ?? ivForSequence(seg.seq));
        await ctx.io.writeBytes(path, plain);
        size = plain.length;
      }
      if (size <= 0) throw httpError(500, 'Segment was empty');
      await ctx.io.move(path, finalPath);
      return size;
    } catch (err: any) {
      lastErr = err;
      await ctx.io.remove(path).catch(() => {});
      if (ctx.isCancelled()) throw new Error(CANCELLED);
      if (!isHttpError(err)) throw err;                          // local failure, bad key, etc.
      const status = err.httpStatus;
      if (status < 500 && status !== 408 && status !== 429) throw err;

      let waitMs = Math.min(500 * 2 ** (attempt - 1), 8000);
      if (status === 429 && err.retryAfter) {
        const asSeconds = Number(err.retryAfter);
        if (Number.isFinite(asSeconds)) waitMs = Math.min(asSeconds * 1000, 30000);
      }
      if (attempt < MAX_ATTEMPTS) await sleep(waitMs);
    }
  }
  throw lastErr ?? new Error('Segment download failed');
}

// ─── Track download + local playlist ─────────────────────────────────────────

const KNOWN_SEG_EXT = /\.(ts|m4s|mp4|m4a|m4v|aac|mp3|ac3|ec3|cmfv|cmfa)(?:$|[?#])/i;

function segmentExt(parsed: ParsedMediaPlaylist, url: string): string {
  const m = KNOWN_SEG_EXT.exec(url.split('?')[0] + '?');
  if (m) return m[1].toLowerCase();
  return parsed.initSegment ? 'm4s' : 'ts';
}

interface TrackPlan {
  prefix: string;           // '' for video/main, 'a_' for separate audio
  playlistName: string;     // local playlist file name
  parsed: ParsedMediaPlaylist;
}

function buildLocalMediaPlaylist(track: TrackPlan, finalDirUri: string): string {
  const { parsed, prefix } = track;
  const pad = Math.max(5, String(parsed.segments.length).length);
  let targetDur = 0;
  for (const s of parsed.segments) if (s.duration > targetDur) targetDur = s.duration;
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(targetDur))}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
  ];
  if (parsed.initSegment) lines.push(`#EXT-X-MAP:URI="${finalDirUri}${prefix}init.mp4"`);
  parsed.segments.forEach((s, i) => {
    if (s.discontinuity) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXTINF:${(s.duration > 0 ? s.duration : 0).toFixed(3)},`);
    lines.push(`${finalDirUri}${prefix}seg_${String(i + 1).padStart(pad, '0')}.${segmentExt(parsed, s.url)}`);
  });
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}

const quoteAttr = (v: string) => v.replace(/"/g, "'");

/**
 * Download every segment of one or two tracks through ONE shared worker pool. Video and audio
 * tasks are interleaved in proportion, so both tracks finish together and no worker idles through
 * a slow audio tail (same scheduling as desktop's Vidora path).
 */
async function downloadTracks(
  tracks: TrackPlan[],
  opts: HlsDownloadOptions,
  ctx: Ctx,
  concurrency: number,
  report: (p: Omit<HlsProgress, 'waitingForNetwork'>) => void,
): Promise<number> {
  const { workDir } = opts;
  await opts.io.makeDir(workDir);

  // One failed segment fails the variant. The other workers see it through this context and stop
  // too, instead of finishing (or riding out a network loss for) segments nobody will use.
  let failure: any = null;
  const tctx: Ctx = { ...ctx, isCancelled: () => ctx.isCancelled() || failure !== null };

  // Finished files of an earlier run of this folder (only a resume keeps any): skipped, but counted.
  const onDisk = new Map<string, number>();
  for (const f of await opts.io.list(workDir)) if (f.size > 0 && !f.name.endsWith('.part')) onDisk.set(f.name, f.size);

  for (const t of tracks) {
    if (!t.parsed.initSegment) continue;
    const initName = `${t.prefix}init.mp4`;
    if (!onDisk.has(initName)) await fetchSegmentToFile(t.parsed.initSegment, `${workDir}${initName}`, tctx);
  }

  type Task = { track: number; index: number };
  const totals = tracks.map((t) => t.parsed.segments.length);
  const totalSegments = totals.reduce((a, b) => a + b, 0);
  const tasks: Task[] = [];
  const next = tracks.map(() => 0);
  while (tasks.length < totalSegments) {
    // Pick the track that is furthest behind, proportionally.
    let best = -1;
    let bestRatio = Infinity;
    for (let t = 0; t < tracks.length; t++) {
      if (next[t] >= totals[t]) continue;
      const ratio = next[t] / totals[t];
      if (ratio < bestRatio) { bestRatio = ratio; best = t; }
    }
    tasks.push({ track: best, index: next[best]++ });
  }

  const done = tracks.map(() => 0);
  const bytes = tracks.map(() => 0);
  let skipped = 0;
  const pads = tracks.map((t) => Math.max(5, String(t.parsed.segments.length).length));
  const nameOf = (track: number, index: number) => {
    const t = tracks[track];
    return `${t.prefix}seg_${String(index + 1).padStart(pads[track], '0')}.${segmentExt(t.parsed, t.parsed.segments[index].url)}`;
  };
  const finished = new Set<number>();
  tasks.forEach((task, i) => {
    const size = onDisk.get(nameOf(task.track, task.index));
    if (!size) return;
    finished.add(i);
    done[task.track]++;
    bytes[task.track] += size;
    skipped++;
  });
  if (skipped > 0) ctx.log(`[HlsDownload] resuming: ${skipped} of ${totalSegments} segments already on disk`);
  const emit = () => {
    let est = 0;
    let downloaded = 0;
    for (let t = 0; t < tracks.length; t++) {
      downloaded += bytes[t];
      if (done[t] > 0) est += (bytes[t] / done[t]) * totals[t];
    }
    const completed = done.reduce((a, b) => a + b, 0);
    report({
      percent: (completed / totalSegments) * 100,
      downloadedBytes: downloaded,
      totalBytes: Math.max(Math.round(est), downloaded),
      completedSegments: completed,
      totalSegments,
    });
  };

  let nextTask = 0;
  const worker = async () => {
    for (;;) {
      if (failure) return;
      throwIfCancelled(ctx);
      const idx = nextTask++;
      if (idx >= tasks.length) return;
      if (finished.has(idx)) continue;
      const { track, index } = tasks[idx];
      const t = tracks[track];
      const seg = t.parsed.segments[index];
      const name = nameOf(track, index);
      try {
        const size = await fetchSegmentToFile(seg, `${workDir}${name}`, tctx);
        done[track]++;
        bytes[track] += size;
        emit();
      } catch (err: any) {
        if (!failure && !ctx.isCancelled() && err?.message !== CANCELLED) failure = err;
        throw err;
      }
    }
  };

  emit();
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  throwIfCancelled(ctx);
  if (failure) throw failure;
  const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (rejected) throw rejected.reason;
  return bytes.reduce((a, b) => a + b, 0);
}

// ─── Resume manifest ──────────────────────────────────────────────────────────

const MANIFEST = 'manifest.json';

interface Manifest {
  v: 1;
  tag: string;
  height: number;
  audio: string;
  tracks: { prefix: string; count: number; init: boolean; durations: number[] }[];
}

function manifestOf(tag: string, height: number, audio: string, tracks: TrackPlan[]): Manifest {
  return {
    v: 1,
    tag,
    height,
    audio,
    tracks: tracks.map((t) => ({
      prefix: t.prefix,
      count: t.parsed.segments.length,
      init: !!t.parsed.initSegment,
      durations: t.parsed.segments.map((s) => Math.round(s.duration * 100) / 100),
    })),
  };
}

async function readManifest(io: HlsIo, workDir: string): Promise<Manifest | null> {
  try {
    const text = await io.readText(`${workDir}${MANIFEST}`);
    const m = text ? JSON.parse(text) : null;
    return m && m.v === 1 ? (m as Manifest) : null;
  } catch { return null; }
}

/**
 * Download an HLS stream into `workDir` and write the local playlist(s). Tries each variant of a
 * master playlist in quality order, falling back to the next one when a variant's segments fail.
 * Throws when nothing could be downloaded; the work folder is left for the caller to delete.
 */
export async function downloadHls(opts: HlsDownloadOptions): Promise<HlsDownloadResult> {
  const { io, isCancelled, onProgress } = opts;
  const log = opts.log ?? (() => {});
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 6, 16));
  const minSegments = opts.minSegments ?? 3;

  let last: Omit<HlsProgress, 'waitingForNetwork'> = {
    percent: 0, downloadedBytes: 0, totalBytes: 0, completedSegments: 0, totalSegments: 0,
  };
  const watch = new NetworkWatch(() => onProgress({ ...last, waitingForNetwork: watch.isWaiting }));
  const ctx: Ctx = { io, headersFor: opts.headersFor, isCancelled, watch, keyCache: new Map(), log };
  const report = (p: Omit<HlsProgress, 'waitingForNetwork'>) => {
    last = p;
    onProgress({ ...p, waitingForNetwork: watch.isWaiting });
  };

  const body = await fetchText(opts.url, ctx);
  if (!body.includes('#EXTM3U')) throw new Error('Not an M3U8 playlist');

  type Attempt = { label: string; videoUrl: string; videoBody?: string; variant?: Variant; audio?: AudioRendition };
  const attempts: Attempt[] = [];
  let audioByGroup = new Map<string, AudioRendition[]>();

  if (/#EXT-X-STREAM-INF/i.test(body)) {
    const master = parseMasterPlaylist(opts.url, body);
    audioByGroup = master.audioByGroup;
    if (master.variants.length === 0) throw new Error('Master playlist has no usable variant');
    // A chosen quality puts the variants that fit it first (tallest fitting first). The taller ones
    // stay behind them as a fallback, so a quality the server stopped serving still downloads.
    const cap = opts.maxHeight && opts.maxHeight > 0 ? opts.maxHeight : 0;
    const fits = (v: Variant) => !cap || !v.height || v.height <= cap;
    const ordered = [...master.variants.filter(fits), ...master.variants.filter((v) => !fits(v))];
    for (const v of ordered) {
      const group = v.audio ? audioByGroup.get(v.audio) : undefined;
      const audio = group && group.length > 0 ? pickBestAudioRendition(group, opts.language) ?? undefined : undefined;
      attempts.push({ label: `${v.height ? `${v.height}p ` : ''}${v.bandwidth}bps`, videoUrl: v.uri, variant: v, audio });
    }
  } else {
    attempts.push({ label: 'single', videoUrl: opts.url, videoBody: body });
  }

  // A resume continues the kept part's own quality and audio track and nothing else: another
  // variant would not match it (the part would be wiped), so it is never tried as a fallback.
  const kept = opts.resume ? await readManifest(io, opts.workDir) : null;
  const audioLabelOf = (a?: AudioRendition) => (a ? audioTrackLabel(a.name, a.lang) || a.name : '');
  if (kept) {
    const same = attempts.filter((a) => (a.variant?.height || 0) === kept.height && audioLabelOf(a.audio) === kept.audio);
    if (same.length > 0) attempts.splice(0, attempts.length, same[0]);
  }
  let keptStillValid = !!kept;

  const errors: string[] = [];
  for (const attempt of attempts) {
    throwIfCancelled(ctx);
    try {
      let videoUrl = attempt.videoUrl;
      let videoBody = attempt.videoBody ?? (await fetchText(videoUrl, ctx));
      // A variant that is itself a master (nested), seen on a few CDNs: follow its first entry.
      for (let depth = 0; depth < 2 && /#EXT-X-STREAM-INF/i.test(videoBody); depth++) {
        const nested = parseMasterPlaylist(videoUrl, videoBody);
        if (!nested.variants[0]) throw new Error('Nested master playlist has no variant');
        videoUrl = nested.variants[0].uri;
        videoBody = await fetchText(videoUrl, ctx);
      }
      if (!videoBody.includes('#EXTM3U')) throw new Error('Invalid media playlist');
      const video = parseMediaPlaylist(videoUrl, videoBody);
      if (video.isLive) throw new Error('Playlist is live (no EXT-X-ENDLIST)');
      if (video.segments.length < minSegments) throw new Error(`Playlist has only ${video.segments.length} segments`);

      const tracks: TrackPlan[] = [{ prefix: '', playlistName: attempt.audio ? 'video.m3u8' : 'index.m3u8', parsed: video }];
      if (attempt.audio) {
        const aBody = await fetchText(attempt.audio.uri, ctx);
        const audio = parseMediaPlaylist(attempt.audio.uri, aBody);
        if (audio.segments.length === 0 || audio.isLive) throw new Error('Audio rendition playlist is unusable');
        tracks.push({ prefix: 'a_', playlistName: 'audio.m3u8', parsed: audio });
        log(`[HlsDownload] separate audio "${attempt.audio.name}" (${attempt.audio.lang || 'default'}, ch=${attempt.audio.channels})`);
      }

      log(`[HlsDownload] ${attempt.label}: ${tracks.map((t) => t.parsed.segments.length).join(' + ')} segments, concurrency=${concurrency}`);
      // Start each variant from an empty folder so a failed one leaves nothing behind, unless this
      // is a resume and the part on disk is exactly this stream (same quality, audio, segments).
      const manifest = manifestOf(opts.manifestTag ?? '', attempt.variant?.height || 0, audioLabelOf(attempt.audio), tracks);
      const reusable = keptStillValid && !!kept && JSON.stringify(kept) === JSON.stringify(manifest);
      if (!reusable) {
        if (opts.resume && (await io.list(opts.workDir)).length > 0) {
          log('[HlsDownload] the stream changed since the part was saved: starting over');
          opts.onRestarted?.();
        }
        keptStillValid = false;
        await io.remove(opts.workDir).catch(() => {});
      }
      await io.makeDir(opts.workDir);
      if (!reusable) await io.writeText(`${opts.workDir}${MANIFEST}`, JSON.stringify(manifest));
      const poolSize = tracks.length > 1 ? Math.min(concurrency + 2, 16) : concurrency;
      const totalBytes = await downloadTracks(tracks, opts, ctx, poolSize, report);

      for (const t of tracks) await io.writeText(`${opts.workDir}${t.playlistName}`, buildLocalMediaPlaylist(t, opts.finalDirUri));
      if (attempt.audio) {
        const v = attempt.variant!;
        const a = attempt.audio;
        const master = [
          '#EXTM3U',
          '#EXT-X-VERSION:7',
          `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${quoteAttr(a.name)}"${a.lang ? `,LANGUAGE="${quoteAttr(a.lang)}"` : ''},DEFAULT=YES,AUTOSELECT=YES,CHANNELS="${a.channels}",URI="${opts.finalDirUri}audio.m3u8"`,
          `#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth || 1}${v.resolution ? `,RESOLUTION=${v.resolution}` : ''}${v.codecs ? `,CODECS="${v.codecs}"` : ''},AUDIO="aud"`,
          `${opts.finalDirUri}video.m3u8`,
          '',
        ].join('\n');
        await io.writeText(`${opts.workDir}index.m3u8`, master);
      }

      log(`[HlsDownload] done: ${(totalBytes / 1048576).toFixed(0)} MB, ${watch.retries} request retries`);
      return {
        playlistName: 'index.m3u8',
        durationSeconds: video.durationSeconds,
        totalBytes,
        hasSeparateAudio: !!attempt.audio,
        audioName: attempt.audio?.name,
        height: attempt.variant?.height || undefined,
      };
    } catch (err: any) {
      if (isCancelled() || err?.message === CANCELLED) throw new Error(CANCELLED);
      errors.push(`${attempt.label}: ${err?.message ?? err}`);
      log(`[HlsDownload] ${attempt.label} failed: ${err?.message ?? err}`);
      // A resume keeps what it has: the caller decides (a fresh link, or try again later).
      if (opts.resume) throw err;
      await io.remove(opts.workDir).catch(() => {});
      // Losing the network for good fails every variant the same way: stop here.
      if (err?.message === 'Network connection lost') throw err;
    }
  }
  throw new Error(errors.length > 1 ? `All HLS variants failed (${errors.slice(0, 3).join('; ')})` : errors[0] || 'HLS download failed');
}

/** Sum of EXTINF durations (following one master hop), for ranking candidates. Null if unknown. */
export async function estimateHlsSeconds(
  url: string,
  io: HlsIo,
  headersFor: (url: string) => Record<string, string>,
): Promise<number | null> {
  const get = async (u: string) => {
    try {
      const r = await io.fetchText(u, headersFor(u));
      return r.status >= 200 && r.status < 300 ? r.text : null;
    } catch { return null; }
  };
  const sum = (text: string) => parseMediaPlaylist('', text).durationSeconds;
  const body = await get(url);
  if (!body) return null;
  if (/#EXT-X-STREAM-INF/i.test(body)) {
    const v = parseMasterPlaylist(url, body).variants[0];
    if (!v) return null;
    const media = await get(v.uri);
    const s = media ? sum(media) : 0;
    return s > 0 ? s : null;
  }
  const s = sum(body);
  return s > 0 ? s : null;
}

// ─── Inspection (for the download picker) ─────────────────────────────────────

export interface HlsStreamInfo {
  /** Distinct video heights on offer, tallest first. Empty for a media playlist or unknown sizes. */
  heights: number[];
  /**
   * Approximate download size in bytes for each height (key 0 = the stream's only/best choice when
   * there are no heights). From the variant's bitrate × runtime, or exact byte ranges when listed.
   */
  sizes: Record<number, number>;
  /** Separate audio renditions on offer. */
  audio: { name: string; lang: string }[];
  /** Runtime in seconds, when the playlist says. */
  seconds: number | null;
}

/**
 * What a stream offers, without downloading it: the qualities and audio tracks of a master
 * playlist, and the runtime from its first variant. Throws when the URL does not answer with a
 * playlist, so a dead or refused stream shows up before the user picks it.
 */
export async function inspectHlsStream(
  url: string,
  io: Pick<HlsIo, 'fetchText'> & Partial<Pick<HlsIo, 'fetchBytes'>>,
  headersFor: (url: string) => Record<string, string>,
): Promise<HlsStreamInfo> {
  const res = await io.fetchText(url, headersFor(url));
  if (res.status < 200 || res.status >= 300) throw httpError(res.status, `HTTP ${res.status}`);
  if (!res.text.includes('#EXTM3U')) throw new Error('Not an M3U8 playlist');
  if (!/#EXT-X-STREAM-INF/i.test(res.text)) {
    const parsed = parseMediaPlaylist(url, res.text);
    const seconds = parsed.durationSeconds;
    const size = await mediaPlaylistBytes(parsed, io, headersFor);
    return { heights: [], sizes: size ? { 0: size } : {}, audio: [], seconds: seconds > 0 ? seconds : null };
  }
  const master = parseMasterPlaylist(url, res.text);
  const heights = [...new Set(master.variants.map((v) => v.height).filter((h) => h > 0))].sort((a, b) => b - a);
  const audio: { name: string; lang: string }[] = [];
  const seen = new Set<string>();
  for (const group of master.audioByGroup.values()) {
    for (const r of group) {
      // One entry per dub: two Russian dubs keep their own labels instead of collapsing into one.
      const label = audioTrackLabel(r.name, r.lang) || r.name;
      if (seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      audio.push({ name: label, lang: r.lang });
    }
  }
  let seconds: number | null = null;
  const first = master.variants[0];
  if (first) {
    try {
      const media = await io.fetchText(first.uri, headersFor(first.uri));
      const s = media.status >= 200 && media.status < 300 ? parseMediaPlaylist(first.uri, media.text).durationSeconds : 0;
      seconds = s > 0 ? s : null;
    } catch { /* runtime is a nicety */ }
  }
  // The variant a download would take for each height is the first of that height in the sorted
  // list (downloadHls tries them in this order). Its bitrate × runtime is the size estimate; the
  // variant bitrate already covers its audio.
  const sizes: Record<number, number> = {};
  if (seconds) {
    for (const v of master.variants) {
      const key = v.height || 0;
      if (sizes[key] !== undefined) continue;
      const bps = v.avgBandwidth || v.bandwidth;
      if (bps > 0) sizes[key] = Math.round((bps / 8) * seconds);
    }
    if (heights.length === 0 && sizes[0] === undefined && master.variants[0]) {
      const bps = master.variants[0].avgBandwidth || master.variants[0].bandwidth;
      if (bps > 0) sizes[0] = Math.round((bps / 8) * seconds);
    }
  }
  return { heights, sizes, audio, seconds };
}

/**
 * Size of a media playlist's download: exact when every segment lists its byte range, otherwise one
 * segment from the middle (intros and credits are smaller) scaled to the runtime. Null if unknown.
 */
async function mediaPlaylistBytes(
  parsed: ParsedMediaPlaylist,
  io: Partial<Pick<HlsIo, 'fetchBytes'>>,
  headersFor: (url: string) => Record<string, string>,
): Promise<number | null> {
  const segs = parsed.segments;
  if (segs.length === 0) return null;
  if (segs.every((x) => x.range)) return segs.reduce((a, x) => a + (x.range?.length || 0), 0);
  if (!io.fetchBytes) return null;
  const sample = segs[Math.floor(segs.length / 2)];
  try {
    const r = await io.fetchBytes(sample.url, headersFor(sample.url));
    if (r.status < 200 || r.status >= 300 || !r.bytes.length || !(sample.duration > 0)) return null;
    return Math.round((r.bytes.length / sample.duration) * parsed.durationSeconds);
  } catch {
    return null;
  }
}
