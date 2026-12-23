/**
 * Download Manager IPC
 * Handles actual file downloads via ffmpeg (HLS → MP4) with progress reporting.
 * Falls back to streaming download for direct MP4 URLs.
 */

import { ipcMain, BrowserWindow, app } from 'electron';
import { join, resolve, sep } from 'path';
import { existsSync, mkdirSync, unlinkSync, statSync, rmSync, readdirSync, renameSync, readFileSync, writeFileSync } from 'fs';
import { createWriteStream, WriteStream } from 'fs';
import { spawn, ChildProcess } from 'child_process';
import { setMaxListeners } from 'events';
import axios from 'axios';
import log from './logger';
import { downloadHlsParallel, downloadVidoraHlsParallel } from './hlsParallel';
import { headersForUrl, cookieHeaderForUrl } from './streamExtractor';

// ─── Resolve bundled ffmpeg binary ───────────────────────────────────────────
// In production the app is packaged in an asar archive; ffmpeg-static is
// added to asarUnpack so it lands in <app>.app/Contents/Resources/app.asar.unpacked/
function resolveFfmpegBin(): string {
  // 1. Try ffmpeg-static (bundled) — works in both dev and production
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    let staticPath: string = require('ffmpeg-static');
    // In packaged build the require path points inside the asar archive;
    // the actual binary lives in the .unpacked sibling directory.
    if (staticPath && staticPath.includes('app.asar')) {
      staticPath = staticPath.replace('app.asar', 'app.asar.unpacked');
    }
    if (staticPath && existsSync(staticPath)) {
      log.info(`[DownloadManager] Using ffmpeg-static binary: ${staticPath}`);
      return staticPath;
    }
  } catch {
    // ffmpeg-static not available
  }
  // 2. Fallback: system ffmpeg on PATH
  log.info('[DownloadManager] ffmpeg-static not found, falling back to system ffmpeg');
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegBin();

// ─── Active downloads map ─────────────────────────────────────────────────────
/**
 * One running transfer. `reason` is set the moment it is told to stop: 'paused' keeps everything
 * downloaded so far for a later resume, 'cancelled' deletes it. `finished` settles only when the
 * run has completely stopped, so a new run for the same key never writes beside an old one.
 */
interface RunControl {
  reason: 'paused' | 'cancelled' | null;
  /** Last progress sent, so the paused row keeps its percentage and size. */
  last: { progress: number; downloadedBytes: number; totalBytes: number } | null;
  /** True from the moment the segments are joined and remuxed; pausing is not offered then. */
  finalizing: boolean;
}
const activeDownloads = new Map<string, {
  process?: ChildProcess;
  ctl: RunControl;
  finished: Promise<void>;
  stop: (reason: 'paused' | 'cancelled') => void;
}>();

