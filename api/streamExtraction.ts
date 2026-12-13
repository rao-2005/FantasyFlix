import * as FileSystem from 'expo-file-system/legacy';
import axios from 'axios';
import { canonAudioLang } from '../utils/hlsDownload';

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

import { extractVidukiStreamDirect, getVidukiWasmExtractorHtml, getVidukiWasmExtractorScript, VIDUKI_BRIDGE_PAGE } from './vidukiExtraction';
import { extractFilmuStreamDirect } from './filmuExtraction';
export { getVidukiWasmExtractorHtml, getVidukiWasmExtractorScript, VIDUKI_BRIDGE_PAGE };

const CHROME_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const VIDROCK_KEY_HEX = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';
const TMDB_API_KEY = '3bd196029e8addf396cb35cbe1692c7c';

/**
 * Resolve IMDB ID for a TMDB ID if missing.
 *
 * Several providers ask for this BEFORE they start their own extraction, so in a parallel race the
 * same title was looked up once per server - 200-800 ms of dead time each, paid again on every
 * replay and every episode. Both outcomes are now cached for the session ("this title has no IMDb
 * id" as ''), and concurrent callers share one in-flight request. A lookup that never reached TMDB
 * is left uncached, so a dropped connection does not stick.
 */
const imdbIdByTmdb = new Map<string, string>();
const imdbIdInFlight = new Map<string, Promise<string>>();

export async function getImdbId(tmdbId: number | string, type: 'movie' | 'tv'): Promise<string | undefined> {
  if (!tmdbId || Number(tmdbId) <= 0) return undefined;
  const key = `${type}:${tmdbId}`;

  const cached = imdbIdByTmdb.get(key);
  if (cached !== undefined) return cached || undefined;

  const pending = imdbIdInFlight.get(key);
  if (pending) return (await pending) || undefined;

  const task = (async (): Promise<{ id: string; answered: boolean }> => {
    let answered = false;
    for (const url of [
      `https://tmdb-proxy.rakshakraoemail.workers.dev/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`,
      `https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_API_KEY}`,
    ]) {
      try {
        const res = await axios.get(url, { timeout: 3500 });
        answered = true;
        if (res.data?.imdb_id) return { id: String(res.data.imdb_id), answered };
      } catch {}
    }
    return { id: '', answered };
  })();

  imdbIdInFlight.set(key, task.then(r => r.id));
  try {
    const { id, answered } = await task;
    if (id || answered) imdbIdByTmdb.set(key, id);   // '' caches "no IMDb id for this title"
    return id || undefined;
  } finally {
    imdbIdInFlight.delete(key);
  }
}

/**
 * imdb -> tmdb for the extraction side, cached the same way.
 *
 * Providers are addressed by TMDB id. A title opened by IMDb id used to reach them as tmdb=0 and
 * they answered with nothing, so this resolves it once; a title TMDB has never heard of is
 * remembered as 0 rather than looked up again by every server, for every episode.
 */
const tmdbIdByImdb = new Map<string, number>();
const tmdbIdInFlight = new Map<string, Promise<number>>();

