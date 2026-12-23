import { app, ipcMain, session, BrowserWindow } from 'electron';
import path from 'path';
import axios, { AxiosInstance } from 'axios';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import log from './logger';
import { extractVidukiStreamElectron } from './vidukiExtractor';
import { audioTrackLabel } from '../../src/utils/audioTrackLabel';
import { extractVidzeeStream } from './vidzeeExtractor';
import { extractVidoraStreamElectron } from './vidoraExtractor';

export interface ExtractParams {
  providerId?: string;
  tmdbId?: number | string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  embedUrl?: string;
  imdbId?: string;
  /** Groups the extractions of one parallel server race; see `stream:cancel-run`. */
  runId?: string;
  /** Never substitute VaPlayer's streams when this provider fails (implied when runId is set). */
  noFallback?: boolean;
  /** 0-based server priority (lower = more important). Orders the sniffer queue; missing = lowest. */
  priority?: number;
}

export interface ExtractedStreamResult {
  success: boolean;
  error?: string;
  providerId: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
  fileName?: string;
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
}

function getPlatformUserAgent(): string {
  if (process.platform === 'darwin') {
    return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  } else if (process.platform === 'linux') {
    return 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  }
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
}

export const CHROME_UA = getPlatformUserAgent();

const TMDB_API_KEY = '3bd196029e8addf396cb35cbe1692c7c';

const VIDROCK_KEY_HEX = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';

function decryptVidRockCiphertext(ciphertext: string): string {
  let base64 = ciphertext.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) base64 += '=';
  const buf = Buffer.from(base64, 'base64');
  if (buf.length < 28) throw new Error('Ciphertext too short');

  const iv = buf.subarray(0, 12);
  const authTag = buf.subarray(buf.length - 16);
  const encrypted = buf.subarray(12, buf.length - 16);

  const key = Buffer.from(VIDROCK_KEY_HEX, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, undefined, 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

// Dynamic map of CDN hosts and their required referers
const activeStreamHosts = new Set<string>([
  'sub.wyzie.io',
  'dl.opensubtitles.org',
  'subs5.strem.io',
  'opensubtitles-v3.strem.io',
  'subs.strem.io',
  'vaplayer.ru',
  'streamdata.vaplayer.ru',
  'nextgencloudfabric.com',
  'vidrock.net',
  'streamembed.cc',
  'cinesrc.st',
  'vidsync.xyz',
  'vidlink.pro',
  'bcdn.hakunaymatata.com',
  'cacdn.hakunaymatata.com',
  'cdn.ngcorp.dad',
  'cdn1.ngcorp.dad',
  'celestialdreamer.lol',
  'polaroidfever.live',
  'crmseraph.site',
  'lucidmechanism.site',
  'p16-sg.tiktokcdn.com',
  'tiktokcdn.com',
  'p16-ttam-va.ibyteimg.com',
  'ibyteimg.com',
  'viduki.net',
  'multilang-api.viduki.net',
  'luxki440das.com',
  'slast430did.com',
  'embed.filmu.in',
  'vidly.pro',
  'cineflix.click',
  'filmu.in',
  'img.rousav.tech',
  'img.animecurx.tech',
  'box.filmu.in',
  'wormhole.filmu.in',
  'api.movy.lol',
  'vidora.ac',
  'cdn.hls.lol',
  'stream.hls.lol',
  'shegu.hls.lol',
  'pal.hls.lol',
  'it.hls.lol',
  'totallyacdn.cc',
  'totallyacdn.fun',
  'api.obj3.top',
  'suzzy.obj1.top',
  'route.transcode.cfd',
  'prx-1566-ant-r.vmpx.online',
]);

/** Sniffed servers whose HLS master may list several audio languages. */
const MASTER_AUDIO_PROVIDERS = new Set(['filmu', 'cineflix', 'vidrift', 'vidnest', 'vidstuck', 'vidy']);

// Cookies captured from a sniffer session at the moment it captured a working stream, keyed by
// host. Attached to download requests so they authenticate like playback. See captureCookiesFor.
const hostCookies = new Map<string, string>();

/** Stash the sniffer session's cookies for a stream URL's host, before the partition is cleared. */
async function captureCookiesFor(sess: Electron.Session, streamUrl: string): Promise<void> {
  try {
    const host = new URL(streamUrl).host;
    const cookies = await sess.cookies.get({ url: `${new URL(streamUrl).protocol}//${host}` });
    if (cookies.length === 0) return;
    const header = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    if (header) hostCookies.set(host, header);
  } catch { /* best effort — no cookie just means we send none */ }
}

/** Cookie header a download request to `rawUrl` should carry, or '' if none was captured. */
export function cookieHeaderForUrl(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).host;
    // Exact host first, then a parent-domain match (CDN subdomains share the registrable domain).
    if (hostCookies.has(host)) return hostCookies.get(host)!;
    for (const [h, v] of Array.from(hostCookies.entries())) {
      if (host.endsWith(h) || h.endsWith(host)) return v;
    }
  } catch { /* fall through */ }
  return '';
}

const hostReferers = new Map<string, string>([
  ['vaplayer.ru', 'https://nextgencloudfabric.com/'],
  ['streamdata.vaplayer.ru', 'https://nextgencloudfabric.com/'],
  ['nextgencloudfabric.com', 'https://nextgencloudfabric.com/'],
  ['viduki.net', 'https://slast430did.com'],
  ['multilang-api.viduki.net', 'https://viduki.net/'],
  ['luxki440das.com', 'https://slast430did.com'],
  ['slast430did.com', 'https://slast430did.com'],
  ['embed.filmu.in', 'https://vidly.pro/'],
  ['filmu.in', 'https://vidly.pro/'],
  ['img.rousav.tech', 'https://vidly.pro/'],
  ['img.animecurx.tech', 'https://vidly.pro/'],
  ['box.filmu.in', 'https://vidly.pro/'],
  ['wormhole.filmu.in', 'https://vidly.pro/'],
  ['vidora.ac', 'https://vidora.ac/'],
  ['cdn.hls.lol', 'https://vidora.ac/'],
  ['stream.hls.lol', 'https://vidora.ac/'],
  ['shegu.hls.lol', 'https://vidora.ac/'],
  ['pal.hls.lol', 'https://vidora.ac/'],
  ['it.hls.lol', 'https://vidora.ac/'],
  ['totallyacdn.cc', 'https://vidora.ac/'],
  ['totallyacdn.fun', 'https://vidora.ac/'],
  ['api.obj3.top', 'https://vidora.ac/'],
  ['suzzy.obj1.top', 'https://vidora.ac/'],
  ['route.transcode.cfd', 'https://vidora.ac/'],
  ['prx-1566-ant-r.vmpx.online', 'https://vidora.ac/'],
  ['vidrock.net', 'https://vidrock.net/'],
  ['streamembed.cc', 'https://vidrock.net/'],
  ['doomsday.mom', 'https://vidrock.net/'],
  ['cdn.ngcorp.dad', 'https://vidrock.net/'],
  ['cdn1.ngcorp.dad', 'https://vidrock.net/'],
  ['celestialdreamer.lol', 'https://vidrock.net/'],
  ['polaroidfever.live', 'https://vidrock.net/'],
  ['crmseraph.site', 'https://vidrock.net/'],
  ['lucidmechanism.site', 'https://vidrock.net/'],
  ['p16-sg.tiktokcdn.com', 'https://vidrock.net/'],
  ['tiktokcdn.com', 'https://vidrock.net/'],
  ['p16-ttam-va.ibyteimg.com', 'https://vidrock.net/'],
  ['ibyteimg.com', 'https://vidrock.net/'],
  ['cinesrc.st', 'https://cinesrc.st/'],
  ['vidsync.xyz', 'https://vidsync.xyz/'],
  ['vidlink.pro', 'https://vidlink.pro/'],
  ['bcdn.hakunaymatata.com', 'https://vidlink.pro/'],
  ['cacdn.hakunaymatata.com', 'https://vidlink.pro/'],
]);


// ─── Run / job registry (cancellation) ───────────────────────────────────────────────
// The renderer races several servers at once and tags every extraction with a `runId`.
// When a winner is chosen it calls `stream:cancel-run`, which aborts everything still in
// flight for that run (HTTP requests, hidden sniffer windows, timers) so nothing keeps
// loading pages/ads in the background while the video plays.
interface Job {
  runId?: string;
  priority: number;          // lower = more important (Infinity when unknown)
  cancelled: boolean;
  controller: AbortController;
  onCancel: Set<() => void>;
}
const jobsByRun = new Map<string, Set<Job>>();

function createJob(runId?: string, priority?: number): Job {
  const job: Job = { runId, priority: typeof priority === 'number' && isFinite(priority) ? priority : Infinity, cancelled: false, controller: new AbortController(), onCancel: new Set() };
  if (runId) {
    let set = jobsByRun.get(runId);
    if (!set) { set = new Set(); jobsByRun.set(runId, set); }
    set.add(job);
  }
  return job;
}

function finishJob(job: Job) {
  if (!job.runId) return;
  const set = jobsByRun.get(job.runId);
  if (!set) return;
  set.delete(job);
  if (set.size === 0) jobsByRun.delete(job.runId);
}

function cancelJob(job: Job) {
  if (job.cancelled) return;
  job.cancelled = true;
  try { job.controller.abort(); } catch {}
  for (const fn of Array.from(job.onCancel)) {
    try { fn(); } catch {}
  }
  job.onCancel.clear();
}

/** Abort every in-flight extraction of a run. Idempotent; unknown ids are ignored. */
function cancelRun(runId: string): number {
  const set = jobsByRun.get(runId);
  if (!set) return 0;
  jobsByRun.delete(runId);   // work started later under the same id (on-demand failover) is unaffected
  const jobs = Array.from(set);
  for (const job of jobs) cancelJob(job);
  log.info(`[StreamExtractor] Cancelled run ${runId} (${jobs.length} in-flight extraction(s))`);
  return jobs.length;
}

/** Resolve with `onCancel()` as soon as the job is cancelled, otherwise with the promise's result. */
function raceCancel<T>(job: Job, work: Promise<T>, onCancel: () => T): Promise<T> {
  if (job.cancelled) return Promise.resolve(onCancel());
  return new Promise<T>((resolve, reject) => {
    const cancelFn = () => resolve(onCancel());
    job.onCancel.add(cancelFn);
    work.then(
      (v) => { job.onCancel.delete(cancelFn); resolve(v); },
      (e) => { job.onCancel.delete(cancelFn); reject(e); },
    );
  });
}

// Sniffer concurrency: every sniffer is a full Chromium window. Run at most MAX_SNIFFERS at once
// (the rest wait in line) and reuse a fixed pool of in-memory partitions instead of creating a new
// session per run, which was never freed.
//
// Three at once, whatever the machine: two slots meant the third and later sniffer providers only
// started 4-7s into a race, so a title that played on one of those was waited for twice over. The
// windows are rendered at 1 fps off-screen, muted and without media-session access (see
// SNIFFER_PRELOAD), so the third one costs little.
const MAX_SNIFFERS = 3;

// Sniffer pages must never take over the Mac's "Now Playing" / media keys or touch other apps' audio.
// The window is muted (setAudioMuted), and this preload, loaded ONLY into the sniffer partitions,
// also hides navigator.mediaSession behind an inert stand-in and forces every media element muted.
// The real player window is untouched and keeps its media keys.
const SNIFFER_PRELOAD_SRC = `const { webFrame } = require('electron');
webFrame.executeJavaScript(\`(function () {
  try {
    var noop = function () {};
    var fake = { metadata: null, playbackState: 'none', setActionHandler: noop, setPositionState: noop,
      setMicrophoneActive: noop, setCameraActive: noop, setCameraEffect: noop };
    Object.defineProperty(Navigator.prototype, 'mediaSession', { get: function () { return fake; }, configurable: true });
  } catch (e) {}
  try {
    var mute = function (el) { try { el.muted = true; el.volume = 0; } catch (e) {} };
    var origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { mute(this); return origPlay.apply(this, arguments); };
    ['play', 'playing', 'volumechange', 'loadedmetadata'].forEach(function (ev) {
      document.addEventListener(ev, function (e) { var t = e.target; if (t && t.tagName && /^(VIDEO|AUDIO)$/.test(t.tagName) && (!t.muted || t.volume > 0)) mute(t); }, true);
    });
  } catch (e) {}
})();\`).catch(function () {});
`;
let snifferPreloadPath: string | null = null;
function ensureSnifferPreload(): string | null {
  try {
    if (snifferPreloadPath && fs.existsSync(snifferPreloadPath)) return snifferPreloadPath;
    const file = path.join(app.getPath('userData'), 'sniffer-preload.js');
    let cur = '';
    try { cur = fs.readFileSync(file, 'utf8'); } catch {}
    if (cur !== SNIFFER_PRELOAD_SRC) fs.writeFileSync(file, SNIFFER_PRELOAD_SRC);
    snifferPreloadPath = file;
    return file;
  } catch (e: any) {
    log.warn('[StreamSniffer] could not write the sniffer preload:', e?.message);
    return null;
  }
}

