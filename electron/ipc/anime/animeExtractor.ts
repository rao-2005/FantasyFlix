import { ipcMain, session, net } from 'electron';
import axios from 'axios';
import log from '../logger';
import {
  CHROME_UA, addHostReferer, animeRefererFor, animeHeadersForUrl as headersForUrl,
  looksLikeMediaAsset, setLastSniffedEmbedOrigin,
} from './animeHosts';
import { traceDevStep, withDevTrace } from './trace';
import { createProviderSniffer } from './providerSniffer';
import { verifyPlaybackUrl } from './playbackProbe';
import { isClosedCaption, isForcedSubtitle, parseSubtitleCues, subtitleLabel } from './subtitleCues';
import type { CapturedStream, SniffedMediaUrl, SniffedTrackTag } from './types';

export interface ExtractedStreamResult {
  success: boolean;
  error?: string;
  providerId: string;
  streamUrls?: string[];
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
}

// Host tables and Referer rules live in animeHosts.ts, shared with the movie pipeline's
// session tables. Nothing here installs a session handler: Electron keeps one per
// session, so a second registration would silently replace the movie player's.
const getRefererForHost = animeRefererFor;

const GENERIC_SUB_LABELS = new Set([
  'subtitles',
  'subtitle',
  'captions',
  'caption',
  'cc',
  'default',
  'unknown',
  'none',
]);

