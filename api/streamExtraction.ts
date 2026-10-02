import axios from 'axios';

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface SubtitleTrack {
  label: string;
  lang: string;
  url: string;
}

export interface ExtractedStreamData {
  success: boolean;
  error?: string;
  providerId: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: SubtitleTrack[];
  fileName?: string;
  embedUrl?: string;
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
}

import { extractVidukiStreamDirect } from './vidukiExtraction';
import { extractFilmuStreamDirect } from './filmuExtraction';

const CHROME_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const VIDROCK_KEY_HEX = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';
const TMDB_API_KEY = '3bd196029e8addf396cb35cbe1692c7c';

/**
 * Resolve IMDB ID for a TMDB ID if missing
 */
export async function getImdbId(tmdbId: number, type: 'movie' | 'tv'): Promise<string | undefined> {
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

/**
 * Parses raw SRT or WebVTT content into structured time cues
 */
export function parseSubtitles(content: string): SubtitleCue[] {
  if (!content) return [];
  const normalized = content.replace(/\r\n|\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length === 0) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }

    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const match = timeLine.match(
      /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/
    );
    if (!match) continue;

    const parseTime = (h?: string, m?: string, s?: string, ms?: string) => {
      const hours = h ? parseInt(h, 10) : 0;
      const mins = m ? parseInt(m, 10) : 0;
      const secs = s ? parseInt(s, 10) : 0;
      const millis = ms ? parseInt(ms, 10) : 0;
      return hours * 3600 + mins * 60 + secs + millis / 1000;
    };

    const start = parseTime(match[1], match[2], match[3], match[4]);
    const end = parseTime(match[5], match[6], match[7], match[8]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<font[^>]*>/gi, '')
      .replace(/<\/font>/gi, '')
      .replace(/<(?!\/?(i|b|em|u)\b)[^>]+>/gi, '')
      .trim();

    if (text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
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

export function resolveSubtitleLanguage(code?: string): string {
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
 * Fetches multilingual subtitles from OpenSubtitles + provider default subtitles + TouStream subtitle API
 */
export async function fetchSubtitlesForTitle(params: {
  tmdbId?: number;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  defaultSubs?: any[];
  providerId?: string;
  embedUrl?: string;
}): Promise<SubtitleTrack[]> {
  const result: SubtitleTrack[] = [];
  const seen = new Set<string>();

  // 1. Include default_subs from API if any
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

  // 1b. If TouStream, fetch rich multilingual subtitles directly from TouStream API
  if (params.providerId === 'toustream' || params.embedUrl?.includes('toustream.xyz')) {
    if (params.tmdbId) {
      try {
        const subApi =
          params.type === 'tv'
            ? `https://streams.toustream.xyz/tou/subtitles?id=${params.tmdbId}&season=${params.season || 1}&episode=${params.episode || 1}`
            : `https://streams.toustream.xyz/tou/subtitles?id=${params.tmdbId}`;

        const subRes = await axios.get(subApi, {
          headers: { 'User-Agent': CHROME_MOBILE_UA, Referer: 'https://toustream.xyz/' },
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
        console.warn('[StreamExtraction] TouStream subtitles fetch error:', err.message);
      }
    }
  }

  // 2. Resolve IMDB ID if missing
  let imdbId = params.imdbId;
  if (!imdbId && params.tmdbId) {
    imdbId = await getImdbId(params.tmdbId, params.type);
  }

  // 3. Fetch comprehensive multilingual subtitles via OpenSubtitles v3 (direct UTF-8 delivery)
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

      const osRes = await axios.get(stremioUrl, {
        headers: {
          'User-Agent': CHROME_MOBILE_UA,
          Accept: 'application/json',
        },
        timeout: 5000,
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
      console.warn('[StreamExtraction] OpenSubtitles Stremio CDN fetch error:', err.message);
    }

    // Secondary fallback: Legacy OpenSubtitles REST API (with Stremio proxy download link)
    if (result.length === 0) {
      try {
        const osUrl =
          params.type === 'tv'
            ? `https://rest.opensubtitles.org/search/episode-${params.episode || 1}/imdbid-${cleanImdb}/season-${params.season || 1}`
            : `https://rest.opensubtitles.org/search/imdbid-${cleanImdb}`;

        const osRes = await axios.get(osUrl, {
          headers: {
            'X-User-Agent': 'trailers.to-UA',
            Accept: 'application/json',
          },
          timeout: 4500,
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
        console.warn('[StreamExtraction] Legacy OpenSubtitles fetch error:', err.message);
      }
    }
  }

  // Sort English first, then alphabetical
  result.sort((a, b) => {
    const aIsEng = a.label.toLowerCase().startsWith('english');
    const bIsEng = b.label.toLowerCase().startsWith('english');
    if (aIsEng && !bIsEng) return -1;
    if (!aIsEng && bIsEng) return 1;
    return a.label.localeCompare(b.label);
  });

  return result;
}

/**
 * Downloads and parses subtitle text from wyzie / remote URL
 */
export async function fetchSubtitleContent(url: string): Promise<string> {
  try {
    let targetUrl = url;

    // Automatically upgrade/redirect old broken Wyzie or OpenSubtitles URLs:
    const wyzieMatch = url.match(/sub\.wyzie\.io\/c\/[^/]+\/id\/(\d+)/i);
    if (wyzieMatch) {
      targetUrl = `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${wyzieMatch[1]}`;
    }

    const osMatch = url.match(/dl\.opensubtitles\.org\/[^/]+\/download\/[^/]+\/filead\/(\d+)/i);
    if (osMatch) {
      targetUrl = `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${osMatch[1]}`;
    }

    const headers: Record<string, string> = {
      'User-Agent': CHROME_MOBILE_UA,
      Accept: 'text/vtt, text/plain, */*',
    };

    if (targetUrl.includes('toustream.xyz')) {
      headers['Referer'] = 'https://toustream.xyz/';
      headers['Origin'] = 'https://toustream.xyz';
    }

    const res = await axios.get(targetUrl, {
      headers,
      timeout: 8000,
      responseType: 'text',
    });
    return res.data;
  } catch (err: any) {
    console.warn('[StreamExtraction] Subtitle download error:', err.message);
    return '';
  }
}

// ─── AES-256-GCM Decryption (VidRock) ───────────────────────────────────────

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64ToBytes(base64: string): Uint8Array {
  let b64 = base64.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function decryptVidRockCiphertext(ciphertext: string): Promise<string> {
  const rawBytes = base64ToBytes(ciphertext);
  if (rawBytes.length < 28) throw new Error('Ciphertext too short');

  const iv = rawBytes.slice(0, 12);
  const cipherWithTag = rawBytes.slice(12);

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle not available on this platform');
  }

  const keyBytes = hexToBytes(VIDROCK_KEY_HEX);
  const key = await subtle.importKey('raw', keyBytes as any, { name: 'AES-GCM' }, false, ['decrypt']);
  const decrypted = await subtle.decrypt({ name: 'AES-GCM', iv: iv as any }, key, cipherWithTag as any);
  return new TextDecoder().decode(decrypted);
}

// ─── Provider Extractors ───────────────────────────────────────────────────

/**
 * 1. VaPlayer Direct Extraction
 */
export async function extractVaPlayerStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const apiUrl = `https://streamdata.vaplayer.ru/api.php?tmdb=${tmdbId}&type=${type}${
      type === 'tv' ? `&season=${season}&episode=${episode}` : ''
    }`;

    const res = await axios.get(apiUrl, {
      headers: {
        Referer: 'https://nextgencloudfabric.com/',
        Origin: 'https://nextgencloudfabric.com',
        'User-Agent': CHROME_MOBILE_UA,
        Accept: 'application/json, text/plain, */*',
      },
      timeout: 8500,
    });

    const streamUrls = res.data?.data?.stream_urls;
    if (Array.isArray(streamUrls) && streamUrls.length > 0) {
      const resolvedImdb = res.data?.data?.imdb_id || imdbId;
      const subs = await fetchSubtitlesForTitle({
        tmdbId,
        imdbId: resolvedImdb,
        type,
        season,
        episode,
        defaultSubs: res.data?.data?.default_subs,
        providerId: 'vaplayer',
      });

      return {
        success: true,
        providerId: 'vaplayer',
        title: res.data?.data?.title,
        streamUrls,
        thumbnailsUrl: res.data?.data?.thumbnails_url,
        subtitles: subs,
        fileName: res.data?.data?.file_name,
      };
    }

    return {
      success: false,
      providerId: 'vaplayer',
      error: 'No stream mirrors returned by VaPlayer.',
    };
  } catch (err: any) {
    console.warn('[VaPlayer] Stream extraction error:', err.message);
    return {
      success: false,
      providerId: 'vaplayer',
      error: err.message || 'Failed to connect to VaPlayer stream API.',
    };
  }
}

/**
 * 2. VidRock Direct Extraction (AES-256-GCM)
 */
export async function extractVidRockStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const vrApiUrl =
      type === 'tv'
        ? `https://vidrock.net/api/tv/${tmdbId}/${season}/${episode}`
        : `https://vidrock.net/api/movie/${tmdbId}`;

    const vrRes = await axios.get(vrApiUrl, {
      headers: {
        'User-Agent': CHROME_MOBILE_UA,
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
          const streamUrl = await decryptVidRockCiphertext(obj.url);
          if (streamUrl && streamUrl.startsWith('http')) {
            decryptedUrls.push(streamUrl);
          }
        } catch (e: any) {
          console.warn(`[VidRock] Decryption failed for [${sourceName}]:`, e.message);
        }
      }

      if (decryptedUrls.length > 0) {
        // Prioritize cdn.ngcorp.dad (Nova/Atlas) as verified working
        decryptedUrls.sort((a, b) => {
          const aIsNova = a.includes('ngcorp.dad');
          const bIsNova = b.includes('ngcorp.dad');
          if (aIsNova && !bIsNova) return -1;
          if (!aIsNova && bIsNova) return 1;
          return 0;
        });

        // Fast concurrent probe to verify stream accessibility and ensure real HLS playlists
        const workingUrls: string[] = [];
        await Promise.all(
          decryptedUrls.map(async (u) => {
            try {
              const checkRes = await axios.get(u, {
                headers: {
                  'User-Agent': CHROME_MOBILE_UA,
                  Referer: 'https://vidrock.net/',
                },
                timeout: 3000,
              });
              if (
                checkRes.status === 200 &&
                typeof checkRes.data === 'string' &&
                checkRes.data.includes('#EXTM3U')
              ) {
                workingUrls.push(u);
              }
            } catch {}
          })
        );

        // If strict probe filtered out all URLs, fallback to decryptedUrls so player still attempts them
        const finalUrls = workingUrls.length > 0 ? workingUrls : decryptedUrls;

        if (finalUrls.length === 0) {
          return {
            success: false,
            providerId: 'vidrock',
            error: 'VidRock sources are currently unavailable for this title.',
          };
        }

        const subs = await fetchSubtitlesForTitle({
          tmdbId,
          imdbId,
          type,
          season,
          episode,
          providerId: 'vidrock',
        });

        return {
          success: true,
          providerId: 'vidrock',
          title: type === 'tv' ? `Episode ${episode}` : undefined,
          streamUrls: finalUrls,
          subtitles: subs,
        };
      }
    }

    return {
      success: false,
      providerId: 'vidrock',
      error: 'No active streams found on VidRock.',
    };
  } catch (err: any) {
    console.warn('[VidRock] Extraction error:', err.message);
    return {
      success: false,
      providerId: 'vidrock',
      error: err.message || 'Failed to connect to VidRock stream API.',
    };
  }
}

/**
 * 3. VidLink Direct Extraction
 */
export async function extractVidLinkStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const encRes = await axios.get(`https://enc-dec.app/api/enc-vidlink?text=${tmdbId}`, { timeout: 4000 });
    const encId = encRes.data?.result;
    if (encId) {
      const vlApiUrl =
        type === 'tv'
          ? `https://vidlink.pro/api/b/tv/${encId}/${season}/${episode}`
          : `https://vidlink.pro/api/b/movie/${encId}`;

      const vlRes = await axios.get(vlApiUrl, {
        headers: {
          Origin: 'https://vidlink.pro',
          Referer: 'https://vidlink.pro/',
          'User-Agent': CHROME_MOBILE_UA,
        },
        timeout: 7000,
      });

      const stream = vlRes.data?.stream;
      const urls: string[] = [];
      if (stream?.playlist) {
        urls.push(stream.playlist);
      }
      if (stream?.qualities) {
        for (const q of ['1080', '720', '480', '360']) {
          if (stream.qualities[q]?.url && !urls.includes(stream.qualities[q].url)) {
            urls.push(stream.qualities[q].url);
          }
        }
      }

      if (urls.length > 0) {
        const defaultSubs: any[] = [];
        if (Array.isArray(stream?.captions)) {
          for (const c of stream.captions) {
            if (c.url) {
              defaultSubs.push({
                label: c.language || 'Subtitles',
                lang: c.language || 'en',
                url: c.url,
              });
            }
          }
        }

        const subs = await fetchSubtitlesForTitle({
          tmdbId,
          imdbId,
          type,
          season,
          episode,
          defaultSubs,
          providerId: 'vidlink',
        });

        return {
          success: true,
          providerId: 'vidlink',
          title: vlRes.data?.title,
          streamUrls: urls,
          subtitles: subs,
        };
      }
    }

    return {
      success: false,
      providerId: 'vidlink',
      error: 'No active streams found on VidLink.',
    };
  } catch (err: any) {
    console.warn('[VidLink] Extraction error:', err.message);
    return {
      success: false,
      providerId: 'vidlink',
      error: err.message || 'Failed to connect to VidLink stream API.',
    };
  }
}

/**
 * 4. Viduki Direct Multi-Language Extraction
 */
export async function extractVidukiStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const res = await extractVidukiStreamDirect({
      tmdbId,
      type,
      season,
      episode,
    });

    if (res.success && res.streamUrls && res.streamUrls.length > 0) {
      const subs = await fetchSubtitlesForTitle({
        tmdbId,
        imdbId,
        type,
        season,
        episode,
        providerId: 'viduki',
      });

      return {
        success: true,
        providerId: 'viduki',
        title: res.title,
        streamUrls: res.streamUrls,
        languages: res.languages,
        selectedLanguage: res.selectedLanguage,
        subtitles: subs,
      };
    }

    return {
      success: false,
      providerId: 'viduki',
      error: res.error || 'No streams returned by Viduki.',
    };
  } catch (err: any) {
    console.warn('[Viduki] Extraction error:', err.message);
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Failed to connect to Viduki stream API.',
    };
  }
}