const snifferSlots: boolean[] = new Array(MAX_SNIFFERS).fill(false);
interface SnifferWaiter { grant: () => boolean; priority: number; job?: Job }
const snifferWaiters: SnifferWaiter[] = [];

/**
 * Wait for a sniffer slot. Waiters are served by job priority (lower number first, stable for
 * ties, unknown priority last), so the most important server is never stuck behind slow or dead ones.
 */
function acquireSnifferSlot(job?: Job): Promise<number | null> {
  return new Promise((resolve) => {
    const tryTake = (): boolean => {
      const i = snifferSlots.indexOf(false);
      if (i < 0) return false;
      snifferSlots[i] = true;
      resolve(i);
      return true;
    };
    if (job?.cancelled) { resolve(null); return; }
    if (snifferWaiters.length === 0 && tryTake()) return;
    const waiter: SnifferWaiter = { grant: tryTake, priority: job ? job.priority : Infinity, job };
    // stable insert: before the first waiter with a strictly worse (higher number) priority
    let at = snifferWaiters.findIndex((w) => w.priority > waiter.priority);
    if (at < 0) at = snifferWaiters.length;
    snifferWaiters.splice(at, 0, waiter);
    if (job) {
      job.onCancel.add(() => {
        const k = snifferWaiters.indexOf(waiter);
        if (k >= 0) { snifferWaiters.splice(k, 1); resolve(null); }
      });
    }
  });
}

function releaseSnifferSlot(slot: number) {
  snifferSlots[slot] = false;
  while (snifferWaiters.length > 0) {
    const head = snifferWaiters[0];
    if (head.job?.cancelled) { snifferWaiters.shift(); continue; }   // never start work for a cancelled run
    if (head.grant()) snifferWaiters.shift();
    else break;
  }
}

// imdb -> tmdb, resolved once per title. Providers are addressed by TMDB id; without this a title
// opened by IMDb id reaches them as tmdb=0 and they answer with nothing.
//
// Both outcomes are cached, and concurrent callers share one in-flight lookup. A regional title
// that TMDB does not carry at all used to be looked up again by every racer of every episode (12
// servers x 2 bases x 4 s), because only a hit was ever stored. "TMDB has never heard of this
// title" is now remembered as 0 - but ONLY when TMDB actually answered and had no match. A network
// failure is left uncached, so a blip does not condemn the title for the rest of the session.
const tmdbIdByImdb = new Map<string, number>();
const tmdbIdInFlight = new Map<string, Promise<number>>();
async function getTmdbId(imdbId: string, type: 'movie' | 'tv', _http: AxiosInstance = axios): Promise<number> {
  const key = `${type}:${imdbId}`;
  const cached = tmdbIdByImdb.get(key);
  if (cached !== undefined) return cached;

  const pending = tmdbIdInFlight.get(key);
  if (pending) return await pending;

  const pick = (data: any): number => {
    const list = type === 'tv' ? data?.tv_results : data?.movie_results;
    return Number(list?.[0]?.id) || Number(data?.tv_results?.[0]?.id) || Number(data?.movie_results?.[0]?.id) || 0;
  };

  // The shared lookup deliberately uses the module-level `axios`, not the caller's job-scoped
  // instance: cancelling one racer's job must not abort a lookup the other racers are awaiting.
  const task = (async (): Promise<{ id: number; answered: boolean }> => {
    let answered = false;
    for (const base of [
      `https://tmdb-proxy.rakshakraoemail.workers.dev/3/find/${imdbId}`,
      `https://api.themoviedb.org/3/find/${imdbId}`,
    ]) {
      try {
        const res = await axios.get(`${base}?api_key=${TMDB_API_KEY}&external_source=imdb_id`, { timeout: 4000 });
        answered = true;
        const id = pick(res.data);
        if (id > 0) return { id, answered };
      } catch {}
    }
    return { id: 0, answered };
  })();

  tmdbIdInFlight.set(key, task.then(r => r.id));
  try {
    const { id, answered } = await task;
    if (id > 0 || answered) tmdbIdByImdb.set(key, id);
    if (id === 0 && answered) log.info(`[StreamExtractor] ${imdbId} has no TMDB record (cached for this session)`);
    return id;
  } finally {
    tmdbIdInFlight.delete(key);
  }
}

/**
 * Resolve IMDB ID for a TMDB ID if not already known.
 *
 * Several providers (Viduki, FilmU and their sniffer fallbacks) ask for this BEFORE they start
 * their own extraction, so in a parallel race the same title used to be looked up once per
 * provider — 200-800 ms of dead time each, repeated on every replay of the same title. Resolved
 * values (including "this title has no IMDb id", stored as '') are cached for the session and
 * concurrent callers share one in-flight request.
 *
 * The shared request deliberately uses the module-level `axios`, not the caller's job-scoped
 * instance: cancelling one racer's job must not abort a lookup other racers are awaiting. It is
 * still bounded by the per-request timeouts below.
 */
const imdbIdByTmdb = new Map<string, string>();
const imdbIdInFlight = new Map<string, Promise<string>>();
async function getImdbId(tmdbId: number | string | undefined, type: 'movie' | 'tv', _http: AxiosInstance = axios): Promise<string | undefined> {
  if (!tmdbId || Number(tmdbId) <= 0) return undefined;
  const key = `${type}:${tmdbId}`;
  const cached = imdbIdByTmdb.get(key);
  if (cached !== undefined) return cached || undefined;

  const pending = imdbIdInFlight.get(key);
  if (pending) return (await pending) || undefined;

  const task = (async (): Promise<string> => {
    for (const url of [
      `https://tmdb-proxy.rakshakraoemail.workers.dev/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`,
      `https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`,
    ]) {
      try {
        const res = await axios.get(url, { timeout: 3500 });
        if (res.data?.imdb_id) return String(res.data.imdb_id);
      } catch {}
    }
    return '';
  })();

  imdbIdInFlight.set(key, task);
  try {
    const found = await task;
    imdbIdByTmdb.set(key, found);   // '' caches "no IMDb id" so it is not re-fetched every race
    return found || undefined;
  } finally {
    imdbIdInFlight.delete(key);
  }
}

const SUBTITLE_LANGUAGE_MAP: Record<string, string> = {
  pob: 'Portuguese (BR)',
  por: 'Portuguese',
  zho: 'Chinese (Simplified)',
  zht: 'Chinese (Traditional)',
  fre: 'French',
  fra: 'French',
  ger: 'German',
  deu: 'German',
  gre: 'Greek',
  ell: 'Greek',
  cze: 'Czech',
  ces: 'Czech',
  baq: 'Basque',
  eus: 'Basque',
  per: 'Persian',
  fas: 'Persian',
  may: 'Malay',
  msa: 'Malay',
  rum: 'Romanian',
  ron: 'Romanian',
  chi: 'Chinese',
  ice: 'Icelandic',
  isl: 'Icelandic',
  arm: 'Armenian',
  hye: 'Armenian',
  geo: 'Georgian',
  kat: 'Georgian',
  dut: 'Dutch',
  nld: 'Dutch',
  slo: 'Slovak',
  slk: 'Slovak',
  alb: 'Albanian',
  sqi: 'Albanian',
  mac: 'Macedonian',
  mkd: 'Macedonian',
  bos: 'Bosnian',
  glg: 'Galician',
  tgl: 'Tagalog',
  fil: 'Filipino',
  mal: 'Malayalam',
  tam: 'Tamil',
  tel: 'Telugu',
  kan: 'Kannada',
  hin: 'Hindi',
  ben: 'Bengali',
};

let intlDisplayNames: Intl.DisplayNames | null = null;
try {
  intlDisplayNames = new Intl.DisplayNames(['en'], { type: 'language' });
} catch {}

function resolveSubtitleLanguage(code?: string): string {
  if (!code) return 'Unknown';
  const c = code.toLowerCase().trim();
  if (SUBTITLE_LANGUAGE_MAP[c]) return SUBTITLE_LANGUAGE_MAP[c];
  if (intlDisplayNames) {
    try {
      const name = intlDisplayNames.of(c);
      if (name && name.toLowerCase() !== c) return name;
    } catch {}
  }
  return code.toUpperCase();
}

/**
 * Fetch comprehensive multilingual subtitles via OpenSubtitles v3 (direct UTF-8 delivery)
 */
async function fetchSubtitlesForTitle(params: {
  tmdbId?: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  defaultSubs?: any[];
  providerId?: string;
  embedUrl?: string;
  http?: AxiosInstance;
}): Promise<Array<{ label: string; lang: string; url: string; fps?: number; release?: string }>> {
  const http: AxiosInstance = params.http || axios;
  const result: Array<{ label: string; lang: string; url: string; fps?: number; release?: string }> = [];
  const seen = new Set<string>();

  // 1. Include default_subs if already provided
  if (params.defaultSubs && Array.isArray(params.defaultSubs)) {
    for (const s of params.defaultSubs) {
      const url = s.url || s.file;
      if (!url) continue;
      const label = s.lang || s.label || 'Subtitles';
      const key = `${label}-${url}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({
          label,
          lang: s.code || s.lang || 'en',
          url,
        });
      }
    }
  }

  // 2. Resolve IMDB ID if missing
  let imdbId = params.imdbId;
  if (!imdbId && params.tmdbId) {
    imdbId = await getImdbId(params.tmdbId, params.type, http);
  }

  if (imdbId) {
    const fullImdb = imdbId.startsWith('tt') ? imdbId : `tt${imdbId}`;
    const cleanImdb = fullImdb.replace(/^tt/, '');

    // Primary: OpenSubtitles v3 via Stremio CDN (direct UTF-8, no auth/rate-limit blocks)
    try {
      const stremioType = params.type === 'tv' ? 'series' : 'movie';
      const stremioId =
        params.type === 'tv'
          ? `${fullImdb}:${params.season || 1}:${params.episode || 1}`
          : fullImdb;
      const stremioUrl = `https://opensubtitles-v3.strem.io/subtitles/${stremioType}/${stremioId}.json`;

      log.info(`[Subtitles] Fetching OpenSubtitles from Stremio CDN: ${stremioUrl}`);
      const osRes = await http.get(stremioUrl, {
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'application/json',
        },
        timeout: 6000,
      });

      const list = osRes.data?.subtitles;
      if (Array.isArray(list) && list.length > 0) {
        // OpenSubtitles tracks are made for ONE specific release. Streams here are almost always
        // WEB-DL / BluRay at 23.976 fps, and a track timed for a 25 fps DVD rip or an HDTV capture
        // (ad breaks!) drifts or jumps. The list used to be taken first-come per language, so
        // whichever release happened to be listed first won. Rank instead: closest to the stream wins.
        const rank = (it: any): number => {
          const fps = Number(it.fpsMilli) || 0;
          const rel = `${it.movieReleaseName || ''} ${it.subtitleFileName || ''} ${it.releaseFormat || ''}`.toLowerCase();
          let score = 0;
          if (fps >= 23900 && fps <= 24100) score += 0;
          else if (fps === 0) score += 2;
          else if (fps >= 24900 && fps <= 25100) score += 5;      // PAL timeline, ~4% drift
          else score += 8;                                         // 29.97 / odd rates
          if (/web[-. ]?dl|webrip|\bweb\b|amzn|nf\b|dsnp|hmax|atvp|blu-?ray|bdrip|brrip|remux/.test(rel)) score -= 3;
          else if (/hdtv|pdtv|tvrip|dsr/.test(rel)) score += 2;    // broadcast capture: ad-break cuts
          else if (/dvd|xvid|divx/.test(rel)) score += 3;
          return score * 1000 - (Number(it.g) || 0);               // download-rank breaks ties
        };
        const ordered = [...list].sort((a: any, b: any) => rank(a) - rank(b));
        for (const item of ordered) {
          if (!item.url) continue;
          const langCode = item.lang || 'en';
          const langName = resolveSubtitleLanguage(langCode);
          const fileName = item.subtitleFileName || item.movieReleaseName || '';
          const isCC = /[-._( ](HI|SDH|CC)[-._) ]/i.test(fileName) || Boolean(item.hi);
          const label = `${langName}${isCC ? ' (CC)' : ''}`;
          const key = `${label}-${langCode}`;

          if (seen.has(key)) continue;
          seen.add(key);

          result.push({
            label,
            lang: langCode,
            url: item.url,
            fps: Number(item.fpsMilli) ? Number(item.fpsMilli) / 1000 : undefined,
            release: item.movieReleaseName || item.subtitleFileName || undefined,
          });
        }
      }
    } catch (err: any) {
      log.warn('[Subtitles] OpenSubtitles Stremio CDN fetch error:', err.message);
    }

    // Secondary fallback: Legacy OpenSubtitles REST API (with Stremio proxy download link)
    if (result.length === 0) {
      try {
        const osUrl =
          params.type === 'tv'
            ? `https://rest.opensubtitles.org/search/episode-${params.episode || 1}/imdbid-${cleanImdb}/season-${params.season || 1}`
            : `https://rest.opensubtitles.org/search/imdbid-${cleanImdb}`;

        log.info(`[Subtitles] Trying legacy OpenSubtitles fallback: ${osUrl}`);
        const osRes = await http.get(osUrl, {
          headers: {
            'X-User-Agent': 'trailers.to-UA',
            Accept: 'application/json',
          },
          timeout: 5000,
        });

        if (Array.isArray(osRes.data) && osRes.data.length > 0) {
          for (const item of osRes.data) {
            const link = item.SubDownloadLink;
            if (!link) continue;
            const m = link.match(/\/vrf-([a-f0-9]+)\/(?:filead|file)\/(\d+)/i);
            if (!m) continue;

            const langName = item.LanguageName || item.SubLanguageID || 'Unknown';
            const isCC = item.SubHearingImpaired === '1' || item.SubHearingImpaired === 1;
            const label = `${langName}${isCC ? ' (CC)' : ''}`;
            const key = `${label}-${item.SubLanguageID}`;

            if (seen.has(key)) continue;
            seen.add(key);

            result.push({
              label,
              lang: item.ISO639 || item.SubLanguageID || 'en',
              url: `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${m[2]}`,
            });
          }
        }
      } catch (err: any) {
        log.warn('[Subtitles] Legacy OpenSubtitles fetch error:', err.message);
      }
    }

    log.info(`[Subtitles] Successfully extracted ${result.length} subtitle tracks`);
  }

  // Sort English first, then alphabetical by label
  result.sort((a, b) => {
    const aIsEng = a.label.startsWith('English');
    const bIsEng = b.label.startsWith('English');
    if (aIsEng && !bIsEng) return -1;
    if (!aIsEng && bIsEng) return 1;
    return a.label.localeCompare(b.label);
  });

  return result;
}