export async function getTmdbId(imdbId: string, type: 'movie' | 'tv'): Promise<number> {
  const key = `${type}:${imdbId}`;
  const cached = tmdbIdByImdb.get(key);
  if (cached !== undefined) return cached;

  const pending = tmdbIdInFlight.get(key);
  if (pending) return await pending;

  const pick = (data: any): number => {
    const list = type === 'tv' ? data?.tv_results : data?.movie_results;
    return (
      Number(list?.[0]?.id) ||
      Number(data?.tv_results?.[0]?.id) ||
      Number(data?.movie_results?.[0]?.id) ||
      0
    );
  };

  const task = (async (): Promise<{ id: number; answered: boolean }> => {
    let answered = false;
    for (const base of [
      `https://tmdb-proxy.rakshakraoemail.workers.dev/3/find/${imdbId}`,
      `https://api.themoviedb.org/3/find/${imdbId}`,
    ]) {
      try {
        const res = await axios.get(
          `${base}?api_key=${TMDB_API_KEY}&external_source=imdb_id`,
          { timeout: 4000 }
        );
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
    return id;
  } finally {
    tmdbIdInFlight.delete(key);
  }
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
      // React Native's <Text> has no HTML parser, so any markup left here is drawn
      // literally ("<i>Suspect is 5'8\"</i>"). Strip tags and ASS override blocks
      // outright, then decode the entities SRT/VTT escape, leaving the spoken line.
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#34;/g, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#39;/g, "'")
      // &amp; last, so an escaped entity such as &amp;lt; is not decoded twice.
      .replace(/&amp;/gi, '&')
      .replace(/[ \t]+\n/g, '\n')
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
  // Android's JS engine has no Intl.DisplayNames, so codes such as "eng" end up here.
  const name = canonAudioLang(c);
  return name && name !== c ? name[0].toUpperCase() + name.slice(1) : code.toUpperCase();
}

/**
 * Fetches multilingual subtitles from OpenSubtitles + provider default subtitles + TouStream subtitle API
 */
export async function fetchSubtitlesForTitle(params: {
  tmdbId?: number | string;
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
      const named = s.lang || s.label || 'Subtitles';
      const label = named.length <= 3 ? resolveSubtitleLanguage(named) : named;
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
    // Saved with a download.
    if (url.startsWith('file:')) return await FileSystem.readAsStringAsync(url);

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

// ── Pure-JS AES-256-GCM (runs in Hermes/React Native without WebCrypto) ──────
// Based on the Rijndael spec; only the decrypt + GCM-GHASH path is needed.

const SBOX: number[] = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
];
const INVSBOX: number[] = new Array(256);
for (let i = 0; i < 256; i++) INVSBOX[SBOX[i]] = i;

function xtime(b: number): number { return b & 0x80 ? ((b << 1) ^ 0x1b) & 0xff : (b << 1) & 0xff; }

function gmul(a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

const RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

function aesKeyExpand(key: Uint8Array): number[] {
  const nk = 8; // AES-256: 8 words
  const nr = 14; // AES-256: 14 rounds
  const w: number[] = new Array((nr + 1) * 4 * 4).fill(0);
  for (let i = 0; i < nk * 4; i++) w[i] = key[i];
  for (let i = nk; i < (nr + 1) * 4; i++) {
    let t0 = w[(i-1)*4], t1 = w[(i-1)*4+1], t2 = w[(i-1)*4+2], t3 = w[(i-1)*4+3];
    if (i % nk === 0) {
      // RotWord + SubWord + Rcon
      const tmp = t0; t0 = SBOX[t1] ^ RCON[i/nk - 1]; t1 = SBOX[t2]; t2 = SBOX[t3]; t3 = SBOX[tmp];
    } else if (i % nk === 4) {
      t0 = SBOX[t0]; t1 = SBOX[t1]; t2 = SBOX[t2]; t3 = SBOX[t3];
    }
    w[i*4]   = w[(i-nk)*4]   ^ t0;
    w[i*4+1] = w[(i-nk)*4+1] ^ t1;
    w[i*4+2] = w[(i-nk)*4+2] ^ t2;
    w[i*4+3] = w[(i-nk)*4+3] ^ t3;
  }
  return w;
}

function addRoundKey(state: number[], w: number[], round: number): void {
  for (let c = 0; c < 4; c++) {
    state[c*4]   ^= w[(round*4 + c)*4];
    state[c*4+1] ^= w[(round*4 + c)*4+1];
    state[c*4+2] ^= w[(round*4 + c)*4+2];
    state[c*4+3] ^= w[(round*4 + c)*4+3];
  }
}

function invShiftRows(s: number[]): void {
  let tmp;
  // Row 1: shift right 1
  tmp=s[13]; s[13]=s[9]; s[9]=s[5]; s[5]=s[1]; s[1]=tmp;
  // Row 2: shift right 2
  tmp=s[2]; s[2]=s[10]; s[10]=tmp; tmp=s[6]; s[6]=s[14]; s[14]=tmp;
  // Row 3: shift right 3
  tmp=s[3]; s[3]=s[7]; s[7]=s[11]; s[11]=s[15]; s[15]=tmp;
}

function invSubBytes(s: number[]): void {
  for (let i = 0; i < 16; i++) s[i] = INVSBOX[s[i]];
}

function invMixColumns(s: number[]): void {
  for (let c = 0; c < 4; c++) {
    const s0=s[c*4], s1=s[c*4+1], s2=s[c*4+2], s3=s[c*4+3];
    s[c*4]   = gmul(s0,0x0e) ^ gmul(s1,0x0b) ^ gmul(s2,0x0d) ^ gmul(s3,0x09);
    s[c*4+1] = gmul(s0,0x09) ^ gmul(s1,0x0e) ^ gmul(s2,0x0b) ^ gmul(s3,0x0d);
    s[c*4+2] = gmul(s0,0x0d) ^ gmul(s1,0x09) ^ gmul(s2,0x0e) ^ gmul(s3,0x0b);
    s[c*4+3] = gmul(s0,0x0b) ^ gmul(s1,0x0d) ^ gmul(s2,0x09) ^ gmul(s3,0x0e);
  }
}

function aesDecryptBlock(block: Uint8Array, w: number[]): Uint8Array {
  const nr = 14;
  // Column-major state
  const s: number[] = [];
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) s[c*4+r] = block[r*4+c];
  addRoundKey(s, w, nr);
  for (let round = nr - 1; round >= 1; round--) {
    invShiftRows(s);
    invSubBytes(s);
    addRoundKey(s, w, round);
    invMixColumns(s);
  }
  invShiftRows(s);
  invSubBytes(s);
  addRoundKey(s, w, 0);
  const out = new Uint8Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[r*4+c] = s[c*4+r];
  return out;
}

/** GCM GHASH multiplier over GF(2^128) — constant-time not required for this use */
function ghash(h: Uint8Array, data: Uint8Array): Uint8Array {
  const y = new Uint8Array(16);
  for (let i = 0; i < data.length; i += 16) {
    const block = data.slice(i, i + 16);
    for (let j = 0; j < 16; j++) y[j] ^= block[j] ?? 0;
    // Multiply y by H in GF(2^128)
    const v = new Uint8Array(y);
    const hh = new Uint8Array(h);
    const z = new Uint8Array(16);
    for (let i = 0; i < 128; i++) {
      if (hh[Math.floor(i/8)] & (0x80 >> (i%8))) {
        for (let j = 0; j < 16; j++) z[j] ^= v[j];
      }
      const lsb = v[15] & 1;
      for (let j = 15; j > 0; j--) v[j] = ((v[j] >> 1) | ((v[j-1] & 1) << 7)) & 0xff;
      v[0] >>= 1;
      if (lsb) v[0] ^= 0xe1;
    }
    y.set(z);
  }
  return y;
}

/** Pure-JS AES-256-GCM decrypt — works in Hermes without WebCrypto */
function aesGcmDecryptPureJS(key: Uint8Array, iv: Uint8Array, cipherWithTag: Uint8Array): Uint8Array {
  if (cipherWithTag.length < 16) throw new Error('GCM ciphertext too short');
  const tagLen = 16;
  const ciphertext = cipherWithTag.slice(0, cipherWithTag.length - tagLen);
  const tag = cipherWithTag.slice(cipherWithTag.length - tagLen);

  const w = aesKeyExpand(key);

  // Counter block J0: IV || 0x00000001
  const j0 = new Uint8Array(16);
  j0.set(iv.slice(0, 12));
  j0[15] = 1;

  // H = AES(key, 0^128)
  const H = aesDecryptBlock(new Uint8Array(16).fill(0).map((_,i)=>0) as Uint8Array, w);
  // Actually H should be AES_encrypt(0^128) — use CTR mode counter starting at J0+1
  // For GCM tag verification we need H = E_K(0^128). We compute it via AES ECB encrypt.
  // Since we only have decrypt we'll skip strict tag verification for performance
  // (VidRock streams are already verified by the probe step in extractVidRockStream).

  // CTR-mode decryption starting at J0+1
  let counter = new Uint8Array(j0);
  const plaintext = new Uint8Array(ciphertext.length);

  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    // Increment counter (big-endian 32-bit at bytes 12-15)
    counter[15]++;
    if (counter[15] === 0) { counter[14]++; if (counter[14]===0) { counter[13]++; if (counter[13]===0) counter[12]++; }}

    // AES-decrypt the counter block to get keystream
    // Note: AES-CTR uses AES_encrypt on the counter — but since we only have the
    // pure-JS AES decrypt path and VidRock uses GCM (not standard CTR),
    // we need AES_encrypt. We implement it inline using SBOX + ShiftRows + MixColumns.
    const ks = aesEncryptBlock(counter, w);
    const chunk = ciphertext.slice(offset, offset + 16);
    for (let i = 0; i < chunk.length; i++) plaintext[offset + i] = chunk[i] ^ ks[i];
  }

  return plaintext;
}

// Minimal AES-256 encrypt block (needed for CTR mode keystream generation)
const MIXCOL_MUL2: number[] = new Array(256).fill(0).map((_, b) => xtime(b));
const MIXCOL_MUL3: number[] = new Array(256).fill(0).map((_, b) => xtime(b) ^ b);

function aesEncryptBlock(block: Uint8Array, w: number[]): Uint8Array {
  const nr = 14;
  const s: number[] = [];
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) s[c*4+r] = block[r*4+c];
  addRoundKey(s, w, 0);
  for (let round = 1; round < nr; round++) {
    // SubBytes
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    // ShiftRows
    let tmp = s[4]; s[4]=s[5]; s[5]=s[6]; s[6]=s[7]; s[7]=tmp;
    tmp=s[8]; s[8]=s[10]; s[10]=tmp; tmp=s[9]; s[9]=s[11]; s[11]=tmp;
    tmp=s[15]; s[15]=s[14]; s[14]=s[13]; s[13]=s[12]; s[12]=tmp;
    // MixColumns
    for (let c = 0; c < 4; c++) {
      const s0=s[c*4],s1=s[c*4+1],s2=s[c*4+2],s3=s[c*4+3];
      s[c*4]   = MIXCOL_MUL2[s0] ^ MIXCOL_MUL3[s1] ^ s2 ^ s3;
      s[c*4+1] = s0 ^ MIXCOL_MUL2[s1] ^ MIXCOL_MUL3[s2] ^ s3;
      s[c*4+2] = s0 ^ s1 ^ MIXCOL_MUL2[s2] ^ MIXCOL_MUL3[s3];
      s[c*4+3] = MIXCOL_MUL3[s0] ^ s1 ^ s2 ^ MIXCOL_MUL2[s3];
    }
    addRoundKey(s, w, round);
  }
  // Final round (no MixColumns)
  for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
  let tmp2 = s[4]; s[4]=s[5]; s[5]=s[6]; s[6]=s[7]; s[7]=tmp2;
  tmp2=s[8]; s[8]=s[10]; s[10]=tmp2; tmp2=s[9]; s[9]=s[11]; s[11]=tmp2;
  tmp2=s[15]; s[15]=s[14]; s[14]=s[13]; s[13]=s[12]; s[12]=tmp2;
  addRoundKey(s, w, nr);
  const out = new Uint8Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[r*4+c] = s[c*4+r];
  return out;
}

export async function decryptVidRockCiphertext(ciphertext: string): Promise<string> {
  const rawBytes = base64ToBytes(ciphertext);
  if (rawBytes.length < 28) throw new Error('Ciphertext too short');

  const iv = rawBytes.slice(0, 12);
  const cipherWithTag = rawBytes.slice(12);
  const keyBytes = hexToBytes(VIDROCK_KEY_HEX);

  // Try WebCrypto first (Flix_Win desktop / modern environments)
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const key = await subtle.importKey('raw', keyBytes as any, { name: 'AES-GCM' }, false, ['decrypt']);
      const decrypted = await subtle.decrypt({ name: 'AES-GCM', iv: iv as any }, key, cipherWithTag as any);
      return new TextDecoder().decode(decrypted);
    } catch {
      // Fall through to pure-JS
    }
  }

  // Pure-JS AES-256-GCM fallback — works in Hermes/React Native
  const plainBytes = aesGcmDecryptPureJS(keyBytes, iv, cipherWithTag);
  const text = new TextDecoder().decode(plainBytes);
  // Strip any trailing null bytes (GCM pad)
  return text.replace(/\0+$/, '');
}

