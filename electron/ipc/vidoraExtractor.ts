/**
 * Vidora Multi-Language Stream Extractor for FantasyFlix Desktop
 *
 * Extracts direct HLS streams from Vidora's backend servers in parallel:
 *  - Harmonia (stream.hls.lol/play4u) — multi-language audio tracks (Hindi, Telugu, Tamil, English, etc.)
 *  - Aphrodite (cdn.hls.lol/content)  — primary signed HLS stream via athenaxo WASM PoW + X-Az-* HMAC
 *  - Artemis (shegu.hls.lol/resolve)  — multi-track / fallback HLS
 *  - Selene (pal.hls.lol/bandit)      — direct HLS + subtitles
 *  - Silvia (it.hls.lol/resolve)      — proxied HLS + subtitles
 */
import { net } from 'electron';
import nodeCrypto from 'crypto';
import log from './logger';

const VIDORA_ORIGIN = 'https://vidora.ac';
const VIDORA_REFERER = 'https://vidora.ac/';
const CDN_API = 'https://cdn.hls.lol';
const STREAM_API = 'https://stream.hls.lol';
const SHEGU_API = 'https://shegu.hls.lol';
const PAL_API = 'https://pal.hls.lol';
const IT_API = 'https://it.hls.lol';

const FALLBACK_WASM_URL = `${VIDORA_ORIGIN}/player/assets/rt9f2-DVYXAtYK.wasm`;
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Static HMAC key used by Vidora's chunk-b47a auth module to seal/sign /content/index
const APHRODITE_V2_KEY = Buffer.from(
  '20c6fd5ae414cb0c22c010749ed5ae50262b4d23608b119f7fbf2fe00295f71e',
  'hex'
);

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

export interface VidoraStreamLanguage {
  language: string;
  url: string;
  headers?: Record<string, string>;
  type?: string;
}

export interface VidoraSubtitleTrack {
  label?: string;
  lang?: string;
  url?: string;
}

export interface VidoraExtractionResult {
  success: boolean;
  providerId: 'vidora';
  error?: string;
  title?: string;
  streamUrls?: string[];
  languages?: VidoraStreamLanguage[];
  selectedLanguage?: string;
  subtitles?: VidoraSubtitleTrack[];
}

interface AthenaxoSession {
  sid: string;
  skey: Buffer;
  exp: number;
  clockOffset: number;
}

interface ServerResult {
  server: string;
  priority: number;
  urls: string[];
  languages: string[];
  subtitles: VidoraSubtitleTrack[];
  verified: boolean;
  durationSec: number;
}

let cachedWasmBytes: ArrayBuffer | null = null;
let cachedSession: AthenaxoSession | null = null;
let sessionPromise: Promise<AthenaxoSession | null> | null = null;

function vidoraHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    Accept: 'application/json, text/plain, */*',
    Origin: VIDORA_ORIGIN,
    Referer: VIDORA_REFERER,
    'User-Agent': CHROME_UA,
    ...(extra || {}),
  };
}

function withTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) ctl.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctl.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const { signal, cleanup } = withTimeoutSignal(timeoutMs, externalSignal);
  try {
    return await net.fetch(url, { ...init, signal });
  } finally {
    cleanup();
  }
}

/** Normalize raw audio track names / ISO codes like "Hindi (5.1)", "hin", "te" -> "Hindi" / "Telugu". */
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