/**
 * Off-screen sniffer that intercepts video streams from any provider embed.
 * Runs in an isolated session partition with off-screen coordinates (x: -20000, y: -20000, opacity: 0)
 * so Chromium renders the page normally, allowing embed scripts to run
 * without any visible window appearing on screen.
 */
function sniffEmbedStreamInner(
  embedUrl: string,
  slot: number,
  job?: Job,
): Promise<{ streamUrls: string[]; subtitles?: any[]; title?: string } | null> {
  return new Promise((resolve) => {
    let finished = false;
    const capturedStreams: string[] = [];
    const capturedSubs: any[] = [];

    log.info(`[StreamSniffer] Launching off-screen sniffer for: ${embedUrl}`);

    // Create an isolated in-memory session partition for this sniffer run
    const partitionId = `sniffer-slot-${slot}`;   // fixed pool: cleared after every run, never grows
    const snifferSession = session.fromPartition(partitionId);
    const preloadFile = ensureSnifferPreload();
    if (preloadFile) { try { snifferSession.setPreloads([preloadFile]); } catch {} }

    const snifferWin = new BrowserWindow({
      x: -20000,
      y: -20000,
      width: 1280,
      height: 800,
      // Never `show: true`: on macOS creating a visible window activates the app and yanks the
      // user out of whatever they were doing. The window is never shown at all.
      show: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      opacity: 0,
      webPreferences: {
        session: snifferSession,
        autoplayPolicy: 'no-user-gesture-required',
        // Offscreen rendering, capped to 1fps below. The page is still 'visible' to its own JS
        // (so embeds run their extraction and fire the stream requests), but Chromium paints it
        // to a throwaway buffer at 1fps instead of compositing a full-rate video player. That
        // full-rate paint of two hidden players was what froze the main window during checks.
        offscreen: true,
      },
    });

    // 1fps is plenty: we only need the page's network activity, never its pixels.
    try { snifferWin.webContents.setFrameRate(1); } catch {}

    snifferWin.webContents.setAudioMuted(true);
    snifferWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    snifferWin.webContents.on('did-create-window', (child) => {
      try { child.destroy(); } catch {}
    });

    let onCancelRef: (() => void) | null = null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (job && onCancelRef) job.onCancel.delete(onCancelRef);
      try {
        snifferSession.webRequest.onBeforeRequest(null);
        snifferSession.webRequest.onHeadersReceived(null);
      } catch {}
      try {
        if (!snifferWin.isDestroyed()) {
          try { snifferWin.webContents.stop(); } catch {}
          snifferWin.destroy();
        }
      } catch {}
      // Leave the pooled partition clean for the next run.
      try { snifferSession.clearStorageData().catch(() => {}); } catch {}
      try { snifferSession.clearCache().catch(() => {}); } catch {}
    };

    const myWcId = snifferWin.webContents.id;
    const cineflixSeen = new Set<string>();
    let cineflixLastResort = false;
    if (embedUrl.startsWith('https://cineflix.click/')) {
      setTimeout(() => {
        if (finished || snifferWin.isDestroyed()) return;
        cineflixLastResort = true;
        snifferWin.webContents.reload();
      }, 12000);
    }
    const acceptCineflix = async (u: string) => {
      try {
        const signal = AbortSignal.timeout(15000);
        const head = { 'User-Agent': CHROME_UA, Referer: 'https://cineflix.click/' };
        const master = await readFirstBytes(u, head, 65536, signal);
        const text = master.data.toString('utf8');
        // The page also asks for the child playlists of a master; only the master is wanted.
        const variant = text.match(/#EXT-X-STREAM-INF[^\n]*\n\s*([^#\s]\S*)/)?.[1];
        log.info(`[StreamSniffer] CineFlix candidate ${new URL(cineflixSource(u) || u).host}: HTTP ${master.status}${variant ? '' : ', no variants'}`);
        if (master.status !== 200 || !variant) return;
        const media = new URL(variant, u).href;
        const key = (await readFirstBytes(media, head, 32768, signal)).data.toString('utf8')
          .match(/#EXT-X-KEY:[^\n]*URI="([^"]+)"/)?.[1];
        if (key && (await readFirstBytes(new URL(key, media).href, head, 64, signal)).status !== 200) return;
        const probe = await probeOne(u, undefined, signal);
        if (!probe.ok) log.info(`[StreamSniffer] CineFlix candidate refused: ${probe.reason}`);
        if (!probe.ok || finished) return;
        log.info('[StreamSniffer] CineFlix source accepted');
        activeStreamHosts.add('cineflix.click');
        hostReferers.set('cineflix.click', 'https://cineflix.click/');
        finished = true;
        cleanup();
        resolve({ streamUrls: [u], subtitles: capturedSubs });
      } catch (e: any) {
        log.warn('[StreamSniffer] CineFlix source rejected:', e?.message);
      }
    };

    const filter = (details: any, callback: any) => {
      const u: string = details.url;

      // The pooled partition outlives each window: a late request from the PREVIOUS page in this
      // slot must not be credited to this provider (it produced false "captures").
      if (finished || (details.webContentsId != null && details.webContentsId !== myWcId)) {
        callback({});
        return;
      }

      // VidRift's page moves on to the next episode by itself (?autonext=1); its stream must not be
      // taken for the one that was asked for.
      if (u.includes('autonext=1') && u !== embedUrl) {
        callback({ cancel: true });
        return;
      }

      // Ignore common trackers and analytics
      if (
        u.includes('google-analytics.com') ||
        u.includes('googlesyndication.com') ||
        u.includes('doubleclick.net') ||
        u.includes('clarity.ms') ||
        u.includes('popads')
      ) {
        callback({});
        return;
      }

      // Check for subtitles
      if ((u.endsWith('.vtt') || u.endsWith('.srt') || u.includes('format=vtt')) && !u.includes('wyzie.io')) {
        if (!capturedSubs.some(s => s.url === u)) {
          capturedSubs.push({ label: 'Provider Subtitle', lang: 'en', url: u });
        }
      }

      // CineFlix relays several sources and moves to the next when one fails. It starts with vixsrc,
      // which is limited to 720p and often refused, so that one is held back until the others have
      // had their turn. Whatever comes must pass the player's own checks (see acceptCineflix).
      if (u.startsWith('https://cineflix.click/sp/hls/')) {
        if (!cineflixLastResort && cineflixSource(u).includes('//vixsrc.')) {
          callback({ cancel: true });
          return;
        }
        if (!cineflixSeen.has(u)) {
          cineflixSeen.add(u);
          void acceptCineflix(u);
        }
        callback({});
        return;
      }

      // Check for actual HLS playlist streams: .m3u8 or /playlist/
      // STRICT FILTER: Exclude fragments, init segments, images, html, js, css, and demo videos
      const isM3U8 =
        (u.includes('.m3u8') || u.includes('/playlist/')) &&
        !u.endsWith('.ts') &&
        !u.endsWith('.m4s') &&
        !u.endsWith('.html') &&
        !u.endsWith('.js') &&
        !u.endsWith('.css') &&
        !u.endsWith('.jpg') &&
        !u.endsWith('.png') &&
        !u.endsWith('.jpeg') &&
        !u.includes('demo') &&
        // Audio-only and subtitle playlists of a master: not something to play on their own.
        !/\/(audio|subtitles)_[^/]*\.m3u8|\/(audio|subs)\/[^/]+\/index\.m3u8/.test(u);

      // Check for direct MP4 video streams (excluding init.mp4, demo videos, or segment mp4)
      const isDirectMp4 =
        u.includes('.mp4') &&
        !u.includes('init.mp4') &&
        !u.includes('/init-') &&
        !u.includes('demo') &&
        !u.includes('/hls/') &&
        !u.includes('/segment') &&
        !u.endsWith('.ts');

      if ((isM3U8 || isDirectMp4) && !capturedStreams.includes(u)) {
        log.info(`[StreamSniffer] Captured valid stream: ${u}`);
        capturedStreams.push(u);

        // Register host & referer on the default session so CustomVideoPlayer can load it
        try {
          const streamHost = new URL(u).host;
          activeStreamHosts.add(streamHost);
          const embedOrigin = new URL(embedUrl).origin;
          hostReferers.set(streamHost, embedOrigin);
          hostReferers.set(new URL(embedUrl).host, embedOrigin);

          // Capture the sniffer session's cookies for this host NOW, before cleanup wipes the
          // partition. Downloads run outside the browser, so without these some CDNs 403 the
          // segments even with the right Referer — playback only works because it reuses this
          // session. Fire-and-forget: a missing cookie just means we fall back to no-cookie.
          void captureCookiesFor(snifferSession, u);

          // If stream is from VidRock / streamembed CDN, register all associated origins
          if (streamHost.includes('ngcorp.dad') || streamHost.includes('celestialdreamer')) {
            activeStreamHosts.add('p16-sg.tiktokcdn.com');
            activeStreamHosts.add('tiktokcdn.com');
            activeStreamHosts.add('p16-ttam-va.ibyteimg.com');
            activeStreamHosts.add('ibyteimg.com');
            hostReferers.set('p16-sg.tiktokcdn.com', 'https://vidrock.net/');
            hostReferers.set('tiktokcdn.com', 'https://vidrock.net/');
            hostReferers.set('p16-ttam-va.ibyteimg.com', 'https://vidrock.net/');
            hostReferers.set('ibyteimg.com', 'https://vidrock.net/');
          }
        } catch {}

        if (!finished) {
          // Wait for any additional mirror/quality manifests, then resolve. Every capture arms a
          // timer and the earliest one to fire wins, so this is a window measured from the first
          // capture.
          //
          // A master playlist already lists every variant and bitrate of its stream, and the
          // player's own HLS layer picks between them — so the extra manifests that arrive after
          // one are usually just its own children, not independent mirrors. Waiting the full 1.2s
          // for them added that much to EVERY sniffer provider's time (it was ~25% of the winning
          // server's extraction in testing). Close the window earlier once a master is in hand,
          // but not so fast that a genuine second CDN arriving right behind it is lost.
          const settleMs = /master\.m3u8/i.test(u) ? 600 : 1200;
          setTimeout(() => {
            // Every capture so far failed: keep listening (the next capture arms a new timer).
            if (finished || capturedStreams.length === 0) return;
            finished = true;
            cleanup();
            resolve({
              streamUrls: capturedStreams,
              subtitles: capturedSubs,
            });
          }, settleMs);
        }
      }

      callback({});
    };

    // Attach request filter ONLY to the isolated sniffer session
    snifferSession.webRequest.onBeforeRequest(filter);

    // A stream is captured when it is REQUESTED, before anyone knows whether it works. VidFast's
    // page asks its servers one after another (403, 500, ... then one that plays); taking the first
    // request handed the player a dead link with no second mirror. Drop a capture whose own
    // response failed, so the sniffer keeps listening for the page's next server.
    snifferSession.webRequest.onHeadersReceived((details: any, callback: any) => {
      const i = capturedStreams.indexOf(details.url);
      if (!finished && i >= 0 && details.statusCode >= 400) {
        capturedStreams.splice(i, 1);
        log.info(`[StreamSniffer] Dropped capture that answered HTTP ${details.statusCode}: ${details.url.slice(0, 100)}`);
      }
      callback({});
    });

    // Spoof visibility so Turnstile and background page scripts run fully
    snifferWin.webContents.on('dom-ready', () => {
      snifferWin.webContents.executeJavaScript(`
        try {
          Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
          Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
          window.dispatchEvent(new Event('visibilitychange'));

          const cf = document.getElementById('cf-turnstile');
          if (cf) {
            cf.style.display = 'block';
            cf.style.visibility = 'visible';
            cf.style.width = '300px';
            cf.style.height = '65px';
          }
        } catch(e) {}
      `).catch(() => {});
    });

    // Load embed page without overriding user agent to prevent Turnstile mismatch error
    // FilmU's player (vidly.pro) runs only inside a frame, as on any site that embeds it.
    const framed = /^https:\/\/vidly\.pro\//.test(embedUrl);
    const pageUrl = framed
      ? 'data:text/html,' + encodeURIComponent(`<body style="margin:0"><iframe src="${embedUrl.replace(/"/g, '%22')}" allow="autoplay; fullscreen; encrypted-media" style="border:0;width:100vw;height:100vh"></iframe>`)
      : embedUrl;
    snifferWin.loadURL(pageUrl, framed ? { baseURLForDataURL: 'https://embed.invalid/' } : undefined).catch((err) => {
      log.warn(`[StreamSniffer] Load error on ${embedUrl}:`, err.message);
    });

    // Auto-click play button and check for exposed streams in page JS context
    const clickInterval = setInterval(() => {
      if (finished || snifferWin.isDestroyed()) {
        clearInterval(clickInterval);
        return;
      }
      try {
        snifferWin.webContents
          .executeJavaScript(`
          (function() {
            try {
              // Suppress blocking dialogs
              window.alert = function() {};
              window.confirm = function() { return true; };
              window.prompt = function() { return null; };

              // 1. Check if provider exposed stream URLs on window.currentStreams
              if (window.currentStreams && typeof window.currentStreams === 'object') {
                const urls = Object.entries(window.currentStreams)
                  .filter(([k, v]) => k !== 'source' && k !== 'isHls' && typeof v === 'string' && v.startsWith('http'))
                  .map(([, v]) => v);
                if (urls.length > 0) return { type: 'streams', urls };
              }

              // 2. Check if video element has active source
              const vid = document.getElementById('vid') || document.querySelector('video');
              if (vid && vid.src && vid.src.startsWith('http') && !vid.src.startsWith('blob:')) {
                return { type: 'streams', urls: [vid.src] };
              }

              // 3. Click the poster / circular play button
              const posterBtn = document.querySelector('button.rounded-full') || document.querySelector('div.fixed.cursor-pointer');
              if (posterBtn) {
                try { posterBtn.click(); } catch(e) {}
              }

              // 4. Trigger video playback and click play buttons (excluding skip/download)
              const vids = document.querySelectorAll('video');
              vids.forEach(v => { v.muted = true; v.play().catch(() => {}); });

              const btns = document.querySelectorAll('.play-btn, #play-btn, .ctrl-btn, .vjs-big-play-button, .jw-display-icon-container, [aria-label*="Play" i], button[title*="Play" i]');
              btns.forEach(b => {
                if (b.id !== 'download-btn' && b.id !== 'loading-skip-btn' && b.id !== 'skip-intro-btn' && b.id !== 'airplay-btn' && b.id !== 'cast-btn') {
                  try { b.click(); } catch(e) {}
                }
              });
            } catch(e) {}
            return null;
          })();
        `)
          .then((res: any) => {
            if (res && res.type === 'streams' && Array.isArray(res.urls) && res.urls.length > 0) {
              for (const u of res.urls) {
                if (!capturedStreams.includes(u)) {
                  log.info(`[StreamSniffer] Captured stream from DOM: ${u}`);
                  capturedStreams.push(u);
                  try {
                    const streamHost = new URL(u).host;
                    activeStreamHosts.add(streamHost);
                    const embedOrigin = new URL(embedUrl).origin;
                    hostReferers.set(streamHost, embedOrigin);
                    hostReferers.set(new URL(embedUrl).host, embedOrigin);
                  } catch {}
                }
              }

              if (!finished && capturedStreams.length > 0) {
                finished = true;
                clearInterval(clickInterval);
                cleanup();
                resolve({
                  streamUrls: capturedStreams,
                  subtitles: capturedSubs,
                });
              }
            }
          })
          .catch(() => {});
      } catch {}
    }, 500);

    // Timeout: 12 seconds max (gives Turnstile & multi-server fallbacks ample time to complete)
    const hardTimeout = setTimeout(() => {
      clearInterval(clickInterval);
      if (!finished) {
        finished = true;
        cleanup();
        if (capturedStreams.length > 0) {
          resolve({
            streamUrls: capturedStreams,
            subtitles: capturedSubs,
          });
        } else {
          resolve(null);
        }
      }
    // CineFlix works through its sources one after the other, so it needs longer than the rest.
    }, embedUrl.startsWith('https://cineflix.click/') ? 27000 : 12000);

    // Cancelled by the renderer (a winner was chosen): stop loading immediately.
    onCancelRef = () => {
      if (finished) { cleanup(); return; }
      finished = true;
      clearInterval(clickInterval);
      clearTimeout(hardTimeout);
      log.info(`[StreamSniffer] Cancelled sniffer for: ${embedUrl}`);
      cleanup();
      resolve(null);
    };
    if (job) {
      if (job.cancelled) onCancelRef();
      else job.onCancel.add(onCancelRef);
    }
  });
}

/** Queue for a sniffer slot (max MAX_SNIFFERS windows at once), then run the sniffer. */
async function sniffEmbedStream(
  embedUrl: string,
  job?: Job,
): Promise<{ streamUrls: string[]; subtitles?: any[]; title?: string } | null> {
  const slot = await acquireSnifferSlot(job);
  if (slot === null) return null;                       // cancelled while waiting for a slot
  if (job?.cancelled) { releaseSnifferSlot(slot); return null; }
  try {
    return await sniffEmbedStreamInner(embedUrl, slot, job);
  } finally {
    releaseSnifferSlot(slot);
  }
}


// ─── Request-header rules (shared by the player session and the stream probe) ────────────
function setHeader(h: Record<string, any>, name: string, value: string) {
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === lower) delete h[k];
  h[name] = value;
}
function dropHeader(h: Record<string, any>, name: string) {
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === lower) delete h[k];
}