const SUBTITLE_LANGUAGE_MAP: Record<string, { label: string; lang: string }> = {
  en: { label: 'English', lang: 'en' },
  eng: { label: 'English', lang: 'en' },
  english: { label: 'English', lang: 'en' },
  es: { label: 'Spanish', lang: 'es' },
  spa: { label: 'Spanish', lang: 'es' },
  spanish: { label: 'Spanish', lang: 'es' },
  espanol: { label: 'Spanish', lang: 'es' },
  fr: { label: 'French', lang: 'fr' },
  fre: { label: 'French', lang: 'fr' },
  fra: { label: 'French', lang: 'fr' },
  french: { label: 'French', lang: 'fr' },
  de: { label: 'German', lang: 'de' },
  ger: { label: 'German', lang: 'de' },
  deu: { label: 'German', lang: 'de' },
  german: { label: 'German', lang: 'de' },
  it: { label: 'Italian', lang: 'it' },
  ita: { label: 'Italian', lang: 'it' },
  italian: { label: 'Italian', lang: 'it' },
  pt: { label: 'Portuguese', lang: 'pt' },
  por: { label: 'Portuguese', lang: 'pt' },
  portuguese: { label: 'Portuguese', lang: 'pt' },
  ja: { label: 'Japanese', lang: 'ja' },
  jp: { label: 'Japanese', lang: 'ja' },
  jpn: { label: 'Japanese', lang: 'ja' },
  japanese: { label: 'Japanese', lang: 'ja' },
  ru: { label: 'Russian', lang: 'ru' },
  rus: { label: 'Russian', lang: 'ru' },
  russian: { label: 'Russian', lang: 'ru' },
  ar: { label: 'Arabic', lang: 'ar' },
  ara: { label: 'Arabic', lang: 'ar' },
  arabic: { label: 'Arabic', lang: 'ar' },
  zh: { label: 'Chinese', lang: 'zh' },
  chi: { label: 'Chinese', lang: 'zh' },
  zho: { label: 'Chinese', lang: 'zh' },
  cmn: { label: 'Chinese', lang: 'zh' },
  yue: { label: 'Chinese', lang: 'zh' },
  chs: { label: 'Chinese (Simplified)', lang: 'zh' },
  cht: { label: 'Chinese (Traditional)', lang: 'zh' },
  chinese: { label: 'Chinese', lang: 'zh' },
  ko: { label: 'Korean', lang: 'ko' },
  kor: { label: 'Korean', lang: 'ko' },
  korean: { label: 'Korean', lang: 'ko' },
  id: { label: 'Indonesian', lang: 'id' },
  ind: { label: 'Indonesian', lang: 'id' },
  indonesian: { label: 'Indonesian', lang: 'id' },
  ms: { label: 'Malay', lang: 'ms' },
  may: { label: 'Malay', lang: 'ms' },
  msa: { label: 'Malay', lang: 'ms' },
  malay: { label: 'Malay', lang: 'ms' },
  th: { label: 'Thai', lang: 'th' },
  tha: { label: 'Thai', lang: 'th' },
  thai: { label: 'Thai', lang: 'th' },
  vi: { label: 'Vietnamese', lang: 'vi' },
  vie: { label: 'Vietnamese', lang: 'vi' },
  vietnamese: { label: 'Vietnamese', lang: 'vi' },
  hi: { label: 'Hindi', lang: 'hi' },
  hin: { label: 'Hindi', lang: 'hi' },
  hindi: { label: 'Hindi', lang: 'hi' },
  tr: { label: 'Turkish', lang: 'tr' },
  tur: { label: 'Turkish', lang: 'tr' },
  turkish: { label: 'Turkish', lang: 'tr' },
  pl: { label: 'Polish', lang: 'pl' },
  pol: { label: 'Polish', lang: 'pl' },
  polish: { label: 'Polish', lang: 'pl' },
  nl: { label: 'Dutch', lang: 'nl' },
  dut: { label: 'Dutch', lang: 'nl' },
  nld: { label: 'Dutch', lang: 'nl' },
  dutch: { label: 'Dutch', lang: 'nl' },
  da: { label: 'Danish', lang: 'da' },
  dan: { label: 'Danish', lang: 'da' },
  danish: { label: 'Danish', lang: 'da' },
  fi: { label: 'Finnish', lang: 'fi' },
  fin: { label: 'Finnish', lang: 'fi' },
  finnish: { label: 'Finnish', lang: 'fi' },
  no: { label: 'Norwegian', lang: 'no' },
  nor: { label: 'Norwegian', lang: 'no' },
  nob: { label: 'Norwegian', lang: 'no' },
  nno: { label: 'Norwegian', lang: 'no' },
  norwegian: { label: 'Norwegian', lang: 'no' },
  sv: { label: 'Swedish', lang: 'sv' },
  swe: { label: 'Swedish', lang: 'sv' },
  swedish: { label: 'Swedish', lang: 'sv' },
  cs: { label: 'Czech', lang: 'cs' },
  cze: { label: 'Czech', lang: 'cs' },
  ces: { label: 'Czech', lang: 'cs' },
  czech: { label: 'Czech', lang: 'cs' },
  sk: { label: 'Slovak', lang: 'sk' },
  slo: { label: 'Slovak', lang: 'sk' },
  slk: { label: 'Slovak', lang: 'sk' },
  slovak: { label: 'Slovak', lang: 'sk' },
  sl: { label: 'Slovenian', lang: 'sl' },
  slv: { label: 'Slovenian', lang: 'sl' },
  slovenian: { label: 'Slovenian', lang: 'sl' },
  hr: { label: 'Croatian', lang: 'hr' },
  hrv: { label: 'Croatian', lang: 'hr' },
  croatian: { label: 'Croatian', lang: 'hr' },
  ro: { label: 'Romanian', lang: 'ro' },
  rum: { label: 'Romanian', lang: 'ro' },
  ron: { label: 'Romanian', lang: 'ro' },
  romanian: { label: 'Romanian', lang: 'ro' },
  hu: { label: 'Hungarian', lang: 'hu' },
  hun: { label: 'Hungarian', lang: 'hu' },
  hungarian: { label: 'Hungarian', lang: 'hu' },
  el: { label: 'Greek', lang: 'el' },
  gre: { label: 'Greek', lang: 'el' },
  ell: { label: 'Greek', lang: 'el' },
  greek: { label: 'Greek', lang: 'el' },
  he: { label: 'Hebrew', lang: 'he' },
  heb: { label: 'Hebrew', lang: 'he' },
  hebrew: { label: 'Hebrew', lang: 'he' },
  uk: { label: 'Ukrainian', lang: 'uk' },
  ukr: { label: 'Ukrainian', lang: 'uk' },
  ukrainian: { label: 'Ukrainian', lang: 'uk' },
  bg: { label: 'Bulgarian', lang: 'bg' },
  bul: { label: 'Bulgarian', lang: 'bg' },
  bulgarian: { label: 'Bulgarian', lang: 'bg' },
  sr: { label: 'Serbian', lang: 'sr' },
  srp: { label: 'Serbian', lang: 'sr' },
  serbian: { label: 'Serbian', lang: 'sr' },
  ca: { label: 'Catalan', lang: 'ca' },
  cat: { label: 'Catalan', lang: 'ca' },
  catalan: { label: 'Catalan', lang: 'ca' },
  tl: { label: 'Filipino', lang: 'tl' },
  fil: { label: 'Filipino', lang: 'tl' },
  tgl: { label: 'Filipino', lang: 'tl' },
  filipino: { label: 'Filipino', lang: 'tl' },
  bn: { label: 'Bengali', lang: 'bn' },
  ben: { label: 'Bengali', lang: 'bn' },
  bengali: { label: 'Bengali', lang: 'bn' },
  ta: { label: 'Tamil', lang: 'ta' },
  tam: { label: 'Tamil', lang: 'ta' },
  tamil: { label: 'Tamil', lang: 'ta' },
  te: { label: 'Telugu', lang: 'te' },
  tel: { label: 'Telugu', lang: 'te' },
  telugu: { label: 'Telugu', lang: 'te' },
  ur: { label: 'Urdu', lang: 'ur' },
  urd: { label: 'Urdu', lang: 'ur' },
  urdu: { label: 'Urdu', lang: 'ur' },
  fa: { label: 'Persian', lang: 'fa' },
  per: { label: 'Persian', lang: 'fa' },
  fas: { label: 'Persian', lang: 'fa' },
  persian: { label: 'Persian', lang: 'fa' },
};

function unwrapProxyUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const inner = parsed.searchParams.get('url');
    if (inner && /^https?:\/\//i.test(inner)) {
      return inner;
    }
  } catch {}
  return rawUrl;
}

export function getDirectVidnestUrl(url: string): string | undefined {
  if (new URL(url).hostname !== 'upcloud.animanga.fun') return;
  const direct = unwrapProxyUrl(url);
  if (direct !== url) return direct;
}

function isAudioOrSubtitlePlaylist(url: string): boolean {
  try {
    return /\/(?:audio|subtitles?)\//i.test(new URL(unwrapProxyUrl(url)).pathname);
  } catch {
    return false;
  }
}

