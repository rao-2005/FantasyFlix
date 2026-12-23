/**
 * Download Service: the phone port of `electron/ipc/downloadManager.ts` on the `desktop` branch.
 *
 * 1. A hidden WebView job (HiddenWebJobs, hosted at the app root so it outlives the download
 *    sheet) finds candidate .m3u8/.mp4 URLs on the provider's embed page, the same way the picker
 *    found the stream of the first episode. Jobs are pooled and can be cancelled.
 * 2. Candidates are tried in order (HLS longest-first, then MP4), skipping decoys and trailers.
 * 3. HLS goes through `utils/hlsDownload.ts`: segments in parallel, AES-128, byte ranges, retries,
 *    429 Retry-After, a lost connection ridden out instead of failing, separate audio renditions
 *    picked by the language last used for the title. MP4 is streamed natively to disk.
 * 4. Every request carries the per-host header rules from `utils/streamHeaders.ts` (the same table
 *    playback uses) plus the headers the sniffer captured, so a download speaks to the CDN the way
 *    the player does. A fixed Referer is what made CDNs answer 403/429 before.
 * 5. Files are built in a temporary folder (`.tmp_<key>/`, or `<name>.part.mp4`) and only moved
 *    into place once complete, so a failed or cancelled run leaves nothing behind and never
 *    destroys a good copy. Leftovers from a run the app was killed in are swept on launch.
 *
 * Progress (percent, bytes, speed, "waiting for connection", "finishing") goes to downloadStore.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { Directory, File } from 'expo-file-system';
import type { SniffedStream } from './streamExtractorStore';
import { useDownloadStore, buildDownloadKey, DownloadItem, DownloadRequest, SavedStream } from './downloadStore';
import { AppState } from 'react-native';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from './providerStore';
import { useHistoryStore, historyMatches } from './historyStore';
import { CHROME_UA, rulesForUrl } from '../utils/streamHeaders';
import {
  ExtractedStreamData,
  SubtitleTrack,
  extractVidLinkStream,
  extractVidRockStream,
  extractVidukiStream,
  fetchSubtitlesForTitle,
  getTmdbId,
  getVidukiWasmExtractorScript,
  resolvePlayerBaseUrl,
  resolveSubtitleLanguage,
  VIDUKI_BRIDGE_PAGE,
} from '../api/streamExtraction';
import { RACEABLE_SERVERS } from '../api/serverRace';
import { isImdbId } from '../api/imdb';
import { runPageScript, sniffEmbedJob } from '../components/movies/HiddenWebJobs';
import { extractVidoraStream } from '../api/vidoraExtraction';
import { extractVidzeeForPlayer } from '../api/vidzeeExtraction';
import {
  canonAudioLang,
  downloadHls,
  estimateHlsSeconds,
  hostOf,
  HlsIo,
  HlsStreamInfo,
  inspectHlsStream,
  networkError,
  toFileUri,
} from '../utils/hlsDownload';
import { getTitleSettings, titleSettingsKey } from './titleSettingsStore';

export const DOWNLOADS_DIR = `${FileSystem.documentDirectory}Downloads/`;

/** Direct MP4s smaller than this are decoy trailers/demos, not real movies. */
const MIN_MP4_BYTES = 30 * 1024 * 1024;
/** Absolute floor for a finished download — catches empties. */
const MIN_FILE_BYTES = 2 * 1024 * 1024;
/** Fewer segments than this is a placeholder, not the title. */
const MIN_SEGMENT_COUNT = 3;
/** Segments in flight at once. Matches the per-host connection limit of iOS (6). */
const HLS_CONCURRENCY = 6;
/** A transfer that has received nothing for this long is treated as a dead connection. */
const INACTIVITY_MS = 30_000;
/** Store updates (and so AsyncStorage writes) at most this often while bytes are flowing. */
const PROGRESS_THROTTLE_MS = 500;

const log = (...a: any[]) => console.log('[DownloadService]', ...a);

// ─── Small helpers ────────────────────────────────────────────────────────────

/** Sanitise a filename for the filesystem */
function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._\-() ]/g, '_').trim().substring(0, 100) || 'Download';
}

/** Scheme + host of a URL, without React Native's URL class (it mangles URLs; see hlsDownload). */
function originOf(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)/i.exec(url);
  return m ? m[1] : '';
}

/** Reject provider placeholder / preview / ad files (mirrors the sniffer). */
function isDecoyUrl(url: string): boolean {
  return /demo[-_.]?video|placeholder|dummy|\/ads?\/|[-_](sample|preview|intro|trailer|teaser|promo|advert)[-_.]|blank\.mp4|sample\.mp4|test\.mp4|videoplayback\?quality=small|\/streaming\/preview|\/init-[^/]*\.mp4/i.test(url);
}

/** True when `uri` is inside the downloads folder; nothing outside it is ever deleted. */
function isInsideDownloads(uri: string | undefined | null): uri is string {
  if (!uri) return false;
  const norm = (u: string) => u.replace(/^file:\/\//, '');
  return norm(uri).startsWith(norm(DOWNLOADS_DIR)) && !norm(uri).includes('/../');
}

async function exists(uri: string): Promise<boolean> {
  try { return (await FileSystem.getInfoAsync(uri)).exists; } catch { return false; }
}

async function removeQuietly(uri: string | undefined | null): Promise<void> {
  if (!isInsideDownloads(uri)) return;
  try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* best effort */ }
}

async function ensureDownloadsDir() {
  if (!(await exists(DOWNLOADS_DIR))) {
    await FileSystem.makeDirectoryAsync(DOWNLOADS_DIR, { intermediates: true });
  }
}

/**
 * Rolling-window average so the reported speed never flickers to 0 between segments (bytes are
 * counted when a segment completes, so raw per-tick deltas are often 0).
 */
function createSpeedSmoother(windowMs = 6000) {
  const samples: { t: number; bytes: number }[] = [];
  let last = 0;
  return (bytes: number): number => {
    const now = Date.now();
    samples.push({ t: now, bytes });
    while (samples.length > 2 && now - samples[0].t > windowMs) samples.shift();
    const first = samples[0];
    const dt = (now - first.t) / 1000;
    const delta = bytes - first.bytes;
    if (dt >= 0.5 && delta > 0) last = delta / dt;
    return last;
  };
}

