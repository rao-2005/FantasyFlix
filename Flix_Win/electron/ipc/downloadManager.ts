/**
 * Download Manager IPC
 * Handles actual file downloads via ffmpeg (HLS → MP4) with progress reporting.
 * Falls back to streaming download for direct MP4 URLs.
 */

import { ipcMain, BrowserWindow, app } from 'electron';
import { join } from 'path';
import { existsSync, mkdirSync, unlinkSync, statSync } from 'fs';
import { createWriteStream, WriteStream } from 'fs';
import { spawn, ChildProcess } from 'child_process';
import axios from 'axios';
import log from './logger';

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
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Referer: referer,
    },
  });

  const totalBytes = parseInt(response.headers['content-length'] || '0', 10);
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

    // Key ffmpeg flags for speed:
    //   -multiple_requests 1   → reuse HTTP connection for HLS segments (HTTP/1.1 keep-alive)
    //   -reconnect 1           → auto-reconnect on drop
    //   -reconnect_streamed 1  → reconnect even on live streams
    //   -http_persistent 1     → keep TCP connection alive between segments
    //   -thread_queue_size 512 → larger demux queue to prevent stalls
    const args = [
      '-y',
      '-headers', `Referer: ${referer}\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36\r\n`,
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '5',
      '-multiple_requests', '1',
      '-http_persistent', '1',
      '-thread_queue_size', '512',
      '-i', url,
      '-c', 'copy',
      '-movflags', '+faststart',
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
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const { writeFileSync } = await import('fs');
    writeFileSync(outputPath, res.data, 'utf8');
    return outputPath;
  } catch (err: any) {
    log.warn('[DownloadManager] Subtitle download failed:', err.message);
    return null;
  }
}

// ─── Main download handler ────────────────────────────────────────────────────
async function startDownload(params: {
  key: string;
  title: string;
  streamUrl: string;
  subtitleUrl?: string;
  referer?: string;
  filename?: string;
  providerName?: string;
}): Promise<{ success: boolean; localPath?: string; error?: string }> {
  const {
    key, title, streamUrl, subtitleUrl,
    referer = 'https://nextgencloudfabric.com/',
    filename, providerName = 'Unknown',
  } = params;

  const downloadsDir = getDownloadsDir();
  const safeTitle = filename || sanitizeFilename(title);
  const isHLS = streamUrl.includes('.m3u8') || streamUrl.includes('/playlist/') || streamUrl.includes('/hls/');
  const ext = isHLS ? 'mp4' : (streamUrl.match(/\.(mp4|mkv|webm)/)?.[1] || 'mp4');
  const outputPath = join(downloadsDir, `${safeTitle}.${ext}`);

  // Cancel any existing download with this key
  if (activeDownloads.has(key)) {
    activeDownloads.get(key)!.cancel();
    activeDownloads.delete(key);
  }

  let cancelFn: (() => void) | null = null;

  activeDownloads.set(key, {
    cancel: () => {
      cancelFn?.();
    },
  });

  sendProgress(key, { status: 'downloading', progress: 0, providerName });

  try {
    if (isHLS) {
      await downloadHLS(streamUrl, outputPath, key, referer, providerName, (fn) => { cancelFn = fn; });
    } else {
      await downloadDirect(streamUrl, outputPath, key, referer, providerName, (fn) => { cancelFn = fn; });
    }

    // Download subtitle if available
    let subtitlePath: string | null = null;
    if (subtitleUrl) {
      const subExt = subtitleUrl.endsWith('.srt') ? 'srt' : 'vtt';
      const subOutputPath = join(downloadsDir, `${safeTitle}.${subExt}`);
      subtitlePath = await downloadSubtitle(subtitleUrl, subOutputPath);
    }

    activeDownloads.delete(key);
    sendProgress(key, { status: 'completed', progress: 100, localPath: outputPath, subtitlePath, providerName });

    return { success: true, localPath: outputPath };
  } catch (err: any) {
    activeDownloads.delete(key);

    if (err.message?.includes('SIGKILL') || err.message?.includes('cancelled')) {
      sendProgress(key, { status: 'cancelled', progress: 0 });
      return { success: false, error: 'Download cancelled' };
    }

    log.error(`[DownloadManager] Download failed for ${key}:`, err.message);
    sendProgress(key, { status: 'error', error: err.message });
    return { success: false, error: err.message };
  }
}

// ─── Setup IPC handlers ───────────────────────────────────────────────────────
export function setupDownloadManagerIPC() {
  log.info('[DownloadManager] Initializing Download Manager IPC...');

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
      if (existsSync(localPath)) {
        unlinkSync(localPath);
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // Open downloads folder in Finder/Explorer
  ipcMain.handle('download:openFolder', async () => {
    const { shell } = require('electron');
    shell.openPath(getDownloadsDir());
  });
}