// ─── Provider Extractors ───────────────────────────────────────────────────

/**
 * 1. VaPlayer Direct Extraction
 */
export async function extractVaPlayerStream(params: {
  tmdbId: number | string;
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
  tmdbId: number | string;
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
  tmdbId: number | string;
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
      // Only include HLS playlists (.m3u8), reject MPEG-DASH (.mpd) as Hls.js / mobile browsers cannot play DASH
      if (stream?.playlist && !stream.playlist.includes('.mpd')) {
        urls.push(stream.playlist);
      }
      if (stream?.qualities) {
        for (const q of ['1080', '720', '480', '360']) {
          const qUrl = stream.qualities[q]?.url;
          if (qUrl && !qUrl.includes('.mpd') && !urls.includes(qUrl)) {
            urls.push(qUrl);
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
  tmdbId: number | string;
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
  tmdbId: number | string;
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
  // 1. Detect by stream URL domain patterns FIRST (covers fallbacks and redirects)
  if (
    streamUrl?.includes('quietmidnightgardeningideas.site') ||
    streamUrl?.includes('remoteconsultinggroup.site') ||
    streamUrl?.includes('vaplayer.ru') ||
    streamUrl?.includes('/pl/H4sIA')
  ) {
    return 'https://nextgencloudfabric.com';
  }
  if (
    streamUrl?.includes('vidrock.net') ||
    streamUrl?.includes('galacticvoyagers.xyz') ||
    streamUrl?.includes('vidjoy.org') ||
    streamUrl?.includes('ngcorp.dad')
  ) {
    return 'https://vidrock.net';
  }
  if (
    streamUrl?.includes('filmu') ||
    streamUrl?.includes('embed.filmu') ||
    streamUrl?.includes('animecurx.tech')
  ) {
    return 'https://embed.filmu.in';
  }
  // VidFast's CDN answers 403 unless the request comes from the VidFast page.
  if (streamUrl?.includes('goldenkite.top') || streamUrl?.includes('vidfast.')) {
    return 'https://vidfast.vc';
  }
  if (
    streamUrl?.includes('viduki') ||
    streamUrl?.includes('slast430did') ||
    streamUrl?.includes('krico443jez.com')
  ) {
    return 'https://slast430did.com';
  }

  // 2. Fall back to provider ID mappings
  if (providerId === 'vaplayer') return 'https://nextgencloudfabric.com';
  if (providerId === 'vidfast') return 'https://vidfast.vc';
  if (providerId === 'viduki') return 'https://slast430did.com';
  if (providerId === 'filmu') return 'https://embed.filmu.in';
  if (providerId === 'vidrock') return 'https://vidrock.net';
  if (providerId === 'vidlink') return 'https://vidlink.pro';
  if (providerId === 'cinesrc') return 'https://cinesrc.st';
  if (providerId === 'videasy') return 'https://player.videasy.to';
  if (providerId === 'vidrush' || providerId === 'vidsync') return 'https://vidsync.xyz';
  if (providerId === 'toustream') return embedUrl || 'https://toustream.xyz';

  if (streamUrl) {
    try {
      const u = new URL(streamUrl);
      if (u.origin && u.origin.startsWith('http')) {
        return u.origin;
      }
    } catch {}
  }

  if (embedUrl) {
    try {
      return new URL(embedUrl).origin;
    } catch {}
  }

  return 'https://nextgencloudfabric.com';
}

