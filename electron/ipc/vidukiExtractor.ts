/**
 * Viduki Multi-Language Stream Extractor for Flix_Win Electron process
 *
 * IMPORTANT: Must use Electron's `net.fetch()` instead of Node.js built-in `fetch()`
 * because Node.js undici strips forbidden headers (Referer, Origin) silently,
 * causing the Viduki multilang API to return 403.
 */
import { net } from 'electron';
import nodeCrypto from 'crypto';
import log from './logger';

const MAIN_ORIGIN = 'https://viduki.net';
const MULTILANG_API = 'https://multilang-api.viduki.net';
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * The manifest and the wire format changed (seen 2026-12-13), and nothing here worked any more:
 * every attempt died on `Cannot read properties of undefined (reading 'startsWith')`.
 *
 *  - The manifest is now `{ u: <wasm url>, e: [<8 export names>] }`. It used to be
 *    `{ url, exports: { alloc, writeByte, ... } }`, so `manifest.url` was undefined and the
 *    named lookups (`fns.alloc` and friends) were undefined too. The export names are mangled
 *    per build, so they can only be addressed BY POSITION; the constants below name each slot.
 *  - `/pepper-key` and the stream endpoints no longer return a field-per-value JSON object
 *    (`{v:1, sn, tb, iv2, wk, tag2, iv1, ct, tag1}`). Both now return a JSON *string*: one
 *    opaque blob in a custom 64-character alphabet, which decodes to a 4-byte header followed
 *    by the ciphertext. Two wasm calls replace the old ten- and eleven-argument ones.
 *
 * Both shapes were read off the site's own player bundle statically. Nothing from it is executed
 * here, and the only code loaded from Viduki is its wasm module, instantiated with no imports
 * beyond `abort` (as before).
 */

/** Positions in the manifest's `e` array. The names are mangled per build; the order is not. */
const FN_ALLOC = 0;          // alloc(len) -> ptr
const FN_RESET = 1;          // reset(): clears the scratch arena, called before each use
const FN_WRITE_BYTE = 2;     // writeByte(ptr, i, byte)
const FN_READ_BYTE = 3;      // readByte(ptr, i) -> byte
const FN_VERIFY_PEPPER = 4;  // verifyPepper(hdr, 4, body, len, nonce, len) -> >0 ok
const FN_DECRYPT = 6;        // decrypt(hdr, 4, body, len, clientNonce, len, reqId, len, out) -> len
const FN_CLEAR = 7;          // clear(): drops the loaded pepper key

/** The alphabet the wire blobs are encoded in — not base64, and not base64url. */
const WIRE_ALPHABET =
  'KXpN7W3G9C' + 'ojEd825gus' + 'xeFMOJfYiV' + 'hcytIRmDnkTw4rS60HzA' + 'lQqZU1bLBa' + 'Pv-_';
const WIRE_INDEX: Map<string, number> = new Map(
  Array.from(WIRE_ALPHABET, (ch, i) => [ch, i] as [string, number])
);

/** Decodes one wire blob: 6 bits per character, no padding. */
function decodeWire(text: string): Uint8Array {
  const out = new Uint8Array(Math.floor((text.length * 6) / 8));
  let acc = 0, bits = 0, len = 0;
  for (const ch of text) {
    const v = WIRE_INDEX.get(ch);
    if (v === undefined) throw new Error('bad frame character in Viduki wire data');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[len++] = (acc >> bits) & 255;
    }
    acc &= (1 << bits) - 1;
  }
  return out.subarray(0, len);
}

let wasmExports: any = null;
let wasmFunctions: string[] | null = null;

