/**
 * Download Manager IPC
 * Handles actual file downloads via ffmpeg (HLS → MP4) with progress reporting.
 * Falls back to streaming download for direct MP4 URLs.
 */

import { ipcMain, BrowserWindow, app } from 'electron';
import { join, resolve, sep } from 'path';
import { existsSync, mkdirSync, unlinkSync, statSync, rmSync, readdirSync, renameSync } from 'fs';
import { createWriteStream, WriteStream } from 'fs';
import { spawn, ChildProcess } from 'child_process';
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
const activeDownloads = new Map<string, { process?: ChildProcess; cancel: () => void }>();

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

// ─── Download via axios streaming (for direct MP4) ────────────────────────────
async function downloadDirect(
  url: string,
  outputPath: string,
  downloadKey: string,
  referer: string,
  providerName: string,
  onCancel: (fn: () => void) => void
): Promise<void> {
  let writer: WriteStream | null = null;
  let cancelled = false;

  onCancel(() => {
    cancelled = true;
    try { writer?.destroy(); } catch {}
    try { if (existsSync(outputPath)) unlinkSync(outputPath); } catch {}
  });

  const response = await axios({
    url,
    method: 'GET',
    responseType: 'stream',
    timeout: 0,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    // Per-host header rules + captured session cookies, so the download authenticates like the
    // player (a fixed Referer 429s on some CDNs; missing cookies 403 others).
    headers: (() => {
      const h = headersForUrl(url, { Referer: referer }) as Record<string, string>;
      const cookie = cookieHeaderForUrl(url);
      if (cookie) h.Cookie = cookie;
      return h;
    })(),
  });

  const totalBytes = parseInt(String(response.headers['content-length'] || '0'), 10);
  let downloadedBytes = 0;
  let lastProgressTime = Date.now();
  let lastProgressBytes = 0;
  const smoothSpeed = createSpeedSmoother();

  // Use 4MB write buffer to reduce disk I/O overhead
  writer = createWriteStream(outputPath, { highWaterMark: 4 * 1024 * 1024 });

  return new Promise((resolve, reject) => {
    response.data.on('data', (chunk: Buffer) => {
      if (cancelled) return;
      downloadedBytes += chunk.length;
      const now = Date.now();
      const elapsed = (now - lastProgressTime) / 1000;
      if (elapsed >= 0.5) {
        const speed = smoothSpeed(downloadedBytes);
        const progress = totalBytes > 0 ? (downloadedBytes / totalBytes) * 100 : 0;
        sendProgress(downloadKey, {
          status: 'downloading',
          progress: Math.min(progress, 99),
          downloadedBytes,
          totalBytes,
          speed,
          providerName,
        });
        lastProgressTime = now;
        lastProgressBytes = downloadedBytes;
      }
    });

    response.data.pipe(writer!);

    writer!.on('finish', () => {
      if (!cancelled) resolve();
    });

    writer!.on('error', (err: Error) => {
      reject(err);
    });

    response.data.on('error', (err: Error) => {
      reject(err);
    });
  });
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
        providerName,
      });

      lastProgressTime = now;
    });

    proc.on('close', (code) => {
      if (cancelled) return;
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
    activeDownloads.get(downloadKey)!.process = proc;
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
  vidoraOpts?: { isVidora: boolean; language?: string },
): Promise<void> {
  const tempDir = join(getDownloadsDir(), `.tmp_${downloadKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
  let cancelled = false;
  let killRemux: (() => void) | null = null;

  // Build the MP4 beside the final name and swap it in only when it is complete. A cancelled or
  // failed run then leaves nothing behind AND never touches a good copy that was already there.
  const partialPath = outputPath.replace(/\.mp4$/i, '') + '.part.mp4';

  onCancel(() => {
    cancelled = true;
    killRemux?.();
    try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
    try { if (existsSync(partialPath)) unlinkSync(partialPath); } catch {}
  });

  const smoothSpeed = createSpeedSmoother();

  try {
    const onProgress = (p: { percent: number; downloadedBytes: number; totalBytes: number; waitingForNetwork: boolean }) => {
      sendProgress(downloadKey, {
        status: 'downloading',
        // Leave the last 2% for the remux so the bar does not sit at 100% while ffmpeg works.
        progress: Math.min(p.percent * 0.98, 98),
        downloadedBytes: p.downloadedBytes,
        totalBytes: p.totalBytes,
        speed: p.waitingForNetwork ? 0 : smoothSpeed(p.downloadedBytes),
        waitingForNetwork: p.waitingForNetwork,
        providerName,
      });
    };

    let videoPath: string;
    let audioPath: string | undefined;
    if (vidoraOpts?.isVidora) {
      const tracks = await downloadVidoraHlsParallel({
        url,
        tempDir,
        referer,
        concurrency: 12,
        language: vidoraOpts.language,
        isCancelled: () => cancelled,
        onProgress,
      });
      videoPath = tracks.videoPath;
      audioPath = tracks.audioPath;
    } else {
      videoPath = await downloadHlsParallel({
        url,
        tempDir,
        referer,
        concurrency: 12,
        isCancelled: () => cancelled,
        onProgress,
      });
    }

    if (cancelled) throw new Error('cancelled');

    // All segments are in; ffmpeg is now stitching them into the final MP4.
    sendProgress(downloadKey, { status: 'downloading', progress: 99, finalizing: true, providerName });
    await remux(videoPath, partialPath, (fn) => { killRemux = fn; }, audioPath);
    if (cancelled) throw new Error('cancelled');
    renameSync(partialPath, outputPath);    // atomic on the same volume; replaces any older copy
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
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
}): Promise<{ success: boolean; localPath?: string; error?: string }> {
  const {
    key, title, streamUrl, subtitleUrl, subtitles, replaces,
    referer = 'https://nextgencloudfabric.com/',
    filename, providerName = 'Unknown', language,
  } = params;
  const isVidora =
    providerName.toLowerCase().includes('vidora') ||
    /totallyacdn\.cc|shegu\.hls\.lol|obj3\.top|obj1\.top|transcode\.cfd|hls\.lol/i.test(streamUrl);
  const effectiveReferer = isVidora && !params.referer ? 'https://vidora.ac/' : referer;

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

  // Cancel any existing download with this key
  if (activeDownloads.has(key)) {
    activeDownloads.get(key)!.cancel();
    activeDownloads.delete(key);
  }

  let cancelFn: (() => void) | null = null;
  // Whether something was already at this path (a re-download). We only delete a failed run's
  // leftovers when WE created the file; otherwise it is the previous good copy.
  const existedBefore = existsSync(outputPath);

  activeDownloads.set(key, {
    cancel: () => {
      cancelFn?.();
    },
  });

  sendProgress(key, { status: 'downloading', progress: 0, providerName });

  try {
    if (isHLS) {
      // Parallel fetcher first; ffmpeg's serial reader is the fallback for playlists it
      // cannot parse (live, SAMPLE-AES, unusual variants).
      try {
        await downloadHLSParallel(
          streamUrl,
          outputPath,
          key,
          effectiveReferer,
          providerName,
          (fn) => { cancelFn = fn; },
          isVidora ? { isVidora: true, language } : undefined,
        );
      } catch (err: any) {
        const msg = err?.message ?? String(err);
        if (msg === 'cancelled') throw err;
        log.warn(`[DownloadManager] Parallel HLS failed (${msg}) — falling back to ffmpeg`);
        await downloadHLS(streamUrl, outputPath, key, effectiveReferer, providerName, (fn) => { cancelFn = fn; });
      }
    } else {
      await downloadDirect(streamUrl, outputPath, key, effectiveReferer, providerName, (fn) => { cancelFn = fn; });
    }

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

    if (err.message?.includes('SIGKILL') || err.message?.includes('cancelled')) {
      sendProgress(key, { status: 'cancelled', progress: 0 });
      return { success: false, error: 'Download cancelled' };
    }

    if (!existedBefore) {
      try { if (existsSync(outputPath)) unlinkSync(outputPath); } catch { /* best effort */ }
    }
    log.error(`[DownloadManager] Download failed for ${key}:`, err.message);
    sendProgress(key, { status: 'error', error: err.message });
    return { success: false, error: err.message };
  }
}

// ─── Setup IPC handlers ───────────────────────────────────────────────────────
/**
 * Nothing is downloading when the app starts, so any temp segment folder or half-built
 * `.part.mp4` in the downloads folder was left by a run that was cut off (app quit, crash,
 * power loss). Remove them, or they sit there forever.
 */
function sweepInterruptedLeftovers(): void {
  try {
    const dir = getDownloadsDir();
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.tmp_') || /\.part\.mp4$/i.test(name)) {
        try { rmSync(join(dir, name), { recursive: true, force: true }); } catch { /* best effort */ }
      }
    }
  } catch { /* folder missing or unreadable: nothing to sweep */ }
}

export function setupDownloadManagerIPC() {
  log.info('[DownloadManager] Initializing Download Manager IPC...');
  sweepInterruptedLeftovers();

  // Start a download
  ipcMain.handle('download:start', async (_event, params) => {
    return startDownload(params);
  });

  // Cancel a download
  ipcMain.handle('download:cancel', async (_event, key: string) => {
    if (activeDownloads.has(key)) {
      activeDownloads.get(key)!.cancel();
      activeDownloads.delete(key);
      return { success: true };
    }
    return { success: false, error: 'No active download found' };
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

  // Open downloads folder in Finder/Explorer. Development only: in a packaged build the
  // handler is not registered at all, so there is nothing for the renderer to call.
  if (!app.isPackaged) {
    ipcMain.handle('download:openFolder', async () => {
      const { shell } = require('electron');
      shell.openPath(getDownloadsDir());
    });
  }
}