/**
 * Headers a request to `rawUrl` must carry (Referer / Origin / User-Agent per streaming host).
 * Returns `base` unchanged when no rule applies. Used by BOTH the default-session
 * onBeforeSendHeaders hook and probeStream(), so they can never diverge.
 */
export function headersForUrl(rawUrl: string, base: Record<string, any> = {}): Record<string, any> {
  try {
    const urlObj = new URL(rawUrl);
    const host = urlObj.host;
    const pathname = urlObj.pathname;
    const withRef = (referer: string, origin: string) => {
      const h = { ...base };
      setHeader(h, 'Referer', referer);
      setHeader(h, 'Origin', origin);
      setHeader(h, 'User-Agent', CHROME_UA);
      return h;
    };

    // 1. VaPlayer and NextGenCloudFabric requests
    if (
      host.includes('vaplayer.ru') ||
      host.includes('nextgencloudfabric.com') ||
      host.includes('hiddenmountaintravelstories') ||
      pathname.includes('/pl/') ||
      pathname.includes('/content/')
    ) {
      return withRef('https://nextgencloudfabric.com/', 'https://nextgencloudfabric.com');
    }

    // 2. VidRock CDNs (TikTok CDN, ngcorp, celestialdreamer, polaroidfever, crmseraph, lucidmechanism, ibyteimg, vidrock)
    if (
      host.includes('tiktokcdn.com') ||
      host.includes('ibyteimg.com') ||
      host.includes('ngcorp.dad') ||
      host.includes('celestialdreamer') ||
      host.includes('polaroidfever') ||
      host.includes('crmseraph') ||
      host.includes('lucidmechanism') ||
      host.includes('ngcloud.app') ||
      host.includes('doomsday.mom') ||
      host.includes('streamembed.cc') ||
      host.includes('vidrock.net')
    ) {
      return withRef('https://vidrock.net/', 'https://vidrock.net');
    }

    // 2c. Viduki CDNs and multi-language API
    if (host.includes('multilang-api.viduki.net')) {
      return withRef('https://viduki.net/', 'https://viduki.net');
    }
    if (host.includes('viduki.net') || host.includes('luxki440das') || host.includes('slast430did')) {
      return withRef('https://slast430did.com', 'https://viduki.net');
    }

    // 2d. FilmU CDNs and API
    if (host.includes('filmu.in') || host.includes('vidly.pro') || host.includes('rousav.tech') || host.includes('animecurx.tech')) {
      return withRef('https://vidly.pro/', 'https://vidly.pro');   // FilmU's new address; the old one gets 404
    }

    // 2d'. VidFast CDNs: 403 without the VidFast page as Referer. Without this rule its segments
    // matched no host rule at all, so they went out with no Referer (or, for .m3u8 paths, rule 6's
    // nextgencloudfabric one) and a share of them 403'd — playback flickered as hls.js dropped and
    // recovered, and downloads baked the same gaps into the file. The phone already had the rule
    // (utils/streamHeaders.ts); desktop embeds vidfast.pro, so it is that origin here.
    if (host.includes('vidfast.') || host.includes('goldenkite.top')) {
      return withRef('https://vidfast.pro/', 'https://vidfast.pro');
    }

    // 2e. Vidora CDNs and API
    if (
      host.includes('vidora.ac') ||
      host.includes('hls.lol') ||
      host.includes('totallyacdn.') ||
      host.includes('obj3.top') ||
      host.includes('obj1.top') ||
      host.includes('transcode.cfd') ||
      host.includes('vmpx.online')
    ) {
      return withRef('https://vidora.ac/', 'https://vidora.ac');
    }

    // 2f. VidRift: playlists (darkbright*.top) 404 and fMP4 segments (x7qv92.top, named .jpeg/.png) 403
    // without the embed page as Referer.
    // Segment hosts rotate per title (x7qv92.top, ksiin89.top, ...), so match their path shape too.
    // Its direct MP4 comes from saltmeadow.link/api/orion/ and answers 403 to any other Referer.
    if (host.includes('darkbright') || host.includes('vidrift.net') || host.includes('saltmeadow.link') || /^\/hls\/[0-9a-f]{16}\/v[0-9a-f]+-[0-9a-f]+\//.test(pathname)) {
      return withRef('https://embed.vidrift.net/', 'https://embed.vidrift.net');
    }

    // 3. VidLink CDNs (hakunaymatata - MUST NOT send Referer, otherwise 429 is returned)
    if (host.includes('hakunaymatata.com')) {
      const h = { ...base };
      dropHeader(h, 'Referer');
      dropHeader(h, 'Origin');
      setHeader(h, 'User-Agent', CHROME_UA);
      return h;
    }
    if (host.includes('vidlink.pro')) {
      return withRef('https://vidlink.pro/', 'https://vidlink.pro');
    }

    // 4. CineSrc CDNs (bright67.online, cinesrc.st)
    if (host.includes('cinesrc.st') || host.includes('bright67.online')) {
      return withRef('https://cinesrc.st/', 'https://cinesrc.st');
    }

    // 6. Other registered streaming hosts
    if (
      activeStreamHosts.has(host) ||
      pathname.includes('/playlist/') ||
      pathname.includes('/hls/') ||
      pathname.endsWith('.m3u8')
    ) {
      const referer = hostReferers.get(host) || 'https://nextgencloudfabric.com/';
      return withRef(referer.endsWith('/') ? referer : `${referer}/`, new URL(referer).origin);
    }
  } catch {}
  return base;
}

// ─── Stream probe: is this extraction result actually playable? ────────────────────────────
export interface StreamProbeResult { ok: boolean; reason?: string; ms: number; url?: string; segHost?: string }

/** Read at most `maxBytes` from the start of `url`, then drop the connection. */
async function readFirstBytes(
  url: string,
  headers: Record<string, any>,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ status: number; contentType: string; data: Buffer }> {
  const res = await axios.get(url, {
    headers,
    responseType: 'stream',
    signal,
    validateStatus: () => true,
    maxRedirects: 5,
  });
  const stream: any = res.data;
  const chunks: Buffer[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    const done = () => resolve();
    stream.on('data', (c: Buffer) => {
      chunks.push(c);
      total += c.length;
      if (total >= maxBytes) { done(); try { stream.destroy(); } catch {} }
    });
    stream.on('end', done);
    stream.on('close', done);
    stream.on('error', (e: any) => { if (total > 0) done(); else reject(e); });
  });
  return {
    status: res.status,
    contentType: String(res.headers['content-type'] || ''),
    data: Buffer.concat(chunks).subarray(0, maxBytes),
  };
}

const looksLikeHtml = (buf: Buffer, contentType: string) => buf.length > 0 && buf[0] === 0x3c && /html/i.test(contentType);

/** The address a CineFlix relay link stands for (it is written, base64url, in the link itself). */
function cineflixSource(url: string): string {
  try {
    const part = new URL(url).pathname.split('/').pop()!.split('.')[0];
    return String(JSON.parse(Buffer.from(part, 'base64url').toString('utf8')).u || '');
  } catch {
    return '';
  }
}

