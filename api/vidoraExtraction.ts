/**
 * Vidora multi-language stream extractor — the phone port of `electron/ipc/vidoraExtractor.ts`
 * on the `desktop` branch.
 *
 * Until now Vidora was the one provider the phone could not extract: it loaded the site's own
 * embedded player in a WebView, so the custom player, the subtitle list, the audio-track picker
 * and downloads were all unavailable for it. This brings it in line with the other direct-API
 * providers.
 *
 * Vidora serves the same title from several independent backends, which are queried in parallel
 * and merged:
 *
 *   Harmonia (stream.hls.lol/play4u) — the multi-language one; audio tracks per language
 *   Artemis  (shegu.hls.lol/resolve) — multi-track / fallback HLS
 *   Selene   (pal.hls.lol/bandit)    — direct HLS plus subtitles
 *   Silvia   (it.hls.lol/resolve)    — proxied HLS
 *
 * **Aphrodite is deliberately not ported.** Desktop's fifth backend signs its requests with an
 * HMAC whose key is recovered by running Vidora's `athenaxo` WebAssembly proof-of-work, then
 * AES-256-GCM-decrypting the session blob. Hermes ships no `WebAssembly` and no Node `crypto`, so
 * it would need both a hidden-WebView WASM bridge (as Viduki uses) and a pure-JS HMAC. The other
 * four backends need none of that and already cover the title in practice, so Aphrodite is left
 * out rather than half-built. If it is added later, only `fetchAphrodite` and one entry in the
 * `Promise.allSettled` below are needed — nothing else here changes.
 */
import { ExtractedStreamData, SubtitleTrack } from './streamExtraction';

const VIDORA_ORIGIN = 'https://vidora.ac';
const VIDORA_REFERER = 'https://vidora.ac/';
const STREAM_API = 'https://stream.hls.lol';
const SHEGU_API = 'https://shegu.hls.lol';
const PAL_API = 'https://pal.hls.lol';
const IT_API = 'https://it.hls.lol';

const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const LANG_MAP: Record<string, string> = {
  en: 'English', eng: 'English', english: 'English',
  hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi',
  ta: 'Tamil', tam: 'Tamil', tamil: 'Tamil',
  te: 'Telugu', tel: 'Telugu', telugu: 'Telugu',
  ml: 'Malayalam', mal: 'Malayalam', malayalam: 'Malayalam',
  kn: 'Kannada', kan: 'Kannada', kannada: 'Kannada',
  mr: 'Marathi', mar: 'Marathi', marathi: 'Marathi',
  bn: 'Bengali', ben: 'Bengali', bengali: 'Bengali',
  pa: 'Punjabi', pan: 'Punjabi', punjabi: 'Punjabi',
  ur: 'Urdu', urd: 'Urdu', urdu: 'Urdu',
  es: 'Spanish', spa: 'Spanish', spanish: 'Spanish',
  fr: 'French', fra: 'French', fre: 'French', french: 'French',
  de: 'German', deu: 'German', ger: 'German', german: 'German',
  it: 'Italian', ita: 'Italian', italian: 'Italian',
  ja: 'Japanese', jpn: 'Japanese', japanese: 'Japanese',
  ko: 'Korean', kor: 'Korean', korean: 'Korean',
  pt: 'Portuguese', por: 'Portuguese', portuguese: 'Portuguese',
  ru: 'Russian', rus: 'Russian', russian: 'Russian',
  ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic',
  zh: 'Chinese', zho: 'Chinese', chi: 'Chinese', chinese: 'Chinese',
  tr: 'Turkish', tur: 'Turkish', turkish: 'Turkish',
  id: 'Indonesian', ind: 'Indonesian', indonesian: 'Indonesian',
  th: 'Thai', tha: 'Thai', thai: 'Thai',
  vi: 'Vietnamese', vie: 'Vietnamese', vietnamese: 'Vietnamese',
};

interface ServerResult {
  server: string;
  priority: number;
  urls: string[];
  languages: string[];
  subtitles: SubtitleTrack[];
  verified: boolean;
  durationSec: number;
}

function vidoraHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    Accept: 'application/json, text/plain, */*',
    Origin: VIDORA_ORIGIN,
    Referer: VIDORA_REFERER,
    'User-Agent': CHROME_UA,
    ...(extra || {}),
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * A human language name from whatever the manifest calls it. Track names carry channel layouts and
 * codec names ("Hindi 5.1 AAC [dub]"), which would otherwise each look like a distinct language.
 */