/** Transport failures on either platform, as opposed to local file errors. */
function looksLikeNetworkFailure(message: string): boolean {
  if (/no such file|permission|not writable|ENOENT|EACCES|No space|disk full|isn't writable|directory/i.test(message)) return false;
  return true;
}

// ─── Active jobs (cancellation) ───────────────────────────────────────────────

interface Job {
  key: string;
  cancelled: boolean;
  /** Stopped by the user to continue later: nothing is deleted and the row stays as "Paused". */
  pausing: boolean;
  /** Leave the temporary files in place when the job ends (a pause, or a resume that could not go on). */
  keep: boolean;
  /** A pause of this transfer cannot be continued (server without Range): the next run starts over. */
  unresumable: boolean;
  /** Native transfers in flight, so cancel can stop them at once. */
  inflight: Set<FileSystem.DownloadResumable>;
  /** Other work to stop on cancel (a page sniff), so it does not hold up the next episode. */
  stops: Set<() => void>;
}

const newJob = (key: string): Job => ({ key, cancelled: false, pausing: false, keep: false, unresumable: false, inflight: new Set(), stops: new Set() });

/**
 * Running downloads. On the global object so a hot reload in development, which re-evaluates this
 * module, still sees (and can cancel) the downloads the previous copy started.
 */
const jobs: Map<string, Job> = ((globalThis as any).__fxDownloadJobs ??= new Map<string, Job>());

/**
 * When this JS runtime started. Kept on the global object so a hot reload (which re-evaluates this
 * module) keeps the first value; a real restart begins a new runtime and a new value.
 */
const RUNTIME_STARTED_AT: number = ((globalThis as any).__fxRuntimeStartedAt ??= Date.now());

/** Stop whatever the job has in flight (a page sniff, native transfers) at once. */
function stopJob(job: Job) {
  job.cancelled = true;
  job.stops.forEach((stop) => stop());
  void Promise.all(Array.from(job.inflight).map((r) => r.cancelAsync().catch(() => {})));
}

const safeKeyOf = (key: string) => key.replace(/[^a-zA-Z0-9_-]/g, '_');
const workDirOf = (key: string) => `${DOWNLOADS_DIR}.tmp_${safeKeyOf(key)}/`;
/** Names carry the TMDB id so two titles that share a name (remakes) never share files. */
const fileBaseOf = (mediaType: 'movie' | 'tv', title: string, titleId: number | string, season?: number, episode?: number) =>
  `${mediaType === 'tv' ? `${sanitize(title)}_S${season}E${episode}` : sanitize(title)}_${titleId}`;
const partPathOf = (item: Pick<DownloadItem, 'key' | 'media_type' | 'title' | 'tmdbId' | 'season' | 'episode'>) =>
  `${DOWNLOADS_DIR}${fileBaseOf(item.media_type, item.title, item.tmdbId, item.season, item.episode)}.part.mp4`;

/** Delete the partial files of a download that is not running. */
async function removePartial(item: DownloadItem) {
  await removeQuietly(workDirOf(item.key));
  const part = partPathOf(item);
  await removeQuietly(part);
  await removeQuietly(`${part}.chunk`);
}

/** Cancel a download, running, queued or paused. Its row disappears and every partial file goes. */
export async function cancelDownload(key: string): Promise<void> {
  const job = jobs.get(key);
  const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
  if (job) {
    // A pause still unwinding becomes a cancel: its own cleanup then removes the files.
    job.pausing = false;
    job.keep = false;
    stopJob(job);
  }
  // Removes the row (downloadStore drops cancelled entries). startDownload's cleanup deletes
  // the temporary files once its in-flight work has unwound.
  useDownloadStore.getState().updateDownload(key, { status: 'cancelled' });
  if (!job && row && row.status !== 'completed') await removePartial(row);
}

/**
 * Pause a queued or running download. The transfer stops at once and everything already fetched
 * is kept; the row stays as "Paused" until the user resumes it (also after the app restarts).
 * The row changes synchronously, so pausing several rows is one step: the queue cannot start the
 * next row in between.
 */
export function pauseDownload(key: string): void {
  const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
  if (!row || row.status !== 'downloading' || !row.request) return;
  // The last step (moving files into place) is short and not interruptible.
  if (row.stage === 'finalizing') return;
  const job = jobs.get(key);
  if (job) {
    if (job.pausing || job.cancelled) return;
    job.pausing = true;
    job.keep = true;
    stopJob(job);
  }
  useDownloadStore.getState().updateDownload(key, { status: 'paused', stage: undefined, speed: 0, waitingForNetwork: false });
}

/** Put a paused download back in the queue; it continues from what was kept, in its old place. */
export function resumeDownload(key: string, pump = true): void {
  const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
  if (!row || row.status !== 'paused' || !row.request) return;
  useDownloadStore.getState().updateDownload(key, {
    status: 'downloading',
    stage: 'waiting',
    speed: 0,
    error: undefined,
    note: undefined,
    request: { ...row.request, resuming: true },
  });
  if (pump) pumpQueue();
}

export function pauseAllDownloads(): void {
  for (const d of useDownloadStore.getState().downloads) if (d.status === 'downloading') pauseDownload(d.key);
}

export function resumeAllDownloads(): void {
  const paused = useDownloadStore.getState().downloads
    .filter((d) => d.status === 'paused' && d.request)
    .sort((a, b) => (a.request!.order - b.request!.order));
  for (const d of paused) resumeDownload(d.key, false);
  pumpQueue();
}

// ─── The queue ────────────────────────────────────────────────────────────────

/** Queue positions: a batch keeps its episode order, and a resumed row keeps its old place. */
let orderCounter = 0;
const nextOrder = () => Date.now() * 1000 + (orderCounter++ % 1000);

/** The row whose job the queue started, so only one queued download runs at a time. */
let queueRunning: string | null = null;

const stripCookies = (h?: Record<string, string>) => {
  if (!h) return h;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (!/^(cookie|set-cookie)$/i.test(k)) out[k] = v;
  return out;
};

const savedStream = (c: DownloadCandidate): SavedStream => ({
  url: c.url,
  kind: c.kind === 'mp4' ? 'mp4' : 'hls',
  headers: stripCookies(c.headers as Record<string, string> | undefined),
  embedUrl: c.embedUrl,
  source: c.source,
  language: c.language,
  subtitles: c.subtitles?.map((t) => ({ url: t.url, label: t.label, lang: t.lang })),
});

const candidateOf = (c: SavedStream): DownloadCandidate => ({
  url: c.url,
  kind: c.kind,
  headers: c.headers,
  embedUrl: c.embedUrl,
  source: c.source,
  language: c.language,
  subtitles: c.subtitles as SubtitleTrack[] | undefined,
});

function patchRequest(key: string, patch: Partial<DownloadRequest>) {
  const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
  if (row?.request) useDownloadStore.getState().updateDownload(key, { request: { ...row.request, ...patch } });
}

/**
 * Start the next queued row when nothing queued is running. The queue is the saved rows
 * themselves (status "downloading", stage "waiting"), so it needs no loop in memory: it works the
 * same after a pause, a resume, the app coming back from the background or a restart.
 */
export function pumpQueue(): void {
  if (queueRunning && jobs.has(queueRunning)) return;
  queueRunning = null;
  const next = useDownloadStore.getState().downloads
    .filter((d) => d.status === 'downloading' && d.stage === 'waiting' && d.request && !jobs.has(d.key))
    .sort((a, b) => a.request!.order - b.request!.order)[0];
  if (!next?.request) return;
  const r = next.request;
  const key = next.key;
  queueRunning = key;
  const params: StartParams = {
    tmdbId: next.tmdbId,
    mediaType: next.media_type,
    title: next.title,
    posterPath: next.poster_path,
    season: next.season,
    episode: next.episode,
    imdbId: r.imdbId,
    language: r.language,
    providerId: r.providerId,
    maxHeight: r.maxHeight,
    subtitleLangs: r.subtitleLangs,
    source: r.source ? {
      providerId: r.source.providerId,
      providerName: r.source.providerName,
      candidates: r.source.candidates.map(candidateOf),
      languages: r.source.languages,
      subtitles: (r.source.subtitles ?? []) as SubtitleTrack[],
    } : undefined,
  };
  startDownload(params, { resume: !!r.resuming }).catch((err: any) => {
    // startDownload marks its own failures; one that threw before it got going (no provider, an
    // id lookup) would leave the row on "Queued" for good.
    const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
    if (row?.status === 'downloading' && !jobs.has(key)) {
      useDownloadStore.getState().updateDownload(key, {
        status: 'error', stage: undefined, progress: 0, speed: 0, error: String(err?.message ?? err),
      });
    }
  });
}

// Coming back from the background: JS timers froze, so give the queue a nudge.
if (!(globalThis as any).__fxQueueAppState) {
  (globalThis as any).__fxQueueAppState = true;
  AppState.addEventListener('change', (state) => { if (state === 'active') setTimeout(pumpQueue, 0); });
}

export function isDownloadActive(key: string): boolean {
  return jobs.has(key);
}

// ─── React Native implementation of the HLS io seam ───────────────────────────

function createIo(job: Job): HlsIo {
  const fetchWithTimeout = async (url: string, headers: Record<string, string>, timeoutMs = 20000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { headers, signal: ctrl.signal });
    } catch (e: any) {
      if (job.cancelled) throw new Error('cancelled');
      throw networkError(e?.message || 'Network request failed');
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async fetchText(url, headers) {
      const r = await fetchWithTimeout(url, headers);
      return { status: r.status, text: await r.text() };
    },

    async fetchBytes(url, headers) {
      const r = await fetchWithTimeout(url, headers);
      return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
    },

    async downloadFile(url, path, headers) {
      if (job.cancelled) throw new Error('cancelled');
      let lastActivity = Date.now();
      let timedOut = false;
      const task = FileSystem.createDownloadResumable(url, path, { headers }, () => { lastActivity = Date.now(); });
      job.inflight.add(task);
      // Native stacks only give up on a silent connection after 60 s; one dead connection
      // would hold a worker (and the tail of the download) that long.
      const watchdog = setInterval(() => {
        if (Date.now() - lastActivity > INACTIVITY_MS) {
          timedOut = true;
          task.cancelAsync().catch(() => {});
        }
      }, 5000);
      try {
        const res = await task.downloadAsync();
        if (job.cancelled) throw new Error('cancelled');
        if (timedOut) throw networkError('Connection went quiet');
        if (!res) throw networkError('Transfer ended without a response');
        let size = 0;
        try { size = new File(res.uri || path).size || 0; } catch { /* unreadable: treated as empty */ }
        const h = res.headers || {};
        const retryAfter = h['Retry-After'] ?? h['retry-after'] ?? null;
        return { status: res.status, size, retryAfter };
      } catch (e: any) {
        if (job.cancelled) throw new Error('cancelled');
        if (e?.network || e?.httpStatus) throw e;
        const msg = String(e?.message ?? e);
        if (timedOut || looksLikeNetworkFailure(msg)) throw networkError(msg);
        throw e;
      } finally {
        clearInterval(watchdog);
        job.inflight.delete(task);
      }
    },

    async readBytes(path) {
      return await new File(path).bytes();
    },

    async writeBytes(path, bytes) {
      const f = new File(path);
      if (f.exists) f.delete();
      f.create({ overwrite: true, intermediates: true });
      const h = f.open();
      try { h.writeBytes(bytes); } finally { try { h.close(); } catch { /* already closed */ } }
    },

    async writeText(path, text) {
      await FileSystem.writeAsStringAsync(path, text);
    },

    async makeDir(path) {
      await FileSystem.makeDirectoryAsync(path, { intermediates: true });
    },

    async remove(path) {
      await removeQuietly(path);
    },

    async move(from, to) {
      await FileSystem.moveAsync({ from, to });
    },

    async list(path) {
      try {
        const dir = new Directory(path);
        if (!dir.exists) return [];
        return dir.list().filter((e): e is File => e instanceof File).map((f) => ({ name: f.name, size: f.size || 0 }));
      } catch { return []; }
    },

    async readText(path) {
      try {
        if (!(await exists(path))) return null;
        return await FileSystem.readAsStringAsync(path);
      } catch { return null; }
    },
  };
}

// ─── Request headers ──────────────────────────────────────────────────────────

type HeaderMode = 'bare' | 'embed';

/**
 * Headers for every request of one candidate. Hosts in the rules table get exactly what the table
 * says (the same rules playback and the stream probe use). Unknown hosts get the sniffed headers
 * and either no Referer ("bare") or the provider's embed origin ("embed"); which one a CDN wants
 * is found by trying, in the order the probe uses, because an unexpected Referer is itself a
 * hotlink failure on some hosts.
 */
function makeHeadersFor(
  embedUrl: string,
  sniffed: Record<string, string> | null | undefined,
  mode: HeaderMode,
): (url: string) => Record<string, string> {
  const base: Record<string, string> = {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent': CHROME_UA,
  };
  if (sniffed && typeof sniffed === 'object') {
    for (const [k, v] of Object.entries(sniffed)) {
      if (['content-type', 'content-length', 'range', 'host'].includes(k.toLowerCase())) continue;
      if (typeof v === 'string') base[k] = v;
    }
  }
  const origin = originOf(embedUrl);
  const hasReferer = Object.keys(base).some((k) => k.toLowerCase() === 'referer');

  return (url: string) => {
    const { headers, matched } = rulesForUrl(url, base, embedUrl);
    if (matched) return headers;
    if (mode === 'embed' && !hasReferer && origin) {
      return { ...base, Referer: `${origin}/`, Origin: origin };
    }
    return { ...base };
  };
}