async function getWasm() {
  if (typeof WebAssembly === 'undefined') {
    throw new Error('WebAssembly not supported in this runtime');
  }
  if (wasmExports && wasmFunctions) return { exports: wasmExports, fns: wasmFunctions };

  log.info('[VidukiExtractor] Loading WASM manifest...');
  const manifestRes = await net.fetch(`${MAIN_ORIGIN}/makima-manifest.json`, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
  });
  if (!manifestRes.ok) throw new Error(`Failed to load manifest: ${manifestRes.status}`);
  const manifest = (await manifestRes.json()) as any;

  // `{u, e}` is the current shape; `{url, exports}` was the old one. Accept either, so a
  // revert on their side does not break this again.
  const rawExports = manifest.e ?? manifest.exports;
  const rawUrl = manifest.u ?? manifest.url;
  if (!rawUrl || typeof rawUrl !== 'string') throw new Error('Manifest has no wasm url');
  if (!Array.isArray(rawExports) || rawExports.length < 8) {
    throw new Error(`Manifest exports unusable: ${JSON.stringify(rawExports)?.slice(0, 120)}`);
  }
  wasmFunctions = rawExports as string[];

  const wasmUrl = rawUrl.startsWith('http') ? rawUrl : `${MAIN_ORIGIN}${rawUrl}`;
  const wasmRes = await net.fetch(wasmUrl, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
  });
  if (!wasmRes.ok) throw new Error(`Failed to load wasm: ${wasmRes.status}`);
  const wasmBuffer = await wasmRes.arrayBuffer();

  const { instance } = await WebAssembly.instantiate(wasmBuffer, {
    env: { abort: () => { throw new Error('wasm abort'); } },
  });
  wasmExports = instance.exports;

  const missing = [FN_ALLOC, FN_RESET, FN_WRITE_BYTE, FN_READ_BYTE, FN_VERIFY_PEPPER, FN_DECRYPT]
    .filter(i => typeof wasmExports[wasmFunctions![i]] !== 'function');
  if (missing.length) {
    wasmExports = null; wasmFunctions = null;
    throw new Error(`WASM is missing expected exports at slots [${missing.join(', ')}]`);
  }

  log.info(`[VidukiExtractor] WASM loaded (${wasmFunctions.length} exports, url ${wasmUrl})`);
  return { exports: wasmExports, fns: wasmFunctions };
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function writeBytes(exp: any, fns: string[], bytes: Uint8Array): number {
  const ptr = exp[fns[FN_ALLOC]](bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    exp[fns[FN_WRITE_BYTE]](ptr, i, bytes[i]);
  }
  return ptr;
}

function readBytes(exp: any, fns: string[], ptr: number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = exp[fns[FN_READ_BYTE]](ptr, i);
  }
  return out;
}

/** Splits a decoded wire blob into its 4-byte header and its ciphertext. */
function splitWire(text: string): { header: Uint8Array; body: Uint8Array } {
  const bytes = decodeWire(text);
  if (bytes.length < 4) throw new Error('Viduki wire data too short');
  return { header: bytes.subarray(0, 4), body: bytes.subarray(4) };
}

