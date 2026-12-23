/**
 * VidZee multi-language stream extractor (https://player.vidzee.wtf).
 *
 * Self-contained: only `fetch` (global, or injected through `fetchImpl`, e.g. Electron `net.fetch`)
 * and plain arithmetic. No Node `crypto`, no WebAssembly, no site script is executed.
 *
 * PROTOCOL (reverse engineered statically, 2026-12-23, from player.vidzee.wtf/assets/Ads-*.js,
 * streams-*.js and the wasm module embedded in streams-*.js):
 *
 *  1. Every API call goes to https://core.vidzee.wtf with  Referer/Origin: https://player.vidzee.wtf
 *       movie  .../streams/languages/movie/{tmdb}
 *       tv     .../streams/languages/tv/{tmdb}/{season}/{episode}        -> {"languages":["Hindi","English",..]}
 *       movie  .../streams/movie/{tmdb}?s={server}&e=1
 *       tv     .../streams/tv/{tmdb}/{season}/{episode}?s={server}&e=1   -> {"c":"<base64>"}  (or {"error":..})
 *       movie  .../subs/movie/{tmdb}   tv  .../subs/tv/{tmdb}/{s}/{e}    -> [{"label","file"(.vtt)}]
 *  2. `s` (server id) values used by the player: "peak", "dcloud", "tik" (TCloud, often 502),
 *     "v4:<Language>" (the player's "Acme" group: one id per entry of the languages list; this is the
 *     per-language multi-audio source), "v6:<Language>" (only for languages that have a v6 source).
 *  3. `c` is base64 of an RC4 ciphertext. The wasm in streams-*.js is plain RC4: KSA with a fixed
 *     32-byte key, the first 2048 keystream bytes discarded (RC4-drop[2048]), then the rest XORed over
 *     the whole payload (no IV, no header). The result is JSON {"language","url","headers":{..}}.
 *     (The wasm also checks window.location.hostname against an allow-list; it does not feed the key,
 *     so a native client does not need it.) WebCrypto has no RC4, so the 15 lines below must be ported
 *     by hand on Kotlin/Swift (java.lang "ARCFOUR" via javax.crypto.Cipher exists on Android, but you
 *     must discard 2048 bytes yourself).
 *  4. The decoded `url` is an HLS master/media playlist. Headers: the API's `headers` when non-empty
 *     (v4: {"Referer":"https://quske451vub.com/"}); otherwise the VidZee Referer/Origin above
 *     (peak/dcloud return 403 without it). Playlist URLs are signed and IP bound.
 *  5. Mirror quirks: "peak" (planetaryodyssey.xyz) serves a 72-byte WEBP placeholder for most segment
 *     requests, and its few real segments are TS wrapped in a PNG header (TS sync at byte 64): not
 *     playable, so it is rejected by the segment probe. "dcloud" (cdn2.ngcloud.app -> doomsday.mom)
 *     and "v4:*" (limtx454mso.com) deliver plain MPEG-TS.
 */

import { fetchSubtitlesForTitle, type ExtractedStreamData } from './streamExtraction';

const CORE_API = 'https://core.vidzee.wtf';
const PLAYER_ORIGIN = 'https://player.vidzee.wtf';
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Fixed RC4 key found in the site's wasm data segment. */
const RC4_KEY_HEX = 'e4f9b27d8c1a6ef5037db98ac54e21f0b9d6c3a781fe42ad65c0e9b73f148a2d';
const RC4_DROP = 2048;

const API_HEADERS: Record<string, string> = {
  Referer: `${PLAYER_ORIGIN}/`,
  Origin: PLAYER_ORIGIN,
  'User-Agent': CHROME_UA,
  Accept: 'application/json, text/plain, */*',
};
/** Headers a CDN host needs when the API payload has none. */
const VIDZEE_MEDIA_HEADERS: Record<string, string> = { Referer: `${PLAYER_ORIGIN}/`, Origin: PLAYER_ORIGIN };
const VIDORA_MEDIA_HEADERS: Record<string, string> = { Referer: 'https://vidora.ac/', Origin: 'https://vidora.ac' };

export interface VidzeeStreamLanguage {
  language: string;
  url: string;
  headers?: Record<string, string>;
  type?: string;
  /** VidZee server id the stream came from (peak, dcloud, tik, v4:<lang>, v6:<lang>). */
  server?: string;
  /** Seconds, from the media playlist, when validated. */
  duration?: number;
  /** Variant resolutions advertised by the master playlist, best first. */
  qualities?: string[];
}