function headerModesFor(url: string, embedUrl: string, sniffed?: Record<string, string> | null): HeaderMode[] {
  const { matched } = rulesForUrl(url, {}, embedUrl);
  const sniffedReferer = !!sniffed && Object.keys(sniffed).some((k) => k.toLowerCase() === 'referer');
  // A known host or a captured Referer leaves nothing to guess.
  return matched || sniffedReferer ? ['embed'] : ['bare', 'embed'];
}

const isRefusal = (msg: string) => /\b(401|403|429)\b/.test(msg);

// ─── MP4 ──────────────────────────────────────────────────────────────────────

/**
 * Best-effort size probe for a direct video URL. HEAD first; fall back to a 1-byte range GET (some
 * CDNs reject HEAD). Returns null when the size cannot be determined, and the HTTP status so a
 * refusal can be told apart from an unknown size.
 */
async function probeMp4(url: string, headers: Record<string, string>): Promise<{ size: number | null; status: number }> {
  let status = 0;
  try {
    const head = await fetch(url, { method: 'HEAD', headers });
    status = head.status;
    const len = parseInt(head.headers.get('content-length') || '', 10);
    if (head.ok && Number.isFinite(len) && len > 0) return { size: len, status };
  } catch { /* try the range request */ }
  try {
    const range = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' } });
    status = range.status;
    const cr = range.headers.get('content-range');            // "bytes 0-0/123456789"
    if (cr) {
      const total = parseInt(cr.split('/')[1] || '', 10);
      if (Number.isFinite(total) && total > 0) return { size: total, status };
    }
    const len = parseInt(range.headers.get('content-length') || '', 10);
    if (range.ok && Number.isFinite(len) && len > 1) return { size: len, status };
  } catch { /* unknown */ }
  return { size: null, status };
}

async function downloadMp4(params: {
  job: Job;
  url: string;
  headers: Record<string, string>;
  partPath: string;
  onProgress: (written: number, total: number) => void;
}): Promise<number> {
  const { job, url, headers, partPath, onProgress } = params;
  await removeQuietly(partPath);
  const task = FileSystem.createDownloadResumable(url, partPath, { headers }, (p) => {
    onProgress(p.totalBytesWritten, p.totalBytesExpectedToWrite);
  });
  job.inflight.add(task);
  try {
    const result = await task.downloadAsync();
    if (job.cancelled || !result) throw new Error('cancelled');
    // Some CDNs return 206 (partial content) for valid downloads.
    if (result.status !== 200 && result.status !== 206) {
      throw new Error(`Download failed (${result.status}). The stream link may have expired; try again.`);
    }
  } catch (e: any) {
    if (job.cancelled) throw new Error('cancelled');
    throw e;
  } finally {
    job.inflight.delete(task);
  }
  let size = 0;
  try { size = new File(partPath).size || 0; } catch { /* unreadable */ }
  return size;
}

/** What a server says about a file it serves in ranges. */
interface RangeInfo { total: number; etag?: string; lastModified?: string }

/** Does this URL answer Range requests (206 with a Content-Range), and how big is the file? */
async function probeRange(url: string, headers: Record<string, string>): Promise<RangeInfo | null> {
  try {
    const r = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' } });
    if (r.status !== 206) return null;
    const total = parseInt((r.headers.get('content-range') || '').split('/')[1] || '', 10);
    if (!Number.isFinite(total) || total <= 0) return null;
    return { total, etag: r.headers.get('etag') || undefined, lastModified: r.headers.get('last-modified') || undefined };
  } catch { return null; }
}

const headerOf = (h: Record<string, string> | undefined, name: string): string | undefined => {
  if (!h) return undefined;
  const k = Object.keys(h).find((x) => x.toLowerCase() === name);
  return k ? h[k] : undefined;
};

/** Size of a file on disk, 0 when it is not there. */
function sizeOnDisk(path: string): number {
  try { const f = new File(path); return f.exists ? f.size || 0 : 0; } catch { return 0; }
}

const MP4_CHUNK = 8 * 1024 * 1024;

/**
 * A direct MP4 in pieces of 8 MB, each a Range request appended to the part file. Whatever is on
 * disk is always a clean prefix of the file, so a pause (or a kill) loses at most the piece in
 * flight and a resume asks for exactly the next byte. A piece is only appended on a 206 whose
 * Content-Range starts where the file ends and names the same total; anything else (the server
 * ignoring Range, a different file) discards the part and starts over rather than mixing.
 */
async function downloadMp4Ranged(p: {
  job: Job;
  url: string;
  headers: Record<string, string>;
  partPath: string;
  chunkPath: string;
  range: RangeInfo;
  kept?: { total: number; etag?: string; lastModified?: string };
  resume: boolean;
  onProgress: (written: number, total: number) => void;
  onRestarted: () => void;
  onFile: (info: RangeInfo) => void;
}): Promise<number> {
  const { job, url, headers, partPath, chunkPath, range, kept, onProgress } = p;
  const total = range.total;
  let have = p.resume ? sizeOnDisk(partPath) : 0;
  if (!p.resume) await removeQuietly(partPath);
  let ifRange: string | undefined;
  if (have > 0) {
    const sameFile = !!kept && kept.total === total
      && (!kept.etag || !range.etag || kept.etag === range.etag)
      && (!kept.lastModified || !range.lastModified || kept.lastModified === range.lastModified);
    if (!sameFile || have > total) {
      await removeQuietly(partPath);
      have = 0;
      p.onRestarted();
    } else {
      // A strong ETag, else Last-Modified: the server then answers 200 (not 206) if the file changed.
      ifRange = kept.etag && !kept.etag.startsWith('W/') ? kept.etag : kept.lastModified;
    }
  }
  p.onFile(range);
  log(`MP4 ranged: ${have} of ${total} bytes already on disk`);

  while (have < total) {
    if (job.cancelled) throw new Error('cancelled');
    const end = Math.min(have + MP4_CHUNK, total) - 1;
    await removeQuietly(chunkPath);
    const reqHeaders: Record<string, string> = { ...headers, Range: `bytes=${have}-${end}` };
    if (ifRange && have > 0) reqHeaders['If-Range'] = ifRange;
    ifRange = undefined;                                         // only the first piece after a resume
    const base = have;
    const task = FileSystem.createDownloadResumable(url, chunkPath, { headers: reqHeaders }, (d) => {
      onProgress(base + d.totalBytesWritten, total);
    });
    job.inflight.add(task);
    let res: FileSystem.FileSystemDownloadResult | undefined;
    try {
      res = await task.downloadAsync();
    } catch (e: any) {
      if (job.cancelled) throw new Error('cancelled');
      throw e;
    } finally {
      job.inflight.delete(task);
    }
    if (job.cancelled) { await removeQuietly(chunkPath); throw new Error('cancelled'); }
    if (!res) throw new Error('Transfer ended without a response');

    if (res.status === 416 && have >= total) break;
    if (res.status === 200 || res.status === 416) {
      // The server ignored the range, or the file is not the one kept: never append. Start over.
      await removeQuietly(chunkPath);
      if (base === 0) throw new Error('This server stopped honouring range requests');
      await removeQuietly(partPath);
      have = 0;
      p.onRestarted();
      continue;
    }
    if (res.status !== 206) {
      await removeQuietly(chunkPath);
      throw new Error(`Download failed (${res.status}). The stream link may have expired; try again.`);
    }
    const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(headerOf(res.headers, 'content-range') || '');
    if (!cr || Number(cr[1]) !== base || (cr[3] !== '*' && Number(cr[3]) !== total)) {
      await removeQuietly(chunkPath);
      if (base === 0) throw new Error('The server answered the wrong range');
      await removeQuietly(partPath);
      have = 0;
      p.onRestarted();
      continue;
    }

    const bytes = await new File(chunkPath).bytes();
    const f = new File(partPath);
    if (!f.exists) f.create({ intermediates: true });
    const h = f.open();
    try { h.offset = base; h.writeBytes(bytes); } finally { try { h.close(); } catch { /* closed */ } }
    await removeQuietly(chunkPath);
    have = base + bytes.length;
    if (sizeOnDisk(partPath) !== have) throw new Error('The saved part does not have the expected size');
    onProgress(have, total);
  }
  return sizeOnDisk(partPath);
}

// ─── Page sniffing ────────────────────────────────────────────────────────────

/** How long one load of a provider page gets to show its stream. Cold pages are slow. */
const SNIFF_DOWNLOAD_MS = 30_000;

/** Masters first: a captured variant playlist has no audio or quality choice, and alone it can be silent. */
function sniffRank(u: string): number {
  if (/\/(audio|subtitles?|subs)_[^/]*\.m3u8|\/(audio|subs|subtitles?)\/[^/]+\/index\.m3u8/i.test(u)) return 3;
  if (/master|\/playlist\//i.test(u)) return 0;
  return /index-s\d+p|video_\d+p|\/v\d+\/|audio_\d/i.test(u) ? 2 : 1;
}

/**
 * Candidate streams on a provider's embed page. The page is loaded in a hidden WebView job, the
 * way the picker did for the first episode; one more load if the first showed nothing, since a
 * cold page often needs it. Stops at once when the download is cancelled.
 */
async function sniffPage(embedUrl: string, job: Job): Promise<SniffedStream[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (job.cancelled) throw new Error('cancelled');
    const run = sniffEmbedJob(embedUrl, SNIFF_DOWNLOAD_MS, true);
    job.stops.add(run.cancel);
    let urls: string[];
    try { urls = await run.promise; } finally { job.stops.delete(run.cancel); }
    if (job.cancelled) throw new Error('cancelled');
    const ranked = urls.filter((u) => !isDecoyUrl(u) && sniffRank(u) < 3).sort((a, b) => sniffRank(a) - sniffRank(b));
    const usable = ranked.some((u) => sniffRank(u) === 0) ? ranked.filter((u) => sniffRank(u) < 2) : ranked;
    if (usable.length > 0) return usable.map((url) => ({ url, kind: kindOf(url) }));
  }
  throw new Error('no stream on the page');
}