/** The folder a download keeps its finished parts in between runs (also what the manifest lives in). */
function tempDirFor(downloadKey: string): string {
  return join(getDownloadsDir(), `.tmp_${downloadKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
}

/**
 * The run was cut off by the connection (server gone, network down for good), not refused: what
 * was downloaded is kept and the row ends up paused, so one press on Resume carries on.
 */
function isInterruptedError(err: any): boolean {
  if (/^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE|ERR_NETWORK)$/.test(String(err?.code ?? ''))) return true;
  return /Network connection lost|stream has been aborted|Connection closed|socket hang up|ECONN|ETIMEDOUT|ENOTFOUND/i.test(String(err?.message ?? ''));
}

/** The link stopped working (expired token, rotated host): worth searching the same server again. */
function isExpiredError(err: any): boolean {
  const status = err?.response?.status;
  if (status && [401, 403, 404, 410, 428].includes(status)) return true;
  return /status code (401|403|404|410|428)\b/.test(String(err?.message ?? ''));
}

// ─── Speed smoother ───────────────────────────────────────────────────────────
// Rolling-window average so the reported speed never flickers to 0 between bursts
// (ffmpeg writes output in chunks; raw per-tick deltas are often 0).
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

// ─── Downloads directory ──────────────────────────────────────────────────────
function getDownloadsDir(): string {
  const dir = join(app.getPath('userData'), 'Downloads');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

// ─── Sanitize filename ─────────────────────────────────────────────────────────
function sanitizeFilename(name: string): string {
  return name.replace(/[/\\?%*:|\"><]/g, '-').replace(/\s+/g, '_').substring(0, 120);
}

/** True when `p` is inside the downloads folder; nothing outside it is ever deleted. */
function isInsideDownloads(p: string): boolean {
  const root = resolve(getDownloadsDir()) + sep;
  return resolve(p).startsWith(root);
}

// ─── Send progress to renderer ──────────────────────────────────────────────────
function sendProgress(downloadKey: string, data: Record<string, any>) {
  const wins = BrowserWindow.getAllWindows();
  for (const win of wins) {
    if (!win.isDestroyed()) {
      win.webContents.send('download:progress', { key: downloadKey, ...data });
    }
  }
}

/** Progress sender for one run: silent once the run was told to stop, and remembers the last numbers. */
function runSender(downloadKey: string, ctl: RunControl) {
  return (data: Record<string, any>) => {
    if (ctl.reason) return;
    if (typeof data.progress === 'number' && data.downloadedBytes != null) {
      ctl.last = { progress: data.progress, downloadedBytes: data.downloadedBytes ?? 0, totalBytes: data.totalBytes ?? 0 };
    }
    sendProgress(downloadKey, data);
  };
}

// ─── Download via axios streaming (for direct MP4) ────────────────────────────
async function downloadDirect(
  url: string,
  outputPath: string,
  downloadKey: string,
  referer: string,
  providerName: string,
  onCancel: (fn: () => void) => void,
  ctl: RunControl,
  identity: string,
): Promise<void> {
  // The part lives in the download's own temp folder (not at the final name), with a manifest of
  // what it belongs to, so a pause, a crash or a restart can continue it with a Range request.
  const dir = tempDirFor(downloadKey);
  const partFile = join(dir, 'direct.part');
  const manifestFile = join(dir, 'manifest.json');
  const send = runSender(downloadKey, ctl);

  let writer: WriteStream | null = null;
  let cancelled = false;
  const abort = new AbortController();
  let source: any = null;
  let closedWriter: Promise<void> = Promise.resolve();

  onCancel(() => {
    cancelled = true;
    // Stop the network transfer itself: destroying only the file left the response streaming.
    abort.abort();
    try { source?.destroy(); } catch {}
    if (writer) {
      const w = writer;
      closedWriter = new Promise<void>((res) => { w.once('close', () => res()); try { w.end(); } catch { res(); } });
    }
  });

  type Manifest = { id: string; etag?: string; lastModified?: string; total?: number };
  let manifest: Manifest | null = null;
  try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); } catch { /* none */ }
  let restarted = false;
  if (existsSync(dir) && manifest && manifest.id !== identity) { rmSync(dir, { recursive: true, force: true }); manifest = null; restarted = true; }
  if (existsSync(dir) && !manifest) { rmSync(dir, { recursive: true, force: true }); }
  mkdirSync(dir, { recursive: true });

  const baseHeaders = () => {
    const h = headersForUrl(url, { Referer: referer }) as Record<string, string>;
    const cookie = cookieHeaderForUrl(url);
    if (cookie) h.Cookie = cookie;
    return h;
  };
  const request = (offset: number) => {
    const headers = baseHeaders();
    if (offset > 0) {
      headers.Range = `bytes=${offset}-`;
      const validator = manifest?.etag || manifest?.lastModified;
      if (validator) headers['If-Range'] = validator;
    }
    return axios({
      url, method: 'GET', responseType: 'stream', signal: abort.signal, timeout: 0,
      maxContentLength: Infinity, maxBodyLength: Infinity, headers,
      validateStatus: (st) => (st >= 200 && st < 300) || st === 416,
    }).catch((err) => {
      if (!cancelled) log.warn(`[DownloadManager] direct request ${err?.response?.status ?? err?.code} (Range ${headers.Range ?? 'none'}) Referer=${headers.Referer} Origin=${headers.Origin} Cookie=${headers.Cookie ? 'yes' : 'no'}`);
      throw cancelled ? new Error('cancelled') : err;
    });
  };

  let offset = 0;
  try { offset = manifest && existsSync(partFile) ? statSync(partFile).size : 0; } catch { offset = 0; }
  const startFresh = () => { try { rmSync(partFile, { force: true }); } catch {} offset = 0; };

  let response = await request(offset);
  let append = false;
  let total = 0;

  if (offset > 0) {
    if (response.status === 416) {
      // The server says our offset is past the end. If we already hold the whole file we are done;
      // otherwise the file changed: begin again.
      const cr = String(response.headers['content-range'] || '').match(/\*\/(\d+)/);
      const serverTotal = cr ? parseInt(cr[1], 10) : 0;
      try { response.data.destroy(); } catch {}
      if (serverTotal && serverTotal === offset && (!manifest?.total || manifest.total === offset)) {
        renameSync(partFile, outputPath);
        rmSync(dir, { recursive: true, force: true });
        return;
      }
      startFresh(); restarted = true;
      response = await request(0);
    } else if (response.status === 206) {
      const cr = String(response.headers['content-range'] || '').match(/bytes (\d+)-(\d+)\/(\d+|\*)/);
      const start = cr ? parseInt(cr[1], 10) : -1;
      const tot = cr && cr[3] !== '*' ? parseInt(cr[3], 10) : 0;
      if (start === offset && (!manifest?.total || !tot || tot === manifest.total)) {
        append = true; total = tot || manifest?.total || 0;
      } else {
        // Not the bytes we asked for or a different file: never append.
        try { response.data.destroy(); } catch {}
        startFresh(); restarted = true;
        response = await request(0);
      }
    } else {
      // 200: the server ignored the range (or the file changed). Never append to a full body.
      startFresh(); restarted = true;
    }
  }
  if (response.status === 416) throw new Error('Server refused the download (416)');
  source = response.data;

  if (!append) total = parseInt(String(response.headers['content-length'] || '0'), 10);
  const etag = response.headers['etag'] as string | undefined;
  const lastModified = response.headers['last-modified'] as string | undefined;
  if (!append) {
    writeFileSync(manifestFile, JSON.stringify({ id: identity, etag, lastModified, total: total || undefined } satisfies Manifest));
  }

  let downloadedBytes = append ? offset : 0;
  if (append) log.info(`[DownloadManager] resuming direct download ${downloadKey} at ${(offset / 1048576).toFixed(1)} MB of ${(total / 1048576).toFixed(1)} MB`);
  if (restarted) send({ status: 'downloading', progress: 0, notice: 'The saved part no longer matched the file on the server, so this download started over.', providerName });
  let lastProgressTime = Date.now();
  const smoothSpeed = createSpeedSmoother();
  let sinceStart = 0;

  // Use 4MB write buffer to reduce disk I/O overhead
  writer = createWriteStream(partFile, { highWaterMark: 4 * 1024 * 1024, flags: append ? 'a' : 'w' });

  await new Promise<void>((resolve, reject) => {
    response.data.on('data', (chunk: Buffer) => {
      if (cancelled) return;
      downloadedBytes += chunk.length;
      sinceStart += chunk.length;
      const now = Date.now();
      if ((now - lastProgressTime) / 1000 >= 0.5) {
        const speed = smoothSpeed(sinceStart);
        const progress = total > 0 ? (downloadedBytes / total) * 100 : 0;
        send({ status: 'downloading', progress: Math.min(progress, 99), downloadedBytes, totalBytes: total, speed, providerName });
        lastProgressTime = now;
      }
    });

    response.data.pipe(writer!);

    writer!.on('finish', () => { if (!cancelled) resolve(); });
    writer!.on('close', () => { if (cancelled) reject(new Error('cancelled')); });
    writer!.on('error', (err: Error) => reject(err));
    response.data.on('error', (err: Error) => { if (!cancelled) reject(err); });
    response.data.on('aborted', () => { if (!cancelled) reject(new Error('Connection closed before the download finished')); });
  });
  await closedWriter;

  // A short body (the connection dropped quietly) must not be mistaken for a finished file.
  const size = statSync(partFile).size;
  if (total > 0 && size < total) throw new Error(`Connection closed early (${size} of ${total} bytes)`);
  renameSync(partFile, outputPath);
  rmSync(dir, { recursive: true, force: true });
}

// ─── Download HLS via ffmpeg ──────────────────────────────────────────────────
async function downloadHLS(
  url: string,
  outputPath: string,
  downloadKey: string,
  referer: string,
  providerName: string,
  onCancel: (fn: () => void) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Use the pre-resolved ffmpeg binary (ffmpeg-static bundled > system PATH)
    const ffmpegBin = FFMPEG_BIN;

    // ffmpeg's HLS demuxer is serial: it opens segment N, reads it to the end, then opens
    // N+1. One request is ever in flight, so every segment costs a full time-to-first-byte
    // before any bytes move. That — not the remux — is why a download crawls on the same
    // link where playback is fine: hls.js keeps several segments in flight at once.
    //
    //   -http_multiple 1       → demuxer opens the NEXT segment on a second connection while
    //                            still reading the current one. The one knob ffmpeg gives us
    //                            for overlapping requests; two connections, not N.
    //   -multiple_requests 1   → http PROTOCOL option: persistent (keep-alive) connections.
    //                            Despite the name this is connection reuse, not parallelism.
    //   -http_persistent 1     → same idea at the demuxer level, between segments
    //   -seg_max_retry 3       → default is 0, so a single failed segment killed the download
    //   -reconnect* 1          → auto-reconnect on a dropped connection
    //
    // +faststart is deliberately NOT set: it makes ffmpeg rewrite the entire file once it has
    // finished writing it, which stalls a multi-GB download at 100%. It only matters for
    // progressive playback over HTTP, and these files are played from disk.
    // Same per-host headers + captured cookies the parallel path uses, so the ffmpeg fallback
    // speaks to the CDN exactly as playback does.
    const hdr = headersForUrl(url, { Referer: referer }) as Record<string, string>;
    const cookie = cookieHeaderForUrl(url);
    if (cookie) hdr.Cookie = cookie;
    if (!hdr['User-Agent']) hdr['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    const headerBlock = Object.keys(hdr).map((k) => `${k}: ${hdr[k]}`).join('\r\n') + '\r\n';

    const args = [
      '-y',
      '-headers', headerBlock,
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '5',
      '-multiple_requests', '1',
      '-http_persistent', '1',
      '-http_multiple', '1',
      '-seg_max_retry', '3',
      '-i', url,
      '-c', 'copy',
      // NOTE: -bsf:a aac_adtstoasc is omitted — only needed for MPEG-TS→MP4 with ADTS AAC.
      // Many HLS streams use other codecs; the flag causes exit code 234 in those cases.
      '-progress', 'pipe:1',
      '-nostats',
      outputPath,
    ];

    log.info(`[DownloadManager] Starting ffmpeg for ${downloadKey}: ${ffmpegBin}`);

    const proc = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let cancelled = false;

    onCancel(() => {
      cancelled = true;
      try { proc.kill('SIGKILL'); } catch {}
      try { if (existsSync(outputPath)) unlinkSync(outputPath); } catch {}
    });

    // Parse ffmpeg progress output
    let lastProgressTime = Date.now();
    let durationSec = 0;
    // Lock in estimated total once we have a reliable reading (progress > 5%)
    let lockedTotalBytes = 0;
    const smoothSpeed = createSpeedSmoother();

    const stderrLines: string[] = [];
    proc.stderr?.on('data', (data: Buffer) => {
      const text = data.toString();
      stderrLines.push(...text.split('\n').filter(Boolean));
      if (stderrLines.length > 40) stderrLines.splice(0, stderrLines.length - 40);
      // Extract duration from stderr
      const dMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+)/);
      if (dMatch) {
        durationSec = parseInt(dMatch[1]) * 3600 + parseInt(dMatch[2]) * 60 + parseInt(dMatch[3]);
      }
    });

    // Accumulate stdout chunks — ffmpeg progress lines can be split across multiple chunks
    let stdoutBuffer = '';
    proc.stdout?.on('data', (data: Buffer) => {
      stdoutBuffer += data.toString();

      // Process complete key=value lines
      const lines = stdoutBuffer.split('\n');
      // Keep last potentially incomplete line in the buffer
      stdoutBuffer = lines.pop() || '';

      // Parse progress fields from the batch
      let timeMs: number | null = null;
      let reportedSize: number | null = null;
      let progressEnd = false;

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('out_time_ms=')) {
          const v = parseInt(trimmed.split('=')[1]);
          if (!isNaN(v)) timeMs = v;
        } else if (trimmed.startsWith('total_size=')) {
          const v = parseInt(trimmed.split('=')[1]);
          if (!isNaN(v) && v > 0) reportedSize = v;
        } else if (trimmed === 'progress=continue' || trimmed === 'progress=end') {
          progressEnd = true;
        }
      }

      if (!progressEnd || timeMs === null) return;

      const now = Date.now();
      const elapsed = (now - lastProgressTime) / 1000;
      if (elapsed < 0.5) return;

      const currentSec = timeMs / 1_000_000;
      const progress = durationSec > 0 ? Math.min((currentSec / durationSec) * 100, 99) : 0;

      // Get current file size
      let currentFileSize = reportedSize ?? 0;
      if (!currentFileSize) {
        try {
          if (existsSync(outputPath)) {
            currentFileSize = statSync(outputPath).size;
          }
        } catch {}
      }

      // Estimate total size — lock it in after we have > 5% progress
      // so it doesn't fluctuate on every update
      if (progress > 5 && currentFileSize > 0 && lockedTotalBytes === 0) {
        lockedTotalBytes = Math.round(currentFileSize / (progress / 100));
        log.info(`[DownloadManager] Locked in total size estimate: ${(lockedTotalBytes / 1024 / 1024).toFixed(1)} MB at ${progress.toFixed(1)}%`);
      }

      const speed = smoothSpeed(currentFileSize);

      sendProgress(downloadKey, {
        status: 'downloading',
        progress,
        downloadedBytes: currentFileSize,
        totalBytes: lockedTotalBytes,
        speed,
        // ffmpeg fetches serially into one output; it cannot continue a part, so a pause starts over.
        canPause: false,
        providerName,
      });

      lastProgressTime = now;
    });

    proc.on('close', (code) => {
      if (cancelled) { reject(new Error('cancelled')); return; }
      if (code === 0) {
        resolve();
      } else {
        const errDetail = stderrLines.slice(-5).join(' | ').slice(0, 400);
        log.error(`[DownloadManager] ffmpeg exited ${code}: ${errDetail}`);
        reject(new Error(`ffmpeg exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      reject(err);
    });

    // Store reference for cancellation
    const entry = activeDownloads.get(downloadKey);
    if (!entry) {
      // Cancelled between the request and this point: nothing would ever stop this process.
      proc.kill();
      reject(new Error('cancelled'));
      return;
    }
    entry.process = proc;
  });
}