/** Fetch an m3u8 manifest, inspect variant duration (rejecting decoy error videos), and extract audio/sub tracks. */
async function inspectManifest(
  url: string,
  externalSignal?: AbortSignal
): Promise<{ valid: boolean; languages: string[]; subtitles: VidoraSubtitleTrack[]; durationSec: number }> {
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: vidoraHeaders({ Accept: 'application/vnd.apple.mpegurl, text/plain, */*' }) },
      6500,
      externalSignal
    );
    if (!res.ok) return { valid: false, languages: [], subtitles: [], durationSec: 0 };
    const text = await res.text();
    if (!text.trimStart().startsWith('#EXTM3U')) {
      return { valid: false, languages: [], subtitles: [], durationSec: 0 };
    }

    const languages: string[] = [];
    const subtitles: VidoraSubtitleTrack[] = [];
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
      if (!line.startsWith('#EXT-X-MEDIA:')) continue;
      if (/TYPE=AUDIO/i.test(line)) {
        const nameMatch = line.match(/NAME="([^"]+)"/i);
        const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
        const resolved = resolveLanguageName(nameMatch?.[1], langMatch?.[1]);
        if (resolved && !languages.some((l) => l.toLowerCase() === resolved.toLowerCase())) {
          languages.push(resolved);
        }
      } else if (/TYPE=SUBTITLES/i.test(line)) {
        const nameMatch = line.match(/NAME="([^"]+)"/i);
        const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
        const uriMatch = line.match(/URI="([^"]+)"/i);
        if (uriMatch?.[1]) {
          try {
            const subUrl = new URL(uriMatch[1], url).href;
            if (/\.(vtt|srt)(\?|$)/i.test(subUrl)) {
              subtitles.push({
                label: nameMatch?.[1] || resolveLanguageName(undefined, langMatch?.[1]),
                lang: (langMatch?.[1] || 'en').slice(0, 2).toLowerCase(),
                url: subUrl,
              });
            }
          } catch {}
        }
      }
    }

    let durationSec = sumPlaylistDuration(text);
    if (durationSec === 0 && /#EXT-X-STREAM-INF/i.test(text)) {
      const idx = lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF'));
      const variantLine = lines.slice(idx + 1).find((l) => l.trim() && !l.startsWith('#'));
      if (variantLine) {
        try {
          const variantUrl = new URL(variantLine.trim(), url).href;
          const vRes = await fetchWithTimeout(
            variantUrl,
            { headers: vidoraHeaders({ Accept: 'application/vnd.apple.mpegurl, text/plain, */*' }) },
            6000,
            externalSignal
          );
          if (vRes.ok) {
            const vText = await vRes.text();
            if (vText.trimStart().startsWith('#EXTM3U')) {
              durationSec = sumPlaylistDuration(vText);
            }
          }
        } catch {}
      }
    }

    // Aphrodite's /cdn/hls/ returns a 64s "error code 7" dummy video when blocked
    if (url.includes('/cdn/hls/') && durationSec > 0 && durationSec <= 90) {
      log.warn(`[VidoraExtractor] Rejecting decoy stream (${Math.round(durationSec)}s): ${url.slice(0, 80)}`);
      return { valid: false, languages: [], subtitles: [], durationSec };
    }

    return { valid: true, languages, subtitles, durationSec };
  } catch {
    return { valid: false, languages: [], subtitles: [], durationSec: 0 };
  }
}

/** Discover the current athenaxo PoW WASM URL from vidora.ac assets (with static fallback). */
async function loadAthenaxoWasm(externalSignal?: AbortSignal): Promise<ArrayBuffer> {
  if (cachedWasmBytes) return cachedWasmBytes;

  let wasmUrl = FALLBACK_WASM_URL;
  try {
    const htmlRes = await fetchWithTimeout(
      `${VIDORA_ORIGIN}/movie/550`,
      { headers: { 'User-Agent': CHROME_UA, Referer: VIDORA_REFERER } },
      6000,
      externalSignal
    );
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const chunkMatch = html.match(/href="(\/player\/assets\/chunk-[^"]+\.js)"/i);
      if (chunkMatch?.[1]) {
        const chunkRes = await fetchWithTimeout(
          `${VIDORA_ORIGIN}${chunkMatch[1]}`,
          { headers: { 'User-Agent': CHROME_UA, Referer: VIDORA_REFERER } },
          6000,
          externalSignal
        );
        if (chunkRes.ok) {
          const chunkJs = await chunkRes.text();
          const workerMatch = chunkJs.match(/athenaxoWorker-[a-zA-Z0-9_-]+\.js/);
          if (workerMatch?.[0]) {
            const workerRes = await fetchWithTimeout(
              `${VIDORA_ORIGIN}/player/assets/${workerMatch[0]}`,
              { headers: { 'User-Agent': CHROME_UA, Referer: VIDORA_REFERER } },
              6000,
              externalSignal
            );
            if (workerRes.ok) {
              const workerJs = await workerRes.text();
              const wasmMatch = workerJs.match(/\/player\/assets\/[a-zA-Z0-9_-]+\.wasm/);
              if (wasmMatch?.[0]) {
                wasmUrl = `${VIDORA_ORIGIN}${wasmMatch[0]}`;
              }
            }
          }
        }
      }
    }
  } catch {
    // Fall back to known WASM asset path
  }

  const wasmRes = await fetchWithTimeout(
    wasmUrl,
    { headers: { 'User-Agent': CHROME_UA, Referer: VIDORA_REFERER } },
    8000,
    externalSignal
  );
  if (!wasmRes.ok) {
    throw new Error(`Failed to fetch athenaxo WASM (${wasmRes.status})`);
  }
  cachedWasmBytes = await wasmRes.arrayBuffer();
  return cachedWasmBytes;
}