// ─── Direct extraction (the player's plain-HTTP extractors) ───────────────────

/** One stream a download can try. */
export type DownloadCandidate = SniffedStream & {
  embedUrl: string;
  source: string;
  /** Audio language of this stream, when the server offers one stream per language. */
  language?: string;
  /** Subtitle tracks the server listed alongside this stream. */
  subtitles?: SubtitleTrack[];
};
type Candidate = DownloadCandidate;

type DirectExtractor = (p: {
  tmdbId: number | string; type: 'movie' | 'tv'; season?: number; episode?: number; imdbId?: string;
}) => Promise<ExtractedStreamData>;

const DIRECT_EXTRACTORS: Record<string, DirectExtractor> = {
  vidora: (p) => extractVidoraStream(p),
  vidrock: (p) => extractVidRockStream(p),
  vidlink: (p) => extractVidLinkStream(p),
  vidzee: (p) => extractVidzeeForPlayer(p),
};
/**
 * Viduki (multi-language) needs WebAssembly. Hermes builds without it run the same extractor in a
 * hidden page, as the player does (VideoPlayer's extractInWebView.viduki), which also yields its
 * per-language streams. The page needs a mounted HiddenWebJobsHost (the player or the download
 * picker); without one it times out and Viduki simply has nothing.
 */
const HAS_WASM = typeof WebAssembly !== 'undefined';
DIRECT_EXTRACTORS.viduki = async (p) => {
  if (HAS_WASM) return extractVidukiStream(p);
  const result = await runPageScript<any>(
    VIDUKI_BRIDGE_PAGE,
    getVidukiWasmExtractorScript({ tmdbId: p.tmdbId, imdbId: p.imdbId, type: p.type, season: p.season, episode: p.episode }),
    (data) => data?.type === 'VIDUKI_SUCCESS' ? data.result : data?.type === 'VIDUKI_ERROR' ? null : undefined,
    null,
    20000,
  );
  if (!result?.streamUrls?.length) return { success: false, providerId: 'viduki', error: 'No stream found on Viduki' };
  return {
    success: true,
    providerId: 'viduki',
    streamUrls: result.streamUrls,
    languages: result.languages,
    selectedLanguage: result.selectedLanguage,
    subtitles: result.subtitles,
  };
};
/** Fallback order when the chosen server has no direct extractor or it found nothing. */
const DIRECT_PROVIDER_ORDER = ['vidora', 'vidrock', 'vidlink', 'vidzee', ...(HAS_WASM ? ['viduki'] : [])];
const DIRECT_TIMEOUT_MS = 25_000;

const kindOf = (url: string): 'hls' | 'mp4' =>
  /\.mp4(\?|$)/i.test(url) && !/\.m3u8/i.test(url) ? 'mp4' : 'hls';

/**
 * Stream candidates from one server's direct extractor. The preferred audio language's stream
 * comes first when the server offers per-language streams (Vidora does).
 */