// ─── Also download subtitle file ──────────────────────────────────────────────
async function downloadSubtitle(
  subtitleUrl: string,
  outputPath: string,
): Promise<string | null> {
  try {
    const res = await axios.get(subtitleUrl, {
      responseType: 'text',
      timeout: 10000,
      headers: headersForUrl(subtitleUrl) as Record<string, string>,
    });
    const { writeFileSync } = await import('fs');
    writeFileSync(outputPath, res.data, 'utf8');
    return outputPath;
  } catch (err: any) {
    log.warn('[DownloadManager] Subtitle download failed:', err.message);
    return null;
  }
}

/**
 * Remux an already-assembled stream into the final MP4. Pure container work: `-c copy` means
 * no decode and no encode, so this is bound by disk, not by CPU or network.
 */
function remux(
  inputPath: string,
  outputPath: string,
  onCancel: (fn: () => void) => void,
  audioPath?: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ['-y', '-i', inputPath];
    if (audioPath) {
      args.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0');
    }
    args.push('-c', 'copy', '-nostats', '-loglevel', 'error', outputPath);
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });

    const errLines: string[] = [];
    proc.stderr?.on('data', (d: Buffer) => {
      errLines.push(...d.toString().split('\n').filter(Boolean));
      if (errLines.length > 20) errLines.splice(0, errLines.length - 20);
    });

    onCancel(() => { try { proc.kill('SIGKILL'); } catch {} });

    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`remux failed (${code}): ${errLines.join(' | ').slice(0, 300)}`));
    });
  });
}