function resolveLanguageName(rawName?: string, rawCode?: string): string {
  const tryMatch = (val?: string): string => {
    if (!val) return '';
    const cleaned = val
      .trim()
      .toLowerCase()
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/\b(5\.1|7\.1|2\.0|stereo|surround|audio|aac|ac3|eac3|dts|dub|dubbed|original)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (LANG_MAP[cleaned]) return LANG_MAP[cleaned];
    for (const tok of cleaned.split(/[\s_/|,;-]+/)) {
      if (LANG_MAP[tok]) return LANG_MAP[tok];
    }
    return '';
  };

  const fromCode = tryMatch(rawCode);
  if (fromCode) return fromCode;
  const fromName = tryMatch(rawName);
  if (fromName) return fromName;
  const fallback = (rawName || rawCode || '').trim();
  return fallback ? fallback.charAt(0).toUpperCase() + fallback.slice(1) : 'English';
}

/** Sum #EXTINF durations in an HLS playlist (seconds). */
function sumPlaylistDuration(text: string): number {
  let total = 0;
  const re = /#EXTINF:([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const d = parseFloat(m[1]);
    if (Number.isFinite(d)) total += d;
  }
  return total;
}

function resolveAgainst(base: string, uri: string): string {
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    const b = new URL(base);
    if (uri.startsWith('/')) return `${b.protocol}//${b.host}${uri}`;
    const dir = b.pathname.replace(/\/[^/]*$/, '/');
    return `${b.protocol}//${b.host}${dir}${uri}`;
  } catch {
    return uri;
  }
}

/**
 * Read a manifest to find its audio languages and subtitle tracks, and to measure how long it
 * actually is. The duration matters: a blocked backend answers with a short placeholder clip
 * rather than an error, and only its length gives it away.
 */
async function inspectManifest(
  url: string,
  externalSignal?: AbortSignal
): Promise<{ valid: boolean; languages: string[]; subtitles: SubtitleTrack[]; durationSec: number }> {
  const miss = { valid: false, languages: [] as string[], subtitles: [] as SubtitleTrack[], durationSec: 0 };
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: vidoraHeaders({ Accept: 'application/vnd.apple.mpegurl, text/plain, */*' }) },
      6500,
      externalSignal
    );
    if (!res.ok) return miss;
    const text = await res.text();
    if (!text.trimStart().startsWith('#EXTM3U')) return miss;

    const languages: string[] = [];
    const subtitles: SubtitleTrack[] = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
      if (!line.startsWith('#EXT-X-MEDIA:')) continue;
      if (/TYPE=AUDIO/i.test(line)) {
        const nameMatch = line.match(/NAME="([^"]+)"/i);
        const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
        const resolved = resolveLanguageName(nameMatch?.[1], langMatch?.[1]);
        if (resolved && !languages.some(l => l.toLowerCase() === resolved.toLowerCase())) {
          languages.push(resolved);
        }
      } else if (/TYPE=SUBTITLES/i.test(line)) {
        const nameMatch = line.match(/NAME="([^"]+)"/i);
        const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
        const uriMatch = line.match(/URI="([^"]+)"/i);
        if (uriMatch?.[1]) {
          const subUrl = resolveAgainst(url, uriMatch[1]);
          if (/\.(vtt|srt)(\?|$)/i.test(subUrl)) {
            subtitles.push({
              label: nameMatch?.[1] || resolveLanguageName(undefined, langMatch?.[1]),
              lang: (langMatch?.[1] || 'en').slice(0, 2).toLowerCase(),
              url: subUrl,
            });
          }
        }
      }
    }

    let durationSec = sumPlaylistDuration(text);
    if (durationSec === 0 && /#EXT-X-STREAM-INF/i.test(text)) {
      // A master playlist has no durations of its own; read one variant to get them.
      const idx = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
      const variantLine = lines.slice(idx + 1).find(l => l.trim() && !l.startsWith('#'));
      if (variantLine) {
        try {
          const vRes = await fetchWithTimeout(
            resolveAgainst(url, variantLine.trim()),
            { headers: vidoraHeaders({ Accept: 'application/vnd.apple.mpegurl, text/plain, */*' }) },
            6000,
            externalSignal
          );
          if (vRes.ok) {
            const vText = await vRes.text();
            if (vText.trimStart().startsWith('#EXTM3U')) durationSec = sumPlaylistDuration(vText);
          }
        } catch { /* leave the duration unknown */ }
      }
    }

    // A blocked CDN path answers with a ~64s "error code 7" dummy video instead of a failure.
    if (url.includes('/cdn/hls/') && durationSec > 0 && durationSec <= 90) {
      console.warn(`[VidoraExtractor] rejecting decoy stream (${Math.round(durationSec)}s)`);
      return { ...miss, durationSec };
    }

    return { valid: true, languages, subtitles, durationSec };
  } catch {
    return miss;
  }
}