async function directCandidates(
  providerId: string,
  media: { tmdbId: number | string; mediaType: 'movie' | 'tv'; season?: number; episode?: number; imdbId?: string },
  language: string | undefined,
): Promise<Candidate[]> {
  const extractor = DIRECT_EXTRACTORS[providerId];
  if (!extractor) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const res = await Promise.race([
    extractor({ tmdbId: media.tmdbId, type: media.mediaType, season: media.season, episode: media.episode, imdbId: media.imdbId }),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('extraction timed out')), DIRECT_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
  if (!res?.success) throw new Error(res?.error || 'no stream');

  const page = res.embedUrl || resolvePlayerBaseUrl(providerId, res.streamUrls?.[0], undefined);
  const want = canonAudioLang(language);
  const langs = [...(res.languages ?? [])].filter((l) => l?.url);
  if (want) langs.sort((a, b) => Number(canonAudioLang(b.language) === want) - Number(canonAudioLang(a.language) === want));

  const out: Candidate[] = [];
  const seen = new Set<string>();
  const subtitles = (res.subtitles ?? []).filter((t) => t?.url);
  const add = (url: string, headers?: Record<string, string>) => {
    if (!url || seen.has(url) || !/^https?:/i.test(url)) return;
    seen.add(url);
    const lang = langs.find((l) => l.url === url);
    out.push({
      url,
      kind: kindOf(url),
      headers: headers ?? lang?.headers,
      embedUrl: page,
      source: providerId,
      language: lang?.language,
      subtitles,
    });
  };
  for (const l of langs) add(l.url, l.headers);
  for (const u of res.streamUrls ?? []) add(u);
  return out;
}

// ─── Main entry point ─────────────────────────────────────────────────────────

/** The audio language last picked for this title in the player, used to choose a rendition. */
export function preferredLanguageFor(tmdbId: number | string, mediaType: 'movie' | 'tv'): string | undefined {
  const saved = getTitleSettings(titleSettingsKey(mediaType, tmdbId)).language;
  if (saved) return saved;
  try {
    const h = useHistoryStore.getState().history.find((x) => x.type === mediaType && historyMatches(x, tmdbId));
    return h?.selectedLanguage || undefined;
  } catch {
    return undefined;
  }
}

export interface StartParams {
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  title: string;
  posterPath: string;
  season?: number;
  episode?: number;
  imdbId?: string;
  /** Preferred audio language; defaults to the one last used for this title. */
  language?: string;
  /** Server to use; defaults to the one selected in the player. */
  providerId?: string;
  /** Streams found by checkDownloadSources for this title, tried before extracting again. */
  source?: DownloadSourceOption;
  /** Tallest video wanted, e.g. 720; the best available when unset. */
  maxHeight?: number;
  /** Subtitle tracks to save with the video (labels such as "English"), where the server has them. */
  subtitleLangs?: string[];
}

/**
 * Run one download. `resume` continues what an earlier run of the same row kept (segments already
 * on disk, bytes already written) instead of starting over; it is only set by the queue for a row
 * the user resumed.
 */
export async function startDownload(params: StartParams, opts: { resume?: boolean } = {}): Promise<void> {
  const { mediaType, title, posterPath, season, episode } = params;
  // `titleId` is the identity (it may be an IMDb "tt…" id, for a title TMDB does not carry) and is
  // what the download key, the file name and the saved row use. `tmdbId` is what servers are
  // addressed by: resolved from the IMDb id and cached for the session, so a whole season costs
  // one lookup rather than one per episode. 0 means TMDB has no record, and buildEmbedUrl then
  // asks with the IMDb id instead.
  const titleId = params.tmdbId;
  const imdbId = params.imdbId || (isImdbId(titleId) ? String(titleId) : undefined);
  const tmdbId = isImdbId(titleId)
    ? await getTmdbId(String(titleId), mediaType)
    : Number(titleId) || 0;
  const key = buildDownloadKey({ tmdbId: titleId, mediaType, season, episode });
  const store = useDownloadStore.getState();

  // Guard: already running, or completed with a local file.
  if (jobs.has(key)) return;
  const existing = store.downloads.find((d) => d.key === key);
  if (existing?.status === 'completed' && existing.localUri) return;
  // Paused rows are only continued by Resume (the queue passes `resume`).
  if (existing?.status === 'paused' && !opts.resume) return;
  const resume = !!opts.resume && !!existing?.request;

  const providers = useProviderStore.getState().providers;
  const selectedId = params.providerId || params.source?.providerId || useProviderStore.getState().selectedProviderId;
  const provider = providers.find((p) => p.id === selectedId) || providers[0];
  if (!provider) throw new Error('No provider available');
  const template = mediaType === 'tv' ? provider.tvUrl : provider.movieUrl;
  const embedUrl = buildEmbedUrl(template, { tmdbId, imdbId, season, episode });
  const language = params.language || preferredLanguageFor(titleId, mediaType);

  // Files an earlier row for this key still points at (a failed or interrupted run, or an older
  // copy): retired only once the new copy is safely in place. Saved with the row, so a resume
  // after a restart still knows them.
  const previousFiles = existing?.request?.staleFiles
    ?? [existing?.folderUri, existing?.localUri, existing?.subtitleUri, ...(existing?.subtitles ?? []).map((t) => t.uri)].filter(isInsideDownloads);

  const job = newJob(key);
  jobs.set(key, job);

  const request: DownloadRequest = {
    providerId: params.providerId ?? existing?.request?.providerId,
    imdbId,
    language,
    maxHeight: params.maxHeight,
    subtitleLangs: params.subtitleLangs,
    source: params.source ? {
      providerId: params.source.providerId,
      providerName: params.source.providerName,
      candidates: params.source.candidates.map(savedStream),
      languages: params.source.languages,
      subtitles: params.source.subtitles?.map((t) => ({ url: t.url, label: t.label, lang: t.lang })),
    } : existing?.request?.source,
    chosen: existing?.request?.chosen,
    staleFiles: previousFiles,
    order: existing?.request?.order ?? nextOrder(),
    mp4: existing?.request?.mp4,
    videoReady: existing?.request?.videoReady,
  };

  if (resume) {
    // Keep the row's progress and sizes: the bar must not fall back while the stream is found again.
    store.updateDownload(key, { status: 'downloading', stage: 'waiting', speed: 0, error: undefined, request: { ...request, resuming: false } });
  } else {
    store.addDownload({
      key,
      tmdbId: titleId,
      title,
      poster_path: posterPath,
      media_type: mediaType,
      season,
      episode,
      downloadUrl: embedUrl,
      status: 'downloading',
      stage: 'waiting',
      progress: 0,
      language,
      request,
    });
  }

  const fileBase = fileBaseOf(mediaType, title, titleId, season, episode);
  const workDir = workDirOf(key);
  const partPath = partPathOf({ key, media_type: mediaType, title, tmdbId: titleId, season, episode });
  const chunkPath = `${partPath}.chunk`;

  // Throttled progress → store.
  let lastPush = 0;
  const push = (patch: Partial<DownloadItem>, force = false) => {
    if (job.cancelled) return;
    const now = Date.now();
    if (!force && now - lastPush < PROGRESS_THROTTLE_MS) return;
    lastPush = now;
    useDownloadStore.getState().updateDownload(key, patch);
  };

  try {
    const io = createIo(job);
    await ensureDownloadsDir();
    const errors: string[] = [];
    // A fresh run starts from nothing; only a resume keeps what an earlier run left.
    if (!resume) {
      await removeQuietly(workDir);
      await removeQuietly(partPath);
      await removeQuietly(chunkPath);
    }
    const noteRow = (note: string) => push({ note }, true);

    // The video is already in place and only the subtitle step was cut short: finish just that.
    if (resume && existing?.request?.videoReady && existing.localUri && existing.request.chosen && (await exists(existing.localUri))) {
      const candidate = candidateOf(existing.request.chosen);
      const base = existing.folderUri ? `${existing.folderUri}subtitle` : existing.localUri.replace(/\.mp4$/i, '');
      push({ stage: 'finalizing' }, true);
      const subtitles = await saveSubtitles(candidate, params.subtitleLangs, base, { tmdbId, mediaType, season, episode, imdbId });
      await retire(previousFiles, [existing.folderUri ?? existing.localUri, existing.localUri, ...subtitles.map((t) => t.uri)]);
      finish(key, { subtitles, subtitleUri: undefined });
      return;
    }

    /** Try each candidate in turn; true once one produced a complete download. */
    const tryCandidates = async (candidates: Candidate[]): Promise<boolean> => {
      for (const candidate of candidates) {
        if (job.cancelled) throw new Error('cancelled');
        for (const mode of headerModesFor(candidate.url, candidate.embedUrl, candidate.headers)) {
          const headersFor = makeHeadersFor(candidate.embedUrl, candidate.headers, mode);
          try {
            patchRequest(key, { chosen: savedStream(candidate) });
            if (candidate.kind === 'mp4') {
              const mp4Headers = headersFor(candidate.url);
              const probe = await probeMp4(candidate.url, mp4Headers);
              if (probe.status === 401 || probe.status === 403) throw new Error(`MP4 refused (${probe.status})`);
              if (probe.size !== null && probe.size < MIN_MP4_BYTES) {
                const mb = (probe.size / 1024 / 1024).toFixed(1);
                errors.push(`MP4 was a ${mb} MB demo/trailer`);
                break;                                                // not a header problem
              }
              log(`MP4 (${mode}) ${candidate.url.substring(0, 90)}`);
              const smooth = createSpeedSmoother();
              const onMp4Progress = (written: number, total: number) => push({
                progress: total > 0 ? Math.min(written / total, 0.99) : 0,
                downloadedBytes: written,
                totalBytes: total > 0 ? total : undefined,
                speed: smooth(written),
              });
              // In ranged pieces when the server answers Range (so a pause keeps what was fetched),
              // otherwise as one transfer that cannot be continued.
              const range = await probeRange(candidate.url, mp4Headers);
              let size: number;
              if (range) {
                size = await downloadMp4Ranged({
                  job, url: candidate.url, headers: mp4Headers, partPath, chunkPath, range,
                  kept: resume ? existing?.request?.mp4 : undefined,
                  resume,
                  onProgress: onMp4Progress,
                  onRestarted: () => noteRow('The file changed since it was paused, so it started over'),
                  onFile: (info) => patchRequest(key, { mp4: info }),
                });
              } else {
                job.unresumable = true;
                size = await downloadMp4({ job, url: candidate.url, headers: mp4Headers, partPath, onProgress: onMp4Progress });
              }
              if (size < MIN_FILE_BYTES) {
                await removeQuietly(partPath);
                errors.push(`MP4 produced only ${(size / 1024 / 1024).toFixed(2)} MB`);
                break;
              }
              // Same size as the server said, or the file is cut short.
              const expected = range?.total ?? probe.size;
              if (expected && size !== expected) {
                await removeQuietly(partPath);
                throw new Error(`Download incomplete (${size} of ${expected} bytes)`);
              }
              push({ stage: 'finalizing', progress: 0.99, speed: 0 }, true);
              const finalPath = `${DOWNLOADS_DIR}${fileBase}.mp4`;
              await removeQuietly(finalPath);
              await FileSystem.moveAsync({ from: partPath, to: finalPath });
              useDownloadStore.getState().updateDownload(key, { localUri: finalPath, folderUri: undefined, sizeBytes: size });
              patchRequest(key, { videoReady: true });
              const subtitles = await saveSubtitles(candidate, params.subtitleLangs, `${DOWNLOADS_DIR}${fileBase}`, { tmdbId, mediaType, season, episode, imdbId });
              await retire(previousFiles, [finalPath, ...subtitles.map((t) => t.uri)]);
              finish(key, { localUri: finalPath, folderUri: undefined, sizeBytes: size, subtitles, subtitleUri: undefined });
              log(`Download complete: ${finalPath}`);
              return true;
            }

            const finalDir = `${DOWNLOADS_DIR}${fileBase}/`;
            const smooth = createSpeedSmoother();
            let lastWaiting = false;
            const result = await downloadHls({
              url: candidate.url,
              io,
              headersFor,
              workDir,
              finalDirUri: toFileUri(finalDir),
              concurrency: HLS_CONCURRENCY,
              language,
              minSegments: MIN_SEGMENT_COUNT,
              maxHeight: params.maxHeight,
              resume,
              manifestTag: `${candidate.source}|${language ?? ''}`,
              onRestarted: () => noteRow('The stream changed since it was paused, so it started over'),
              isCancelled: () => job.cancelled,
              log,
              onProgress: (p) => {
                const flip = p.waitingForNetwork !== lastWaiting;
                lastWaiting = p.waitingForNetwork;
                push({
                  // Leave the last 2% for moving the files into place.
                  progress: Math.min((p.percent / 100) * 0.98, 0.98),
                  downloadedBytes: p.downloadedBytes,
                  totalBytes: p.totalBytes || undefined,
                  speed: p.waitingForNetwork ? 0 : smooth(p.downloadedBytes),
                  waitingForNetwork: p.waitingForNetwork,
                }, flip);
              },
            });
            if (result.totalBytes < MIN_FILE_BYTES) {
              throw new Error(`HLS produced only ${(result.totalBytes / 1024 / 1024).toFixed(2)} MB`);
            }
            if (job.cancelled) throw new Error('cancelled');

            push({ stage: 'finalizing', progress: 0.99, speed: 0, waitingForNetwork: false }, true);
            // Swap the finished folder in. The old copy (if any) goes only now.
            await removeQuietly(finalDir);
            await removeQuietly(`${workDir}manifest.json`);
            await FileSystem.moveAsync({ from: workDir, to: finalDir });
            const localUri = `${finalDir}${result.playlistName}`;
            useDownloadStore.getState().updateDownload(key, { localUri, folderUri: finalDir, sizeBytes: result.totalBytes });
            patchRequest(key, { videoReady: true });
            const subtitles = await saveSubtitles(candidate, params.subtitleLangs, `${finalDir}subtitle`, { tmdbId, mediaType, season, episode, imdbId });
            await retire(previousFiles, [finalDir, localUri]);
            finish(key, {
              localUri,
              folderUri: finalDir,
              subtitles,
              subtitleUri: undefined,
              sizeBytes: result.totalBytes,
              durationSeconds: result.durationSeconds > 0 ? result.durationSeconds : undefined,
              quality: result.height ? `${result.height}p` : undefined,
              language: result.audioName || language,
            });
            log(`Download complete: ${finalDir} (${hostOf(candidate.url)})`);
            return true;
          } catch (err: any) {
            const msg = String(err?.message ?? err);
            if (job.cancelled || msg === 'cancelled') throw new Error('cancelled');
            // A resume keeps what it has: the link may simply have expired.
            if (!resume) {
              await removeQuietly(workDir);
              await removeQuietly(partPath);
              await removeQuietly(chunkPath);
            }
            errors.push(`${candidate.kind}: ${msg}`);
            console.warn(`[DownloadService] ${candidate.kind} (${mode}) failed: ${msg} (${candidate.url.slice(0, 100)})`);
            // Only a refusal is worth repeating with the other header set.
            if (!isRefusal(msg)) break;
          }
        }
      }
      return false;
    };

    // Sources, fastest and most reliable first. The direct extractors are the plain-HTTP ones the
    // player uses (desktop downloads likewise start from the player's extraction, not a sniffer):
    // the chosen server's first, then the others. The hidden-WebView sniffer is the last resort.
    const directOrder = [provider.id, ...DIRECT_PROVIDER_ORDER.filter((id) => id !== provider.id)]
      .filter((id) => !!DIRECT_EXTRACTORS[id]);
    const chosen = params.source;
    const pageSniffer = {
      label: `${provider.id} (page sniffer)`,
      rank: true,
      get: async () => (await sniffPage(embedUrl, job)).map((s) => ({ ...s, embedUrl, source: 'sniffer' })),
    };
    // A resume uses the stream it was on, and if that no longer answers, searches again on the SAME
    // server only: never another server, never another language, so what is kept still fits.
    const saved = request.chosen;
    const sameServer = saved && saved.source !== 'sniffer' ? saved.source : provider.id;
    const pageUrl = saved?.source === 'sniffer' ? saved.embedUrl : embedUrl;
    const sameLanguage = (list: Candidate[]) => {
      const want = canonAudioLang(saved?.language);
      return want ? list.filter((c) => !c.language || canonAudioLang(c.language) === want) : list;
    };
    const resumeSniffer = {
      label: `${sameServer} (page sniffer)`,
      rank: true,
      get: async () => (await sniffPage(pageUrl, job)).map((x) => ({ ...x, embedUrl: pageUrl, source: 'sniffer' })),
    };
    const resumeSources: { label: string; get: () => Promise<Candidate[]>; rank: boolean }[] = [
      ...(saved ? [{ label: 'saved stream', rank: false, get: async () => [candidateOf(saved)] }] : []),
      ...(DIRECT_EXTRACTORS[sameServer] ? [{
        label: sameServer,
        rank: false,
        get: async () => sameLanguage(orderByLanguage(await directCandidates(sameServer, { tmdbId, mediaType, season, episode, imdbId }, language), language)),
      }] : []),
      ...(saved?.source === 'sniffer' || !DIRECT_EXTRACTORS[sameServer] ? [resumeSniffer] : []),
    ];
    const sources: { label: string; get: () => Promise<Candidate[]>; rank: boolean }[] = resume ? resumeSources : [
      // Streams the picker already found. They can expire while the sheet sat open, so the
      // usual extraction chain still follows.
      ...(chosen && chosen.candidates.length > 0 ? [{
        label: `${chosen.providerId} (checked)`,
        rank: chosen.candidates.every((c) => c.source === 'sniffer'),
        get: async () => orderByLanguage(chosen.candidates, language)
          .map((c) => (c.subtitles?.length ? c : { ...c, subtitles: chosen.subtitles })),
      }] : []),
      // The server the viewer chose goes first — for every episode of a batch, not just the one
      // the picker checked. A server with no direct extractor (VidFast) can only be read through
      // its page sniffer, which used to sit LAST behind every other server's extractor: each
      // later episode then spent minutes on "Finding a stream" (up to 25 s per direct extractor,
      // then a 60 s sniff, retried once) before ever trying the server that was picked.
      ...(DIRECT_EXTRACTORS[provider.id] ? [] : [pageSniffer]),
      ...directOrder.map((id) => ({
        label: id,
        rank: false,
        get: async () => orderByLanguage(await directCandidates(id, { tmdbId, mediaType, season, episode, imdbId }, language), language),
      })),
      // Last resort for servers that do have a direct extractor (their page may still work).
      ...(DIRECT_EXTRACTORS[provider.id] ? [pageSniffer] : []),
    ];

    for (const source of sources) {
      if (job.cancelled) throw new Error('cancelled');
      push({ stage: 'finding' }, true);
      let found: Candidate[];
      try {
        found = await source.get();
      } catch (err: any) {
        if (job.cancelled || err?.message === 'cancelled') throw new Error('cancelled');
        errors.push(`${source.label}: ${err?.message ?? err}`);
        log(`${source.label}: no stream (${err?.message ?? err})`);
        continue;
      }
      if (job.cancelled) throw new Error('cancelled');
      let candidates = found.filter((s) => !isDecoyUrl(s.url));
      if (candidates.length === 0) {
        errors.push(`${source.label}: no stream`);
        continue;
      }
      log(`${source.label}: ${candidates.length} candidate(s)`);
      push({ stage: 'downloading' }, true);

      // Rank sniffed HLS longest-first: a preview/teaser can surface before the real episode.
      if (source.rank) {
        const hlsCands = candidates.filter((c) => c.kind === 'hls');
        const mp4Cands = candidates.filter((c) => c.kind !== 'hls');
        if (hlsCands.length > 1) {
          const scored = await Promise.all(hlsCands.map(async (c) => ({
            cand: c,
            seconds: await estimateHlsSeconds(c.url, io, makeHeadersFor(c.embedUrl, c.headers, headerModesFor(c.url, c.embedUrl, c.headers)[0])),
          })));
          const known = scored.filter((x) => x.seconds).sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
          const unknown = scored.filter((x) => !x.seconds);
          candidates = [...known, ...unknown].map((x) => x.cand).concat(mp4Cands);
        }
      }

      if (await tryCandidates(candidates)) return;
    }

    const detail = [...new Set(errors)].slice(0, 3).join(' · ');
    throw new Error(`Couldn't download this title (${detail || 'no stream found'}). Try again later or pick another server.`);
  } catch (err: any) {
    if (job.cancelled || err?.message === 'cancelled') {
      if (job.pausing) {
        // The row was already marked Paused when the user asked. A transfer that cannot be continued
        // (no Range support) keeps nothing, and the row says so.
        if (job.unresumable) {
          job.keep = false;
          useDownloadStore.getState().updateDownload(key, {
            progress: 0, downloadedBytes: undefined, totalBytes: undefined,
            note: 'This server cannot continue a partial download, so Resume starts it over',
          });
        }
        // A direct MP4 keeps whole pieces only: show what is really on disk, so the bar does not
        // promise bytes the resume will fetch again.
        const total = useDownloadStore.getState().downloads.find((d) => d.key === key)?.request?.mp4?.total;
        const kept = sizeOnDisk(partPath);
        if (total && !job.unresumable) {
          useDownloadStore.getState().updateDownload(key, { downloadedBytes: kept, totalBytes: total, progress: Math.min(kept / total, 0.99) });
        }
        return;
      }
      useDownloadStore.getState().updateDownload(key, { status: 'cancelled' });
      return;
    }
    // A resume that could not go on (the link expired and the server has nothing now): the part is
    // kept and the row stays Paused with the reason, for the user to try again.
    if (resume && !job.cancelled) {
      console.warn('[DownloadService] Resume could not continue:', err?.message ?? err);
      job.keep = true;
      useDownloadStore.getState().updateDownload(key, {
        status: 'paused', stage: undefined, speed: 0, waitingForNetwork: false,
        note: `Could not continue yet (${String(err?.message ?? err).replace(/^Couldn't download this title \(/, '').replace(/\)\. Try again.*$/, '').slice(0, 140)}). What was saved is kept. Tap Resume to try again.`,
      });
      return;
    }
    console.warn('[DownloadService] Download failed:', err?.message ?? err);
    useDownloadStore.getState().updateDownload(key, {
      status: 'error',
      stage: undefined,
      progress: 0,
      speed: 0,
      waitingForNetwork: false,
      error: String(err?.message ?? err),
    });
    throw err;
  } finally {
    jobs.delete(key);
    // Kept for a pause (or a resume that could not go on); otherwise nothing of this run stays.
    if (!job.keep) {
      await removeQuietly(workDir);
      await removeQuietly(partPath);
      await removeQuietly(chunkPath);
    }
    // The next queued download, or one resumed while this one was still stopping.
    setTimeout(pumpQueue, 0);
  }
}

function finish(key: string, patch: Partial<DownloadItem>) {
  useDownloadStore.getState().updateDownload(key, {
    ...patch,
    status: 'completed',
    stage: undefined,
    progress: 1,
    speed: 0,
    waitingForNetwork: false,
    error: undefined,
    note: undefined,
    request: undefined,
    downloadedBytes: undefined,
    totalBytes: undefined,
  });
}

/** Delete the files of an earlier copy that the new one replaces (never the new one's own). */
async function retire(previous: string[], keep: string[]) {
  const norm = (u: string) => u.replace(/\/+$/, '');
  const keepSet = new Set(keep.map(norm));
  for (const p of previous) {
    if (keepSet.has(norm(p))) continue;
    // A playlist inside a folder we keep is part of the new copy.
    if (keep.some((k) => norm(p).startsWith(norm(k) + '/'))) continue;
    await removeQuietly(p);
  }
}

// ─── Files of finished downloads ──────────────────────────────────────────────

/**
 * Where a stored path lives now. iOS moves the app container (a new UUID in the path) on app
 * updates and restores, so an absolute path saved by an earlier build can point nowhere. The part
 * after "/Downloads/" is stable; rebuild the rest from the current documents folder.
 */
function rebase(uri: string): string {
  const marker = '/Downloads/';
  const i = uri.indexOf(marker);
  if (i < 0) return uri;
  return DOWNLOADS_DIR + uri.slice(i + marker.length);
}

/**
 * The path to hand the offline player, or null when the file is gone. For HLS downloads this also
 * repoints the local playlists (they hold absolute file:// URIs) at the current container, so a
 * download made before an app update still plays.
 */
export async function resolvePlayableUri(item: Pick<DownloadItem, 'key' | 'localUri' | 'folderUri'>): Promise<string | null> {
  if (!item.localUri) return null;
  const candidates = [item.localUri, rebase(item.localUri)];
  let found: string | null = null;
  for (const c of candidates) if (await exists(c)) { found = c; break; }
  if (!found) return null;

  if (/\.m3u8$/i.test(found)) {
    const folder = found.slice(0, found.lastIndexOf('/') + 1);
    const prefix = toFileUri(DOWNLOADS_DIR);
    try {
      const names = (await FileSystem.readDirectoryAsync(folder)).filter((n) => /\.m3u8$/i.test(n));
      for (const n of names) {
        const p = folder + n;
        const text = await FileSystem.readAsStringAsync(p);
        const fixed = text.replace(/file:\/\/[^\s"]*?\/Downloads\//g, prefix);
        if (fixed !== text) await FileSystem.writeAsStringAsync(p, fixed);
      }
    } catch (e: any) {
      console.warn('[DownloadService] Could not check playlist paths:', e?.message ?? e);
    }
  }

  if (found !== item.localUri) {
    const folderUri = item.folderUri ? rebase(item.folderUri) : undefined;
    useDownloadStore.getState().updateDownload(item.key, { localUri: found, folderUri });
  }
  return found;
}

/** The subtitle files saved with a download that are still there, as player tracks. */
async function savedSubtitles(item: Pick<DownloadItem, 'subtitles' | 'subtitleUri'>): Promise<SubtitleTrack[]> {
  const listed = item.subtitles?.length
    ? item.subtitles
    : item.subtitleUri ? [{ label: 'English', lang: 'en', uri: item.subtitleUri }] : [];
  const out: SubtitleTrack[] = [];
  for (const t of listed) {
    for (const c of [t.uri, rebase(t.uri)]) {
      if (await exists(c)) { out.push({ label: t.label.length <= 3 ? resolveSubtitleLanguage(t.label) : t.label, lang: t.lang, url: toFileUri(c) }); break; }
    }
  }
  return out;
}

/** The finished download for a title or episode, if there is one. */
export function completedDownload(key: string): DownloadItem | undefined {
  return useDownloadStore.getState().downloads.find((d) => d.key === key && d.status === 'completed' && !!d.localUri);
}

/** The finished download that follows `item`: the next episode, or the first of the next season. */
export function nextDownloadedEpisode(item: DownloadItem): DownloadItem | undefined {
  if (item.media_type !== 'tv' || !item.season || !item.episode) return undefined;
  const at = (season: number, episode: number) =>
    completedDownload(buildDownloadKey({ tmdbId: item.tmdbId, mediaType: 'tv', season, episode }));
  return at(item.season, item.episode + 1) ?? at(item.season + 1, 1);
}

/** What the player needs to play a download, or null when its files are gone. */
export async function offlineSource(item: DownloadItem): Promise<{ uri: string; subtitles: SubtitleTrack[] } | null> {
  const uri = await resolvePlayableUri(item);
  return uri ? { uri: toFileUri(uri), subtitles: await savedSubtitles(item) } : null;
}

/** Remove a download's files (cancelling it first if it is still running). Never touches anything outside Downloads/. */
export async function deleteDownloadFiles(item: Pick<DownloadItem, 'key' | 'localUri' | 'folderUri' | 'subtitleUri' | 'subtitles' | 'status'>): Promise<void> {
  if (jobs.has(item.key) || item.status === 'downloading' || item.status === 'paused') await cancelDownload(item.key);
  for (const uri of [item.folderUri, item.localUri, item.subtitleUri, ...(item.subtitles ?? []).map((t) => t.uri)]) {
    if (!uri) continue;
    await removeQuietly(uri);
    await removeQuietly(rebase(uri));
  }
}

/**
 * Nothing is downloading when the app starts, so any `.tmp_*` folder or `.part.mp4` in the
 * downloads folder was left by a run that was cut off (app killed, crash, phone restarted).
 * Remove them, or they sit there taking space forever.
 */
export async function sweepInterruptedLeftovers(): Promise<void> {
  if (jobs.size > 0) return;
  try {
    // The saved rows must be loaded first: a paused download's part must survive this sweep.
    const persist = (useDownloadStore as any).persist;
    if (persist && !persist.hasHydrated()) {
      await new Promise<void>((resolve) => { const off = persist.onFinishHydration(() => { off?.(); resolve(); }); });
    }
    const keep = new Set<string>();
    for (const d of useDownloadStore.getState().downloads) {
      if (d.status !== 'paused' && d.status !== 'downloading') continue;
      keep.add(`.tmp_${safeKeyOf(d.key)}`);
      const part = partPathOf(d).slice(DOWNLOADS_DIR.length);
      keep.add(part);
      keep.add(`${part}.chunk`);
    }
    if (!(await exists(DOWNLOADS_DIR))) return;
    for (const name of await FileSystem.readDirectoryAsync(DOWNLOADS_DIR)) {
      if (name.startsWith('.tmp_') || /\.part\.mp4(\.chunk)?$/i.test(name)) {
        if (jobs.size > 0) return;                          // a download started meanwhile
        if (keep.has(name)) continue;                       // belongs to a paused download
        const uri = `${DOWNLOADS_DIR}${name}`;
        // Only what an earlier run of the app left. Anything written since this JS runtime started
        // belongs to a download still going: in development a hot reload re-runs this sweep with a
        // fresh (empty) job list while the old download keeps writing, and deleting its folder
        // made it fail over to another stream.
        try {
          const info = await FileSystem.getInfoAsync(uri);
          const modifiedMs = info.exists && info.modificationTime ? info.modificationTime * 1000 : 0;
          if (modifiedMs >= RUNTIME_STARTED_AT - 2000) continue;
        } catch { /* unreadable: treat as a leftover */ }
        await removeQuietly(uri);
      }
    }
  } catch { /* folder unreadable: nothing to sweep */ }
}

// ─── Subtitles ────────────────────────────────────────────────────────────────

/** A server's subtitle tracks, as the player lists them (see fetchSubtitlesForTitle). */
async function subtitlesFor(media: MediaRef, providerId: string | undefined, embedUrl: string | undefined, own: SubtitleTrack[] | undefined): Promise<SubtitleTrack[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const subs = await Promise.race([
    fetchSubtitlesForTitle({
      tmdbId: media.tmdbId,
      imdbId: media.imdbId,
      type: media.mediaType,
      season: media.season,
      episode: media.episode,
      defaultSubs: own ?? [],
      providerId,
      embedUrl,
    }),
    new Promise<SubtitleTrack[]>((resolve) => { timer = setTimeout(() => resolve(own ?? []), 15000); }),
  ]).finally(() => clearTimeout(timer));
  return (subs ?? []).filter((t) => t?.url);
}

/** The track in `tracks` for language `lang` ("en", "English"...), if any. */
export function pickSubtitle(tracks: SubtitleTrack[] | undefined, lang: string | undefined): SubtitleTrack | undefined {
  const want = canonAudioLang(lang);
  if (!want || !tracks?.length) return undefined;
  // The exact track picked ("Portuguese (BR)"), else any track in that language.
  return tracks.find((t) => (t.label || t.lang) === lang)
    ?? tracks.find((t) => canonAudioLang(t.lang) === want || canonAudioLang(t.label) === want);
}

/**
 * Save the subtitle tracks for `langs` next to a finished download. `base` is the path without the
 * track number and extension. Never fails the download: a track that is missing or unreadable is
 * simply left out.
 */
async function saveSubtitles(candidate: Candidate, langs: string[] | undefined, base: string, media: MediaRef): Promise<NonNullable<DownloadItem['subtitles']>> {
  if (!langs?.length) return [];
  let tracks = candidate.subtitles;
  // A season episode, or a server whose page listed none: ask the way the player does.
  if (langs.some((l) => !pickSubtitle(tracks, l))) {
    try {
      const more = await subtitlesFor(media, candidate.source === 'sniffer' ? undefined : candidate.source, candidate.embedUrl, candidate.subtitles);
      if (more.length > 0) tracks = more;
    } catch { /* keep what the stream listed */ }
  }
  const picked: SubtitleTrack[] = [];
  for (const lang of langs) {
    const track = pickSubtitle(tracks, lang);
    if (!track) log(`No ${lang} subtitle offered for this title`);
    else if (!picked.includes(track)) picked.push(track);
  }
  const saved = await Promise.all(picked.map(async (track, i) => {
    const uri = await saveSubtitleFile(candidate, track, `${base}_${i + 1}`);
    return uri ? { label: track.label || track.lang, lang: track.lang, uri } : null;
  }));
  return saved.filter((t): t is NonNullable<typeof t> => !!t);
}

async function saveSubtitleFile(candidate: Candidate, track: SubtitleTrack, base: string): Promise<string | undefined> {
  const modes = headerModesFor(track.url, candidate.embedUrl, candidate.headers);
  for (const mode of modes) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const r = await fetch(track.url, { headers: makeHeadersFor(candidate.embedUrl, candidate.headers, mode)(track.url), signal: ctrl.signal })
        .finally(() => clearTimeout(timer));
      if (!r.ok) continue;
      const text = await r.text();
      // A real subtitle has cues; an HTML error page or an empty body is not worth keeping.
      if (text.length < 40 || !/-->/.test(text)) continue;
      const ext = /^﻿?WEBVTT/.test(text.trimStart()) ? 'vtt' : 'srt';
      const path = `${base}.${ext}`;
      await FileSystem.writeAsStringAsync(path, text);
      log(`Subtitle saved (${track.label || track.lang})`);
      return path;
    } catch { /* try the other header set */ }
  }
  console.warn('[DownloadService] Subtitle could not be saved:', track.label || track.lang);
  return undefined;
}

// ─── Source check (the download picker) ───────────────────────────────────────

export interface DownloadSourceOption {
  providerId: string;
  providerName: string;
  /** Streams found, best first. */
  candidates: Candidate[];
  /** Audio languages this server offers as separate streams (Vidora, FilmU, Viduki). */
  languages: string[];
  /** Subtitle tracks listed by the server. */
  subtitles: SubtitleTrack[];
}

export type SourceCheckState = 'checking' | 'found' | 'none';

export interface MediaRef {
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}

/** The server measured fastest for downloads; listed first whenever it has the title. */
const FASTEST_PROVIDER_ID = 'vidrock';
/** How long a server checked through its embed page gets to show a stream. */
const SNIFF_CHECK_MS = 15_000;

/** Options in display order: the fastest server first, then the richest. */
export function rankSourceOptions(options: DownloadSourceOption[]): DownloadSourceOption[] {
  const score = (o: DownloadSourceOption) =>
    o.languages.length * 3 + Math.min(o.candidates.length, 3) * 2 + (o.subtitles.length > 0 ? 1 : 0)
    + (o.candidates.some((c) => c.kind === 'hls') ? 1 : 0);
  return [...options].sort((a, b) => {
    const af = a.providerId === FASTEST_PROVIDER_ID ? 1 : 0;
    const bf = b.providerId === FASTEST_PROVIDER_ID ? 1 : 0;
    return bf - af || score(b) - score(a);
  });
}

/** Servers the picker checks, in list order. */
export function downloadServers(): { id: string; name: string }[] {
  const providers = useProviderStore.getState().providers;
  return RACEABLE_SERVERS
    .map((id) => providers.find((p) => p.id === id && p.enabled))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => ({ id: p.id, name: p.name.replace(/\(.*\)$/, '').trim() }));
}