/**
 * HLS download using our own parallel segment fetcher.
 *
 * ffmpeg pulls segments one at a time, so each one costs a full round trip before any bytes
 * move — that serial fetch, not the remux, is what made downloads far slower than playback of
 * the same stream. Here the segments are fetched concurrently and ffmpeg only remuxes.
 *
 * Anything the parser cannot handle (live playlists, SAMPLE-AES, odd variants) throws, and the
 * caller falls back to letting ffmpeg fetch as before.
 */
async function downloadHLSParallel(
  url: string,
  outputPath: string,
  downloadKey: string,
  referer: string,
  providerName: string,
  onCancel: (fn: () => void) => void,
  ctl: RunControl,
  vidoraOpts?: { isVidora: boolean; language?: string; height?: number },
): Promise<void> {
  const tempDir = tempDirFor(downloadKey);
  let cancelled = false;
  let killRemux: (() => void) | null = null;
  const abort = new AbortController();
  setMaxListeners(0, abort.signal);     // a dozen requests share this signal
  const send = runSender(downloadKey, ctl);
  // What the saved parts belong to. A resume only reuses them when this and the playlists agree.
  const identity = [providerName, vidoraOpts?.height ?? '', vidoraOpts?.language ?? ''].join('|');

  // Build the MP4 beside the final name and swap it in only when it is complete. A cancelled or
  // failed run then leaves nothing behind AND never touches a good copy that was already there.
  const partialPath = outputPath.replace(/\.mp4$/i, '') + '.part.mp4';

  onCancel(() => {
    cancelled = true;
    abort.abort();
    killRemux?.();
    // A pause keeps the finished segments; only a cancel deletes them (the finally below).
  });

  const smoothSpeed = createSpeedSmoother();
  let keepTemp = false;

  try {
    const onProgress = (p: { percent: number; downloadedBytes: number; totalBytes: number; waitingForNetwork: boolean }) => {
      send({
        status: 'downloading',
        // Leave the last 2% for the remux so the bar does not sit at 100% while ffmpeg works.
        progress: Math.min(p.percent * 0.98, 98),
        downloadedBytes: p.downloadedBytes,
        totalBytes: p.totalBytes,
        speed: p.waitingForNetwork ? 0 : smoothSpeed(p.downloadedBytes),
        waitingForNetwork: p.waitingForNetwork,
        canPause: true,
        providerName,
      });
    };
    const onResume = (info: { skippedSegments: number; totalSegments: number; restarted: boolean }) => {
      if (info.restarted) {
        send({ status: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: 0, notice: 'The saved part no longer matched the stream on the server, so this download started over.', providerName });
      } else if (info.skippedSegments > 0) {
        send({ status: 'downloading', progress: Math.min((info.skippedSegments / info.totalSegments) * 98, 98), notice: '', providerName });
      }
    };

    let videoPath: string;
    let audioPath: string | undefined;
    if (vidoraOpts?.isVidora) {
      const tracks = await downloadVidoraHlsParallel({
        url,
        tempDir,
        referer,
        concurrency: /workers\.dev|cineflix\.click/i.test(url) ? 4 : 12,   // VidNest and CineFlix proxies stall or 429 a wide burst
        language: vidoraOpts.language,
        height: vidoraOpts.height,
        identity,
        abort: abort.signal,
        isCancelled: () => cancelled,
        onProgress,
        onResume,
      });
      videoPath = tracks.videoPath;
      audioPath = tracks.audioPath;
    } else {
      videoPath = await downloadHlsParallel({
        url,
        tempDir,
        referer,
        concurrency: /workers\.dev|cineflix\.click/i.test(url) ? 4 : 12,   // VidNest and CineFlix proxies stall or 429 a wide burst
        identity,
        abort: abort.signal,
        isCancelled: () => cancelled,
        onProgress,
        onResume,
      });
    }

    if (cancelled) throw new Error('cancelled');

    // All segments are in; ffmpeg is now stitching them into the final MP4. Pausing is not offered
    // from here (it takes seconds); the joined files stay on disk until the MP4 is in place, so a
    // crash now still resumes straight into this step.
    ctl.finalizing = true;
    send({ status: 'downloading', progress: 99, finalizing: true, canPause: false, providerName });
    await remux(videoPath, partialPath, (fn) => { killRemux = fn; }, audioPath);
    if (cancelled) throw new Error('cancelled');
    renameSync(partialPath, outputPath);    // atomic on the same volume; replaces any older copy
  } catch (err: any) {
    // Pause, or a link that stopped working: the parts stay so the download can carry on.
    if (ctl.reason === 'paused' || (ctl.reason === null && (isExpiredError(err) || isInterruptedError(err)))) keepTemp = true;
    throw err;
  } finally {
    if (!keepTemp) { try { rmSync(tempDir, { recursive: true, force: true }); } catch {} }
    try { if (existsSync(partialPath)) unlinkSync(partialPath); } catch {}   // only exists if we did not finish
  }
}