export function isLikelyNonSubtitleUrl(rawUrl: string): boolean {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return true;
  const unwrapped = unwrapProxyUrl(rawUrl);
  const lower = unwrapped.toLowerCase();
  let pathname = '';
  try {
    pathname = new URL(unwrapped).pathname.toLowerCase();
  } catch {
    return true;
  }

  if (
    lower.includes('thumbnail') ||
    lower.includes('/preview/') ||
    lower.includes('sprite') ||
    lower.includes('storyboard') ||
    pathname.endsWith('.bif') ||
    pathname.endsWith('.webp') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.jpeg') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.gif') ||
    pathname.endsWith('.m3u8') ||
    pathname.endsWith('.ts') ||
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.css') ||
    pathname.endsWith('.html')
  ) {
    return true;
  }

  // Page routes ending in /sub or /dub (e.g. vidnest /animepahe/<id>/<ep>/sub)
  if (
    (pathname.endsWith('/sub') || pathname.endsWith('/dub')) &&
    !lower.includes('.vtt') &&
    !lower.includes('.srt') &&
    !lower.includes('format=vtt')
  ) {
    return true;
  }

  return false;
}

function isGenericSubLabel(label?: string): boolean {
  if (!label) return true;
  const trimmed = label.trim().toLowerCase();
  return (
    !trimmed ||
    GENERIC_SUB_LABELS.has(trimmed) ||
    /^track\s*\d+$/i.test(trimmed)
  );
}

function lookupSubtitleLanguage(token?: string): { label: string; lang: string } | null {
  if (!token) return null;
  const clean = token.trim().toLowerCase();
  if (SUBTITLE_LANGUAGE_MAP[clean]) return SUBTITLE_LANGUAGE_MAP[clean];
  // Handle BCP-47 tags like en-US, pt-BR, zh-Hant
  const base = clean.split(/[-_]/)[0];
  if (base && SUBTITLE_LANGUAGE_MAP[base]) return SUBTITLE_LANGUAGE_MAP[base];
  return null;
}

export function inferSubtitleMetadata(
  rawUrl: string,
  existingLabel?: string,
  existingLang?: string,
  contentHint?: string,
): { label: string; lang: string } {
  const unwrapped = unwrapProxyUrl(rawUrl);
  const urlLower = unwrapped.toLowerCase();

  let matched: { label: string; lang: string } | null = null;
  let trackName = '';

  // 1. Check filename tokens & URL query params (most accurate on track_N_*.vtt)
  try {
    const parsed = new URL(unwrapped);
    const fileBase = (parsed.pathname.split('/').pop() || '').replace(/\.(vtt|srt|ass|ssa)$/i, '');
    trackName = [fileBase, parsed.searchParams.get('label'), parsed.searchParams.get('name')].join(' ').replace(/[_-]/g, ' ');
    const tokens = fileBase.split(/[^a-zA-Z0-9]+/).filter(Boolean);
    // Walk backward so track_1_Forced_eng matches "eng" as the language
    for (let i = tokens.length - 1; i >= 0; i--) {
      const hit = lookupSubtitleLanguage(tokens[i]);
      if (hit) {
        matched = hit;
        break;
      }
    }
    if (!matched) {
      const qLang =
        parsed.searchParams.get('lang') ||
        parsed.searchParams.get('language') ||
        parsed.searchParams.get('label');
      matched = lookupSubtitleLanguage(qLang || undefined);
    }
  } catch {}

  // 2. Fall back to track metadata or the WebVTT language header.
  if (!matched && existingLang) {
    matched = lookupSubtitleLanguage(existingLang);
  }
  matched ??= lookupSubtitleLanguage(existingLabel);
  if (!matched && contentHint) {
    const headerMatch = contentHint.match(/(?:^|\n)Language\s*:\s*([a-zA-Z0-9_-]+)/i);
    if (headerMatch) {
      matched = lookupSubtitleLanguage(headerMatch[1]);
    }
  }

  let label =
    existingLabel && !isGenericSubLabel(existingLabel)
      ? existingLabel.trim()
      : matched?.label || 'Subtitles';
  const lang = matched?.lang || existingLang || 'en';

  // If existingLabel was generic and we derived a language from URL/lang/content, add qualifiers
  if (isGenericSubLabel(existingLabel) && matched) {
    const qualifiers: string[] = [];
    if ((urlLower.includes('traditional') || urlLower.includes('_cht')) && !label.includes('Traditional')) {
      qualifiers.push('Traditional');
    } else if ((urlLower.includes('simplified') || urlLower.includes('_chs')) && !label.includes('Simplified')) {
      qualifiers.push('Simplified');
    }
    if (urlLower.includes('latin_america') || urlLower.includes('latin-america') || urlLower.includes('latam')) {
      qualifiers.push('Latin America');
    } else if (urlLower.includes('brazil') && !label.includes('Brazil')) {
      qualifiers.push('Brazil');
    } else if (urlLower.includes('portugal') && !label.includes('Portugal')) {
      qualifiers.push('Portugal');
    } else if (urlLower.includes('spain') && !label.includes('Spain')) {
      qualifiers.push('Spain');
    } else if (urlLower.includes('european') && !label.includes('European')) {
      qualifiers.push('European');
    }
    if (qualifiers.length > 0) {
      label = `${label} (${qualifiers.join(', ')})`;
    }
  }

  if (isForcedSubtitle(trackName) && !isForcedSubtitle(label)) label += ' (Forced)';
  if (isClosedCaption(trackName) && !isClosedCaption(label)) label += ' (CC)';
  return { label, lang };
}