/**
 * Ask every server for this title at once, as desktop's download dialog does. Plain-HTTP servers
 * are asked directly; the others load their embed page in a hidden WebView (a few at a time; see
 * HiddenWebJobs) and report the streams it requests. `onUpdate` fires as each server answers.
 */
export function checkDownloadSources(
  media: MediaRef,
  onUpdate: (states: Record<string, SourceCheckState>, found: DownloadSourceOption[]) => void,
): { done: Promise<DownloadSourceOption[]>; cancel: () => void } {
  let cancelled = false;
  // Page sniffs still waiting or loading when the picker closes: stopped, so they do not hold the
  // page pool against the download that starts next.
  const stops = new Set<() => void>();
  const servers = downloadServers();
  const providers = useProviderStore.getState().providers;
  const language = preferredLanguageFor(media.tmdbId, media.mediaType);
  const states: Record<string, SourceCheckState> = {};
  const found: DownloadSourceOption[] = [];
  servers.forEach((s) => { states[s.id] = 'checking'; });
  // Fresh objects each time, so a list filled in later (subtitles) re-renders the picker.
  const emit = () => { if (!cancelled) onUpdate({ ...states }, rankSourceOptions(found).map((o) => ({ ...o }))); };
  emit();

  const checkOne = async (server: { id: string; name: string }): Promise<void> => {
    let option: DownloadSourceOption | null = null;
    const sniffServer = async (): Promise<DownloadSourceOption | null> => {
      const provider = providers.find((p) => p.id === server.id);
      if (!provider) return null;
      const embedUrl = buildEmbedUrl(media.mediaType === 'tv' ? provider.tvUrl : provider.movieUrl, media);
      const run = sniffEmbedJob(embedUrl, SNIFF_CHECK_MS);
      stops.add(run.cancel);
      let sniffed: string[];
      try { sniffed = await run.promise; } finally { stops.delete(run.cancel); }
      const ranked = sniffed.filter((u) => !isDecoyUrl(u) && sniffRank(u) < 3).sort((a, b) => sniffRank(a) - sniffRank(b));
      const urls = ranked.some((u) => sniffRank(u) === 0) ? ranked.filter((u) => sniffRank(u) < 2) : ranked;
      if (urls.length === 0) return null;
      return {
        providerId: server.id,
        providerName: server.name,
        candidates: urls.map((url) => ({ url, kind: kindOf(url), embedUrl, source: 'sniffer' })),
        languages: [],
        subtitles: [],
      };
    };
    try {
      if (DIRECT_EXTRACTORS[server.id]) {
        const candidates = (await directCandidates(server.id, media, language)).filter((c) => !isDecoyUrl(c.url));
        if (candidates.length > 0) {
          option = {
            providerId: server.id,
            providerName: server.name,
            candidates,
            languages: [...new Set(candidates.map((c) => c.language).filter((l): l is string => !!l))],
            subtitles: candidates[0].subtitles ?? [],
          };
        }
      } else {
        option = await sniffServer();
      }
    } catch (e: any) {
      log(`check ${server.id}: ${e?.message ?? e}`);
    }
    // One retry before a server is written off. A cold embed page often loads nothing useful on
    // the first pass (no cookies yet, the pool was full, an ad frame swallowed the first play),
    // and the same server then answers straight away when the picker is reopened a few seconds
    // later — which is exactly how VidFast showed "not available" for a title it does have.
    // Viduki is included: its extractor's language list can miss a title its own page still plays.
    if (!option && !cancelled) {
      try { option = await sniffServer(); } catch { /* nothing, then */ }
    }
    if (cancelled) return;
    states[server.id] = option ? 'found' : 'none';
    if (option) found.push(option);
    emit();

    // Subtitles the way the player lists them for this server: its own tracks plus the server's
    // subtitle API where it has one. Filled in after the server shows as found, so a slow subtitle
    // lookup never holds up the list.
    if (option) {
      const opt = option;
      try {
        const subs = await subtitlesFor(media, opt.providerId, opt.candidates[0]?.embedUrl, opt.subtitles);
        if (!cancelled && subs.length > 0) { opt.subtitles = subs; emit(); }
      } catch { /* none, then */ }
    }
  };

  const done = Promise.all(servers.map(checkOne)).then(() => rankSourceOptions(found));
  return { done, cancel: () => { cancelled = true; stops.forEach((stop) => stop()); } };
}