async function solveAthenaxoPow(
  seedHex: string,
  diff: number,
  mode: number,
  externalSignal?: AbortSignal
): Promise<{ nonce: string; ms: number }> {
  const wasmBytes = await loadAthenaxoWasm(externalSignal);
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    env: { h0: () => Date.now() },
  });
  const ex = instance.exports as {
    memory: WebAssembly.Memory;
    a0: (diff: number, mode: number) => void;
    a1: (sliceMs: number) => number;
    a2: () => number;
  };

  const ptr = ex.a2();
  new Uint8Array(ex.memory.buffer).set(Buffer.from(seedHex, 'hex'), ptr);
  const t0 = Date.now();
  ex.a0(diff, mode);

  while (ex.a1(60) === 0) {
    if (externalSignal?.aborted) throw new Error('aborted');
    if (Date.now() - t0 > 8000) throw new Error('athenaxo PoW timeout');
    await new Promise((r) => setTimeout(r, 0));
  }

  const nonce = String(new DataView(ex.memory.buffer).getBigUint64(ptr, true));
  return { nonce, ms: Date.now() - t0 };
}

async function createAthenaxoSession(externalSignal?: AbortSignal): Promise<AthenaxoSession | null> {
  try {
    const chRes = await fetchWithTimeout(
      `${CDN_API}/content/athenaxo/challenge`,
      {
        method: 'POST',
        headers: vidoraHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ c: 'a' }),
      },
      6000,
      externalSignal
    );
    if (!chRes.ok) return null;
    const ch = (await chRes.json()) as {
      seed: string;
      diff: number;
      mode: number;
      exp: number;
      tok: string;
    };
    if (!ch?.seed || !ch?.tok) return null;

    const { nonce, ms } = await solveAthenaxoPow(ch.seed, ch.diff, ch.mode, externalSignal);

    const ts = Math.floor(Date.now() / 1000);
    const n = nodeCrypto.randomBytes(8).toString('hex');
    const s = nodeCrypto.createHmac('sha256', APHRODITE_V2_KEY).update(`v2:a:${ts}:${n}`).digest('hex');
    const t = JSON.stringify({
      seed: ch.seed,
      diff: ch.diff,
      mode: ch.mode,
      exp: ch.exp,
      tok: ch.tok,
      nonce,
      ms,
    });

    const idxRes = await fetchWithTimeout(
      `${CDN_API}/content/index`,
      {
        method: 'POST',
        headers: vidoraHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ c: 'a', ts, n, s, t, e: '' }),
      },
      7000,
      externalSignal
    );
    if (!idxRes.ok) return null;
    const idxData = (await idxRes.json()) as { d?: string };
    if (!idxData?.d) return null;

    const sealKey = nodeCrypto
      .createHmac('sha256', APHRODITE_V2_KEY)
      .update(`aphrodite-seal-v2|${ts}|${n}`)
      .digest();
    const raw = Buffer.from(idxData.d, 'hex');
    if (raw.length < 28) return null;

    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(raw.length - 16);
    const ct = raw.subarray(12, raw.length - 16);
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', sealKey, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as { sid: string; skey: string; exp: number; now?: number };
    if (!parsed?.sid || !parsed?.skey) return null;

    const localNow = Math.floor(Date.now() / 1000);
    return {
      sid: parsed.sid,
      skey: Buffer.from(parsed.skey, 'hex'),
      exp: parsed.exp,
      clockOffset: typeof parsed.now === 'number' ? parsed.now - localNow : 0,
    };
  } catch (err: any) {
    log.warn('[VidoraExtractor] Athenaxo session error:', err?.message || err);
    return null;
  }
}

async function getAthenaxoSession(externalSignal?: AbortSignal): Promise<AthenaxoSession | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedSession && cachedSession.exp - 60 > now + cachedSession.clockOffset) {
    return cachedSession;
  }
  if (!sessionPromise) {
    sessionPromise = createAthenaxoSession(externalSignal).finally(() => {
      sessionPromise = null;
    });
  }
  const sess = await sessionPromise;
  if (sess) cachedSession = sess;
  return sess;
}