async function solveAltcha(challengeObj: any): Promise<string | null> {
  const maxNumber = challengeObj.maxnumber || 1000000;
  const salt = new TextEncoder().encode(challengeObj.salt);
  const target = challengeObj.challenge;
  // Map WebCrypto algo names to Node.js hash names
  const algoMap: Record<string, string> = { 'SHA-256': 'sha256', 'SHA-384': 'sha384', 'SHA-512': 'sha512' };
  const nodeAlgo = algoMap[challengeObj.algorithm || 'SHA-256'] || 'sha256';

  for (let n = 0; n < maxNumber; n++) {
    const numStr = String(n);
    const buf = new Uint8Array(salt.length + numStr.length);
    buf.set(salt, 0);
    for (let i = 0; i < numStr.length; i++) {
      buf[salt.length + i] = numStr.charCodeAt(i);
    }
    const hashHex = nodeCrypto.createHash(nodeAlgo).update(buf).digest('hex');
    if (hashHex === target) {
      const payload = {
        algorithm: challengeObj.algorithm || 'SHA-256',
        challenge: target,
        number: n,
        salt: challengeObj.salt,
        signature: challengeObj.signature,
        took: 10,
      };
      const jsonStr = JSON.stringify(payload);
      return Buffer.from(jsonStr).toString('base64');
    }
    // Yield every 4096 iterations to avoid blocking the event loop
    if ((n & 4095) === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return null;
}

async function getAltcha(base: string): Promise<string> {
  const res = await net.fetch(`${base}/altcha-challenge`, {
    headers: {
      Accept: 'application/json',
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    },
  });
  if (!res.ok) throw new Error(`Altcha challenge error: ${res.status}`);
  const data = (await res.json()) as any;
  const solution = await solveAltcha(data);
  if (!solution) throw new Error('Could not solve Altcha challenge');
  return solution;
}

function getRandomBytes(len: number): string {
  return nodeCrypto.randomBytes(len).toString('hex');
}

/**
 * The bootstrap nonce and the pepper key, reused between extractions.
 *
 * Every extraction used to run the whole handshake again: two Altcha proof-of-work solves,
 * which are the slowest part of this provider by far. Their own player keeps the pepper for
 * four minutes, so this does the same. A 403 or a failed decrypt drops it (`clearSession`) and
 * the next call does the handshake again, which is exactly how their client recovers.
 */
const PEPPER_TTL_MS = 4 * 60 * 1000;
let session: { nonce: string; pepperAt: number } | null = null;
let sessionPromise: Promise<{ nonce: string; pepperAt: number }> | null = null;

function clearSession(exp: any, fns: string[]) {
  session = null;
  try {
    const clear = fns[FN_CLEAR] && exp[fns[FN_CLEAR]];
    if (typeof clear === 'function') clear();
  } catch { /* clearing is best effort */ }
}

async function openSession(exp: any, fns: string[]): Promise<{ nonce: string; pepperAt: number }> {
  const bootAltcha = await getAltcha(MULTILANG_API);
  const bootRes = await net.fetch(`${MULTILANG_API}/bootstrap`, {
    headers: {
      Accept: 'application/json',
      'X-Altcha': bootAltcha,
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    },
  });
  if (!bootRes.ok) throw new Error(`Bootstrap failed: ${bootRes.status}`);
  const bootData = (await bootRes.json()) as any;
  const nonce = bootData?.n;
  if (typeof nonce !== 'string' || !/^[0-9a-f]{32}$/i.test(nonce)) {
    throw new Error('Bad bootstrap nonce');
  }

  const pepperAltcha = await getAltcha(MULTILANG_API);
  const pepperRes = await net.fetch(`${MULTILANG_API}/pepper-key`, {
    headers: {
      Accept: 'application/json',
      'X-Nonce': nonce,
      'X-Altcha': pepperAltcha,
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    },
  });
  if (!pepperRes.ok) throw new Error(`Pepper-key failed: ${pepperRes.status}`);

  // One opaque string now, where this used to be {bucket, iv, ct, tag}.
  const wire = (await pepperRes.json()) as unknown;
  if (typeof wire !== 'string') throw new Error('Bad pepper envelope (expected a string)');

  const { header, body } = splitWire(wire);
  exp[fns[FN_RESET]]();
  const nonceBytes = hexToBytes(nonce);
  const headerPtr = writeBytes(exp, fns, header);
  const bodyPtr = writeBytes(exp, fns, body);
  const noncePtr = writeBytes(exp, fns, nonceBytes);
  const ok = exp[fns[FN_VERIFY_PEPPER]](
    headerPtr, header.length,
    bodyPtr, body.length,
    noncePtr, nonceBytes.length
  );
  if (!(ok > 0)) throw new Error('Failed to load pepper key');

  return { nonce, pepperAt: Date.now() };
}

/** The current session, opening one (once, however many racers ask) when it is missing or stale. */
async function getSession(exp: any, fns: string[]): Promise<{ nonce: string; pepperAt: number }> {
  if (session && Date.now() - session.pepperAt < PEPPER_TTL_MS) return session;
  if (sessionPromise) return await sessionPromise;
  sessionPromise = openSession(exp, fns);
  try {
    session = await sessionPromise;
    return session;
  } finally {
    sessionPromise = null;
  }
}

export interface VidukiStreamLanguage {
  language: string;
  url: string;
  headers?: Record<string, string>;
  type?: string;
}

export interface VidukiExtractionResult {
  success: boolean;
  providerId: 'viduki';
  error?: string;
  title?: string;
  streamUrls?: string[];
  languages?: VidukiStreamLanguage[];
  selectedLanguage?: string;
}

export async function extractVidukiStreamElectron(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<VidukiExtractionResult> {
  const { tmdbId, imdbId, type, season = 1, episode = 1 } = params;

  try {
    log.info(`[VidukiExtractor] Starting direct extraction for ${type} tmdbId=${tmdbId} imdbId=${imdbId || 'none'}`);
    const { exports: exp, fns } = await getWasm();

    let sess = await getSession(exp, fns);

    const endpointFor = (id: string | number) =>
      type === 'tv'
        ? `/tv/${encodeURIComponent(id)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `/movie/${encodeURIComponent(id)}`;

    /**
     * One stream request, with the per-request values its reply is bound to.
     *
     * The reply is a JSON string: a wire blob whose ciphertext only decrypts with the
     * X-Client-Nonce and X-Request-Id that asked for it, so they travel together.
     */
    const askFor = async (endpoint: string) => {
      const clientNonce = getRandomBytes(16);
      const requestId = getRandomBytes(16);
      log.info(`[VidukiExtractor] Fetching stream from ${MULTILANG_API}${endpoint}`);
      const res = await net.fetch(`${MULTILANG_API}${endpoint}`, {
        headers: {
          Accept: 'application/json',
          'X-Nonce': sess.nonce,
          'X-Client-Nonce': clientNonce,
          'X-Request-Id': requestId,
          Referer: `${MAIN_ORIGIN}/`,
          Origin: MAIN_ORIGIN,
          'User-Agent': CHROME_UA,
        },
      });
      return { res, clientNonce, requestId };
    };

    /** Decrypts one reply into its payload, or throws. */
    const decryptReply = (wire: string, clientNonce: string, requestId: string): any => {
      const { header, body } = splitWire(wire);
      const cnBytes = hexToBytes(clientNonce);
      const reqBytes = hexToBytes(requestId);

      exp[fns[FN_RESET]]();
      const headerPtr = writeBytes(exp, fns, header);
      const bodyPtr = writeBytes(exp, fns, body);
      const cnPtr = writeBytes(exp, fns, cnBytes);
      const reqPtr = writeBytes(exp, fns, reqBytes);
      const outPtr = exp[fns[FN_ALLOC]](body.length);

      const len = exp[fns[FN_DECRYPT]](
        headerPtr, header.length,
        bodyPtr, body.length,
        cnPtr, cnBytes.length,
        reqPtr, reqBytes.length,
        outPtr
      );
      if (!(len > 0)) throw new Error('Stream payload decryption failed');
      return JSON.parse(new TextDecoder().decode(readBytes(exp, fns, outPtr, len)));
    };

    let attempt = await askFor(endpointFor(tmdbId));

    // A 403 means the nonce or the pepper went stale (they expire on their side). Their own
    // player re-does the handshake once and retries; so does this.
    if (attempt.res.status === 403 || attempt.res.status === 401) {
      log.info(`[VidukiExtractor] ${attempt.res.status} — session stale, re-handshaking once`);
      clearSession(exp, fns);
      sess = await getSession(exp, fns);
      attempt = await askFor(endpointFor(tmdbId));
    }

    // The TMDB id is what they are addressed by; an IMDb id is worth one try only when that
    // failed and we have one. (Their TV endpoint 500s on `tt` ids, movies do answer.)
    if (!attempt.res.ok && imdbId) {
      log.info(`[VidukiExtractor] TMDB id failed (${attempt.res.status}), retrying with ${imdbId}`);
      const retry = await askFor(endpointFor(imdbId));
      if (retry.res.ok) attempt = retry;
    }

    if (!attempt.res.ok) throw new Error(`Stream API failed: ${attempt.res.status}`);

    const wire = (await attempt.res.json()) as unknown;
    if (typeof wire !== 'string') throw new Error('Invalid stream envelope (expected a string)');

    let result: any;
    try {
      result = decryptReply(wire, attempt.clientNonce, attempt.requestId);
    } catch (decErr: any) {
      // A decrypt failure is the other sign of a stale pepper; one clean retry, then give up.
      log.info(`[VidukiExtractor] decrypt failed (${decErr.message}) — re-handshaking once`);
      clearSession(exp, fns);
      sess = await getSession(exp, fns);
      const retry = await askFor(endpointFor(tmdbId));
      if (!retry.res.ok) throw new Error(`Stream API failed on retry: ${retry.res.status}`);
      const retryWire = (await retry.res.json()) as unknown;
      if (typeof retryWire !== 'string') throw new Error('Invalid stream envelope on retry');
      result = decryptReply(retryWire, retry.clientNonce, retry.requestId);
    }
    log.info(`[VidukiExtractor] Decrypted payload: ${result.totalLanguages ?? 0} languages, keys: [${Object.keys(result).join(', ')}]`);

    const streams: VidukiStreamLanguage[] = result.streams || [];
    if (!Array.isArray(streams) || streams.length === 0) {
      log.warn('[VidukiExtractor] Decrypted payload contained 0 streams');
      return {
        success: false,
        providerId: 'viduki',
        error: 'No multi-language streams returned by Viduki.',
      };
    }
    log.info(`[VidukiExtractor] Found ${streams.length} language streams: ${streams.map(s => s.language).join(', ')}`);

    const defaultLang =
      streams.find((s) => s.language?.toLowerCase() === 'english')?.language || streams[0].language;

    const activeStream = streams.find((s) => s.language === defaultLang) || streams[0];
    const streamUrls = [activeStream.url, ...streams.filter((s) => s.url !== activeStream.url).map((s) => s.url)];

    return {
      success: true,
      providerId: 'viduki',
      title: type === 'tv' ? `Episode ${episode}` : undefined,
      streamUrls,
      languages: streams,
      selectedLanguage: defaultLang,
    };
  } catch (err: any) {
    log.warn(`[VidukiExtractor] Direct extraction error: ${err.message}`);
    // Clear cached WASM on failure to prevent stale state on next attempt. The session has to go
    // with it: the pepper key lives inside that instance, so keeping it would point at nothing.
    wasmExports = null;
    wasmFunctions = null;
    session = null;
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Failed to extract stream from Viduki',
    };
  }
}