export function isNetworkSubtitleUrl(url: string): boolean {
  const lower = url.toLowerCase();
  const target = unwrapProxyUrl(url).toLowerCase();
  const hasSubtitleFormat = /\.(?:vtt|srt|ass|ssa)(?:$|[?#&])/i.test(target) || /[?&]format=(?:vtt|srt|ass|ssa)(?:$|[&#])/i.test(target);
  if (!hasSubtitleFormat && !lower.includes('subtitles') && !lower.includes('/sub/')) return false;
  const isApiEndpoint = !hasSubtitleFormat && (/\/hd-[12]/.test(lower) || /[a-f0-9]{16,}/.test(lower));
  return !isApiEndpoint && !isLikelyNonSubtitleUrl(url);
}

async function fetchSubtitleText(url: string, timeoutMs = 6000): Promise<string> {
  let referer = 'https://megaplay.buzz/';
  try {
    const urlObj = new URL(url);
    const host = urlObj.host;
    const refParam = urlObj.searchParams.get('ref') || urlObj.searchParams.get('referer');
    if (refParam) {
      referer = refParam;
    } else {
      referer = getRefererForHost(host, url);
    }
  } catch {}

  if (!referer.endsWith('/')) {
    referer += '/';
  }

  let origin = 'https://megaplay.buzz';
  try {
    origin = new URL(referer).origin;
  } catch {}

  const headers = {
    'User-Agent': CHROME_UA,
    Referer: referer,
    Origin: origin,
    Accept: 'text/vtt, text/plain, */*',
  };

  // Try native Chromium fetch first for TLS & cookie parity
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const nativeRes = await net.fetch(url, {
      headers,
      signal: controller.signal as any,
    });
    clearTimeout(timer);
    if (nativeRes.ok) {
      return await nativeRes.text();
    }
  } catch {}

  const res = await axios.get(url, {
    headers,
    timeout: timeoutMs,
    responseType: 'text',
  });
  return typeof res.data === 'string' ? res.data : String(res.data ?? '');
}

async function validateWorkingSubtitles(
  subs: Array<{ label: string; lang: string; url: string }>,
): Promise<Array<{ label: string; lang: string; url: string }>> {
  // Deduplicate by canonical unwrapped URL, preferring direct URL and richer label
  const deduped = new Map<string, { label: string; lang: string; url: string }>();
  for (const sub of subs) {
    if (!sub?.url || isLikelyNonSubtitleUrl(sub.url)) continue;
    const canonical = unwrapProxyUrl(sub.url);
    const inferred = inferSubtitleMetadata(sub.url, sub.label, sub.lang);
    const existing = deduped.get(canonical);
    if (!existing) {
      deduped.set(canonical, { ...inferred, url: sub.url });
      continue;
    }
    const existingIsProxy = existing.url !== canonical;
    const currentIsDirect = sub.url === canonical;
    const betterUrl = existingIsProxy && currentIsDirect ? sub.url : existing.url;
    const betterLabel =
      isGenericSubLabel(existing.label) && !isGenericSubLabel(inferred.label)
        ? inferred.label
        : existing.label;
    const betterLang =
      isGenericSubLabel(existing.label) && !isGenericSubLabel(inferred.label)
        ? inferred.lang
        : existing.lang;
    deduped.set(canonical, { label: betterLabel, lang: betterLang, url: betterUrl });
  }

  const candidates = Array.from(deduped.values());
  if (candidates.length === 0) return [];

  const CONCURRENCY = 10;
  const results: Array<{ label: string; lang: string; url: string } | null> = new Array(
    candidates.length,
  ).fill(null);
  let cursor = 0;

  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const sub = candidates[idx];
      try {
        const text = await fetchSubtitleText(sub.url, 3500);
        const cues = parseSubtitleCues(text);
        if (cues.length === 0) {
          log.info(`[StreamSniffer] Dropped non-working/empty subtitle: ${sub.url}`);
          continue;
        }
        const finalMeta = inferSubtitleMetadata(sub.url, sub.label, sub.lang, text);
        results[idx] = { ...finalMeta, label: subtitleLabel(finalMeta.label, cues), url: sub.url };
      } catch {
        log.info(`[StreamSniffer] Dropped unreachable subtitle: ${sub.url}`);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, () => worker()),
  );

  return results.filter(
    (item): item is { label: string; lang: string; url: string } => item !== null,
  );
}