/** Harmonia: the multi-language backend, and the reason this provider is worth extracting. */
async function fetchHarmonia(
  tmdbId: string,
  type: 'movie' | 'tv',
  season: number,
  episode: number,
  signal?: AbortSignal
): Promise<ServerResult | null> {
  try {
    const qs = new URLSearchParams({ tmdbId, type });
    if (type === 'tv') {
      qs.set('season', String(season));
      qs.set('episode', String(episode));
    }
    const res = await fetchWithTimeout(
      `${STREAM_API}/play4u?${qs.toString()}`,
      { headers: vidoraHeaders() },
      8000,
      signal
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string; languages?: string[] };
    if (!data?.url || !/^https?:\/\//i.test(data.url)) return null;

    const inspected = await inspectManifest(data.url, signal);
    // The API's own language list and the manifest's audio tracks each miss some, so merge both.
    const mergedLangs: string[] = [];
    for (const raw of [...(Array.isArray(data.languages) ? data.languages : []), ...inspected.languages]) {
      const name = resolveLanguageName(raw);
      if (name && !mergedLangs.some(l => l.toLowerCase() === name.toLowerCase())) mergedLangs.push(name);
    }

    return {
      server: 'Harmonia',
      priority: 0,
      urls: [data.url],
      languages: mergedLangs.length > 0 ? mergedLangs : ['English'],
      subtitles: inspected.subtitles,
      verified: inspected.valid,
      durationSec: inspected.durationSec,
    };
  } catch {
    return null;
  }
}

async function fetchArtemis(
  tmdbId: string,
  type: 'movie' | 'tv',
  season: number,
  episode: number,
  signal?: AbortSignal
): Promise<ServerResult | null> {
  try {
    const endpoint =
      type === 'tv'
        ? `${SHEGU_API}/resolve/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `${SHEGU_API}/resolve/movie/${encodeURIComponent(tmdbId)}`;
    const res = await fetchWithTimeout(endpoint, { headers: vidoraHeaders() }, 8000, signal);
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string };
    if (!data?.url || !/^https?:\/\//i.test(data.url)) return null;

    const inspected = await inspectManifest(data.url, signal);
    return {
      server: 'Artemis',
      priority: 2,
      urls: [data.url],
      languages: inspected.languages.length > 0 ? inspected.languages : ['English'],
      subtitles: inspected.subtitles,
      verified: inspected.valid,
      durationSec: inspected.durationSec,
    };
  } catch {
    return null;
  }
}

async function fetchSelene(
  tmdbId: string,
  type: 'movie' | 'tv',
  season: number,
  episode: number,
  signal?: AbortSignal
): Promise<ServerResult | null> {
  try {
    const qs = new URLSearchParams({ type, tmdb: tmdbId });
    if (type === 'tv') {
      qs.set('season', String(season));
      qs.set('episode', String(episode));
    }
    const res = await fetchWithTimeout(
      `${PAL_API}/bandit/streams?${qs.toString()}`,
      { headers: vidoraHeaders() },
      8000,
      signal
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      found?: boolean;
      servers?: Array<{
        streams?: Array<{
          url?: string;
          subtitles?: Array<{ url?: string; lang?: string; label?: string }>;
        }>;
      }>;
    };
    if (!data?.found || !Array.isArray(data.servers)) return null;

    const urls: string[] = [];
    const subtitles: SubtitleTrack[] = [];
    for (const srv of data.servers) {
      for (const st of srv.streams || []) {
        if (st?.url && /^https?:\/\//i.test(st.url) && !urls.includes(st.url)) urls.push(st.url);
        for (const sub of st?.subtitles || []) {
          if (sub?.url && /^https?:\/\//i.test(sub.url)) {
            subtitles.push({
              label: sub.label || sub.lang || 'Subtitles',
              lang: (sub.lang || 'en').slice(0, 2).toLowerCase(),
              url: sub.url,
            });
          }
        }
      }
    }
    if (urls.length === 0) return null;

    const inspected = await inspectManifest(urls[0], signal);
    return {
      server: 'Selene',
      priority: 3,
      urls,
      languages: inspected.languages.length > 0 ? inspected.languages : ['English'],
      subtitles: [...subtitles, ...inspected.subtitles],
      verified: inspected.valid,
      durationSec: inspected.durationSec,
    };
  } catch {
    return null;
  }
}

async function fetchSilvia(
  tmdbId: string,
  type: 'movie' | 'tv',
  season: number,
  episode: number,
  signal?: AbortSignal
): Promise<ServerResult | null> {
  try {
    const qs = new URLSearchParams({ tmdbId, type });
    if (type === 'tv') {
      qs.set('season', String(season));
      qs.set('episode', String(episode));
    }
    const res = await fetchWithTimeout(
      `${IT_API}/resolve?${qs.toString()}`,
      { headers: vidoraHeaders() },
      8000,
      signal
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { found?: boolean; sources?: Record<string, { url?: string }> };
    if (!data?.found || !data?.sources) return null;

    const urls: string[] = [];
    for (const src of Object.values(data.sources)) {
      if (src?.url && /^https?:\/\//i.test(src.url) && !urls.includes(src.url)) urls.push(src.url);
    }
    if (urls.length === 0) return null;

    const inspected = await inspectManifest(urls[0], signal);
    return {
      server: 'Silvia',
      priority: 4,
      urls,
      languages: inspected.languages.length > 0 ? inspected.languages : ['English'],
      subtitles: inspected.subtitles,
      verified: inspected.valid,
      durationSec: inspected.durationSec,
    };
  } catch {
    return null;
  }
}

/**
 * Extract Vidora's direct streams. All four backends are queried at once and merged, verified
 * manifests first and Harmonia's multi-language result ahead of the rest.
 */
export async function extractVidoraStream(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  signal?: AbortSignal;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, signal } = params;
  const idStr = String(tmdbId || '').trim();
  if (!idStr || !/^\d+$/.test(idStr)) {
    return { success: false, providerId: 'vidora', error: 'Vidora requires a numeric TMDB ID' };
  }

  try {
    const settled = await Promise.allSettled([
      fetchHarmonia(idStr, type, season, episode, signal),
      fetchArtemis(idStr, type, season, episode, signal),
      fetchSelene(idStr, type, season, episode, signal),
      fetchSilvia(idStr, type, season, episode, signal),
    ]);

    let results: ServerResult[] = [];
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value && item.value.urls.length > 0) {
        results.push(item.value);
      }
    }

    // Drop short placeholder/error clips, but only when a real full-length stream exists — on a
    // genuinely short title the short one may be all there is.
    if (results.some(r => r.durationSec >= 180)) {
      results = results.filter(r => !(r.durationSec > 0 && r.durationSec <= 90));
    }

    if (results.length === 0) {
      return { success: false, providerId: 'vidora', error: 'No direct streams found for Vidora' };
    }

    // Verified manifests first, then by server priority (Harmonia's multi-language result first).
    results.sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return a.priority - b.priority;
    });

    const streamUrls: string[] = [];
    const languages: Array<{ language: string; url: string; headers?: Record<string, string> }> = [];
    const seenLangs = new Set<string>();
    const subtitles: SubtitleTrack[] = [];
    const seenSubUrls = new Set<string>();

    for (const r of results) {
      for (const u of r.urls) if (!streamUrls.includes(u)) streamUrls.push(u);
      const primaryUrl = r.urls[0];
      for (const lang of r.languages) {
        const key = lang.toLowerCase();
        if (seenLangs.has(key)) continue;
        seenLangs.add(key);
        languages.push({
          language: lang,
          url: primaryUrl,
          headers: { Referer: VIDORA_REFERER, Origin: VIDORA_ORIGIN },
        });
      }
      for (const sub of r.subtitles) {
        if (sub.url && !seenSubUrls.has(sub.url)) {
          seenSubUrls.add(sub.url);
          subtitles.push(sub);
        }
      }
    }

    const defaultLang =
      languages.find(l => l.language.toLowerCase() === 'english')?.language ||
      languages[0]?.language ||
      'English';

    console.info(
      `[VidoraExtractor] ${streamUrls.length} stream(s) from ` +
      `[${results.map(r => `${r.server}${r.verified ? '' : '(unverified)'}`).join(', ')}] ` +
      `languages: ${languages.map(l => l.language).join(', ')}`
    );

    return {
      success: true,
      providerId: 'vidora',
      title: type === 'tv' ? `Episode ${episode}` : undefined,
      streamUrls,
      languages,
      selectedLanguage: defaultLang,
      subtitles,
    };
  } catch (err: any) {
    console.warn(`[VidoraExtractor] extraction error: ${err?.message || err}`);
    return {
      success: false,
      providerId: 'vidora',
      error: err?.message || 'Failed to extract stream from Vidora',
    };
  }
}