export async function extractFilmuStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const res = await extractFilmuStreamDirect({
      tmdbId,
      type,
      season,
      episode,
      imdbId,
    });

    if (res.success && res.streamUrls && res.streamUrls.length > 0) {
      const subs = await fetchSubtitlesForTitle({
        tmdbId,
        imdbId,
        type,
        season,
        episode,
        providerId: 'filmu',
      });

      return {
        success: true,
        providerId: 'filmu',
        title: res.title,
        streamUrls: res.streamUrls,
        languages: res.languages,
        selectedLanguage: res.selectedLanguage,
        subtitles: subs,
      };
    }

    return {
      success: false,
      providerId: 'filmu',
      error: res.error || 'No streams returned by FilmU.',
    };
  } catch (err: any) {
    console.warn('[FilmU] Extraction error:', err.message);
    return {
      success: false,
      providerId: 'filmu',
      error: err.message || 'Failed to connect to FilmU stream API.',
    };
  }
}

/**
 * Resolves the appropriate BaseUrl / Origin to provide to CustomPhonePlayer's WebView
 * so that XHR and HLS requests carry the required Origin/Referer headers without 403 blocks.
 */
export function resolvePlayerBaseUrl(providerId?: string, streamUrl?: string, embedUrl?: string): string {
  if (providerId === 'vaplayer') return 'https://nextgencloudfabric.com';
  if (providerId === 'viduki') return 'https://slast430did.com';
  if (providerId === 'filmu') return 'https://embed.filmu.in';
  if (providerId === 'vidrock') return 'https://vidrock.net';
  if (providerId === 'toustream') return embedUrl || 'https://toustream.xyz/tou/movies/550';
  if (providerId === 'cinesrc') return 'https://cinesrc.st';
  if (providerId === 'vidsync') return 'https://vidsync.xyz';
  if (providerId === 'vidlink') return 'https://vidlink.pro';

  if (streamUrl) {
    try {
      const u = new URL(streamUrl);
      if (u.hostname.includes('filmu') || u.hostname.includes('rousav') || u.hostname.includes('animecurx')) return 'https://embed.filmu.in';
      if (u.hostname.includes('nextgen') || u.hostname.includes('vaplayer')) return 'https://nextgencloudfabric.com';
      if (u.hostname.includes('slast430did') || u.hostname.includes('luxki440das') || u.hostname.includes('viduki')) return 'https://slast430did.com';
      if (u.hostname.includes('ngcorp') || u.hostname.includes('celestialdreamer') || u.hostname.includes('vidrock')) return 'https://vidrock.net';
      if (u.hostname.includes('toustream')) return embedUrl || 'https://toustream.xyz/tou/movies/550';
      if (u.hostname.includes('cinesrc') || u.hostname.includes('bright67')) return 'https://cinesrc.st';
      if (u.hostname.includes('vidsync')) return 'https://vidsync.xyz';
      if (u.hostname.includes('vidlink') || u.hostname.includes('hakunaymatata')) return 'https://vidlink.pro';
      return u.origin;
    } catch {}
  }

  if (embedUrl) {
    try {
      return new URL(embedUrl).origin;
    } catch {}
  }

  return 'https://nextgencloudfabric.com';
}