export const DOM_MEDIA_SCAN_SCRIPT = `
  (function() {
    var res = { streams: [], subs: [] };
    function isBadSubUrl(u) {
      if (!u || u.indexOf('blob:') === 0 || u.indexOf('data:') === 0) return true;
      var l = u.toLowerCase();
      return l.indexOf('thumbnail') !== -1 || l.indexOf('/preview/') !== -1 || l.indexOf('sprite') !== -1 || l.indexOf('storyboard') !== -1;
    }

    // 1. Check JWPlayer (used by MegaPlay)
    try {
      if (typeof window.jwplayer === 'function') {
        var jw = window.jwplayer();
        var pl = typeof jw.getPlaylist === 'function' ? jw.getPlaylist() : null;
        if (Array.isArray(pl) && pl.length > 0) {
          var item = pl[0];
          if (item.file && item.file.indexOf('.m3u8') !== -1) res.streams.push(item.file);
          if (Array.isArray(item.allSources)) {
            item.allSources.forEach(function(s) { if (s.file && s.file.indexOf('.m3u8') !== -1) res.streams.push(s.file); });
          }
          if (Array.isArray(item.sources)) {
            item.sources.forEach(function(s) { if (s.file && s.file.indexOf('.m3u8') !== -1) res.streams.push(s.file); });
          }
          if (Array.isArray(item.tracks)) {
            item.tracks.forEach(function(t) {
              var kind = (t.kind || '').toLowerCase();
              if (kind === 'thumbnails' || kind === 'chapters' || kind === 'metadata') return;
              if (t.file && !isBadSubUrl(t.file) && (kind === 'captions' || kind === 'subtitles' || /\\.(vtt|srt|ass|ssa)(?:$|[?#])/i.test(t.file))) {
                res.subs.push({ url: t.file, label: t.label, lang: t.language });
              }
            });
          }
        }
      }
    } catch(e) {}

    // 2. Check DOM <video> and <source> elements
    try {
      document.querySelectorAll('video').forEach(function(v) {
        var src = v.currentSrc || v.src;
        if (src && src.indexOf('blob:') !== 0) {
          if (src.indexOf('.m3u8') !== -1 || src.indexOf('.mp4') !== -1 || src.indexOf('/playlist') !== -1) {
            res.streams.push(src);
          }
        }
        v.querySelectorAll('source').forEach(function(s) {
          if (s.src && (s.src.indexOf('.m3u8') !== -1 || s.src.indexOf('.mp4') !== -1 || s.src.indexOf('/playlist') !== -1)) {
            res.streams.push(s.src);
          }
        });
      });
    } catch(e) {}

    // 3. Check DOM <track> elements (require non-empty raw src attribute so empty src doesn't resolve to location.href)
    try {
      function findTracks(root) {
        root.querySelectorAll('track').forEach(function(t) {
          var rawAttr = (t.getAttribute('src') || '').trim();
          var kind = (t.kind || t.getAttribute('kind') || '').toLowerCase();
          if (kind === 'thumbnails' || kind === 'chapters' || kind === 'metadata') return;
          if (rawAttr && t.src && !isBadSubUrl(t.src)) {
            res.subs.push({ url: t.src, label: t.label, lang: t.srclang });
          }
        });
        var frames = root.querySelectorAll('iframe');
        for (var i = 0; i < frames.length; i++) {
          try {
            var doc = frames[i].contentDocument || frames[i].contentWindow.document;
            if (doc) findTracks(doc);
          } catch(e) {}
        }
      }
      findTracks(document);
    } catch(e) {}

    return res;
  })()
`;

const CAPTURE_TIMEOUT_MS = 12_000;
const CAPTURE_TTL_MS = 90_000;
const MAX_CACHED_CAPTURES = 32;
const MAX_CONCURRENT_CAPTURES = 4;

interface PendingCapture {
  controller: AbortController;
  promise: Promise<CapturedStream>;
  subscribers: number;
}

const recentCaptures = new Map<string, { capture: CapturedStream; expires: number }>();
const pendingCaptures = new Map<string, PendingCapture>();

/**
 * Waiting captures, lowest priority number first.
 *
 * The old queue was FIFO and could not be cancelled: with nine servers and four
 * slots, five sat in line, and abandoning the race (a winner chosen, the viewer
 * navigating away) still ran every one of them in turn, opening hidden browser
 * windows nobody wanted. This mirrors the movie sniffer's slot queue instead —
 * ordered by the caller's priority so the saved or preferred server is checked
 * first, and a waiter whose signal aborts removes itself without ever starting.
 */
interface QueuedCapture { priority: number; start: () => void }
const captureQueue: QueuedCapture[] = [];
let runningCaptures = 0;

function scheduleCapture(
  url: URL,
  providerId: string,
  signal: AbortSignal,
  priority: number,
): Promise<CapturedStream> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }

    const entry: QueuedCapture = {
      priority,
      start: () => {
        signal.removeEventListener('abort', onQueuedAbort);
        runningCaptures++;
        void captureProviderStream(url, providerId, signal).then(resolve, reject).finally(() => {
          runningCaptures--;
          captureQueue.shift()?.start();
        });
      },
    };

    function onQueuedAbort() {
      const i = captureQueue.indexOf(entry);
      if (i >= 0) captureQueue.splice(i, 1);
      reject(signal.reason);
    }

    if (runningCaptures < MAX_CONCURRENT_CAPTURES) {
      entry.start();
      return;
    }
    // Stable insert: after everything with an equal or lower priority number.
    let at = captureQueue.length;
    for (let i = 0; i < captureQueue.length; i++) {
      if (captureQueue[i].priority > priority) { at = i; break; }
    }
    captureQueue.splice(at, 0, entry);
    signal.addEventListener('abort', onQueuedAbort, { once: true });
  });
}