// ─── Main download handler ────────────────────────────────────────────────────
export interface SubtitleRequest { url: string; label?: string; lang?: string }

async function startDownload(params: {
  key: string;
  title: string;
  streamUrl: string;
  subtitleUrl?: string;
  /** Any number of subtitle tracks to save next to the video. */
  subtitles?: SubtitleRequest[];
  /** Files of the download this one replaces; removed once the new copy is safely in place. */
  replaces?: { localPath?: string; subtitlePaths?: string[] };
  referer?: string;
  filename?: string;
  providerName?: string;
  language?: string;
  /** Picture height chosen in the quality picker, for an HLS master that offers several. */
  height?: number;
  /** The video file of this download was already saved by an earlier run; only the rest is left. */
  videoDone?: boolean;
}): Promise<{ success: boolean; localPath?: string; error?: string; paused?: boolean; expired?: boolean; interrupted?: boolean }> {
  const {
    key, title, streamUrl, subtitleUrl, subtitles, replaces,
    referer = 'https://nextgencloudfabric.com/',
    filename, providerName = 'Unknown', language, height, videoDone,
  } = params;
  const isVidora =
    /vidora|atlantic|vidrift|vidnest|vidzee|filmu|cineflix|vidy/i.test(providerName) ||
    /darkbright|totallyacdn\.|shegu\.hls\.lol|obj3\.top|obj1\.top|transcode\.cfd|hls\.lol/i.test(streamUrl);
  // Vidy's segment host (lunaroffer.top) answers 403 now and then to the default Referer; its own site is always accepted.
  // VidZee's CDN (cdn2.ngcloud.app) answers 403 to any Referer but its own player's.
  const effectiveReferer = !params.referer && /vidzee/i.test(providerName) ? 'https://player.vidzee.wtf/' :
    !params.referer && /vidy/i.test(providerName) ? 'https://www.vidy.st/' :
   isVidora && !params.referer && /vidora|atlantic|hls\.lol|totallyacdn|obj[13]\.top|transcode\.cfd/i.test(providerName + streamUrl) ? 'https://vidora.ac/' : referer;

  const downloadsDir = getDownloadsDir();
  const safeTitle = filename || sanitizeFilename(title);
  const isHLS =
    streamUrl.includes('.m3u8') ||
    streamUrl.includes('/playlist/') ||
    streamUrl.includes('/hls/') ||
    streamUrl.includes('/tou/bp/') ||
    streamUrl.includes('totallyacdn.cc');
  const ext = isHLS ? 'mp4' : (streamUrl.match(/\.(mp4|mkv|webm)/)?.[1] || 'mp4');
  const outputPath = join(downloadsDir, `${safeTitle}.${ext}`);

  // An earlier run of this key: let it finish stopping before anything is written. A run that is
  // already being paused is simply waited for; anything else is replaced (and its parts dropped).
  const prev = activeDownloads.get(key);
  if (prev) {
    if (prev.ctl.reason === null) prev.stop('cancelled');
    await prev.finished;
  }

  const ctl: RunControl = { reason: null, last: null, finalizing: false };
  let cancelFn: (() => void) | null = null;
  // Whether something was already at this path (a re-download). We only delete a failed run's
  // leftovers when WE created the file; otherwise it is the previous good copy.
  const existedBefore = existsSync(outputPath);

  let finish!: () => void;
  const finished = new Promise<void>((r) => { finish = r; });
  const entry = {
    ctl,
    finished,
    stop: (reason: 'paused' | 'cancelled') => {
      if (ctl.reason === 'cancelled') return;
      if (ctl.reason === 'paused' && reason === 'paused') return;
      ctl.reason = reason;
      cancelFn?.();
    },
  };
  activeDownloads.set(key, entry);

  // No progress figure here: a resumed download must keep the percentage it already has.
  sendProgress(key, { status: 'downloading', providerName });

  const reg = (fn: () => void) => { cancelFn = fn; if (ctl.reason) fn(); };
  const identity = [providerName, height ?? '', language ?? ''].join('|');
  const skipVideo = !!videoDone && existsSync(outputPath);

  try {
    if (skipVideo) {
      log.info(`[DownloadManager] ${key}: video already saved, finishing the remaining files`);
    } else if (isHLS) {
      // Parallel fetcher first; ffmpeg's serial reader is the fallback for playlists it
      // cannot parse (live, SAMPLE-AES, unusual variants).
      try {
        await downloadHLSParallel(
          streamUrl,
          outputPath,
          key,
          effectiveReferer,
          providerName,
          reg,
          ctl,
          (isVidora || height) ? { isVidora: true, language, height } : undefined,
        );
      } catch (err: any) {
        const msg = err?.message ?? String(err);
        // A pause or cancel, or a dead link (the same link would fail again in ffmpeg and the
        // saved parts must stay for the retry on a fresh link): never fall back to ffmpeg.
        if (msg === 'cancelled' || ctl.reason || isExpiredError(err) || (err?.gaveUp && existsSync(tempDirFor(key)))) throw err;
        log.warn(`[DownloadManager] Parallel HLS failed (${msg}${err?.code ? ` ${err.code}` : ''}${err?.config?.url ? ` ${String(err.config.url).slice(0, 120)}` : ''}) — falling back to ffmpeg`);
        await downloadHLS(streamUrl, outputPath, key, effectiveReferer, providerName, reg);
      }
    } else {
      await downloadDirect(streamUrl, outputPath, key, effectiveReferer, providerName, reg, ctl, identity);
    }

    // A pause that arrived in the last instant is moot: the video is complete, so just finish.
    if (ctl.reason === 'cancelled') throw new Error('cancelled');
    // The video is in its final place. Recorded on the row so an interruption from here on only
    // redoes the subtitles, never the whole video.
    ctl.finalizing = true;
    sendProgress(key, { status: 'downloading', progress: 99, finalizing: true, canPause: false, videoSaved: true, localPath: outputPath, providerName });

    // Save every requested subtitle track beside the video. One failing track must not fail the
    // download, so each is fetched on its own and the ones that worked are reported back.
    const requests: SubtitleRequest[] = subtitles && subtitles.length > 0
      ? subtitles
      : subtitleUrl ? [{ url: subtitleUrl, label: 'Subtitles', lang: 'en' }] : [];

    const subtitleTracks: Array<{ label: string; lang: string; path: string }> = [];
    const usedNames = new Set<string>();
    for (const req of requests) {
      if (!req?.url) continue;
      const slug = (req.lang || req.label || 'sub').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sub';
      let name = slug; let n = 2;
      while (usedNames.has(name)) name = `${slug}-${n++}`;     // two tracks can share a language
      usedNames.add(name);
      const subExt = req.url.endsWith('.srt') ? 'srt' : 'vtt';
      const saved = await downloadSubtitle(req.url, join(downloadsDir, `${safeTitle}.${name}.${subExt}`));
      if (saved) subtitleTracks.push({ label: req.label || req.lang || 'Subtitles', lang: req.lang || '', path: saved });
    }
    const subtitlePath: string | null = subtitleTracks[0]?.path ?? null;

    // The new copy is in place; retire whatever it replaces. Done only now, so a failed
    // re-download never costs you the copy you already had.
    //  1. files the previous run of this download recorded (a different quality or language
    //     set gives different file names, so they would otherwise be orphaned);
    //  2. any other subtitle file sharing this title's name stem (e.g. an older language that
    //     is no longer selected).
    const keep = new Set<string>([outputPath, ...subtitleTracks.map((t) => t.path)]);
    const retire = new Set<string>();
    if (replaces?.localPath) retire.add(replaces.localPath);
    for (const p of replaces?.subtitlePaths ?? []) retire.add(p);
    try {
      for (const f of readdirSync(downloadsDir)) {
        if (f.startsWith(`${safeTitle}.`) && /\.(vtt|srt)$/i.test(f)) retire.add(join(downloadsDir, f));
      }
    } catch { /* folder unreadable: skip the sweep */ }
    for (const p of Array.from(retire)) {
      if (keep.has(p) || !isInsideDownloads(p)) continue;
      try { if (existsSync(p)) unlinkSync(p); } catch { /* best effort */ }
    }

    activeDownloads.delete(key);
    sendProgress(key, { status: 'completed', progress: 100, localPath: outputPath, subtitlePath, subtitleTracks, providerName });

    return { success: true, localPath: outputPath };
  } catch (err: any) {
    activeDownloads.delete(key);

    if (ctl.reason === 'paused') {
      const last = ctl.last;
      log.info(`[DownloadManager] ${key} paused at ${last ? last.progress.toFixed(1) : '?'}%`);
      sendProgress(key, { status: 'paused', progress: last?.progress ?? 0, downloadedBytes: last?.downloadedBytes ?? 0, totalBytes: last?.totalBytes ?? 0, providerName });
      return { success: false, error: 'paused', paused: true };
    }

    if (ctl.reason === 'cancelled' || err.message?.includes('SIGKILL') || err.message?.includes('cancelled')) {
      try { rmSync(tempDirFor(key), { recursive: true, force: true }); } catch {}
      sendProgress(key, { status: 'cancelled', progress: 0 });
      return { success: false, error: 'Download cancelled' };
    }

    if (!existedBefore) {
      try { if (existsSync(outputPath)) unlinkSync(outputPath); } catch { /* best effort */ }
    }
    const kept = existsSync(tempDirFor(key));
    const expired = isExpiredError(err) && kept;
    const interrupted = !expired && isInterruptedError(err) && kept;
    // Neither a dead link nor a lost connection: nothing worth keeping.
    if (!expired && !interrupted) { try { rmSync(tempDirFor(key), { recursive: true, force: true }); } catch {} }
    log.error(`[DownloadManager] Download failed for ${key}:`, err.message, err?.config?.url ? `(${String(err.config.url).slice(0, 160)})` : '');
    // A dead link is not a failure yet: the renderer searches the same server again before deciding.
    if (!expired && !interrupted) sendProgress(key, { status: 'error', error: err.message });
    return { success: false, error: err.message, expired, interrupted };
  } finally {
    if (activeDownloads.get(key) === entry) activeDownloads.delete(key);
    finish();
  }
}

