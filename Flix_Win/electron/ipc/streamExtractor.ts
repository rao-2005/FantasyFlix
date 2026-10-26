import { ipcMain, session, BrowserWindow } from 'electron';
import axios from 'axios';
import crypto from 'crypto';
import log from './logger';
import { extractVidukiStreamElectron } from './vidukiExtractor';
import { extractFilmuStreamElectron } from './filmuExtractor';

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

const CHROME_UA = getPlatformUserAgent();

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
  'toustream.xyz',
  'streams.toustream.xyz',
  'videasy.to',
  'player.videasy.to',
  'api.speedracelight.com',
  'viduki.net',
  'multilang-api.viduki.net',
  'luxki440das.com',
  'slast430did.com',
  'embed.filmu.in',
  'filmu.in',
  'img.rousav.tech',
  'img.animecurx.tech',
  'box.filmu.in',
  'wormhole.filmu.in',
  'api.movy.lol',
]);

const hostReferers = new Map<string, string>([
  ['vaplayer.ru', 'https://nextgencloudfabric.com/'],
  ['streamdata.vaplayer.ru', 'https://nextgencloudfabric.com/'],
  ['nextgencloudfabric.com', 'https://nextgencloudfabric.com/'],
  ['viduki.net', 'https://slast430did.com'],
  ['multilang-api.viduki.net', 'https://viduki.net/'],
  ['luxki440das.com', 'https://slast430did.com'],
  ['slast430did.com', 'https://slast430did.com'],
  ['embed.filmu.in', 'https://embed.filmu.in/'],
  ['filmu.in', 'https://embed.filmu.in/'],
  ['img.rousav.tech', 'https://embed.filmu.in/'],
  ['img.animecurx.tech', 'https://embed.filmu.in/'],
  ['box.filmu.in', 'https://embed.filmu.in/'],
  ['wormhole.filmu.in', 'https://embed.filmu.in/'],
  ['vidrock.net', 'https://vidrock.net/'],
  ['streamembed.cc', 'https://vidrock.net/'],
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
  ['toustream.xyz', 'https://toustream.xyz/tou/movies/550'],
  ['streams.toustream.xyz', 'https://toustream.xyz/tou/movies/550'],
  ['videasy.to', 'https://player.videasy.to/'],
  ['player.videasy.to', 'https://player.videasy.to/'],
  ['api.speedracelight.com', 'https://player.videasy.to/'],
]);

let lastTouStreamReferer = 'https://toustream.xyz/tou/movies/550';

/**
 * Resolve IMDB ID for a TMDB ID if not already known
 */