/** Share a provider page and its request metadata across playback and download lookups. */
export async function sniffStreamCapture(
  embedUrl: string,
  providerId = 'provider',
  { signal, refresh = false, priority = Number.MAX_SAFE_INTEGER }: { signal?: AbortSignal; refresh?: boolean; priority?: number } = {},
): Promise<CapturedStream> {
  signal?.throwIfAborted();
  const url = new URL(embedUrl);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('Invalid video provider URL');
  }
  url.hash = '';
  const key = url.href;
  const cached = recentCaptures.get(key);
  if (!refresh && cached && cached.expires > Date.now()) {
    traceDevStep('Reusing provider capture', { provider: providerId, host: url.hostname });
    return cached.capture;
  }
  recentCaptures.delete(key);

  let pending = pendingCaptures.get(key);
  if (pending) {
    traceDevStep('Joining pending provider capture', { provider: providerId, host: url.hostname });
  } else {
    const controller = new AbortController();
    const entry: PendingCapture = {
      controller,
      subscribers: 0,
      promise: scheduleCapture(url, providerId, controller.signal, priority).then(capture => {
        if (pendingCaptures.get(key) === entry) {
          recentCaptures.set(key, { capture, expires: Date.now() + CAPTURE_TTL_MS });
          if (recentCaptures.size > MAX_CACHED_CAPTURES) {
            const oldest = recentCaptures.keys().next().value;
            if (oldest) recentCaptures.delete(oldest);
          }
        }
        return capture;
      }).finally(() => {
        if (pendingCaptures.get(key) === entry) pendingCaptures.delete(key);
      }),
    };
    pending = entry;
    pendingCaptures.set(key, entry);
  }

  pending.subscribers++;
  let onAbort: (() => void) | undefined;
  try {
    if (!signal) return await pending.promise;
    const cancelled = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return await Promise.race([pending.promise, cancelled]);
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    if (--pending.subscribers === 0 && pendingCaptures.get(key) === pending) {
      pendingCaptures.delete(key);
      pending.controller.abort();
    }
  }
}

function mediaKind(url: URL): SniffedMediaUrl['kind'] | undefined {
  const path = url.pathname.toLowerCase();
  const lower = url.href.toLowerCase();
  if (isAudioOrSubtitlePlaylist(url.href) ||
      /\.(?:ts|m4s|html|js|css|jpe?g|png|webp|gif|ico)$/.test(path) ||
      /(?:seg-|\.ts[?&]|\.m4s[?&]|init\.mp4|\/segment|\/ads?\/|demo[-_.]?video|blank\.mp4|sample\.mp4)/.test(lower)) return;
  if (/\.m3u8|\/playlist|\/hls7?\//.test(lower)) return 'hls';
  if (/\.mp4(?:$|[?&])/.test(lower)) return 'mp4';
}

const AD_NAVIGATION_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'adnxs.com', 'popads.net', 'popcash.net',
  'trafficjunky.net', 'exoclick.com', 'juicyads.com', 'propellerads.com', 'pushame.com',
  'adsterra.com', 'clickadu.com', 'mgid.com', 'revcontent.com', 'criteo.com', 'taboola.com',
  'outbrain.com', 'amazon-adsystem.com',
];

const EMBED_REFERERS: Record<string, string> = {
  'megaplay.buzz': 'https://megaplay.buzz/',
  'vidnest.fun': 'https://vidnest.fun/',
  'tryembed.us.cc': 'https://tryembed.us.cc/',
  'supaplay.fun': 'https://supaplay.fun/',
  'gogoanime.com.by': 'https://gogoanime.com.by/',
  'videasy.net': 'https://player.videasy.net/',
  'videasy.to': 'https://player.videasy.net/',
  'vidlink.pro': 'https://vidlink.pro/',
  'nontongo.win': 'https://nontongo.win/',
};

interface PageMedia {
  streams: string[];
  subs: Array<{ url: string; label?: string; lang?: string }>;
}