async function probeOne(url: string, extra: Record<string, any> | undefined, signal: AbortSignal): Promise<StreamProbeResult> {
  const t0 = Date.now();
  const fail = (reason: string): StreamProbeResult => ({ ok: false, reason, ms: Date.now() - t0, url });
  const hdrs = (u: string, more?: Record<string, any>) =>
    headersForUrl(u, { 'User-Agent': CHROME_UA, Accept: '*/*', ...(extra || {}), ...(more || {}) });

  // How much of each response the probe actually needs to reach its verdict.
  //
  // This used to pull 256 KB for every hop, which is work nobody needed: classifying a response as
  // playlist / HTML / media only takes its first bytes, and finding segment #1 only takes the top of
  // a media playlist — measured against a real one, that is ~1 KB of a 950 KB file. The probe was
  // therefore downloading close to a megabyte per server, three candidates at a time, across eleven
  // servers racing at once — all of it competing for bandwidth with the stream the viewer is waiting
  // to start. Reading only what the decision needs is the whole fix; the checks are unchanged.
  const PLAYLIST_BYTES = 32768;  // generous: the first variant/segment line is in the first ~1-4 KB
  const SNIFF_BYTES = 4096;      // enough to tell media from an HTML error page

  const isDirectMedia = /\.(mp4|mkv|webm)(\?|$)/i.test(url);
  const firstCap = isDirectMedia ? SNIFF_BYTES : PLAYLIST_BYTES;
  const first = await readFirstBytes(
    url,
    // Only direct media gets a Range header: it is already proven to work there, while some
    // playlist hosts answer a ranged .m3u8 with 416. The local cap stops the transfer either way.
    hdrs(url, isDirectMedia ? { Range: `bytes=0-${SNIFF_BYTES - 1}` } : undefined),
    firstCap,
    signal,
  );
  if (first.status >= 400) return fail(`HTTP ${first.status}`);
  const text = first.data.toString('utf8').trimStart();

  if (text.startsWith('#EXTM3U')) {
    let mediaUrl = url;
    let mediaText = text;
    if (/#EXT-X-STREAM-INF/.test(text)) {
      const lines = text.split(/\r?\n/);
      const i = lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF'));
      const variant = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'));
      if (!variant) return fail('master playlist without variants');
      mediaUrl = new URL(variant.trim(), url).href;
      const v = await readFirstBytes(mediaUrl, hdrs(mediaUrl), PLAYLIST_BYTES, signal);
      if (v.status >= 400) return fail(`variant HTTP ${v.status}`);
      mediaText = v.data.toString('utf8').trimStart();
      if (!mediaText.startsWith('#EXTM3U')) return fail('variant is not a playlist');
    }
    const seg = mediaText.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'));
    if (!seg) return fail('playlist has no segments');
    const segUrl = new URL(seg.trim(), mediaUrl).href;
    const s = await readFirstBytes(segUrl, hdrs(segUrl, { Range: 'bytes=0-2047' }), 2048, signal);
    if (s.status !== 200 && s.status !== 206) return fail(`segment HTTP ${s.status}`);
    if (s.data.length === 0) return fail('empty segment');
    // Dead TikTok mirrors answer 200 with a 70-byte PNG; a real segment fills the 2 KB asked for.
    if (s.data.length < 512) return fail('placeholder segment');
    if (looksLikeHtml(s.data, s.contentType)) return fail('segment is an HTML page');
    return { ok: true, ms: Date.now() - t0, url, segHost: new URL(segUrl).host };
  }

  // Not a playlist: direct media (mp4/webm/ts proxy ...)
  if (first.status !== 200 && first.status !== 206) return fail(`HTTP ${first.status}`);
  if (first.data.length === 0) return fail('empty response');
  if (looksLikeHtml(first.data, first.contentType) || /^<(!doctype|html)/i.test(text)) return fail('response is a web page, not media');
  return { ok: true, ms: Date.now() - t0, url };
}

/**
 * Verify an extraction result is playable: the first playlist loads, a segment (or the media itself)
 * returns bytes, using the same Referer/Origin rules as the player. Any of up to 3 candidate URLs
 * passing is enough (the player has mirrors).
 */
async function probeStream(res: ExtractedStreamResult, timeoutMs = 6000): Promise<StreamProbeResult> {
  const t0 = Date.now();
  const cands: Array<{ url: string; extra?: Record<string, any> }> = [];
  const seen = new Set<string>();
  const add = (url?: string, extra?: Record<string, any>) => {
    if (!url || !/^https?:/i.test(url) || seen.has(url)) return;
    seen.add(url);
    cands.push({ url, extra });
  };
  (res?.streamUrls || []).forEach((u) => add(u));
  (res?.languages || []).forEach((l) => add(l.url, l.headers));
  if (cands.length === 0) return { ok: false, reason: 'no stream URLs', ms: 0 };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Math.max(1000, timeoutMs));
  try {
    return await new Promise<StreamProbeResult>((resolve) => {
      let pending = Math.min(cands.length, 3);
      let firstReason = '';
      let settled = false;
      cands.slice(0, 3).forEach((c) => {
        probeOne(c.url, c.extra, ctl.signal).then(
          (r) => {
            if (settled) return;
            if (r.ok) { settled = true; resolve({ ...r, ms: Date.now() - t0 }); try { ctl.abort(); } catch {} return; }
            if (!firstReason) firstReason = r.reason || 'probe failed';
            if (--pending === 0) { settled = true; resolve({ ok: false, reason: firstReason, ms: Date.now() - t0 }); }
          },
          (e: any) => {
            if (settled) return;
            if (!firstReason) firstReason = ctl.signal.aborted ? 'timeout' : (e?.code || e?.message || 'network error');
            if (--pending === 0) { settled = true; resolve({ ok: false, reason: firstReason, ms: Date.now() - t0 }); }
          },
        );
      });
    });
  } finally {
    clearTimeout(timer);
  }
}

// ─── Measured stream quality ───────────────────────────────────────────────────────────────
export interface StreamQuality {
  /** Bitrate the server ACTUALLY delivers, bits/sec, averaged over sampled segments. */
  bitrate: number;
  width: number;
  height: number;
  /** bitrate / (width * height * fps) — how much data backs each pixel. */
  bpp: number;
  /** False when the declared resolution is not backed by enough bitrate to be real. */
  plausible: boolean;
  /** Runtime in seconds, summed from the playlist window that was read. 0 when unknown. */
  seconds: number;
  /** True when the playlist was longer than the window read, so `seconds` is a lower bound. */
  truncated: boolean;
  /**
   * Approximate bytes a download of this stream would take: the MEASURED bitrate times the
   * runtime. The phone has shown this for a while; desktop asked people to download blind.
   * 0 when the runtime could not be read.
   */
  estimatedBytes: number;
}

/**
 * How good a stream really is, measured instead of believed.
 *
 * A manifest's RESOLUTION and BANDWIDTH are strings the server writes about itself, and they lie:
 * one measured here declared 4.48 Mbps at 1920x816 while delivering 2.33 Mbps — 1.9x overstated.
 * So nothing declared is trusted. Segment SIZES are facts, and a server hands them over in the
 * Content-Range/Content-Length header without sending the body, so the real delivered bitrate
 * (bytes / EXTINF seconds) costs three one-byte requests and no download at all.
 *
 * Bits-per-pixel then says whether the claimed resolution is backed by real data: a true 1080p
 * H.264 encode sits around 0.07-0.15 bpp, so a "1080p" arriving at 0.02 is upscaled or overstated.
 * This deliberately stops there. Proving the picture is not an upscale of a smaller master would
 * mean decoding frames, which is far more work than the decision is worth.
 */
async function measureStreamQuality(
  url: string,
  extra: Record<string, any> | undefined,
  signal: AbortSignal,
  maxHeight?: number,
): Promise<StreamQuality | null> {
  const hdrs = (u: string, more?: Record<string, any>) =>
    headersForUrl(u, { 'User-Agent': CHROME_UA, Accept: '*/*', ...(extra || {}), ...(more || {}) });

  /** Byte size of a resource without downloading it. */
  const sizeOf = async (u: string): Promise<number | null> => {
    try {
      const r = await axios.get(u, {
        headers: hdrs(u, { Range: 'bytes=0-0' }),
        responseType: 'stream',
        signal,
        validateStatus: () => true,
        maxRedirects: 5,
      });
      try { (r.data as any)?.destroy?.(); } catch {}
      if (r.status >= 400) return null;
      const cr = String(r.headers['content-range'] || '');
      const m = /\/(\d+)\s*$/.exec(cr);
      if (m) return Number(m[1]);
      // Server ignored Range and answered 200: its content-length is the whole segment.
      if (r.status === 200 && r.headers['content-length']) return Number(r.headers['content-length']);
      return null;
    } catch { return null; }
  };

  try {
    // A wider window than the probe uses: sampling across the title needs more of the playlist.
    const QUALITY_PLAYLIST_BYTES = 131072;
    const first = await readFirstBytes(url, hdrs(url), QUALITY_PLAYLIST_BYTES, signal);
    if (first.status >= 400) return null;
    let text = first.data.toString('utf8').trimStart();
    if (!text.startsWith('#EXTM3U')) return null;

    let width = 0, height = 0, fps = 24, mediaUrl = url;
    let audioUrl = '';   // separate audio playlist of the chosen rendition, when the master has one
    if (/#EXT-X-STREAM-INF/.test(text)) {
      // Highest declared rendition: the one the player would climb to. When a height was chosen
      // (the download picker), measure that rendition instead.
      const lines = text.split(/\r?\n/);
      let best = -1;
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const uri = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'));
        if (!uri) continue;
        const res = /RESOLUTION=(\d+)x(\d+)/.exec(lines[i]);
        if (maxHeight && res && Number(res[2]) !== maxHeight) continue;
        const px = res ? Number(res[1]) * Number(res[2]) : 0;
        if (px >= best) {
          best = px;
          if (res) { width = Number(res[1]); height = Number(res[2]); }
          const f = /FRAME-RATE=([\d.]+)/.exec(lines[i]);
          if (f) fps = Number(f[1]) || 24;
          mediaUrl = new URL(uri.trim(), url).href;
          const grp = /AUDIO="([^"]+)"/.exec(lines[i])?.[1];
          audioUrl = '';
          if (grp) {
            const media = lines.filter((l) => /^#EXT-X-MEDIA:/.test(l) && /TYPE=AUDIO/.test(l) && l.includes(`GROUP-ID="${grp}"`) && /URI="/.test(l));
            const pick = media.find((l) => /DEFAULT=YES/.test(l)) || media[0];
            const au = pick && /URI="([^"]+)"/.exec(pick)?.[1];
            if (au) audioUrl = new URL(au, url).href;
          }
        }
      }
      const v = await readFirstBytes(mediaUrl, hdrs(mediaUrl), QUALITY_PLAYLIST_BYTES, signal);
      if (v.status >= 400) return null;
      text = v.data.toString('utf8').trimStart();
    }

    // Segments we can see in the window we read, with their durations.
    const lines = text.split(/\r?\n/);
    const segs: Array<{ d: number; u: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      const d = /^#EXTINF:([\d.]+)/.exec(lines[i]);
      const next = lines[i + 1];
      if (d && next && next.trim() && !next.startsWith('#')) {
        try { segs.push({ d: Number(d[1]), u: new URL(next.trim(), mediaUrl).href }); } catch {}
      }
    }
    if (segs.length === 0) return null;

    // Spread the samples: the opening segments are often an atypically cheap title card.
    const picks = [0.15, 0.5, 0.8]
      .map((f) => segs[Math.min(segs.length - 1, Math.floor(segs.length * f))])
      .filter(Boolean);
    let bytes = 0, secs = 0;
    for (const s of picks) {
      const n = await sizeOf(s.u);
      if (n == null) continue;
      bytes += n; secs += s.d;
    }
    if (bytes <= 0 || secs <= 0) return null;

    const bitrate = (bytes * 8) / secs;
    const bpp = width && height ? bitrate / (width * height * fps) : 0;

    // Runtime: every segment duration in the window that was read. A 128 KB window holds a couple
    // of thousand segment lines, which covers a feature film; when the playlist ran past it the
    // total is flagged as a lower bound rather than quietly under-reporting.
    const seconds = segs.reduce((a, x) => a + (x.d || 0), 0);
    const truncated = text.length >= QUALITY_PLAYLIST_BYTES - 2048 && !/#EXT-X-ENDLIST/.test(text);
    let estimatedBytes = seconds > 0 ? Math.round((bitrate / 8) * seconds) : 0;
    // The audio rendition is a second download: count it, measured the same way (three segment sizes).
    if (audioUrl && seconds > 0) {
      try {
        const a = await readFirstBytes(audioUrl, hdrs(audioUrl), QUALITY_PLAYLIST_BYTES, signal);
        if (a.status < 400) {
          const al = a.data.toString('utf8').split(/\r?\n/);
          const asegs: Array<{ d: number; u: string }> = [];
          for (let i = 0; i < al.length; i++) {
            const d = /^#EXTINF:([\d.]+)/.exec(al[i]);
            const nx = al[i + 1];
            if (d && nx && nx.trim() && !nx.startsWith('#')) { try { asegs.push({ d: Number(d[1]), u: new URL(nx.trim(), audioUrl).href }); } catch {} }
          }
          let ab = 0, as = 0;
          for (const f of [0.15, 0.5, 0.8]) {
            const sg = asegs[Math.min(asegs.length - 1, Math.floor(asegs.length * f))];
            if (!sg) continue;
            const n = await sizeOf(sg.u);
            if (n != null) { ab += n; as += sg.d; }
          }
          if (ab > 0 && as > 0) estimatedBytes += Math.round((ab / as) * seconds);
        }
      } catch { /* audio unmeasurable: the video figure stands */ }
    }

    // 0.04 bpp is the floor where an H.264 encode still looks like its claimed resolution.
    return {
      bitrate, width, height, bpp,
      plausible: bpp === 0 ? true : bpp >= 0.04,
      seconds, truncated, estimatedBytes,
    };
  } catch { return null; }
}

