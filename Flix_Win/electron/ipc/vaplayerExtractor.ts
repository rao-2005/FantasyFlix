import { ipcMain, session, BrowserWindow } from 'electron';
import axios from 'axios';
import log from './logger';

export interface VaPlayerStreamResult {
  success: boolean;
  error?: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
  fileName?: string;
}

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const activeStreamHosts = new Set<string>(['sub.wyzie.io', 'dl.opensubtitles.org']);

async function fetchSubtitlesForTitle(params: {
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  defaultSubs?: any[];
}): Promise<Array<{ label: string; lang: string; url: string }>> {
  const result: Array<{ label: string; lang: string; url: string }> = [];
  const seen = new Set<string>();

  // 1. Include default_subs from API if any exist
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

  // 2. Fetch comprehensive multilingual subtitles from OpenSubtitles
  const cleanImdb = params.imdbId?.replace(/^tt/, '');
  if (cleanImdb) {
    try {
      const osUrl =
        params.type === 'tv'
          ? `https://rest.opensubtitles.org/search/episode-${params.episode || 1}/imdbid-${cleanImdb}/season-${params.season || 1}`
          : `https://rest.opensubtitles.org/search/imdbid-${cleanImdb}`;

      log.info(`[VaPlayer] Fetching OpenSubtitles from: ${osUrl}`);
      const osRes = await axios.get(osUrl, {
        headers: {
          'X-User-Agent': 'trailers.to-UA',
          Accept: 'application/json',
        },
        timeout: 6000,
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
            url: `https://sub.wyzie.io/c/${m[1]}/id/${m[2]}?format=vtt&encoding=UTF-8`,
          });
        }
      }
      log.info(`[VaPlayer] Successfully extracted ${result.length} subtitle tracks`);
    } catch (err: any) {
      log.warn('[VaPlayer] OpenSubtitles fetch error:', err.message);
    }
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