/**
 * What a found stream offers (qualities, audio tracks, runtime), read from its playlist with the
 * same headers a download would send. MP4 streams report nothing to choose.
 */
export async function inspectDownloadCandidate(candidate: Candidate): Promise<HlsStreamInfo> {
  if (candidate.kind !== 'hls') {
    // A direct file: its size is the download size.
    for (const mode of headerModesFor(candidate.url, candidate.embedUrl, candidate.headers)) {
      const probe = await probeMp4(candidate.url, makeHeadersFor(candidate.embedUrl, candidate.headers, mode)(candidate.url));
      if (probe.status === 401 || probe.status === 403) continue;
      return { heights: [], sizes: probe.size ? { 0: probe.size } : {}, audio: [], seconds: null };
    }
    throw new Error('stream refused');
  }
  const io = createIo(newJob('inspect'));
  let lastErr: any = null;
  for (const mode of headerModesFor(candidate.url, candidate.embedUrl, candidate.headers)) {
    try {
      return await inspectHlsStream(candidate.url, io, makeHeadersFor(candidate.embedUrl, candidate.headers, mode));
    } catch (e: any) {
      lastErr = e;
      log(`inspect ${candidate.url.slice(0, 160)} (${mode}): ${e?.message ?? e}`);
    }
  }
  throw lastErr ?? new Error('stream unreadable');
}