function signAphroditeHeaders(sess: AthenaxoSession, apiPath: string): Record<string, string> {
  const ts = Math.floor(Date.now() / 1000) + sess.clockOffset;
  const nonce = nodeCrypto.randomBytes(8).toString('hex');
  const tag = nodeCrypto
    .createHmac('sha256', sess.skey)
    .update(`${sess.sid}:${apiPath}:${ts}:${nonce}`)
    .digest('hex');
  return {
    'X-Az-Id': sess.sid,
    'X-Az-Ts': String(ts),
    'X-Az-Nonce': nonce,
    'X-Az-Tag': tag,
  };
}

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
    const mergedLangs: string[] = [];
    for (const raw of [...(Array.isArray(data.languages) ? data.languages : []), ...inspected.languages]) {
      const name = resolveLanguageName(raw);
      if (name && !mergedLangs.some((l) => l.toLowerCase() === name.toLowerCase())) {
        mergedLangs.push(name);
      }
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

async function fetchAphrodite(
  tmdbId: string,
  type: 'movie' | 'tv',
  season: number,
  episode: number,
  signal?: AbortSignal
): Promise<ServerResult | null> {
  const apiPath =
    type === 'tv'
      ? `/content/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
      : `/content/movie/${encodeURIComponent(tmdbId)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sess = await getAthenaxoSession(signal);
      if (!sess) return null;
      const res = await fetchWithTimeout(
        `${CDN_API}${apiPath}`,
        { headers: vidoraHeaders(signAphroditeHeaders(sess, apiPath)) },
        8000,
        signal
      );
      if (res.status === 401 || res.status === 403) {
        cachedSession = null;
        continue;
      }
      if (!res.ok) return null;
      const data = (await res.json()) as { found?: boolean; url?: string; renew?: boolean };
      if (data?.renew) {
        cachedSession = null;
        continue;
      }
      if (!data?.found || !data?.url || !/^https?:\/\//i.test(data.url)) return null;

      const inspected = await inspectManifest(data.url, signal);
      if (!inspected.valid && inspected.durationSec > 0 && inspected.durationSec <= 90) {
        return null;
      }
      return {
        server: 'Aphrodite',
        priority: 1,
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
  return null;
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
    const subtitles: VidoraSubtitleTrack[] = [];
    for (const srv of data.servers) {
      for (const st of srv.streams || []) {
        if (st?.url && /^https?:\/\//i.test(st.url) && !urls.includes(st.url)) {
          urls.push(st.url);
        }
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
    const data = (await res.json()) as {
      found?: boolean;
      sources?: Record<string, { url?: string }>;
    };
    if (!data?.found || !data?.sources) return null;

    const urls: string[] = [];
    for (const src of Object.values(data.sources)) {
      if (src?.url && /^https?:\/\//i.test(src.url) && !urls.includes(src.url)) {
        urls.push(src.url);
      }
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

export async function extractVidoraStreamElectron(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  signal?: AbortSignal;
}): Promise<VidoraExtractionResult> {
  const { tmdbId, type, season = 1, episode = 1, signal } = params;
  const idStr = String(tmdbId || '').trim();
  if (!idStr || !/^\d+$/.test(idStr)) {
    return {
      success: false,
      providerId: 'vidora',
      error: 'Vidora requires a numeric TMDB ID',
    };
  }

  try {
    log.info(`[VidoraExtractor] Starting parallel extraction for ${type} tmdbId=${idStr} s=${season} e=${episode}`);

    const settled = await Promise.allSettled([
      fetchHarmonia(idStr, type, season, episode, signal),
      fetchAphrodite(idStr, type, season, episode, signal),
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

    // Drop short (<=90s) placeholder/error streams whenever a full-length (>=180s) stream exists
    if (results.some((r) => r.durationSec >= 180)) {
      results = results.filter((r) => !(r.durationSec > 0 && r.durationSec <= 90));
    }

    if (results.length === 0) {
      return {
        success: false,
        providerId: 'vidora',
        error: 'No direct streams found for Vidora',
      };
    }

    // Verified manifests first, then by server priority (Harmonia multi-lang first)
    results.sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return a.priority - b.priority;
    });

    const streamUrls: string[] = [];
    const languages: VidoraStreamLanguage[] = [];
    const seenLangs = new Set<string>();
    const subtitles: VidoraSubtitleTrack[] = [];
    const seenSubUrls = new Set<string>();

    for (const r of results) {
      for (const u of r.urls) {
        if (!streamUrls.includes(u)) streamUrls.push(u);
      }
      const primaryUrl = r.urls[0];
      for (const lang of r.languages) {
        const key = lang.toLowerCase();
        if (!seenLangs.has(key)) {
          seenLangs.add(key);
          languages.push({
            language: lang,
            url: primaryUrl,
            headers: { Referer: VIDORA_REFERER, Origin: VIDORA_ORIGIN },
            type: 'hls',
          });
        }
      }
      for (const sub of r.subtitles) {
        if (sub.url && !seenSubUrls.has(sub.url)) {
          seenSubUrls.add(sub.url);
          subtitles.push(sub);
        }
      }
    }

    const defaultLang =
      languages.find((l) => l.language.toLowerCase() === 'english')?.language ||
      languages[0]?.language ||
      'English';

    log.info(
      `[VidoraExtractor] Extracted ${streamUrls.length} stream(s) from [${results
        .map((r) => `${r.server}${r.verified ? '' : '(unverified)'}`)
        .join(', ')}] with languages: ${languages.map((l) => l.language).join(', ')}`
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
    log.warn(`[VidoraExtractor] Extraction error: ${err?.message || err}`);
    return {
      success: false,
      providerId: 'vidora',
      error: err?.message || 'Failed to extract stream from Vidora',
    };
  }
}