export interface VidzeeExtractionResult {
  success: boolean;
  providerId: 'vidzee';
  error?: string;
  title?: string;
  streamUrls?: string[];
  languages?: VidzeeStreamLanguage[];
  selectedLanguage?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
}

export interface VidzeeParams {
  tmdbId: number | string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  /** Use this to inject Electron's `net.fetch` (same signature as fetch). */
  fetchImpl?: typeof fetch;
  /** Probe playlists and real segments before returning a stream (default true). */
  validate?: boolean;
  /** Per-request timeout in ms (default 15000). */
  timeoutMs?: number;
  log?: (msg: string) => void;
}

// ---------------------------------------------------------------- RC4 (RC4-drop2048)

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** RC4 with the first RC4_DROP keystream bytes discarded. Symmetric. */
function rc4Drop(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
  }
  let i = 0;
  j = 0;
  const next = (): number => {
    i = (i + 1) & 255;
    j = (j + S[i]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
    return S[(S[i] + S[j]) & 255];
  };
  for (let k = 0; k < RC4_DROP; k++) next();
  const out = new Uint8Array(data.length);
  for (let k = 0; k < data.length; k++) out[k] = data[k] ^ next();
  return out;
}

/** Decodes the `c` field of a /streams/... response into {language,url,headers}. Returns null if invalid. */
export function decryptVidzeePayload(c: string): { language?: string; url: string; headers: Record<string, string> } | null {
  try {
    const plain = rc4Drop(hexToBytes(RC4_KEY_HEX), base64ToBytes(c));
    const json = JSON.parse(new TextDecoder().decode(plain));
    if (!json || typeof json.url !== 'string' || !/^https?:\/\//i.test(json.url)) return null;
    return { language: json.language, url: json.url, headers: json.headers && typeof json.headers === 'object' ? json.headers : {} };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- API helpers

function pathFor(p: VidzeeParams): string {
  const id = encodeURIComponent(String(p.tmdbId));
  return p.type === 'movie' ? `movie/${id}` : `tv/${id}/${p.season ?? 1}/${p.episode ?? 1}`;
}

async function timedFetch(f: typeof fetch, url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await f(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** core.vidzee.wtf answers 502/503/504 in bursts (seen for ~1-2 minutes); retry those a few times. */
async function apiFetch(f: typeof fetch, url: string, ms: number): Promise<Response> {
  let last: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      last = await timedFetch(f, url, { headers: API_HEADERS }, ms);
      if (![502, 503, 504, 429].includes(last.status)) return last;
    } catch (e) {
      if (attempt === 3) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  return last as Response;
}

export async function getVidzeeLanguages(p: VidzeeParams): Promise<string[]> {
  const f = p.fetchImpl || fetch;
  try {
    const r = await apiFetch(f, `${CORE_API}/streams/languages/${pathFor(p)}`, p.timeoutMs ?? 15000);
    if (!r.ok) return [];
    const j: any = await r.json();
    return Array.isArray(j?.languages) ? j.languages.filter((x: any) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

export async function getVidzeeSubtitles(p: VidzeeParams): Promise<NonNullable<VidzeeExtractionResult['subtitles']>> {
  const f = p.fetchImpl || fetch;
  try {
    const r = await apiFetch(f, `${CORE_API}/subs/${pathFor(p)}`, p.timeoutMs ?? 15000);
    if (!r.ok) return [];
    const j: any = await r.json();
    if (!Array.isArray(j)) return [];
    const seen = new Map<string, number>();
    const out: NonNullable<VidzeeExtractionResult['subtitles']> = [];
    for (const s of j) {
      if (!s?.file || typeof s.file !== 'string') continue;
      const base = String(s.label || 'Subtitle');
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      out.push({ label: n > 1 ? `${base} ${n}` : base, lang: base.slice(0, 2).toLowerCase(), file: s.file, url: s.file });
    }
    return out;
  } catch {
    return [];
  }
}

/** Fetches + decodes one server. `error` is set when the server has no stream. */
export async function fetchVidzeeServer(
  p: VidzeeParams,
  server: string
): Promise<{ ok: true; language?: string; url: string; headers: Record<string, string> } | { ok: false; error: string }> {
  const f = p.fetchImpl || fetch;
  try {
    const r = await apiFetch(f, `${CORE_API}/streams/${pathFor(p)}?s=${encodeURIComponent(server)}&e=1`, p.timeoutMs ?? 15000);
    const text = await r.text();
    let j: any;
    try { j = JSON.parse(text); } catch { return { ok: false, error: `${server}: HTTP ${r.status} non-JSON` }; }
    if (!j || typeof j.c !== 'string') return { ok: false, error: `${server}: ${j?.error || `HTTP ${r.status}`}` };
    const d = decryptVidzeePayload(j.c);
    if (!d) return { ok: false, error: `${server}: payload decode failed` };
    return { ok: true, ...d };
  } catch (e: any) {
    return { ok: false, error: `${server}: ${e?.message || e}` };
  }
}

// ---------------------------------------------------------------- HLS validation

async function fetchText(f: typeof fetch, url: string, headers: Record<string, string>, ms: number) {
  const r = await timedFetch(f, url, { headers: { 'User-Agent': CHROME_UA, ...headers }, redirect: 'follow' }, ms);
  const buf = await r.text();
  return { status: r.status, finalUrl: r.url || url, text: buf };
}

/** Reads at most `n` bytes of a URL (stops the download early). */
async function peek(f: typeof fetch, url: string, headers: Record<string, string>, n: number, ms: number) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await f(url, { headers: { 'User-Agent': CHROME_UA, Range: `bytes=0-${n - 1}`, ...headers }, signal: ctl.signal });
    if (!r.ok) return { status: r.status, bytes: new Uint8Array(0) };
    // React Native and the TV bridge have no streaming body; the Range header keeps this small.
    if (!r.body) return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()).slice(0, n) };
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < n) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    try { await reader.cancel(); } catch { /* ignore */ }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return { status: r.status, bytes: out };
  } finally {
    clearTimeout(timer);
  }
}

/** True when the bytes look like a real MPEG-TS or fragmented-MP4 segment (not HTML/PNG/WEBP placeholder). */
function isRealSegment(b: Uint8Array): boolean {
  if (b.length <= 512) return false; // placeholders are ~72 bytes
  if (b[0] === 0x47 && (b.length < 189 || b[188] === 0x47)) return true; // MPEG-TS
  const tag = String.fromCharCode(b[4], b[5], b[6], b[7]);
  return ['ftyp', 'styp', 'moof', 'sidx'].includes(tag); // ISO BMFF
}

export interface HlsCheck { ok: boolean; reason?: string; duration?: number; qualities?: string[] }

/** Fetches the playlist, follows the best variant, sums #EXTINF and probes the first and a middle segment. */
export async function validateHls(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
  ms = 15000
): Promise<HlsCheck> {
  try {
    let pl = await fetchText(fetchImpl, url, headers, ms);
    if (pl.status !== 200 || !pl.text.startsWith('#EXTM3U')) return { ok: false, reason: `playlist HTTP ${pl.status} ${pl.text.slice(0, 40).replace(/\s+/g, ' ')}` };
    let qualities: string[] | undefined;
    if (pl.text.includes('#EXT-X-STREAM-INF')) {
      const lines = pl.text.split(/\r?\n/).map((l) => l.trim());
      const vs: Array<{ bw: number; res?: string; uri: string }> = [];
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
        const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
        const res = (lines[i].match(/RESOLUTION=(\d+x\d+)/) || [])[1];
        let k = i + 1;
        while (k < lines.length && (!lines[k] || lines[k].startsWith('#'))) k++;
        if (lines[k]) vs.push({ bw, res, uri: new URL(lines[k], pl.finalUrl).href });
      }
      if (!vs.length) return { ok: false, reason: 'master without variants' };
      vs.sort((a, b) => b.bw - a.bw);
      qualities = vs.map((v) => v.res || `${Math.round(v.bw / 1000)}k`);
      pl = await fetchText(fetchImpl, vs[0].uri, headers, ms);
      if (pl.status !== 200 || !pl.text.startsWith('#EXTM3U')) return { ok: false, reason: `variant HTTP ${pl.status}` };
    }
    const ls = pl.text.split(/\r?\n/).map((l) => l.trim());
    let duration = 0;
    const segs: string[] = [];
    for (const l of ls) {
      if (l.startsWith('#EXTINF:')) duration += parseFloat(l.slice(8));
      else if (l && !l.startsWith('#')) segs.push(new URL(l, pl.finalUrl).href);
    }
    if (!segs.length) return { ok: false, reason: 'no segments' };
    for (const idx of [0, Math.floor(segs.length / 2)]) {
      const s = await peek(fetchImpl, segs[idx], headers, 1024, ms);
      if (s.status >= 400 || !isRealSegment(s.bytes)) return { ok: false, reason: `segment ${idx}: HTTP ${s.status}, ${s.bytes.length} bytes, not media` };
    }
    return { ok: true, duration: Math.round(duration), qualities };
  } catch (e: any) {
    return { ok: false, reason: e?.message || String(e) };
  }
}

function headerCandidates(url: string, apiHeaders: Record<string, string>): Array<Record<string, string>> {
  const c: Array<Record<string, string>> = [];
  if (apiHeaders && Object.keys(apiHeaders).length) c.push(apiHeaders);
  if (/totallyacdn\./i.test(url)) c.push(VIDORA_MEDIA_HEADERS);
  c.push(VIDZEE_MEDIA_HEADERS, { Referer: `${PLAYER_ORIGIN}/` }, {});
  return c;
}

async function resolveServer(p: VidzeeParams, server: string, label: string, validate: boolean): Promise<VidzeeStreamLanguage | null> {
  const f = p.fetchImpl || fetch;
  const r = await fetchVidzeeServer(p, server);
  if (!r.ok) { p.log?.(`[Vidzee] ${r.error}`); return null; }
  if (!validate) return { language: label, url: r.url, headers: Object.keys(r.headers).length ? r.headers : VIDZEE_MEDIA_HEADERS, type: 'm3u8', server };
  for (const h of headerCandidates(r.url, r.headers)) {
    const v = await validateHls(r.url, h, f, p.timeoutMs ?? 15000);
    if (v.ok) return { language: label, url: r.url, headers: h, type: 'm3u8', server, duration: v.duration, qualities: v.qualities };
    p.log?.(`[Vidzee] ${server} ${JSON.stringify(h)}: ${v.reason}`);
  }
  return null;
}

// ---------------------------------------------------------------- main entry

/**
 * One entry in `languages` per language VidZee lists (v4:<lang> first, then v6:<lang>), each verified
 * to serve real segments. If the language list is empty or nothing validates, falls back to the
 * language-less mirrors (dcloud, tik, peak) as a single "English" entry.
 */
export async function extractVidzeeStream(p: VidzeeParams): Promise<VidzeeExtractionResult> {
  const validate = p.validate !== false;
  try {
    const [langList, subtitles] = await Promise.all([getVidzeeLanguages(p), getVidzeeSubtitles(p)]);
    p.log?.(`[Vidzee] languages: ${langList.join(', ') || '(none)'}`);

    const perLang = await Promise.all(
      langList.map(async (lang) => (await resolveServer(p, `v4:${lang}`, lang, validate)) || (await resolveServer(p, `v6:${lang}`, lang, validate)))
    );
    const languages: VidzeeStreamLanguage[] = perLang.filter((x): x is VidzeeStreamLanguage => !!x);

    if (!languages.length) {
      for (const server of ['dcloud', 'tik', 'peak']) {
        const s = await resolveServer(p, server, 'English', validate);
        if (s) { languages.push(s); break; }
      }
    }
    if (!languages.length) return { success: false, providerId: 'vidzee', error: 'No working VidZee stream found' };

    const selected = languages.find((l) => l.language.toLowerCase() === 'english')?.language || languages[0].language;
    return {
      success: true,
      providerId: 'vidzee',
      title: p.type === 'tv' ? `Episode ${p.episode ?? 1}` : undefined,
      streamUrls: languages.map((l) => l.url),
      languages,
      selectedLanguage: selected,
      subtitles,
    };
  } catch (e: any) {
    return { success: false, providerId: 'vidzee', error: e?.message || 'VidZee extraction failed' };
  }
}

// ---------------------------------------------------------------- phone entry

/** Same shape as the other direct extractors (VideoPlayer, downloadService). The selected language leads. */
export async function extractVidzeeForPlayer(p: {
  tmdbId: number | string; type: 'movie' | 'tv'; season?: number; episode?: number; imdbId?: string;
}): Promise<ExtractedStreamData> {
  if (!(Number(p.tmdbId) > 0)) return { success: false, providerId: 'vidzee', error: 'VidZee needs a TMDB id' };
  const [res, extra] = await Promise.all([
    extractVidzeeStream(p),
    fetchSubtitlesForTitle({ ...p, providerId: 'vidzee' }).catch(() => []),
  ]);
  if (!res.success || !res.languages?.length) return { success: false, providerId: 'vidzee', error: res.error };
  const languages = [...res.languages].sort((a, b) =>
    Number(b.language === res.selectedLanguage) - Number(a.language === res.selectedLanguage));
  return {
    success: true,
    providerId: 'vidzee',
    title: res.title,
    streamUrls: languages.map((l) => l.url),
    languages,
    selectedLanguage: res.selectedLanguage,
    subtitles: extra,
  };
}
