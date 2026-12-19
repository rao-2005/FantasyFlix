import { ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { AnimeToshoProvider, ToshoDownloadOption } from './AnimeToshoProvider';
import log from '../logger';
import { traceDevStep, withDevTrace } from './trace';
import {
  DOWNLOAD_ROOT,
  safeFilename,
  activeDownloads,
  broadcastProgress,
  ActiveDownload,
} from './downloadRegistry';
import {
  startStreamDownload,
  findExistingEpisode,
} from './streamDownloadService';
import { fetchStreamOptions } from './episodeSources';
import { withRequestTimeout } from './http';
import {
  deleteEpisodeManifest, EPISODE_MEDIA_PREFIX, getEpisodeManifest, getEpisodePlayback, isEpisodeManifest, sweepEpisodeMedia,
} from './episodeLibrary';
import type { StartStreamDownloadParams, StreamLookup } from './types';

function isLikelyMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().includes('gofile');
  } catch {
    return false;
  }
}

function hostnameForMessage(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function markDownloadError(id: string, error: string) {
  const active = activeDownloads.get(id);
  if (!active) return;
  active.data.status = 'error';
  active.data.error = error;
  broadcastProgress();
  try {
    if (active.data.localPath && fs.existsSync(active.data.localPath)) {
      fs.unlinkSync(active.data.localPath);
    }
  } catch {}
  log.error(`[Downloads] ${error}`);
}

async function startDownloadFile(url: string, localPath: string, headers: Record<string, string>, id: string, redirectsLeft = 8) {
  const active = activeDownloads.get(id);
  if (!active) return;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    markDownloadError(id, `Invalid download URL: ${url}`);
    return;
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    markDownloadError(id, `Unsupported download URL protocol: ${parsedUrl.protocol}`);
    return;
  }

  const protocol = parsedUrl.protocol === 'https:' ? https : http;
  const options = { headers };

  traceDevStep('Requesting release file', { host: parsedUrl.hostname, id });
  active.req = protocol.get(url, options, (res) => {
    // Follow redirects
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      if (redirectsLeft <= 0) {
        markDownloadError(id, 'Too many redirects while resolving download link');
        return;
      }
      const nextUrl = new URL(res.headers.location, parsedUrl).href;
      log.info(`[Downloads] Redirecting to ${nextUrl}`);
      startDownloadFile(nextUrl, localPath, headers, id, redirectsLeft - 1);
      return;
    }

    if (res.statusCode !== 200) {
      res.resume();
      markDownloadError(id, `HTTP ${res.statusCode}`);
      return;
    }

    const contentType = String(res.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('text/html')) {
      res.resume();
      markDownloadError(id, 'Resolved link returned a web page instead of a video file');
      return;
    }

    const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
    let downloadedBytes = 0;
    traceDevStep('Receiving release file', { contentType, totalBytes: totalBytes || undefined });
    
    active.stream = fs.createWriteStream(localPath);
    res.pipe(active.stream);

    let lastProgressTime = 0;
    let lastTraceTime = 0;
    let lastSpeedTime = Date.now();
    let lastSpeedBytes = 0;

    res.on('data', (chunk) => {
      if (active.data.status === 'cancelled') {
        res.destroy();
        return;
      }

      downloadedBytes += chunk.length;
      if (totalBytes > 0) {
        active.data.progress = Math.round((downloadedBytes / totalBytes) * 100);
      } else {
        // Fallback progress if no content length (every 10MB = 1%)
        active.data.progress = Math.min(95, Math.floor(downloadedBytes / (1024 * 1024) / 10));
      }
      active.data.downloadedBytes = downloadedBytes;
      if (totalBytes > 0) {
        active.data.totalBytes = totalBytes;
      }

      const now = Date.now();
      const speedElapsed = (now - lastSpeedTime) / 1000;
      if (speedElapsed >= 0.5) {
        const deltaBytes = downloadedBytes - lastSpeedBytes;
        if (deltaBytes >= 0 && speedElapsed > 0) {
          active.data.speed = Math.round(deltaBytes / speedElapsed);
        }
        lastSpeedBytes = downloadedBytes;
        lastSpeedTime = now;
      }

      // Throttle IPC broadcast to prevent renderer lag
      if (now - lastProgressTime > 500) {
        lastProgressTime = now;
        broadcastProgress();
      }
      if (now - lastTraceTime >= 2000) {
        lastTraceTime = now;
        traceDevStep('Release download progress', {
          bytes: downloadedBytes, totalBytes: totalBytes || undefined, bytesPerSecond: active.data.speed,
        });
      }
    });

    active.stream.on('finish', () => {
      if (active.data.status === 'cancelled' || active.data.status === 'error') return;
      active.data.status = 'done';
      active.data.progress = 100;
      broadcastProgress();
      traceDevStep('Saved AnimeTosho release', { id, bytes: downloadedBytes });
    });

    res.on('error', (err) => {
      markDownloadError(id, err.message);
    });

    active.stream.on('error', (err) => {
      markDownloadError(id, err.message);
    });
  });

  active.req.on('error', (err) => {
    markDownloadError(id, err.message);
  });
}

