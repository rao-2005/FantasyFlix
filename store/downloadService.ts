/**
 * Download Service
 *
 * Uses the StreamSniffer to extract the real .mp4/.m3u8 stream URL from a
 * provider embed page, then downloads the file to the device using
 * expo-file-system.  Progress is reported back through the downloadStore.
 *
 * 403 fix: Providers use hotlink protection checking Referer/Origin headers.
 * We pass the embed page's origin as Referer + Origin, plus a browser UA, so
 * the CDN thinks the request originates from the embedded player page.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { useStreamExtractorStore, SniffedStream } from './streamExtractorStore';
import { useDownloadStore, buildDownloadKey } from './downloadStore';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from './providerStore';

const DOWNLOADS_DIR = `${FileSystem.documentDirectory}Downloads/`;

/** Ensure the Downloads folder exists */
async function ensureDownloadsDir() {
  const info = await FileSystem.getInfoAsync(DOWNLOADS_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(DOWNLOADS_DIR, { intermediates: true });
  }
}

/** Sanitise a filename for the filesystem */
function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._\-() ]/g, '_').substring(0, 120);
}

/** Extract the origin (scheme + host) from a URL, silently returns '' on error */
function getOrigin(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/**
 * Build request headers that bypass hotlink / CORS protection.
 *
 * Most video CDNs validate:
 *   - Referer   → must be the embed page host (or at least the same origin)
 *   - Origin    → same
 *   - User-Agent → must look like a real browser
 *
 * We merge the sniffer-captured headers (which already include the correct
 * tokens from the in-page fetch) on top, so any auth tokens are preserved.
 */
function buildHeaders(
  embedUrl: string,
  sniffedHeaders: Record<string, string> | null | undefined
): Record<string, string> {
  const origin = getOrigin(embedUrl);

  const base: Record<string, string> = {
    'Referer':    origin + '/',
    'Origin':     origin,
    'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    'Accept':     '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Connection': 'keep-alive',
  };

  // Layer the sniffer-captured headers on top so any auth/token headers win
  if (sniffedHeaders && typeof sniffedHeaders === 'object') {
    Object.entries(sniffedHeaders).forEach(([k, v]) => {
      // Skip headers that expo-file-system manages itself
      if (['content-type', 'content-length'].includes(k.toLowerCase())) return;
      base[k] = v;
    });
  }

  return base;
}

/**
 * Main entry point.
 *
 * 1.  Builds the provider embed URL for the given media.
 * 2.  Fires the StreamSniffer to extract the real video URL.
 * 3.  Downloads the file with progress tracking and correct hotlink headers.
 */
export async function startDownload(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  posterPath: string;
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<void> {
  const { tmdbId, mediaType, title, posterPath, season, episode, imdbId } = params;
  const key = buildDownloadKey({ tmdbId, mediaType, season, episode });

  const store = useDownloadStore.getState();

  // Guard: already downloading / completed with a local file
  const existing = store.downloads.find(d => d.key === key);
  if (existing?.status === 'downloading') return;
  if (existing?.status === 'completed' && existing.localUri) return;

  // ── 1. Build the provider embed URL ──────────────────────────────────────
  const providers = useProviderStore.getState().providers;
  const selectedId = useProviderStore.getState().selectedProviderId;
  const provider = providers.find(p => p.id === selectedId) || providers[0];
  if (!provider) throw new Error('No provider available');

  const template = mediaType === 'tv' ? provider.tvUrl : provider.movieUrl;
  const embedUrl = buildEmbedUrl(template, { tmdbId, imdbId, season, episode });

  // ── 2. Add "downloading" entry to store immediately ───────────────────────
  store.addDownload({
    key,
    tmdbId,
    title,
    poster_path: posterPath,
    media_type: mediaType,
    season,
    episode,
    downloadUrl: embedUrl,
    status: 'downloading',
    progress: 0,
  });

  try {
    // ── 3. Extract the real stream URL via the hidden WebView ───────────────
    const extractStream = useStreamExtractorStore.getState().extractStream;
    const streams: SniffedStream[] = await extractStream(embedUrl);

    if (!streams || streams.length === 0) {
      throw new Error('No stream URL found from provider. Try a different provider.');
    }

    // Prefer MP4 (single file, simpler download) over HLS
    const best = streams.find(s => s.kind === 'mp4') || streams[0];
    const streamUrl = best.url;
    const ext = best.kind === 'mp4' ? '.mp4' : '.m3u8';

    // ── 4. Download with hotlink-bypass headers ───────────────────────────
    await ensureDownloadsDir();

    const fileName = mediaType === 'tv'
      ? `${sanitize(title)}_S${season}E${episode}${ext}`
      : `${sanitize(title)}${ext}`;
    const localPath = `${DOWNLOADS_DIR}${fileName}`;

    // Build headers: embed-page Referer/Origin + captured auth tokens + UA
    const headers = buildHeaders(embedUrl, best.headers);

    console.log('[DownloadService] Downloading', streamUrl, 'with headers', JSON.stringify(headers));

    const downloadResumable = FileSystem.createDownloadResumable(
      streamUrl,
      localPath,
      { headers },
      (progress) => {
        const total = progress.totalBytesExpectedToWrite;
        const pct = total > 0 ? progress.totalBytesWritten / total : 0;
        useDownloadStore.getState().updateDownload(key, { progress: pct });
      }
    );

    const result = await downloadResumable.downloadAsync();

    if (!result) {
      throw new Error('Download returned no result (may have been cancelled)');
    }

    // Some CDNs return 206 (partial content) for valid downloads
    if (result.status !== 200 && result.status !== 206) {
      throw new Error(`Download failed with status ${result.status}. The stream link may have expired — try downloading again.`);
    }

    // ── 5. Mark complete ───────────────────────────────────────────────────
    useDownloadStore.getState().updateDownload(key, {
      status: 'completed',
      progress: 1,
      localUri: localPath,
    });

    console.log('[DownloadService] ✅ Download complete:', localPath);
  } catch (err: any) {
    console.error('[DownloadService]', err);
    useDownloadStore.getState().updateDownload(key, {
      status: 'error',
      progress: 0,
    });
    throw err;
  }
}