async function captureProviderStream(url: URL, providerId: string, signal: AbortSignal): Promise<CapturedStream> {
  signal.throwIfAborted();
  const embedOrigin = url.hostname === 'gogoanime.com.by'
    ? 'https://megaplay.buzz/'
    : `${url.origin}/`;
  setLastSniffedEmbedOrigin(embedOrigin);
  traceDevStep('Opening hidden provider player', { provider: providerId, host: url.hostname });

  const contents = createProviderSniffer();
  const snifferSession = contents.session;
  return new Promise((resolve, reject) => {
    const candidates = new Map<string, SniffedMediaUrl>();
    const tracks = new Map<string, SniffedTrackTag>();
    let finished = false;
    let domReady = false;
    let pageScan: Promise<void> | undefined;
    let nudging = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (error?: unknown) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearTimeout(settleTimer);
      clearInterval(poll);
      clearInterval(nudge);
      signal.removeEventListener('abort', abort);
      snifferSession.webRequest.onBeforeSendHeaders(null);
      const page = contents.isDestroyed() ? '' : contents.getURL();
      if (!contents.isDestroyed()) contents.close();
      if (error || !candidates.size) {
        reject(error ?? new Error('No stream URL captured. The provider may be slow or unsupported.'));
        return;
      }
      const pageUrl = /^https?:\/\//i.test(page) ? page : url.href;
      const media = [...candidates.values()].sort((a, b) =>
        Number(/master\.m3u8/i.test(b.url)) - Number(/master\.m3u8/i.test(a.url)));
      resolve({ candidates: media, trackTags: [...tracks.values()], pageUrl, origin: new URL(pageUrl).origin, userAgent: CHROME_UA });
    };

    const abort = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(), CAPTURE_TIMEOUT_MS);
    const finishAfterPageScan = () => {
      void scanPage().then(() => finish());
    };
    const scheduleFinish = () => {
      if (!candidates.size) return;
      if (tracks.size) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(finishAfterPageScan, 120);
      } else {
        settleTimer ??= setTimeout(finishAfterPageScan, 800);
      }
    };

    const rememberMedia = (media: URL, headers: Record<string, string> | null) => {
      const kind = mediaKind(media);
      if (!kind) return;
      const previous = candidates.get(media.href);
      if (!previous || (!previous.headers && headers)) {
        candidates.set(media.href, { url: media.href, kind, headers });
        addHostReferer(media.host, embedOrigin);
        scheduleFinish();
      }
    };

    const rememberSubtitle = (media: URL, headers?: Record<string, string>, label?: string, lang?: string) => {
      const previous = tracks.get(media.href);
      const inferred = inferSubtitleMetadata(media.href, label, lang);
      const richerLabel = !isGenericSubLabel(inferred.label) &&
        (isGenericSubLabel(previous?.label) || Boolean(label && !isGenericSubLabel(label) && previous?.label !== inferred.label));
      if (!previous || richerLabel || (lang && previous.lang !== inferred.lang)) {
        tracks.set(media.href, { src: media.href, ...inferred, headers: headers ?? previous?.headers });
        addHostReferer(media.host, embedOrigin);
        scheduleFinish();
      } else if (headers && !previous.headers) {
        previous.headers = headers;
      }
    };

    async function readPage() {
      try {
        const data: PageMedia | null = await contents.executeJavaScript(DOM_MEDIA_SCAN_SCRIPT);
        if (!data || finished) return;
        const page = contents.getURL() || url.href;
        for (const stream of data.streams ?? []) {
          if (typeof stream !== 'string' || !URL.canParse(stream, page)) continue;
          const media = new URL(stream, page);
          if (/^https?:$/.test(media.protocol)) rememberMedia(media, null);
        }
        for (const track of data.subs ?? []) {
          if (!track?.url || !URL.canParse(track.url, page)) continue;
          const media = new URL(track.url, page);
          if (!isLikelyNonSubtitleUrl(media.href) || /\.m3u8(?:$|[?#])/i.test(media.href)) {
            rememberSubtitle(media, undefined, track.label, track.lang);
          }
        }
      } catch {}
    }

    async function scanPage() {
      if (!domReady || finished) return;
      pageScan ??= readPage().finally(() => { pageScan = undefined; });
      await pageScan;
    }
    const poll = setInterval(() => { void scanPage(); }, 120);

    const nudge = setInterval(() => {
      if (!domReady || finished || nudging) return;
      nudging = true;
      void contents.executeJavaScript(`
        (function() {
          if (typeof window.jwplayer === 'function') {
            var jw = window.jwplayer();
            if (jw.getState && jw.getState() !== 'playing') jw.play();
            return;
          }
          document.querySelectorAll('video').forEach(v => {
            v.muted = true;
            v.play().catch(() => {});
          });
          document.querySelectorAll('button, .play-btn, .vjs-big-play-button, #player_button, .video-play-button')
            .forEach(button => button.click());
        })()
      `).catch(() => {}).finally(() => { nudging = false; });
    }, 300);

    signal.addEventListener('abort', abort, { once: true });
    try {
      // Keep the provider header policy used by the online player.
      snifferSession.setCertificateVerifyProc((_request, callback) => callback(0));
      snifferSession.webRequest.onBeforeSendHeaders((details, callback) => {
        const media = new URL(details.url);
        const embed = Object.keys(EMBED_REFERERS)
          .find(host => media.hostname === host || media.hostname.endsWith(`.${host}`));
        const ref = embed ? EMBED_REFERERS[embed] : getRefererForHost(media.host, media.href, embedOrigin);
        const referer = URL.canParse(ref) ? ref : embedOrigin;
        const headers = { ...details.requestHeaders, Referer: referer, Origin: new URL(referer).origin, 'User-Agent': CHROME_UA };
        if (details.method === 'GET') {
          // Learn a host only when it is serving something media-shaped. Learning every
          // host the embed page touches (analytics, ads, fonts) would feed the movie
          // pipeline's shared tables with hosts that have nothing to do with streams.
          if (looksLikeMediaAsset(media.href)) addHostReferer(media.host, embedOrigin);
          const requestHeaders = Object.fromEntries(Object.entries(headers)
            .filter(([name]) => /^(accept|user-agent|referer|origin|cookie|authorization)$/i.test(name)));
          if (isNetworkSubtitleUrl(media.href)) rememberSubtitle(media, requestHeaders);
          else rememberMedia(media, requestHeaders);
        }
        callback({ requestHeaders: headers });
      });

      contents.on('will-navigate', (event, target) => {
        const host = new URL(target).hostname;
        if (AD_NAVIGATION_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`))) event.preventDefault();
      });
      contents.on('dom-ready', () => {
        domReady = true;
        void contents.executeJavaScript(`
          window.open = () => null;
          window.alert = () => {};
          window.confirm = () => false;
          window.prompt = () => null;
        `).catch(() => {});
      });
      contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) domReady = false;
      });
      contents.once('destroyed', () => finish());
      void contents.loadURL(url.href, { userAgent: CHROME_UA, httpReferrer: embedOrigin }).catch(error => {
        if (!finished) log.warn(`[StreamSniffer] Load error on ${url.origin}:`, error.message);
      });
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * In-flight anime extractions, keyed by the renderer's run id.
 *
 * The player races every anime server at once and abandons the losers the moment
 * one wins. Without a handle to cancel by, each loser would keep a hidden browser
 * window open until its own timeout — so every extraction registers its
 * AbortController here and `anime:cancel-run` aborts them all. A run id is
 * private to one race, so cancelling one never touches another title's work or
 * the movie pipeline's.
 */
const controllersByRun = new Map<string, Set<AbortController>>();

function cancelRun(runId: string): void {
  const set = controllersByRun.get(runId);
  // Deleted first: work that starts later under the same id (an on-demand
  // failover) must not be aborted by a cancel that was meant for the race before it.
  controllersByRun.delete(runId);
  set?.forEach((c) => c.abort(new Error('cancelled')));
}

export interface AnimeStreamParams {
  embedUrl: string;
  providerId?: string;
  probeOnly?: boolean;
  refresh?: boolean;
  /** Groups extractions so one race can be cancelled as a unit. */
  runId?: string;
  /** Lower runs first when more servers are waiting than there are capture slots. */
  priority?: number;
}

export function setupAnimeExtractorIPC() {
  log.info('[AnimeExtractor] Initializing anime stream extractor IPC...');

  ipcMain.on('anime:cancel-run', (_event, runId: string) => {
    if (typeof runId === 'string' && runId) cancelRun(runId);
  });

  ipcMain.handle(
    'anime:get-stream',
    (_event, params: AnimeStreamParams) => withDevTrace('Anime playback extraction', async () => {
      const { embedUrl, providerId = 'provider', probeOnly = false, refresh = false, runId, priority } = params;
      traceDevStep('Opening provider for playback', { provider: providerId, url: embedUrl, probeOnly });

      let embedOrigin: string | undefined;
      try { embedOrigin = `${new URL(embedUrl).origin}/`; } catch { /* leave the host rules to decide */ }

      const controller = new AbortController();
      if (runId) {
        const set = controllersByRun.get(runId) ?? new Set<AbortController>();
        set.add(controller);
        controllersByRun.set(runId, set);
      }
      const { signal } = controller;

      try {
        const capture = await sniffStreamCapture(embedUrl, providerId, { refresh, signal, priority });
        traceDevStep('Captured playback candidates', { streams: capture.candidates.length, subtitles: capture.trackTags.length });
        if (capture.candidates.length > 0) {
          const streams = capture.candidates.map(candidate => candidate.url);
          const candidates = new Set(streams);
          if (providerId === 'vidnest' || providerId === 'vidnest-pahe') {
            for (const url of streams) {
              const direct = getDirectVidnestUrl(url);
              if (direct) candidates.add(direct);
            }
          }
          const subtitles = probeOnly ? Promise.resolve([]) : validateWorkingSubtitles(
            capture.trackTags.map(({ src, ...track }) => ({ ...track, url: src })),
          );
          const verified = await Promise.all([...candidates].slice(0, 6).map(async (url) => {
            try {
              signal.throwIfAborted();
              traceDevStep('Probing playback candidate', { url });
              const playable = await verifyPlaybackUrl(url, async (target, probeSignal) => {
                // This capture's own embed origin is the fallback, never a process-wide "last
                // origin": several captures run at once and would overwrite each other's.
                const headers = headersForUrl(target, {}, embedOrigin);
                const response = await net.fetch(target, {
                  headers,
                  signal: AbortSignal.any([probeSignal, signal]),
                });
                traceDevStep('Playback probe HTTP response', { url: target, status: response.status });
                // A host that just answered with this Referer is a host the player must use the
                // same way. Segment CDNs are often named by nothing but the playlist that points
                // at them (and may serve segments as .txt/.jpg), so they cannot be listed up front.
                if (response.ok && headers['Referer']) {
                  try { addHostReferer(new URL(target).host, headers['Referer']); } catch { /* unparseable URL */ }
                }
                return response;
              });
              traceDevStep('Checked playback candidate', { url, playable });
              return playable ? url : null;
            } catch (error) {
              log.info(`[AnimeExtractor] Media check failed for ${providerId}:`, String(error));
              return null;
            }
          }));
          signal.throwIfAborted();
          const streamUrls = verified.filter((url): url is string => url !== null);
          if (streamUrls.length === 0) {
            traceDevStep('No captured playback stream passed verification', { provider: providerId });
            return { success: false, providerId, error: `Video could not load from ${providerId}.` };
          }
          const workingSubtitles = await subtitles;
          traceDevStep('Playback stream ready', { provider: providerId, streams: streamUrls.length, subtitles: workingSubtitles.length });
          log.info(
            `[AnimeExtractor] Verified ${streamUrls.length} stream(s) and extracted ${workingSubtitles.length} subtitle(s) for ${providerId}`,
          );
          return { success: true, providerId, streamUrls, subtitles: workingSubtitles };
        }
      } catch (err: any) {
        if (signal.aborted) {
          traceDevStep('Anime extraction cancelled', { provider: providerId });
          return { success: false, providerId, error: 'cancelled' };
        }
        log.error(`[AnimeExtractor] Extraction failed for ${providerId}:`, err?.message);
      } finally {
        if (runId) {
          const set = controllersByRun.get(runId);
          set?.delete(controller);
          if (set && set.size === 0) controllersByRun.delete(runId);
        }
      }

      traceDevStep('Playback extraction ended without a stream', { provider: providerId });
      return { success: false, providerId, error: `Could not extract stream from ${providerId}.` };
    }),
  );

  // Subtitle content fetcher with multi-provider referer and net.fetch fallback
  ipcMain.handle('anime:fetch-subtitle', (_event, url: string) => withDevTrace('Anime subtitle', async () => {
    try {
      traceDevStep('Fetching subtitle text', { url });
      const data = await fetchSubtitleText(url, 6000);
      traceDevStep('Subtitle text received', { characters: data.length });
      return { success: true, data };
    } catch (err: any) {
      log.warn(`[AnimeExtractor] Subtitle fetch failed: ${err.message}`);
      return { success: false, error: err.message };
    }
  }));
}