export function setupAnimeDownloadsIPC() {
  sweepEpisodeMedia();
  ipcMain.handle('anime:downloads:fetchOptions', (_, title: string, epNum: number, romajiTitle?: string, isMovie?: boolean) => withDevTrace('AnimeTosho lookup', async () => {
    traceDevStep('Searching release listings', { anime: title, episode: epNum, movie: Boolean(isMovie) });
    const provider = AnimeToshoProvider.getInstance();
    const result = await provider.fetchDownloadOptions(
      title,
      romajiTitle || title,
      epNum,
      !!isMovie,
    );
    traceDevStep('Release search finished', { options: result.options.length, error: result.error });
    if (result.error && !result.options.length) return [];
    return result.options;
  }));


  ipcMain.handle('anime:downloads:start', (_, option: ToshoDownloadOption, animeTitle: string, episodeNum: number, coverUrl?: string, animeId?: number) => withDevTrace('AnimeTosho download', async () => {
    traceDevStep('Preparing release download', { anime: animeTitle, episode: episodeNum, quality: option.quality });
    const provider = AnimeToshoProvider.getInstance();
    let directUrl = option.url;
    const originalUrl = directUrl;
    let userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
    let cookies = '';

    const lowerDirectUrl = directUrl.toLowerCase();

    if (!lowerDirectUrl.includes('gofile')) {
      throw new Error(`Only GoFile AnimeTosho links are supported: ${hostnameForMessage(directUrl)}`);
    }

    traceDevStep('Resolving GoFile link', { url: directUrl });
    const res = await provider.resolveGoFileLink(directUrl);
    if (!res?.url) throw new Error('Failed to resolve GoFile download link');
    directUrl = res.url; userAgent = res.userAgent || userAgent; cookies = res.cookies || '';

    if (!isLikelyMediaUrl(directUrl)) {
      throw new Error(`Resolved AnimeTosho link is not a GoFile URL: ${hostnameForMessage(directUrl)}`);
    }

    const safeName = safeFilename(animeTitle) || 'anime';
    const safeQuality = safeFilename(option.quality) || 'unknown';
    const fileName = `${safeName}_ep${episodeNum}_AnimeTosho_${safeQuality}.mkv`;
    
    const dirPath = path.join(DOWNLOAD_ROOT, safeName);
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });

    const localPath = path.join(dirPath, fileName);
    let coverPath: string | undefined;

    // Save meta.json
    const metaPath = path.join(dirPath, 'meta.json');
    if (!fs.existsSync(metaPath) && (animeId || coverUrl)) {
      try {
        fs.writeFileSync(metaPath, JSON.stringify({ animeId, animeTitle, coverUrl }, null, 2));
      } catch {}
    }

    // Download cover if provided
    if (coverUrl) {
      coverPath = path.join(dirPath, 'cover.jpg');
      if (!fs.existsSync(coverPath)) {
        https.get(coverUrl, (res) => {
          if (res.statusCode === 200) {
            const stream = fs.createWriteStream(coverPath!);
            res.pipe(stream);
          }
        }).on('error', () => {}); // Ignore cover download errors
      }
    }

    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    
    const downloadData: ActiveDownload = {
      id,
      animeTitle,
      episodeNumber: episodeNum,
      quality: option.quality,
      source: 'AnimeTosho',
      progress: 0,
      status: 'downloading',
      localPath,
      coverPath,
      downloadedBytes: 0,
      speed: 0,
    };

    activeDownloads.set(id, { data: downloadData });
    broadcastProgress();
    traceDevStep('Queued release download', { id });

    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      'Referer': originalUrl,
      'Accept': '*/*'
    };
    if (cookies) headers['Cookie'] = cookies;

    startDownloadFile(directUrl, localPath, headers, id);
    return id;
  }));

  ipcMain.handle('anime:downloads:cancel', async (_, id: string) => {
    const active = activeDownloads.get(id);
    if (active) {
      if (active.abort && active.data.status === 'done') return false;
      traceDevStep('Download cancellation requested', { id, source: active.data.source });
      active.data.status = 'cancelled';
      if (active.req) active.req.destroy();
      if (active.stream) active.stream.destroy();
      if (active.abort) active.abort.abort(); // video-provider stream downloads

      try {
        if (!active.abort && active.data.localPath && fs.existsSync(active.data.localPath)) {
          fs.unlinkSync(active.data.localPath);
        }
      } catch (e) {}

      activeDownloads.delete(id);
      broadcastProgress();
      return true;
    }
    return false;
  });

  ipcMain.handle('anime:downloads:list', async () => {
    const results: any[] = [];
    if (!fs.existsSync(DOWNLOAD_ROOT)) return results;
    const incomplete = new Set(Array.from(activeDownloads.values())
      .filter(({ data }) => data.localPath && data.status !== 'done')
      .map(({ data }) => data.localPath.replace(/\.[^.]+$/, '')));

    const folders = fs.readdirSync(DOWNLOAD_ROOT);
    for (const folder of folders) {
      const folderPath = path.join(DOWNLOAD_ROOT, folder);
      if (fs.statSync(folderPath).isDirectory()) {
        const files = fs.readdirSync(folderPath);
        const coverPath = files.includes('cover.jpg') ? path.join(folderPath, 'cover.jpg') : undefined;

        const metaPath = path.join(folderPath, 'meta.json');
        let meta: any = null;
        if (fs.existsSync(metaPath)) {
          try {
            meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          } catch {}
        }

        for (const file of files) {
          const bundle = isEpisodeManifest(file);
          if (!bundle && !/\.(mp4|mkv|ts|m3u8)$/i.test(file)) continue;
          const filePath = path.join(folderPath, file);
          if (incomplete.has(filePath.replace(/\.[^.]+$/, ''))) continue;
          const manifest = bundle ? getEpisodeManifest(filePath) : null;
          if (bundle && !manifest) continue;
          const stat = fs.statSync(filePath);
          if (stat.isFile()) {
            results.push({
              name: file,
              path: filePath,
              size: manifest?.size ?? stat.size,
              dualAudio: Boolean(manifest?.modes?.sub && manifest.modes.dub),
              failedSubtitleCount: manifest?.failedSubtitleCount,
              modificationTime: stat.mtimeMs,
              isFile: true,
              coverPath: coverPath ? `file://${coverPath}` : undefined,
              animeId: meta?.animeId ? Number(meta.animeId) : undefined,
            });
          }
        }
      }
    }
    return results;
  });

  ipcMain.handle('anime:downloads:getMeta', async (_, targetPath: string) => {
    try {
      if (!fs.existsSync(targetPath)) return null;
      const dir = fs.statSync(targetPath).isDirectory() ? targetPath : path.dirname(targetPath);
      const metaPath = path.join(dir, 'meta.json');
      if (fs.existsSync(metaPath)) {
        return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      }
    } catch {}
    return null;
  });

  ipcMain.handle('anime:downloads:saveMeta', async (_, targetPath: string, meta: any) => {
    try {
      const dir = fs.statSync(targetPath).isDirectory() ? targetPath : path.dirname(targetPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const metaPath = path.join(dir, 'meta.json');
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
      return true;
    } catch {}
    return false;
  });

  ipcMain.handle('anime:downloads:delete', async (_, targetPath: string) => {
    try {
      if (isEpisodeManifest(targetPath)) {
        if (!deleteEpisodeManifest(targetPath)) return false;
      } else if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
      const dir = path.dirname(targetPath);
      if (dir !== DOWNLOAD_ROOT && fs.existsSync(dir)) {
        // Check if any video files remain in the folder
        const remaining = fs.readdirSync(dir);
        const videoExts = ['.mp4', '.ts', '.mkv', '.m3u8', '.avi'];
        const hasVideoFiles = remaining.some(f => videoExts.includes(path.extname(f).toLowerCase())
          || isEpisodeManifest(f) || f.startsWith(EPISODE_MEDIA_PREFIX));
        const hasActiveDownload = [...activeDownloads.values()].some(entry =>
          entry.data.status === 'downloading' && entry.destination && path.dirname(entry.destination) === dir);

        if (!hasVideoFiles && !hasActiveDownload) {
          // No more episodes — remove the entire folder (cover.jpg, subtitles, .DS_Store, etc.)
          fs.rmSync(dir, { recursive: true, force: true });
          log.info(`[Downloads] Cleaned up empty folder: ${dir}`);
        }
      }
      return true;
    } catch (e) {
      log.error(`[Downloads] Delete failed: ${(e as Error).message}`);
      return false;
    }
  });

  ipcMain.handle('anime:downloads:openFile', async (_, targetPath: string) => {
    return shell.openPath(targetPath);
  });

  ipcMain.handle('anime:downloads:getEpisodePlayback', (_, targetPath: string) => getEpisodePlayback(targetPath));

  // ---- Video-provider (direct stream) download handlers ----------------------

  const optionScans = new Map<string, { controller: AbortController; onDestroyed: () => void; pending: number }>();
  ipcMain.handle('anime:stream:fetchOptions', (event, lookup: StreamLookup, scanId?: string) => withDevTrace('Download lookup', async () => {
    const sender = scanId ? event.sender : undefined;
    const key = sender ? `${sender.id}:${scanId}` : '';
    let scan = optionScans.get(key);
    if (key && !scan) {
      const controller = new AbortController();
      const onDestroyed = () => controller.abort();
      sender?.once('destroyed', onDestroyed);
      scan = { controller, onDestroyed, pending: 0 };
      optionScans.set(key, scan);
    }
    if (scan) scan.pending++;
    try {
      traceDevStep('Checking download provider', { provider: lookup.providerId, episode: lookup.episodeNumber, scan: scanId?.slice(0, 8) });
      const signal = scan && withRequestTimeout(scan.controller.signal, 90_000);
      const result = await fetchStreamOptions(lookup, signal);
      traceDevStep('Provider download lookup finished', {
        options: result.options.length,
        qualities: result.options.map(option => {
          const audio = [option.sub && `Sub ${option.sub.quality}`, option.dub && `Dub ${option.dub.quality}`];
          return `${audio.filter(Boolean).join('/')} ${option.sizeLabel}`.trim();
        }).join(', ') || undefined,
        reason: result.error,
      });
      return result;
    } catch (e: any) {
      if (scan?.controller.signal.aborted) {
        traceDevStep('Provider lookup cancelled');
        return { options: [] };
      }
      log.error(`[StreamDL] fetchOptions failed: ${e?.message}`);
      return { options: [], error: e?.name === 'TimeoutError' ? 'The provider took too long to respond' : e?.message ?? 'Failed to capture stream' };
    } finally {
      if (scan && --scan.pending === 0) {
        optionScans.delete(key);
        sender?.removeListener('destroyed', scan.onDestroyed);
      }
    }
  }));
  ipcMain.handle('anime:stream:cancelOptions', (event, scanId: string) => {
    const scan = optionScans.get(`${event.sender.id}:${scanId}`);
    if (!scan) return;
    traceDevStep('Cancelling provider checks', { scan: scanId.slice(0, 8), pending: scan.pending });
    scan.controller.abort();
  });

  // Start a video-provider download (registers into the shared activeDownloads map).
  ipcMain.handle('anime:stream:startDownload', async (_, params: StartStreamDownloadParams) => {
    return startStreamDownload(params);
  });

  // Check whether an episode already exists in the library (any source).
  ipcMain.handle('anime:stream:findExisting', async (_, animeTitle: string, episodeNum: number) => {
    return findExistingEpisode(animeTitle, episodeNum);
  });

  // List subtitle (.vtt) files that accompany a given video file.
  // Returns an array of { lang, relativePath } objects.
  // relativePath is relative to the AnimeDownloads root, for use with the local file server.
  ipcMain.handle('anime:downloads:listSubtitles', async (_, videoPath: string) => {
    try {
      const dir = path.dirname(videoPath);
      if (!dir.startsWith(DOWNLOAD_ROOT) || !fs.existsSync(dir)) return [];

      const baseName = path.basename(videoPath, path.extname(videoPath));
      const files = fs.readdirSync(dir);

      // Match files like: {baseName}.en.vtt, {baseName}.vtt, etc.
      const subs = files
        .filter(f => f.startsWith(baseName) && f.endsWith('.vtt'))
        .map(f => {
          // Extract language code from e.g. "episode.en.vtt" → "en"
          const afterBase = f.slice(baseName.length + 1); // e.g. "en.vtt"
          const lang = afterBase.replace('.vtt', '') || 'en';
          const relativePath = path.relative(DOWNLOAD_ROOT, path.join(dir, f));
          return { lang, relativePath };
        });

      return subs;
    } catch (e: any) {
      log.error('[Downloads] listSubtitles error:', e.message);
      return [];
    }
  });
}