export function setupVaPlayerIPC() {
  // Ensure requests to streamdata and any streaming CDN hosts carry the required Referer and Origin
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    try {
      const urlObj = new URL(details.url);
      const host = urlObj.host;
      const pathname = urlObj.pathname;

      if (
        host.includes('vaplayer.ru') ||
        host.includes('nextgencloudfabric.com') ||
        activeStreamHosts.has(host) ||
        pathname.includes('/pl/') ||
        pathname.includes('/content/') ||
        pathname.endsWith('.m3u8')
      ) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://nextgencloudfabric.com/';
        headers['Origin'] = 'https://nextgencloudfabric.com';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }
    } catch {}
    callback({ requestHeaders: details.requestHeaders });
  });

  // Ensure CORS headers and video/mp2t content-type for obfuscated .html segments
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    try {
      const urlObj = new URL(details.url);
      const host = urlObj.host;
      const pathname = urlObj.pathname;

      if (
        activeStreamHosts.has(host) ||
        pathname.includes('/pl/') ||
        pathname.includes('/content/') ||
        pathname.endsWith('.m3u8')
      ) {
        const headers = { ...details.responseHeaders };

        // Remove all case variations of CORS headers to prevent duplicate '*, *'
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (
            lower === 'access-control-allow-origin' ||
            lower === 'access-control-allow-methods' ||
            lower === 'access-control-allow-headers' ||
            lower === 'access-control-allow-credentials'
          ) {
            delete headers[key];
          }
        }

        headers['access-control-allow-origin'] = ['*'];
        headers['access-control-allow-methods'] = ['GET, POST, OPTIONS, HEAD'];
        headers['access-control-allow-headers'] = ['*'];

        if (pathname.includes('/content/') && pathname.endsWith('.html')) {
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

  ipcMain.handle(
    'vaplayer:get-stream',
    async (
      _event,
      params: { tmdbId: number; type: 'movie' | 'tv'; season?: number; episode?: number }
    ): Promise<VaPlayerStreamResult> => {
      const { tmdbId, type, season = 1, episode = 1 } = params;
      log.info(`[VaPlayer] Extracting stream for ${type} tmdbId=${tmdbId} s=${season} e=${episode}`);

      // Strategy 1: Direct Pure HTTP request to VaPlayer stream API
      try {
        const apiUrl = `https://streamdata.vaplayer.ru/api.php?tmdb=${tmdbId}&type=${type}${
          type === 'tv' ? `&season=${season}&episode=${episode}` : ''
        }`;

        const res = await axios.get(apiUrl, {
          headers: {
            Referer: 'https://nextgencloudfabric.com/',
            Origin: 'https://nextgencloudfabric.com',
            'User-Agent': CHROME_UA,
            Accept: 'application/json, text/plain, */*',
          },
          timeout: 8000,
        });

        if (res.data?.data?.stream_urls && Array.isArray(res.data.data.stream_urls) && res.data.data.stream_urls.length > 0) {
          log.info(`[VaPlayer] Successfully extracted ${res.data.data.stream_urls.length} stream URLs via API`);
          // Register streaming hostnames so onBeforeSendHeaders / onHeadersReceived applies automatically
          for (const u of res.data.data.stream_urls) {
            try {
              activeStreamHosts.add(new URL(u).host);
            } catch {}
          }
          const extractedSubs = await fetchSubtitlesForTitle({
            imdbId: res.data?.data?.imdb_id,
            type,
            season,
            episode,
            defaultSubs: res.data?.data?.default_subs,
          });

          return {
            success: true,
            title: res.data.data.title,
            streamUrls: res.data.data.stream_urls,
            thumbnailsUrl: res.data.data.thumbnails_url,
            subtitles: extractedSubs,
            fileName: res.data.data.file_name,
          };
        }
      } catch (err: any) {
        log.warn('[VaPlayer] Direct API fetch failed, trying fallback sniffer:', err.message);
      }

      // Strategy 2: Fallback to invisible sniffer window
      try {
        const embedUrl =
          type === 'tv'
            ? `https://vaplayer.ru/embed/tv/${tmdbId}/${season}/${episode}`
            : `https://vaplayer.ru/embed/movie/${tmdbId}`;

        const sniffedResult = await sniffVaPlayerEmbed(embedUrl);
        if (sniffedResult && sniffedResult.streamUrls && sniffedResult.streamUrls.length > 0) {
          log.info(`[VaPlayer] Sniffer successfully captured stream URL: ${sniffedResult.streamUrls[0]}`);
          const extractedSubs = await fetchSubtitlesForTitle({
            type,
            season,
            episode,
          });
          return {
            success: true,
            streamUrls: sniffedResult.streamUrls,
            title: sniffedResult.title,
            subtitles: extractedSubs,
          };
        }
      } catch (snifferErr: any) {
        log.error('[VaPlayer] Sniffer fallback also failed:', snifferErr.message);
      }

      return {
        success: false,
        error: 'Could not extract stream from VaPlayer. The media might not be available yet.',
      };
    }
  );

  ipcMain.handle('vaplayer:fetch-subtitle', async (_event, url: string) => {
    try {
      log.info(`[VaPlayer] Fetching subtitle from ${url}`);
      const res = await axios.get(url, {
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'text/vtt, text/plain, */*',
        },
        timeout: 10000,
        responseType: 'text',
      });
      return { success: true, data: res.data };
    } catch (err: any) {
      log.warn(`[VaPlayer] Subtitle fetch failed: ${err.message}`);
      return { success: false, error: err.message };
    }
  });
}

/**
 * Fallback: Invisible off-screen browser session to capture stream if direct API fails
 */
function sniffVaPlayerEmbed(embedUrl: string): Promise<{ streamUrls: string[]; title?: string } | null> {
  return new Promise((resolve) => {
    let finished = false;
    const captured: string[] = [];

    const snifferWin = new BrowserWindow({
      x: -3000,
      y: -3000,
      width: 1200,
      height: 800,
      show: true,
      webPreferences: {
        autoplayPolicy: 'no-user-gesture-required',
        backgroundThrottling: false,
      },
    });

    snifferWin.webContents.setAudioMuted(true);

    const filter = (details: any, callback: any) => {
      const u = details.url;
      if (u.includes('.m3u8') && !captured.includes(u)) {
        captured.push(u);
        if (!finished) {
          finished = true;
          setTimeout(() => {
            try {
              if (!snifferWin.isDestroyed()) snifferWin.destroy();
            } catch {}
            resolve({ streamUrls: captured });
          }, 800);
        }
      }
      callback({});
    };

    session.defaultSession.webRequest.onBeforeRequest(filter);

    snifferWin.loadURL(embedUrl, { userAgent: CHROME_UA }).catch(() => {});

    // Timeout safety
    setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          if (!snifferWin.isDestroyed()) snifferWin.destroy();
        } catch {}
        resolve(captured.length > 0 ? { streamUrls: captured } : null);
      }
    }, 12000);
  });
}