/**
 * An HLS master plus the playlists it lists (video variants, audio, subtitles) are often captured
 * together. A listed child played on its own is picture without sound, so only the master is kept.
 * Returns the list unchanged when no master is among the URLs or it cannot be read.
 */
async function dropChildPlaylists(urls: string[]): Promise<string[]> {
  const master = urls.find(u => /\.m3u8|\/playlist\//i.test(u));
  if (!master || urls.length < 2) return urls;
  try {
    const r = await axios.get(master, { headers: headersForUrl(master, { 'User-Agent': CHROME_UA }), timeout: 6000, responseType: 'text', validateStatus: () => true });
    const txt = String(r.data || '');
    if (!txt.includes('#EXT-X-STREAM-INF')) return urls;
    const children = new Set<string>();
    for (const line of txt.split(/\r?\n/)) {
      const uri = line.startsWith('#') ? line.match(/URI="([^"]+)"/)?.[1] : line.trim();
      if (!uri) continue;
      try { children.add(new URL(uri, master).pathname); } catch {}
    }
    const kept = urls.filter(u => { try { return u === master || !children.has(new URL(u).pathname); } catch { return true; } });
    return kept.length ? kept : urls;
  } catch { return urls; }
}

export function setupStreamExtractorIPC() {
  log.info('[StreamExtractor] Initializing Universal Stream Extractor IPC...');

  // Ensure requests to streamdata, nextgencloudfabric, and streaming CDNs carry proper Referer & Origin.
  // The rules live in headersForUrl() so the stream probe sends EXACTLY what the player will send.
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    try {
      callback({ requestHeaders: headersForUrl(details.url, details.requestHeaders) as any });
    } catch {
      callback({ requestHeaders: details.requestHeaders });
    }
  });

  // Ensure clean CORS headers and mime type on media responses
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    try {
      const urlObj = new URL(details.url);
      const host = urlObj.host;
      const pathname = urlObj.pathname;

      const isMedia =
        host.includes('nextgencloudfabric.com') ||
        host.includes('hiddenmountaintravelstories') ||
        host.includes('tiktokcdn.com') ||
        host.includes('ibyteimg.com') ||
        host.includes('ngcorp.dad') ||
        host.includes('celestialdreamer') ||
        host.includes('polaroidfever') ||
        host.includes('crmseraph') ||
        host.includes('lucidmechanism') ||
      host.includes('ngcloud.app') ||
      host.includes('doomsday.mom') ||
        host.includes('bright67.online') ||
        host.includes('hakunaymatata.com') ||
        host.includes('strem.io') ||
        host.includes('hls.lol') ||
        host.includes('totallyacdn.cc') ||
        host.includes('obj3.top') ||
        host.includes('obj1.top') ||
        host.includes('transcode.cfd') ||
        host.includes('vmpx.online') ||
        activeStreamHosts.has(host) ||
        pathname.includes('/pl/') ||
        pathname.includes('/content/') ||
        pathname.includes('/playlist/') ||
        pathname.includes('/hls/') ||
        pathname.endsWith('.m3u8') ||
        pathname.endsWith('.ts') ||
        pathname.endsWith('.m4s');

      if (isMedia) {
        const headers = { ...details.responseHeaders };

        // Strip existing CORS headers to avoid duplicate header errors
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (
            lower === 'access-control-allow-origin' ||
            lower === 'access-control-allow-methods' ||
            lower === 'access-control-allow-headers' ||
            lower === 'access-control-allow-credentials' ||
            lower === 'x-frame-options' ||
            lower === 'content-security-policy' ||
            lower === 'content-disposition'
          ) {
            delete headers[key];
          }
        }

        headers['access-control-allow-origin'] = ['*'];
        headers['access-control-allow-methods'] = ['GET, POST, OPTIONS, HEAD'];
        headers['access-control-allow-headers'] = ['*'];
        headers['access-control-expose-headers'] = ['Content-Range, Accept-Ranges, Content-Length'];

        // Fix obfuscated segments (.html, .js, or image extensions disguised as video segments)
        const existingCt = Object.entries(headers)
          .find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || '';
        const isDisguisedVidoraSeg =
          (host.includes('totallyacdn.cc') ||
            host.includes('transcode.cfd') ||
            host.includes('obj3.top') ||
            host.includes('obj1.top')) &&
          /^(text\/html|text\/javascript|application\/javascript)/i.test(existingCt);

        if (
          isDisguisedVidoraSeg ||
          host.includes('tiktokcdn.com') ||
          host.includes('ibyteimg.com') ||
          (pathname.includes('/content/') && pathname.endsWith('.html')) ||
          (pathname.includes('/hls/') && (pathname.endsWith('.jpg') || pathname.endsWith('.png') || pathname.endsWith('.jpeg'))) ||
          (pathname.includes('/obj/tos-'))
        ) {
          for (const key of Object.keys(headers)) {
            const lower = key.toLowerCase();
            if (lower === 'content-type' || lower === 'x-content-type-options') {
              delete headers[key];
            }
          }
          headers['content-type'] = ['video/mp2t'];
        }

        callback({ responseHeaders: headers });
        return;
      }
    } catch {}
    callback({ responseHeaders: details.responseHeaders });
  });

  const extractWithJob = async (params: ExtractParams, job: Job): Promise<ExtractedStreamResult> => {
    const { providerId = 'vidfast', type, season = 1, episode = 1, embedUrl, imdbId } = params;
    let tmdbIdResolved = params.tmdbId;
    // Every HTTP call of this extraction is abortable via the job (stream:cancel-run).
    const http = axios.create({ signal: job.controller.signal });
    // A raced server must not "succeed" with VaPlayer's streams after failing: that made dead servers
    // look like working ones (and VaPlayer win every race). Manual single-server picks keep the fallback.
    const allowFallback = !params.runId && params.noFallback !== true;
    // Safety net for callers that still send 0/none: resolve it from the IMDb id (cached).
    if ((!tmdbIdResolved || Number(tmdbIdResolved) <= 0) && imdbId) {
      const found = await getTmdbId(imdbId, type, http);
      if (found > 0) {
        tmdbIdResolved = found;
        log.info(`[StreamExtractor] Resolved ${imdbId} -> TMDB ${found}`);
      }
    }
    const tmdbId = tmdbIdResolved;
    log.info(`[StreamExtractor] Extracting stream for ${providerId} (${type} tmdbId=${tmdbId} imdbId=${imdbId || 'none'} s=${season} e=${episode})`);

    // Strategy A: If VaPlayer, use direct pure REST API (matches mobile fast extraction)
    if (providerId === 'vaplayer') {
      try {
        const idQuery = tmdbId && !isNaN(Number(tmdbId)) && Number(tmdbId) > 0
          ? `tmdb=${tmdbId}`
          : `imdb=${imdbId}`;
        const apiUrl = `https://streamdata.vaplayer.ru/api.php?${idQuery}&type=${type}${
          type === 'tv' ? `&season=${season}&episode=${episode}` : ''
        }`;

        const res = await http.get(apiUrl, {
          headers: {
            Referer: 'https://nextgencloudfabric.com/',
            Origin: 'https://nextgencloudfabric.com',
            'User-Agent': CHROME_UA,
            Accept: 'application/json, text/plain, */*',
          },
          timeout: 8500,
        });

        const streamUrls = res.data?.data?.stream_urls;
        if (Array.isArray(streamUrls) && streamUrls.length > 0) {
          log.info(`[StreamExtractor] VaPlayer direct API returned ${streamUrls.length} streams in one shot`);

          for (const u of streamUrls) {
            try {
              const h = new URL(u).host;
              activeStreamHosts.add(h);
              hostReferers.set(h, 'https://nextgencloudfabric.com/');
            } catch {}
          }

          const resolvedImdb = res.data?.data?.imdb_id || imdbId;
          const defaultSubs = res.data?.data?.default_subs || [];

          // Bounded fast subtitle fetch (max 2.5s) so subtitle network latency never stalls video start
          let extractedSubs: Array<{ label: string; lang: string; url: string }> = [];
          try {
            const subPromise = fetchSubtitlesForTitle({
              http,
              tmdbId,
              imdbId: resolvedImdb,
              type,
              season,
              episode,
              defaultSubs,
            });
            const timeoutPromise = new Promise<Array<{ label: string; lang: string; url: string }>>((resolve) =>
              setTimeout(() => {
                const fallbackList = defaultSubs.map((s: any) => ({
                  label: s.lang || s.label || 'Subtitles',
                  lang: s.code || s.lang || 'en',
                  url: s.url || s.file || '',
                })).filter((s: any) => Boolean(s.url));
                resolve(fallbackList);
              }, 2500)
            );
            extractedSubs = await Promise.race([subPromise, timeoutPromise]);
          } catch {
            extractedSubs = defaultSubs.map((s: any) => ({
              label: s.lang || s.label || 'Subtitles',
              lang: s.code || s.lang || 'en',
              url: s.url || s.file || '',
            })).filter((s: any) => Boolean(s.url));
          }

          return {
            success: true,
            providerId: 'vaplayer',
            title: res.data.data.title,
            streamUrls,
            thumbnailsUrl: res.data.data.thumbnails_url,
            subtitles: extractedSubs,
            fileName: res.data.data.file_name,
          };
        }

        // The API answered but carried no `stream_urls`. Since some point after Nov 12 it returns
        // only `cast_urls`: links that Cloudflare blocks outside the VaPlayer page, and whose real
        // playlist needs a one-time `?token=` the page adds itself. Neither can be reproduced here,
        // and loading the embed page in a hidden window does not help either (the token link
        // 403s when replayed). So fail fast and say why, instead of spending 15 s on a sniffer
        // that cannot succeed. VaPlayer is also the automatic fallback for other servers, so a
        // slow failure here would be paid on every one of those fallbacks.
        log.warn(`[StreamExtractor] VaPlayer API returned no stream_urls (response keys: ${Object.keys(res.data?.data || {}).join(',') || 'none'}); the server no longer hands out playable links`);
        return {
          success: false,
          providerId: 'vaplayer',
          error: 'VaPlayer no longer returns playable stream links.',
        };
      } catch (err: any) {
        log.warn('[StreamExtractor] VaPlayer direct API error:', err.message);
        return {
          success: false,
          providerId: 'vaplayer',
          error: err.message || 'Failed to connect to VaPlayer stream API.',
        };
      }
    }

    // Strategy A2: Viduki Multi-Language Extraction
    if (providerId === 'viduki') {
      try {
        log.info(`[StreamExtractor] Extracting Viduki (Multi-Language) for tmdbId=${tmdbId} type=${type} s=${season} e=${episode}`);
        let resolvedImdb = imdbId;
        if (!resolvedImdb) {
          try {
            resolvedImdb = await getImdbId(tmdbId, type, http);
          } catch {}
        }
        const res = await extractVidukiStreamElectron({
          tmdbId: tmdbId ?? '',
          imdbId: resolvedImdb,
          type,
          season,
          episode,
        });

        if (res.success && res.streamUrls && res.streamUrls.length > 0) {
          log.info(`[StreamExtractor] Viduki direct extraction returned ${res.languages?.length || res.streamUrls.length} languages/streams`);

          for (const u of res.streamUrls) {
            try {
              const h = new URL(u).host;
              activeStreamHosts.add(h);
              hostReferers.set(h, 'https://slast430did.com');
            } catch {}
          }

          if (res.languages) {
            for (const item of res.languages) {
              if (item.url) {
                try {
                  const h = new URL(item.url).host;
                  activeStreamHosts.add(h);
                  const ref = item.headers?.Referer || item.headers?.referer || 'https://slast430did.com';
                  hostReferers.set(h, ref);
                } catch {}
              }
            }
          }

          let extractedSubs: Array<{ label: string; lang: string; url: string }> = [];
          try {
            extractedSubs = await fetchSubtitlesForTitle({
              http,
              tmdbId,
              imdbId,
              type,
              season,
              episode,
            });
          } catch {}

          return {
            success: true,
            providerId: 'viduki',
            title: res.title,
            streamUrls: res.streamUrls,
            languages: res.languages,
            selectedLanguage: res.selectedLanguage,
            subtitles: extractedSubs,
          };
        }

        log.warn(`[StreamExtractor] Viduki direct extraction returned no streams, falling through to sniffer`);
      } catch (err: any) {
        log.warn('[StreamExtractor] Viduki direct API error:', err.message);
      }
    }

    // Strategy A3b: VidZee. Its API gives one full HLS stream per language.
    if (providerId === 'vidzee' && tmdbId) {
      try {
        const [res, extraSubs] = await Promise.all([
          extractVidzeeStream({
            tmdbId, type, season, episode,
            fetchImpl: (input: any, init?: any) => fetch(input, {
              ...init,
              signal: init?.signal ? AbortSignal.any([init.signal, job.controller.signal]) : job.controller.signal,
            }),
            log: (m) => log.info(m),
          }),
          fetchSubtitlesForTitle({ http, tmdbId, imdbId, type, season, episode }).catch(() => []),
        ]);
        if (res.success && res.languages?.length) {
          for (const item of res.languages) {
            try {
              const h = new URL(item.url).host;
              activeStreamHosts.add(h);
              hostReferers.set(h, item.headers?.Referer || 'https://player.vidzee.wtf/');
            } catch {}
          }
          // The selected language leads: callers that ignore languages play streamUrls[0].
          const languages = [...res.languages].sort((x, y) =>
            Number(y.language === res.selectedLanguage) - Number(x.language === res.selectedLanguage));
          return {
            success: true,
            providerId,
            title: res.title,
            streamUrls: languages.map((l) => l.url),
            languages,
            selectedLanguage: res.selectedLanguage,
            subtitles: [...extraSubs, ...(res.subtitles || [])],
          };
        }
        log.warn(`[StreamExtractor] VidZee: ${res.error || 'no stream'}`);
        return { success: false, providerId, streamUrls: [], error: res.error || 'No working VidZee stream found' } as any;
      } catch (err: any) {
        log.warn('[StreamExtractor] VidZee API error:', err.message);
      }
    }

    // Strategy A4: Vidora Multi-Language Extraction
    if (providerId === 'vidora' || providerId === 'atlantic') {   // atlantic.st is a Vidora front-end (same hls.lol backends)
      try {
        log.info(`[StreamExtractor] Extracting Vidora (Multi-Language) for tmdbId=${tmdbId} type=${type} s=${season} e=${episode}`);
        const res = await extractVidoraStreamElectron({
          tmdbId: tmdbId ?? '',
          imdbId,
          type,
          season,
          episode,
          signal: job.controller.signal,
        });

        if (res.success && res.streamUrls && res.streamUrls.length > 0) {
          log.info(`[StreamExtractor] Vidora direct extraction returned ${res.languages?.length || res.streamUrls.length} languages/streams`);

          for (const u of res.streamUrls) {
            try {
              const h = new URL(u).host;
              activeStreamHosts.add(h);
              hostReferers.set(h, 'https://vidora.ac/');
            } catch {}
          }
          if (res.languages) {
            for (const item of res.languages) {
              if (item.url) {
                try {
                  const h = new URL(item.url).host;
                  activeStreamHosts.add(h);
                  hostReferers.set(h, item.headers?.Referer || item.headers?.referer || 'https://vidora.ac/');
                } catch {}
              }
            }
          }

          let extractedSubs: Array<{ label: string; lang: string; url: string }> = [];
          try {
            extractedSubs = await fetchSubtitlesForTitle({
              http,
              tmdbId,
              imdbId,
              type,
              season,
              episode,
            });
          } catch {}

          const combinedSubs: Array<{ label?: string; lang?: string; file?: string; url?: string }> = [
            ...(res.subtitles || []),
            ...extractedSubs,
          ];

          return {
            success: true,
            providerId,
            title: res.title,
            streamUrls: providerId === 'atlantic' ? await dropChildPlaylists(res.streamUrls) : res.streamUrls,
            languages: res.languages,
            selectedLanguage: res.selectedLanguage,
            subtitles: combinedSubs,
          };
        }

        log.warn(`[StreamExtractor] Vidora direct extraction returned no streams, falling through to sniffer`);
      } catch (err: any) {
        log.warn('[StreamExtractor] Vidora direct API error:', err.message);
      }
    }

    // Strategy B: If VidLink, use direct REST decryption API
    if (providerId === 'vidlink') {
      try {
        log.info(`[StreamExtractor] Extracting VidLink for tmdbId=${tmdbId} type=${type}`);
        const encRes = await http.get(`https://enc-dec.app/api/enc-vidlink?text=${tmdbId}`, { timeout: 4000 });
        const encId = encRes.data?.result;
        if (encId) {
          const vlApiUrl = type === 'tv'
            ? `https://vidlink.pro/api/b/tv/${encId}/${season}/${episode}`
            : `https://vidlink.pro/api/b/movie/${encId}`;

          const vlRes = await http.get(vlApiUrl, {
            headers: {
              Origin: 'https://vidlink.pro',
              Referer: 'https://vidlink.pro/',
              'User-Agent': CHROME_UA,
            },
            timeout: 8000,
          });

          const stream = vlRes.data?.stream;
          const urls: string[] = [];
          if (stream?.playlist) {
            urls.push(stream.playlist);
          }
          if (stream?.qualities) {
            // Standard Chromium/Electron cannot decode HEVC/H.265 in software, so only H.264
            // renditions are usable. Every rendition is considered (the ladder VidLink returns
            // varies per title — 2160 is sometimes the ONLY H.264 one), best-but-sane first:
            // the known ladder in descending order, then anything else (4K and up) last.
            // `requiresProxy` renditions are served only through VidLink's own proxy: fetched
            // directly they answer "428 Forbidden" whatever Referer/Origin/UA is sent (with a
            // Referer they answer 429 instead), so they are not playable here and never were.
            // Handing one to the race cost an extraction plus a probe that could only fail, and
            // worse, the "nothing passed the probe, use the best extracted stream" fallback could
            // hand the player a URL that was guaranteed to 428.
            const isPlayable = (q: any) =>
              q?.url && q.codecName !== 'hevc' && q.codecName !== 'h265' && q.requiresProxy !== true;
            const ladder = ['1080', '720', '480', '360'];
            const extras = Object.keys(stream.qualities)
              .filter((k) => !ladder.includes(k))
              .sort((a, b) => Number(a) - Number(b));
            for (const q of [...ladder, ...extras]) {
              const qualityObj = stream.qualities[q];
              if (isPlayable(qualityObj) && !urls.includes(qualityObj.url)) {
                urls.push(qualityObj.url);
              }
            }
            // No H.264 rendition at all: every URL here would be HEVC, which this player cannot
            // decode (and VidLink's HEVC resources are proxy-only and answer 428). Returning one
            // anyway only bought a guaranteed probe failure, so fail fast and free the race.
            if (urls.length === 0) {
              log.info('[StreamExtractor] VidLink has no directly playable rendition for this title (HEVC and/or proxy-only) — skipping');
            }
          }

          if (urls.length > 0) {
            log.info(`[StreamExtractor] VidLink returned ${urls.length} stream URL(s)`);
            for (const u of urls) {
              try {
                activeStreamHosts.add(new URL(u).host);
              } catch {}
            }

            const subs: any[] = [];
            if (Array.isArray(stream?.captions)) {
              for (const c of stream.captions) {
                if (c.url) {
                  subs.push({
                    label: c.language || 'Subtitles',
                    lang: c.language || 'en',
                    url: c.url,
                  });
                }
              }
            }

            const fallbackSubs = await fetchSubtitlesForTitle({
              http,
              tmdbId,
              type,
              season,
              episode,
              defaultSubs: subs,
            });

            return {
              success: true,
              providerId: 'vidlink',
              title: vlRes.data?.title,
              streamUrls: urls,
              subtitles: fallbackSubs,
            };
          }
        }
      } catch (err: any) {
        log.warn('[StreamExtractor] VidLink direct extraction failed:', err.message);
      }
    }

    // Strategy: If VidRock, use direct REST API + AES-GCM decryption (instant & reliable)
    if (providerId === 'vidrock') {
      try {
        log.info(`[StreamExtractor] Extracting VidRock direct API for tmdbId=${tmdbId} type=${type}`);
        const vrApiUrl =
          type === 'tv'
            ? `https://vidrock.net/api/tv/${tmdbId}/${season}/${episode}`
            : `https://vidrock.net/api/movie/${tmdbId}`;

        const vrRes = await http.get(vrApiUrl, {
          headers: {
            'User-Agent': CHROME_UA,
            Referer: `https://vidrock.net/${type === 'tv' ? `tv/${tmdbId}/${season}/${episode}` : `movie/${tmdbId}`}`,
          },
          timeout: 6000,
        });

        if (vrRes.data && typeof vrRes.data === 'object') {
          const decryptedUrls: string[] = [];
          for (const [sourceName, sourceObj] of Object.entries(vrRes.data)) {
            if (!sourceObj || typeof sourceObj !== 'object') continue;
            const obj = sourceObj as any;
            if (!obj.url) continue;
            try {
              const streamUrl = decryptVidRockCiphertext(obj.url);
              if (streamUrl && streamUrl.startsWith('http')) {
                log.info(`[StreamExtractor] VidRock source [${sourceName}]: ${streamUrl}`);
                decryptedUrls.push(streamUrl);
              }
            } catch (err: any) {
              log.warn(`[StreamExtractor] Failed to decrypt VidRock source [${sourceName}]:`, err.message);
            }
          }

          if (decryptedUrls.length > 0) {
            // Prioritize cdn.ngcorp.dad (Nova) as it is verified working with Referer: https://vidrock.net/
            decryptedUrls.sort((a, b) => {
              const aIsNova = a.includes('cdn.ngcorp.dad');
              const bIsNova = b.includes('cdn.ngcorp.dad');
              if (aIsNova && !bIsNova) return -1;
              if (!aIsNova && bIsNova) return 1;
              return 0;
            });

            // Same check as the player's probe. The old one downloaded the whole first segment (5-9 MB) in
            // 2.5 s: the live mirror timed out and the dead one, 70-byte images, passed.
            const probes = await Promise.all(decryptedUrls.map((u) =>
              probeOne(u, { Referer: 'https://vidrock.net/' }, AbortSignal.timeout(6000)).catch((e: any) => ({ ok: false, ms: 0, segHost: undefined, reason: String(e?.message || e) }))));
            const workingUrls = decryptedUrls.filter((_, i) => probes[i].ok);
            log.info(`[StreamExtractor] VidRock mirrors: ${probes.map((p) => (p.ok ? 'ok' : p.reason)).join(', ')}`);
            for (const p of probes) if (p.ok && p.segHost) {
              activeStreamHosts.add(p.segHost);
              hostReferers.set(p.segHost, 'https://vidrock.net/');
            }

            if (workingUrls.length > 0) {
              for (const u of workingUrls) {
                try {
                  const h = new URL(u).host;
                  activeStreamHosts.add(h);
                  hostReferers.set(h, 'https://vidrock.net/');
                } catch {}
              }
              activeStreamHosts.add('p16-sg.tiktokcdn.com');
              activeStreamHosts.add('tiktokcdn.com');
              activeStreamHosts.add('p16-ttam-va.ibyteimg.com');
              activeStreamHosts.add('ibyteimg.com');
              hostReferers.set('p16-sg.tiktokcdn.com', 'https://vidrock.net/');
              hostReferers.set('tiktokcdn.com', 'https://vidrock.net/');
              hostReferers.set('p16-ttam-va.ibyteimg.com', 'https://vidrock.net/');
              hostReferers.set('ibyteimg.com', 'https://vidrock.net/');

              const subs = await fetchSubtitlesForTitle({
              http,
                tmdbId,
                type,
                season,
                episode,
              });

              return {
                success: true,
                providerId: 'vidrock',
                title: type === 'tv' ? `Episode ${episode}` : undefined,
                streamUrls: workingUrls,
                subtitles: subs,
              };
            } else {
              log.info(`[StreamExtractor] VidRock direct API mirrors had inaccessible segments, falling through to sniffer`);
            }
          }
        }
      } catch (err: any) {
        log.warn('[StreamExtractor] VidRock direct extraction failed:', err.message);
      }
    }

    // Strategy C: Headless isolated sniffer for VidRock fallback, CineSrc, etc.
    let targetEmbed = embedUrl;
    if (!targetEmbed) {
      if (providerId === 'vidrock') {
        targetEmbed = type === 'tv' ? `https://vidrock.net/tv/${tmdbId}/${season}/${episode}` : `https://vidrock.net/movie/${tmdbId}`;
      } else if (providerId === 'viduki') {
        targetEmbed = type === 'tv' ? `https://viduki.net/2/tv/${tmdbId}/${season}/${episode}` : `https://viduki.net/2/movie/${tmdbId}`;
      } else if (providerId === 'filmu') {
        targetEmbed = type === 'tv' ? `https://vidly.pro/tv/${tmdbId}/${season}/${episode}` : `https://vidly.pro/movie/${tmdbId}`;
      } else if (providerId === 'vidora') {
        targetEmbed = type === 'tv' ? `https://vidora.ac/tv/${tmdbId}/${season}/${episode}?autoplay=true` : `https://vidora.ac/movie/${tmdbId}?autoplay=true`;
      } else if (providerId === 'vidfast') {
        targetEmbed = type === 'tv' ? `https://vidfast.pro/tv/${tmdbId}/${season}/${episode}?autoplay=true` : `https://vidfast.pro/movie/${tmdbId}?autoplay=true`;
      } else if (providerId === 'vidlink') {
        targetEmbed = type === 'tv' ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}` : `https://vidlink.pro/movie/${tmdbId}`;
      } else if (providerId === 'cinesrc') {
        targetEmbed = type === 'tv' ? `https://cinesrc.st/embed/tv/${tmdbId}/${season}/${episode}` : `https://cinesrc.st/embed/movie/${tmdbId}`;
      } else {
        targetEmbed = type === 'tv' ? `https://vaplayer.ru/embed/tv/${tmdbId}/${season}/${episode}` : `https://vaplayer.ru/embed/movie/${tmdbId}`;
      }
    }

    try {
      const sniffedResult = await sniffEmbedStream(targetEmbed, job);
      if (job.cancelled) return { success: false, providerId, error: 'cancelled' };
      if (sniffedResult && sniffedResult.streamUrls && sniffedResult.streamUrls.length > 0) {
        log.info(`[StreamExtractor] Sniffer captured ${sniffedResult.streamUrls.length} stream(s) for ${providerId}`);

        // Register any hosts found in stream URLs
        for (const u of sniffedResult.streamUrls) {
          try {
            const h = new URL(u).host;
            activeStreamHosts.add(h);
            const embedOrigin = new URL(targetEmbed).origin;
            hostReferers.set(h, embedOrigin);
          } catch {}
        }

        const extractedSubs = await fetchSubtitlesForTitle({
              http,
          tmdbId,
          type,
          season,
          episode,
          providerId,
          embedUrl: targetEmbed,
          defaultSubs: sniffedResult.subtitles,
        });

        // For Viduki sniffer fallback: attempt fresh WASM extraction to get the proper language list
        let vidukiLanguages: Array<{ language: string; url: string; headers?: Record<string, string> }> | undefined;
        let vidukiSelectedLang: string | undefined;
        if (providerId === 'viduki') {
          try {
            log.info('[StreamExtractor] Viduki sniffer fallback: attempting fresh WASM extraction for language metadata...');
            let resolvedImdb = imdbId;
            if (!resolvedImdb) {
              try { resolvedImdb = await getImdbId(tmdbId, type, http); } catch {}
            }
            const freshRes = await extractVidukiStreamElectron({
              tmdbId: tmdbId ?? '',
              imdbId: resolvedImdb,
              type,
              season,
              episode,
            });
            if (freshRes.success && freshRes.languages && freshRes.languages.length > 0) {
              log.info(`[StreamExtractor] Fresh Viduki extraction returned ${freshRes.languages.length} languages`);
              vidukiLanguages = freshRes.languages;
              vidukiSelectedLang = freshRes.selectedLanguage;
            }
          } catch (langErr: any) {
            log.warn(`[StreamExtractor] Viduki language retry also failed: ${langErr.message}`);
          }
        }

        // New servers whose HLS master carries several audio renditions (#EXT-X-MEDIA TYPE=AUDIO):
        // expose each as a language (same shape as FilmU: one entry per track, all on the master).
        let masterMirrors = sniffedResult.streamUrls;
        let masterDefault: string | undefined;
        let masterLanguages: Array<{ language: string; url: string; headers?: Record<string, string> }> | undefined;
        if (MASTER_AUDIO_PROVIDERS.has(providerId || '')) {
          const m3u8 = sniffedResult.streamUrls.find(u => /\.m3u8|\/playlist\//i.test(u));
          if (m3u8) {
            try {
              const mr = await http.get(m3u8, { headers: headersForUrl(m3u8, { 'User-Agent': CHROME_UA }), timeout: 6000, responseType: 'text', validateStatus: () => true });
              const txt = String(mr.data || '');
              const names: string[] = [];
              for (const line of txt.split(/\r?\n/)) {
                if (!/^#EXT-X-MEDIA:.*TYPE=AUDIO/i.test(line)) continue;
                const nm = audioTrackLabel(line.match(/NAME="([^"]+)"/i)?.[1], line.match(/LANGUAGE="([^"]+)"/i)?.[1]);
                if (nm && !names.includes(nm)) names.push(nm);
                if (nm && /DEFAULT=YES/i.test(line)) masterDefault = nm;
              }
              if (names.length > 1) {
                const ref = headersForUrl(m3u8, {}).Referer;
                masterLanguages = names.map(language => ({ language, url: m3u8, headers: ref ? { Referer: ref } : undefined }));
              }
            } catch (e: any) { log.warn(`[StreamExtractor] ${providerId} master audio parse failed: ${e.message}`); }
          }
        }

        if (MASTER_AUDIO_PROVIDERS.has(providerId || '')) masterMirrors = await dropChildPlaylists(masterMirrors);
        const activeLanguages = vidukiLanguages || masterLanguages;
        const activeSelectedLang = vidukiSelectedLang
          || masterLanguages?.find(l => /^english\b/i.test(l.language))?.language || masterDefault || masterLanguages?.[0]?.language;

        return {
          success: true,
          providerId,
          streamUrls: activeLanguages && !masterLanguages ? activeLanguages.map(l => l.url) : masterMirrors,
          title: sniffedResult.title,
          subtitles: extractedSubs,
          languages: activeLanguages,
          selectedLanguage: activeSelectedLang,
        };
      }
    } catch (err: any) {
      log.error(`[StreamExtractor] Sniffer failed for ${providerId}:`, err.message);
    }

    // If sniffer on vidrock, vidlink, filmu, or vidora found no streams, seamlessly fall back to VidFast so the custom player plays
    if (allowFallback && (providerId === 'vidrock' || providerId === 'vidlink' || providerId === 'filmu' || providerId === 'vidora')) {
      log.info(`[StreamExtractor] Provider ${providerId} did not return working direct streams, seamlessly falling back to VidFast`);
      return extractWithJob({ ...params, providerId: 'vidfast' }, job);
    }

    return {
      success: false,
      providerId,
      error: `Could not extract direct stream from ${providerId}.`,
    };
  };

  /** Public entry: registers the job under its runId so `stream:cancel-run` can abort it. */
  const handleStreamExtraction = async (params: ExtractParams): Promise<ExtractedStreamResult> => {
    const job = createJob(params.runId, params.priority);   // synchronous: registered before the first await
    try {
      return await raceCancel(job, extractWithJob(params, job), () => ({
        success: false,
        providerId: params.providerId || 'vidfast',
        error: 'cancelled',
      }));
    } finally {
      finishJob(job);
    }
  };

  // Main universal stream IPC
  ipcMain.handle('stream:get', async (_event, params) => {
    return handleStreamExtraction(params);
  });

  // Abort every in-flight extraction of a parallel race (sniffer windows, HTTP, timers).
  const handleCancelRun = (runId: unknown) => {
    if (typeof runId === 'string' && runId) return cancelRun(runId);
    return 0;
  };
  ipcMain.on('stream:cancel-run', (_event, runId: string) => { handleCancelRun(runId); });
  ipcMain.handle('stream:cancel-run', async (_event, runId: string) => handleCancelRun(runId));

  // Subtitles for a title, independent of which server won. Sniffer-based providers return none of
  // their own, so the player asks for these whenever its result came without any.
  ipcMain.handle('stream:subtitles', async (_event, params: {
    tmdbId?: number | string; imdbId?: string; type: 'movie' | 'tv'; season?: number; episode?: number;
  }) => {
    try {
      let tmdbId = params.tmdbId;
      if ((!tmdbId || Number(tmdbId) <= 0) && params.imdbId) {
        const found = await getTmdbId(params.imdbId, params.type);
        if (found > 0) tmdbId = found;
      }
      const subs = await fetchSubtitlesForTitle({
        tmdbId,
        imdbId: params.imdbId,
        type: params.type,
        season: params.season ?? 1,
        episode: params.episode ?? 1,
      });
      log.info(`[Subtitles] Standalone fetch returned ${subs.length} track(s)`);
      return subs;
    } catch (err: any) {
      log.warn(`[Subtitles] Standalone fetch failed: ${err?.message || err}`);
      return [];
    }
  });

  // Is this extraction result really playable? (playlist + first segment, same headers as the player)
  /**
   * Measured quality of an extracted stream, for the 'quality' and 'balanced' search modes.
   * Returns null when it cannot be established, which callers treat as "no opinion" rather than
   * as a bad stream — a server is never rejected just because it would not report its sizes.
   */
  ipcMain.handle('stream:quality', async (_event, res: ExtractedStreamResult, timeoutMs?: number, maxHeight?: number) => {
    const url = res?.streamUrls?.[0] || res?.languages?.[0]?.url;
    if (!url) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.max(1000, timeoutMs ?? 5000));
    try {
      return await measureStreamQuality(url, res?.languages?.[0]?.headers, ctl.signal, maxHeight);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  });

  /**
   * Picture heights an HLS master offers (highest first), so the download picker can list them.
   * Empty when the URL is not a master with several renditions.
   */
  ipcMain.handle('stream:variants', async (_event, url: string, headers?: Record<string, string>) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      if (!/^https?:/i.test(url || '')) return [];
      const r = await readFirstBytes(url, headersForUrl(url, { 'User-Agent': CHROME_UA, Accept: '*/*', ...(headers || {}) }), 131072, ctl.signal);
      if (r.status >= 400) return [];
      const text = r.data.toString('utf8').trimStart();
      if (!text.startsWith('#EXTM3U') || !text.includes('#EXT-X-STREAM-INF')) return [];
      // Renditions that declare the very same bandwidth are one file under two names (FilmU's
      // "480p" is byte-identical to its 720p): list the larger label once rather than offer a
      // choice that changes nothing.
      const byBandwidth = new Map<string, number>();
      for (const m of text.matchAll(/#EXT-X-STREAM-INF:([^\n]*)/g)) {
        const attrs = m[1];
        const h = Number(/RESOLUTION=\d+x(\d+)/.exec(attrs)?.[1] || 0);
        if (!h) continue;
        const bw = /(?:^|,)BANDWIDTH=(\d+)/.exec(attrs)?.[1];
        const avg = /AVERAGE-BANDWIDTH=(\d+)/.exec(attrs)?.[1] ?? '';
        const key = bw ? `${bw}|${avg}` : `h${h}`;
        byBandwidth.set(key, Math.max(byBandwidth.get(key) ?? 0, h));
      }
      return [...new Set(byBandwidth.values())].sort((a, b) => b - a);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('stream:probe', async (_event, res: ExtractedStreamResult, timeoutMs?: number) => {
    try {
      return await probeStream(res, typeof timeoutMs === 'number' ? timeoutMs : 6000);
    } catch (err: any) {
      return { ok: false, reason: err?.message || 'probe error', ms: 0 } as StreamProbeResult;
    }
  });

  // Legacy VaPlayer IPC alias
  ipcMain.handle('vaplayer:get-stream', async (_event, params) => {
    return handleStreamExtraction({ ...params, providerId: 'vaplayer' });
  });

  // Universal Subtitle fetcher
  const handleFetchSubtitle = async (url: string) => {
    try {
      // Handle local file paths (offline playback subtitle) — read directly from disk
      if (url.startsWith('file://') || url.startsWith('/') || /^[A-Za-z]:\\/.test(url)) {
        const localPath = url.startsWith('file://') ? decodeURIComponent(new URL(url).pathname) : url;
        const content = fs.readFileSync(localPath, 'utf-8');
        return { success: true, data: content };
      }

      let targetUrl = url;

      // Automatically upgrade/redirect old broken Wyzie or OpenSubtitles URLs:
      const wyzieMatch = url.match(/sub\.wyzie\.io\/c\/[^/]+\/id\/(\d+)/i);
      if (wyzieMatch) {
        targetUrl = `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${wyzieMatch[1]}`;
        log.info(`[StreamExtractor] Rewrote Wyzie URL to Stremio proxy: ${targetUrl}`);
      }

      const osMatch = url.match(/dl\.opensubtitles\.org\/[^/]+\/download\/[^/]+\/filead\/(\d+)/i);
      if (osMatch) {
        targetUrl = `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${osMatch[1]}`;
        log.info(`[StreamExtractor] Rewrote OpenSubtitles URL to Stremio proxy: ${targetUrl}`);
      }

      log.info(`[StreamExtractor] Fetching subtitle from ${targetUrl}`);
      const headers: Record<string, string> = {
        'User-Agent': CHROME_UA,
        Accept: 'text/vtt, text/plain, */*',
      };
      const res = await axios.get(targetUrl, {
        headers,
        timeout: 10000,
        responseType: 'text',
      });
      return { success: true, data: res.data };
    } catch (err: any) {
      log.warn(`[StreamExtractor] Subtitle fetch failed: ${err.message}`);
      return { success: false, error: err.message };
    }
  };

  ipcMain.handle('stream:fetch-subtitle', async (_event, url: string) => {
    return handleFetchSubtitle(url);
  });

  ipcMain.handle('vaplayer:fetch-subtitle', async (_event, url: string) => {
    return handleFetchSubtitle(url);
  });
}

// Backwards compatibility alias
export const setupVaPlayerIPC = setupStreamExtractorIPC;