/**
 * Streams in `list` for `language`. When the server offers per-language streams and one matches,
 * only those are kept: the user chose that language, and another language's stream is not a
 * fallback for it. Otherwise the list is returned as is (the language then picks the audio track
 * inside the playlist).
 */
function orderByLanguage(list: Candidate[], language: string | undefined): Candidate[] {
  const want = canonAudioLang(language);
  if (!want) return list;
  const matching = list.filter((c) => canonAudioLang(c.language) === want);
  if (matching.length > 0) return [...matching, ...list.filter((c) => !c.language && !matching.includes(c))];
  return list;
}

// ─── Season downloads ─────────────────────────────────────────────────────────

/**
 * Queue several episodes. Every episode is listed at once (as "Queued"), then they download one
 * after another with the chosen server, quality, language and subtitles, each extracting its own
 * stream. Cancelling or deleting a queued episode in Downloads skips it; one failed episode does
 * not stop the rest.
 */
export async function downloadEpisodes(
  base: { tmdbId: number | string; title: string; posterPath: string; imdbId?: string },
  episodes: { season: number; episode: number }[],
  choice: {
    providerId?: string;
    language?: string;
    maxHeight?: number;
    subtitleLangs?: string[];
    /** Streams already checked for one of the episodes (the one the picker was opened on). */
    checked?: { season: number; episode: number; source: DownloadSourceOption };
  },
): Promise<void> {
  const store = useDownloadStore.getState();
  const todo = episodes.filter(({ season, episode }) => {
    const key = buildDownloadKey({ tmdbId: base.tmdbId, mediaType: 'tv', season, episode });
    const row = store.downloads.find((d) => d.key === key);
    // Finished, running, queued or paused episodes are left as they are: nothing is saved twice.
    return !jobs.has(key) && !(row?.status === 'completed' && row.localUri) && row?.status !== 'downloading' && row?.status !== 'paused';
  });
  const firstOrder = nextOrder();
  // Added last-first: a new row goes to the top of the list, so the episodes then read in order.
  for (let i = todo.length - 1; i >= 0; i--) {
    const { season, episode } = todo[i];
    const key = buildDownloadKey({ tmdbId: base.tmdbId, mediaType: 'tv', season, episode });
    const prev = store.downloads.find((d) => d.key === key);
    const checked = choice.checked && choice.checked.season === season && choice.checked.episode === episode ? choice.checked.source : undefined;
    store.addDownload({
      // Keep an earlier copy's file references so the new run can retire them.
      ...(prev ?? {}),
      key,
      tmdbId: base.tmdbId,
      title: base.title,
      poster_path: base.posterPath,
      media_type: 'tv',
      season,
      episode,
      downloadUrl: '',
      status: 'downloading',
      stage: 'waiting',
      progress: 0,
      error: undefined,
      note: undefined,
      language: choice.language,
      // What the queue needs to run this episode, saved with the row: after a pause, a restart or
      // time in the background the queue is rebuilt from these rows, not from this function.
      request: {
        providerId: choice.providerId,
        imdbId: base.imdbId,
        language: choice.language,
        maxHeight: choice.maxHeight,
        subtitleLangs: choice.subtitleLangs,
        source: checked ? {
          providerId: checked.providerId,
          providerName: checked.providerName,
          candidates: checked.candidates.map(savedStream),
          languages: checked.languages,
          subtitles: checked.subtitles.map((t) => ({ url: t.url, label: t.label, lang: t.lang })),
        } : undefined,
        staleFiles: [prev?.folderUri, prev?.localUri, prev?.subtitleUri, ...(prev?.subtitles ?? []).map((t) => t.uri)].filter(isInsideDownloads),
        order: firstOrder + i,
      },
    });
  }
  pumpQueue();
}