// ─── Setup IPC handlers ───────────────────────────────────────────────────────
/**
 * Remove temp folders and half-built `.part.mp4` files that no download row owns. The renderer
 * says which keys are still paused or resumable (it holds the rows; this process only has the
 * folders), so a folder left by a download that is paused survives a restart and everything else,
 * left by a cancelled or lost run, is cleaned up.
 */
function sweepLeftovers(keepKeys: string[]): void {
  try {
    const dir = getDownloadsDir();
    const keep = new Set(keepKeys.map((k) => `.tmp_${k.replace(/[^a-zA-Z0-9_-]/g, '_')}`));
    const running = new Set(Array.from(activeDownloads.keys()).map((k) => `.tmp_${k.replace(/[^a-zA-Z0-9_-]/g, '_')}`));
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.tmp_')) {
        if (keep.has(name) || running.has(name)) continue;
        try { rmSync(join(dir, name), { recursive: true, force: true }); } catch { /* best effort */ }
      } else if (/\.part\.mp4$/i.test(name) && activeDownloads.size === 0) {
        try { rmSync(join(dir, name), { force: true }); } catch { /* best effort */ }
      }
    }
  } catch { /* folder missing or unreadable: nothing to sweep */ }
}

export function setupDownloadManagerIPC() {
  log.info('[DownloadManager] Initializing Download Manager IPC...');

  // Start (or resume) a download
  ipcMain.handle('download:start', async (_event, params) => {
    return startDownload(params);
  });

  // Pause: stop the transfer at once, keep every finished part
  ipcMain.handle('download:pause', async (_event, key: string) => {
    const run = activeDownloads.get(key);
    if (!run) return { success: true, idle: true };
    if (run.ctl.finalizing) return { success: false, error: 'finalizing' };
    run.stop('paused');
    await Promise.race([run.finished, new Promise((r) => setTimeout(r, 15000))]);
    return { success: true };
  });

  // Cancel a download, running or paused, and delete everything it saved
  ipcMain.handle('download:cancel', async (_event, key: string) => {
    const run = activeDownloads.get(key);
    if (run) {
      run.stop('cancelled');
      await Promise.race([run.finished, new Promise((r) => setTimeout(r, 15000))]);
    }
    try { rmSync(tempDirFor(key), { recursive: true, force: true }); } catch { /* best effort */ }
    return run ? { success: true } : { success: true, idle: true };
  });

  // Called once the renderer has loaded its rows: drop temp folders nobody owns
  ipcMain.handle('download:sweep', async (_event, keepKeys: string[]) => {
    sweepLeftovers(Array.isArray(keepKeys) ? keepKeys.filter((k) => typeof k === 'string') : []);
    return { success: true };
  });

  // Get downloads directory
  ipcMain.handle('download:getDir', async () => {
    return getDownloadsDir();
  });

  // Check if file exists locally
  ipcMain.handle('download:checkExists', async (_event, localPath: string) => {
    return existsSync(localPath);
  });

  // Delete a downloaded file
  ipcMain.handle('download:deleteFile', async (_event, localPath: string) => {
    try {
      if (!isInsideDownloads(localPath)) {
        return { success: false, error: 'Path is outside the downloads folder' };
      }
      if (existsSync(localPath)) {
        unlinkSync(localPath);
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // Open the app's own downloads folder in Finder/Explorer. Enabled per device by the
  // showDownloadsFolder flag on the Firestore device doc (the button that calls this is hidden
  // unless that flag is set), so the handler is always registered.
  ipcMain.handle('download:openFolder', async () => {
    const { shell } = require('electron');
    shell.openPath(getDownloadsDir());
  });
}