async function getImdbId(tmdbId: number, type: 'movie' | 'tv'): Promise<string | undefined> {
  try {
    const proxyUrl = `https://tmdb-proxy.rakshakraoemail.workers.dev/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`;
    const res = await axios.get(proxyUrl, { timeout: 3500 });
    if (res.data?.imdb_id) return res.data.imdb_id;
  } catch {}

  try {
    const directUrl = `https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`;
    const res = await axios.get(directUrl, { timeout: 3500 });
    if (res.data?.imdb_id) return res.data.imdb_id;
  } catch {}

  return undefined;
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
  tmdbId: number;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  defaultSubs?: any[];
  providerId?: string;
  embedUrl?: string;
}): Promise<Array<{ label: string; lang: string; url: string }>> {
  const result: Array<{ label: string; lang: string; url: string }> = [];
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

  // 1b. If TouStream, fetch rich multilingual subtitles directly from TouStream
  if (params.providerId === 'toustream' || params.embedUrl?.includes('toustream.xyz')) {
    try {
      const subApi =
        params.type === 'tv'
          ? `https://streams.toustream.xyz/tou/subtitles?id=${params.tmdbId}&season=${params.season || 1}&episode=${params.episode || 1}`
          : `https://streams.toustream.xyz/tou/subtitles?id=${params.tmdbId}`;

      log.info(`[Subtitles] Fetching TouStream subtitles from: ${subApi}`);
      const subRes = await axios.get(subApi, {
        headers: { 'User-Agent': CHROME_UA, Referer: 'https://toustream.xyz/' },
        timeout: 4500,
      });

      if (Array.isArray(subRes.data)) {
        for (const s of subRes.data) {
          const url = s.file || s.url;
          if (!url) continue;
          const label = s.label || 'Subtitles';
          const key = `${label}-${url}`;
          if (!seen.has(key)) {
            seen.add(key);
            result.push({
              label,
              lang: label.toLowerCase().slice(0, 2),
              url,
            });
          }
        }
      }
    } catch (err: any) {
      log.warn('[Subtitles] TouStream subtitles fetch error:', err.message);
    }
  }

  // 2. Resolve IMDB ID if missing
  let imdbId = params.imdbId;
  if (!imdbId && params.tmdbId) {
    imdbId = await getImdbId(params.tmdbId, params.type);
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
      const osRes = await axios.get(stremioUrl, {
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'application/json',
        },
        timeout: 6000,
      });

      const list = osRes.data?.subtitles;
      if (Array.isArray(list) && list.length > 0) {
        for (const item of list) {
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
        const osRes = await axios.get(osUrl, {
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
 * so Chromium renders the page normally, allowing Cloudflare Turnstile (TouStream) and player scripts to run
 * without any visible window appearing on screen.
 */
function sniffEmbedStream(embedUrl: string): Promise<{ streamUrls: string[]; subtitles?: any[]; title?: string } | null> {
  return new Promise((resolve) => {
    let finished = false;
    const capturedStreams: string[] = [];
    const capturedSubs: any[] = [];

    log.info(`[StreamSniffer] Launching off-screen sniffer for: ${embedUrl}`);

    // Create an isolated in-memory session partition for this sniffer run
    const partitionId = `sniffer-${Date.now()}-${Math.random()}`;
    const snifferSession = session.fromPartition(partitionId);

    const snifferWin = new BrowserWindow({
      x: -20000,
      y: -20000,
      width: 1280,
      height: 800,
      show: true,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      opacity: 0,
      webPreferences: {
        session: snifferSession,
        autoplayPolicy: 'no-user-gesture-required',
        backgroundThrottling: false,
      },
    });

    snifferWin.webContents.setAudioMuted(true);
    snifferWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    snifferWin.webContents.on('did-create-window', (child) => {
      try { child.destroy(); } catch {}
    });

    const cleanup = () => {
      try {
        snifferSession.webRequest.onBeforeRequest(null);
      } catch {}
      try {
        if (!snifferWin.isDestroyed()) snifferWin.destroy();
      } catch {}
    };

    const filter = (details: any, callback: any) => {
      const u: string = details.url;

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
        !u.includes('demo');

      // Check for direct MP4 video streams (excluding init.mp4, demo videos, or segment mp4)
      const isDirectMp4 =
        u.includes('.mp4') &&
        !u.includes('init.mp4') &&
        !u.includes('demo') &&
        !u.includes('/hls/') &&
        !u.includes('/segment') &&
        !u.endsWith('.ts');

      // Check for TouStream proxy/direct stream endpoint (/tou/bp/?url=...)
      const isTouStream =
        (u.includes('streams.toustream.xyz') || u.includes('/tou/bp/')) &&
        !u.includes('.jpg') &&
        !u.includes('.png') &&
        !u.includes('.webp') &&
        !u.includes('/subtitles') &&
        !u.includes('/intro');

      // Check for VidEasy streams
      const isVidEasy =
        (u.includes('videasy.to') || u.includes('speedracelight.com')) &&
        (u.includes('.m3u8') || u.includes('.mp4') || u.includes('/stream/'));

      if ((isM3U8 || isDirectMp4 || isTouStream || isVidEasy) && !capturedStreams.includes(u)) {
        log.info(`[StreamSniffer] Captured valid stream: ${u}`);
        capturedStreams.push(u);

        // Register host & referer on the default session so CustomVideoPlayer can load it
        try {
          const streamHost = new URL(u).host;
          activeStreamHosts.add(streamHost);
          const embedOrigin = new URL(embedUrl).origin;
          hostReferers.set(streamHost, embedOrigin);
          hostReferers.set(new URL(embedUrl).host, embedOrigin);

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

          // If stream is from TouStream, register all associated origins
          if (streamHost.includes('toustream.xyz')) {
            activeStreamHosts.add('streams.toustream.xyz');
            activeStreamHosts.add('toustream.xyz');
            lastTouStreamReferer = embedUrl;
            hostReferers.set('streams.toustream.xyz', embedUrl);
            hostReferers.set('toustream.xyz', embedUrl);
          }

          if (streamHost.includes('videasy.to') || embedUrl.includes('videasy.to')) {
            activeStreamHosts.add('player.videasy.to');
            activeStreamHosts.add('videasy.to');
            activeStreamHosts.add('api.speedracelight.com');
            hostReferers.set('player.videasy.to', 'https://player.videasy.to/');
            hostReferers.set('videasy.to', 'https://player.videasy.to/');
            hostReferers.set('api.speedracelight.com', 'https://player.videasy.to/');
          }
        } catch {}

        if (!finished) {
          // Wait 1.2s for any additional mirror/quality manifests, then resolve
          setTimeout(() => {
            if (finished) return;
            finished = true;
            cleanup();
            resolve({
              streamUrls: capturedStreams,
              subtitles: capturedSubs,
            });
          }, 1200);
        }
      }

      callback({});
    };

    // Attach request filter ONLY to the isolated sniffer session
    snifferSession.webRequest.onBeforeRequest(filter);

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
    snifferWin.loadURL(embedUrl).catch((err) => {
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

              // 1. Check if provider exposed stream URLs on window.currentStreams (e.g. TouStream)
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

              // 3. VidEasy specific: click the poster / circular play button
              const videasyBtn = document.querySelector('button.rounded-full') || document.querySelector('div.fixed.cursor-pointer');
              if (videasyBtn) {
                try { videasyBtn.click(); } catch(e) {}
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
                    if (streamHost.includes('toustream.xyz')) {
                      activeStreamHosts.add('streams.toustream.xyz');
                      activeStreamHosts.add('toustream.xyz');
                      lastTouStreamReferer = embedUrl;
                      hostReferers.set('streams.toustream.xyz', embedUrl);
                      hostReferers.set('toustream.xyz', embedUrl);
                    }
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
    setTimeout(() => {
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
    }, 12000);
  });
}

export function setupStreamExtractorIPC() {
  log.info('[StreamExtractor] Initializing Universal Stream Extractor IPC...');

  // Ensure requests to streamdata, nextgencloudfabric, and streaming CDNs carry proper Referer & Origin
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    try {
      const urlObj = new URL(details.url);
      const host = urlObj.host;
      const pathname = urlObj.pathname;

      // 1. VaPlayer and NextGenCloudFabric requests
      if (
        host.includes('vaplayer.ru') ||
        host.includes('nextgencloudfabric.com') ||
        host.includes('hiddenmountaintravelstories') ||
        pathname.includes('/pl/') ||
        pathname.includes('/content/')
      ) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://nextgencloudfabric.com/';
        headers['Origin'] = 'https://nextgencloudfabric.com';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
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
        host.includes('streamembed.cc') ||
        host.includes('vidrock.net')
      ) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://vidrock.net/';
        headers['Origin'] = 'https://vidrock.net';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 2b. VidEasy CDNs and API
      if (host.includes('videasy.to') || host.includes('speedracelight.com')) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://player.videasy.to/';
        headers['Origin'] = 'https://player.videasy.to';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 2c. Viduki CDNs and multi-language API
      if (host.includes('multilang-api.viduki.net')) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://viduki.net/';
        headers['Origin'] = 'https://viduki.net';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      if (
        host.includes('viduki.net') ||
        host.includes('luxki440das') ||
        host.includes('slast430did')
      ) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://slast430did.com';
        headers['Origin'] = 'https://viduki.net';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 2d. FilmU CDNs and API
      if (
        host.includes('filmu.in') ||
        host.includes('rousav.tech') ||
        host.includes('animecurx.tech')
      ) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://embed.filmu.in/';
        headers['Origin'] = 'https://embed.filmu.in';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 3. VidLink CDNs (hakunaymatata - MUST NOT send Referer, otherwise 429 is returned)
      if (host.includes('hakunaymatata.com')) {
        const headers = { ...details.requestHeaders };
        delete headers['Referer'];
        delete headers['referer'];
        delete headers['Origin'];
        delete headers['origin'];
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      if (host.includes('vidlink.pro')) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://vidlink.pro/';
        headers['Origin'] = 'https://vidlink.pro';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 4. CineSrc CDNs (bright67.online, cinesrc.st)
      if (host.includes('cinesrc.st') || host.includes('bright67.online')) {
        const headers = { ...details.requestHeaders };
        headers['Referer'] = 'https://cinesrc.st/';
        headers['Origin'] = 'https://cinesrc.st';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 5. TouStream stream proxy and endpoints
      if (host.includes('toustream.xyz')) {
        const headers = { ...details.requestHeaders };
        let referer = lastTouStreamReferer || hostReferers.get(host) || 'https://toustream.xyz/tou/movies/550';
        if (!referer.includes('/tou/') && !referer.includes('/watch/')) {
          referer = lastTouStreamReferer || 'https://toustream.xyz/tou/movies/550';
        }
        headers['Referer'] = referer;
        headers['Origin'] = 'https://toustream.xyz';
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }

      // 6. Other registered streaming hosts
      if (
        activeStreamHosts.has(host) ||
        pathname.includes('/playlist/') ||
        pathname.includes('/hls/') ||
        pathname.endsWith('.m3u8')
      ) {
        const headers = { ...details.requestHeaders };
        const referer = hostReferers.get(host) || 'https://nextgencloudfabric.com/';
        const origin = new URL(referer).origin;

        headers['Referer'] = referer.endsWith('/') ? referer : `${referer}/`;
        headers['Origin'] = origin;
        headers['User-Agent'] = CHROME_UA;
        callback({ requestHeaders: headers });
        return;
      }
    } catch {}
    callback({ requestHeaders: details.requestHeaders });
  });

  // Ensure clean CORS headers and mime type on media responses
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    try {
      const urlObj = new URL(details.url);
      const host = urlObj.host;
      const pathname = urlObj.pathname;

      const isMedia =
        host.includes('toustream.xyz') ||
        host.includes('videasy.to') ||
        host.includes('speedracelight.com') ||
        host.includes('nextgencloudfabric.com') ||
        host.includes('hiddenmountaintravelstories') ||
        host.includes('tiktokcdn.com') ||
        host.includes('ibyteimg.com') ||
        host.includes('ngcorp.dad') ||
        host.includes('celestialdreamer') ||
        host.includes('polaroidfever') ||
        host.includes('crmseraph') ||
        host.includes('lucidmechanism') ||
        host.includes('bright67.online') ||
        host.includes('hakunaymatata.com') ||
        host.includes('strem.io') ||
        activeStreamHosts.has(host) ||
        pathname.includes('/tou/bp/') ||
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

        // Fix obfuscated segments (.html or image extensions disguised as video segments)
        if (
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

  const handleStreamExtraction = async (params: {
    providerId?: string;
    tmdbId?: number | string;
    type: 'movie' | 'tv';
    season?: number;
    episode?: number;
    embedUrl?: string;
    imdbId?: string;
  }): Promise<ExtractedStreamResult> => {
    const { providerId = 'vaplayer', tmdbId, type, season = 1, episode = 1, embedUrl, imdbId } = params;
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

        const res = await axios.get(apiUrl, {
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

        // Return immediately if VaPlayer returned no streams — DO NOT fall through to slow 15s sniffer!
        return {
          success: false,
          providerId: 'vaplayer',
          error: 'No stream mirrors returned by VaPlayer.',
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
            resolvedImdb = await getImdbId(tmdbId, type);
          } catch {}
        }
        const res = await extractVidukiStreamElectron({
          tmdbId,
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

    // Strategy A3: FilmU Multi-Language Extraction
    if (providerId === 'filmu') {
      try {
        log.info(`[StreamExtractor] Extracting FilmU (Multi-Language) for tmdbId=${tmdbId} type=${type} s=${season} e=${episode}`);
        let resolvedImdb = imdbId;
        if (!resolvedImdb) {
          try {
            resolvedImdb = await getImdbId(tmdbId, type);
          } catch {}
        }
        const res = await extractFilmuStreamElectron({
          tmdbId,
          imdbId: resolvedImdb,
          type,
          season,
          episode,
        });

        if (res.success && res.streamUrls && res.streamUrls.length > 0) {
          log.info(`[StreamExtractor] FilmU direct extraction returned ${res.languages?.length || res.streamUrls.length} languages/streams`);

          for (const u of res.streamUrls) {
            try {
              const h = new URL(u).host;
              activeStreamHosts.add(h);
              hostReferers.set(h, 'https://embed.filmu.in/');
            } catch {}
          }

          if (res.languages) {
            for (const item of res.languages) {
              if (item.url) {
                try {
                  const h = new URL(item.url).host;
                  activeStreamHosts.add(h);
                  const ref = item.headers?.Referer || item.headers?.referer || 'https://embed.filmu.in/';
                  hostReferers.set(h, ref);
                } catch {}
              }
            }
          }

          let extractedSubs: Array<{ label: string; lang: string; url: string }> = [];
          try {
            extractedSubs = await fetchSubtitlesForTitle({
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
            providerId: 'filmu',
            title: res.title,
            streamUrls: res.streamUrls,
            languages: res.languages,
            selectedLanguage: res.selectedLanguage,
            subtitles: combinedSubs,
          };
        }

        log.warn(`[StreamExtractor] FilmU direct extraction returned no streams, falling through to sniffer`);
      } catch (err: any) {
        log.warn('[StreamExtractor] FilmU direct API error:', err.message);
      }
    }

    // Strategy B: If VidLink, use direct REST decryption API
    if (providerId === 'vidlink') {
      try {
        log.info(`[StreamExtractor] Extracting VidLink for tmdbId=${tmdbId} type=${type}`);
        const encRes = await axios.get(`https://enc-dec.app/api/enc-vidlink?text=${tmdbId}`, { timeout: 4000 });
        const encId = encRes.data?.result;
        if (encId) {
          const vlApiUrl = type === 'tv'
            ? `https://vidlink.pro/api/b/tv/${encId}/${season}/${episode}`
            : `https://vidlink.pro/api/b/movie/${encId}`;

          const vlRes = await axios.get(vlApiUrl, {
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
            // Prioritize H.264 formats (720, 480, 360) because standard Chromium/Electron cannot decode HEVC/H.265 in software!
            for (const q of ['720', '480', '360']) {
              const qualityObj = stream.qualities[q];
              if (qualityObj?.url && qualityObj.codecName !== 'hevc' && qualityObj.codecName !== 'h265') {
                if (!urls.includes(qualityObj.url)) {
                  urls.push(qualityObj.url);
                }
              }
            }
            // If only 1080 was provided, include it as last resort
            if (urls.length === 0 && stream.qualities['1080']?.url) {
              urls.push(stream.qualities['1080'].url);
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

        const vrRes = await axios.get(vrApiUrl, {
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

            // Fast concurrent probe to verify stream accessibility AND segment accessibility (discarding dead CDNs like 403 ibyteimg)
            const workingUrls: string[] = [];
            await Promise.all(
              decryptedUrls.map(async (u) => {
                try {
                  const checkRes = await axios.get(u, {
                    headers: {
                      'User-Agent': CHROME_UA,
                      Referer: 'https://vidrock.net/',
                    },
                    timeout: 2500,
                  });
                  if (checkRes.status === 200 && typeof checkRes.data === 'string') {
                    const lines = checkRes.data.split('\n').filter((l: string) => l.trim() && !l.startsWith('#'));
                    if (lines.length > 0) {
                      const firstTarget = new URL(lines[0], u).href;
                      if (firstTarget.includes('.m3u8')) {
                        const subRes = await axios.get(firstTarget, {
                          headers: { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/' },
                          timeout: 2500,
                        });
                        const segLines = subRes.data.split('\n').filter((l: string) => l.trim() && !l.startsWith('#'));
                        if (segLines.length > 0) {
                          const segUrl = new URL(segLines[0], firstTarget).href;
                          const segCheck = await axios.get(segUrl, {
                            headers: { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/' },
                            timeout: 2500,
                            responseType: 'arraybuffer',
                          });
                          if (segCheck.status === 200) {
                            workingUrls.push(u);
                          }
                        } else {
                          workingUrls.push(u);
                        }
                      } else {
                        const segCheck = await axios.get(firstTarget, {
                          headers: { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/' },
                          timeout: 2500,
                          responseType: 'arraybuffer',
                        });
                        if (segCheck.status === 200) {
                          workingUrls.push(u);
                        }
                      }
                    } else {
                      workingUrls.push(u);
                    }
                  } else if (checkRes.status === 200) {
                    workingUrls.push(u);
                  }
                } catch {}
              })
            );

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

    // Strategy C: Headless isolated sniffer for TouStream, VidEasy, VidRock fallback, CineSrc, etc.
    let targetEmbed = embedUrl;
    if (!targetEmbed) {
      if (providerId === 'vidrock') {
        targetEmbed = type === 'tv' ? `https://vidrock.net/tv/${tmdbId}/${season}/${episode}` : `https://vidrock.net/movie/${tmdbId}`;
      } else if (providerId === 'toustream') {
        targetEmbed = type === 'tv' ? `https://toustream.xyz/tou/tv/${tmdbId}/${season}/${episode}` : `https://toustream.xyz/tou/movies/${tmdbId}`;
      } else if (providerId === 'videasy') {
        targetEmbed = type === 'tv' ? `https://player.videasy.to/tv/${tmdbId}/${season}/${episode}` : `https://player.videasy.to/movie/${tmdbId}`;
      } else if (providerId === 'viduki') {
        targetEmbed = type === 'tv' ? `https://viduki.net/2/tv/${tmdbId}/${season}/${episode}` : `https://viduki.net/2/movie/${tmdbId}`;
      } else if (providerId === 'filmu') {
        targetEmbed = type === 'tv' ? `https://embed.filmu.in/tv/${tmdbId}/${season}/${episode}` : `https://embed.filmu.in/movie/${tmdbId}`;
      } else if (providerId === 'vidlink') {
        targetEmbed = type === 'tv' ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}` : `https://vidlink.pro/movie/${tmdbId}`;
      } else if (providerId === 'cinesrc') {
        targetEmbed = type === 'tv' ? `https://cinesrc.st/embed/tv/${tmdbId}/${season}/${episode}` : `https://cinesrc.st/embed/movie/${tmdbId}`;
      } else {
        targetEmbed = type === 'tv' ? `https://vaplayer.ru/embed/tv/${tmdbId}/${season}/${episode}` : `https://vaplayer.ru/embed/movie/${tmdbId}`;
      }
    }

    if (providerId === 'toustream' || targetEmbed.includes('toustream.xyz')) {
      lastTouStreamReferer = targetEmbed;
      hostReferers.set('streams.toustream.xyz', targetEmbed);
      hostReferers.set('toustream.xyz', targetEmbed);
    }

    try {
      const sniffedResult = await sniffEmbedStream(targetEmbed);
      if (sniffedResult && sniffedResult.streamUrls && sniffedResult.streamUrls.length > 0) {
        log.info(`[StreamExtractor] Sniffer captured ${sniffedResult.streamUrls.length} stream(s) for ${providerId}`);

        // Register any hosts found in stream URLs
        for (const u of sniffedResult.streamUrls) {
          try {
            const h = new URL(u).host;
            activeStreamHosts.add(h);
            const embedOrigin = new URL(targetEmbed).origin;
            if (h.includes('toustream.xyz') || targetEmbed.includes('toustream.xyz')) {
              hostReferers.set(h, targetEmbed);
              lastTouStreamReferer = targetEmbed;
            } else {
              hostReferers.set(h, embedOrigin);
            }
          } catch {}
        }

        const extractedSubs = await fetchSubtitlesForTitle({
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
              try { resolvedImdb = await getImdbId(tmdbId, type); } catch {}
            }
            const freshRes = await extractVidukiStreamElectron({
              tmdbId,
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

        // For FilmU sniffer fallback: attempt fresh extraction to get the proper language list
        let filmuLanguages: Array<{ language: string; url: string; headers?: Record<string, string> }> | undefined;
        let filmuSelectedLang: string | undefined;
        if (providerId === 'filmu') {
          try {
            log.info('[StreamExtractor] FilmU sniffer fallback: attempting fresh extraction for language metadata...');
            let resolvedImdb = imdbId;
            if (!resolvedImdb) {
              try { resolvedImdb = await getImdbId(tmdbId, type); } catch {}
            }
            const freshRes = await extractFilmuStreamElectron({
              tmdbId,
              imdbId: resolvedImdb,
              type,
              season,
              episode,
            });
            if (freshRes.success && freshRes.languages && freshRes.languages.length > 0) {
              log.info(`[StreamExtractor] Fresh FilmU extraction returned ${freshRes.languages.length} languages`);
              filmuLanguages = freshRes.languages;
              filmuSelectedLang = freshRes.selectedLanguage;
            }
          } catch (langErr: any) {
            log.warn(`[StreamExtractor] FilmU language retry also failed: ${langErr.message}`);
          }
        }

        const activeLanguages = vidukiLanguages || filmuLanguages;
        const activeSelectedLang = vidukiSelectedLang || filmuSelectedLang;

        return {
          success: true,
          providerId,
          streamUrls: activeLanguages ? activeLanguages.map(l => l.url) : sniffedResult.streamUrls,
          title: sniffedResult.title,
          subtitles: extractedSubs,
          languages: activeLanguages,
          selectedLanguage: activeSelectedLang,
        };
      }
    } catch (err: any) {
      log.error(`[StreamExtractor] Sniffer failed for ${providerId}:`, err.message);
    }

    // If sniffer on vidrush, vidrock, videasy, vidlink, or filmu found no streams, seamlessly fallback to VaPlayer so custom player plays
    if (providerId === 'vidrush' || providerId === 'vidrock' || providerId === 'videasy' || providerId === 'vidlink' || providerId === 'filmu') {
      log.info(`[StreamExtractor] Provider ${providerId} did not return working direct streams, seamlessly falling back to VaPlayer`);
      return handleStreamExtraction({ ...params, providerId: 'vaplayer' });
    }

    return {
      success: false,
      providerId,
      error: `Could not extract direct stream from ${providerId}.`,
    };
  };

  // Main universal stream IPC
  ipcMain.handle('stream:get', async (_event, params) => {
    return handleStreamExtraction(params);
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
        const localPath = url.startsWith('file://') ? new URL(url).pathname : url;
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
      if (targetUrl.includes('toustream.xyz')) {
        headers['Referer'] = 'https://toustream.xyz/';
        headers['Origin'] = 'https://toustream.xyz';
      }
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
