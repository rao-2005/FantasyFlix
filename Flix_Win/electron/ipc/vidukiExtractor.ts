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

let wasmExports: any = null;
let wasmFunctions: any = null;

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
  wasmFunctions = manifest.exports;

  const wasmUrl = manifest.url.startsWith('http') ? manifest.url : `${MAIN_ORIGIN}${manifest.url}`;
  const wasmRes = await net.fetch(wasmUrl, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
  });
  if (!wasmRes.ok) throw new Error(`Failed to load wasm: ${wasmRes.status}`);
  const wasmBuffer = await wasmRes.arrayBuffer();

  const { instance } = await WebAssembly.instantiate(wasmBuffer, {
    env: { abort: () => { throw new Error('wasm abort'); } },
  });
  wasmExports = instance.exports;
  log.info('[VidukiExtractor] WASM loaded successfully, exports:', Object.keys(wasmFunctions));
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

function writeBytes(exp: any, fns: any, bytes: Uint8Array): number {
  const ptr = exp[fns.alloc](bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    exp[fns.writeByte](ptr, i, bytes[i]);
  }
  return ptr;
}

function readBytes(exp: any, fns: any, ptr: number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = exp[fns.readByte](ptr, i);
  }
  return out;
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

    const altcha = await getAltcha(MULTILANG_API);

    const bootRes = await net.fetch(`${MULTILANG_API}/bootstrap`, {
      headers: {
        Accept: 'application/json',
        'X-Altcha': altcha,
        Referer: `${MAIN_ORIGIN}/`,
        Origin: MAIN_ORIGIN,
        'User-Agent': CHROME_UA,
      },
    });
    if (!bootRes.ok) throw new Error(`Bootstrap failed: ${bootRes.status}`);
    const bootData = (await bootRes.json()) as any;
    const nonce = bootData.n;
    if (!nonce) throw new Error('No nonce from bootstrap');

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
    const pepperData = (await pepperRes.json()) as any;

    if (fns.reset && exp[fns.reset]) exp[fns.reset]();
    const noncePtr = writeBytes(exp, fns, hexToBytes(nonce));
    const bucketArr = new Uint8Array(8);
    new DataView(bucketArr.buffer).setBigInt64(0, BigInt(pepperData.bucket), false);
    const bucketPtr = writeBytes(exp, fns, bucketArr);
    const ivPtr = writeBytes(exp, fns, hexToBytes(pepperData.iv));
    const ctBytes = hexToBytes(pepperData.ct);
    const ctPtr = writeBytes(exp, fns, ctBytes);
    const tagPtr = writeBytes(exp, fns, hexToBytes(pepperData.tag));

    const okPepper = exp[fns.decryptPepper](
      noncePtr, nonce.length / 2,
      bucketPtr, 8,
      ivPtr, 12,
      ctPtr, ctBytes.length,
      tagPtr, 16
    );
    if (okPepper <= 0) throw new Error('Failed to decrypt pepper key');

    let endpoint =
      type === 'tv'
        ? `/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `/movie/${encodeURIComponent(tmdbId)}`;

    let clientNonce = getRandomBytes(16);
    let requestId = getRandomBytes(16);

    log.info(`[VidukiExtractor] Fetching stream from ${MULTILANG_API}${endpoint}`);
    let streamRes = await net.fetch(`${MULTILANG_API}${endpoint}`, {
      headers: {
        Accept: 'application/json',
        'X-Nonce': nonce,
        'X-Client-Nonce': clientNonce,
        'X-Request-Id': requestId,
        Referer: `${MAIN_ORIGIN}/`,
        Origin: MAIN_ORIGIN,
        'User-Agent': CHROME_UA,
      },
    });

    // If TMDB ID fails with 404/500 and imdbId is available, retry with imdbId
    if (!streamRes.ok && imdbId) {
      const imdbEndpoint =
        type === 'tv'
          ? `/tv/${encodeURIComponent(imdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
          : `/movie/${encodeURIComponent(imdbId)}`;
      const retryClientNonce = getRandomBytes(16);
      const retryRequestId = getRandomBytes(16);
      log.info(`[VidukiExtractor] TMDB ID failed (${streamRes.status}), retrying with IMDB: ${imdbEndpoint}`);
      const retryRes = await net.fetch(`${MULTILANG_API}${imdbEndpoint}`, {
        headers: {
          Accept: 'application/json',
          'X-Nonce': nonce,
          'X-Client-Nonce': retryClientNonce,
          'X-Request-Id': retryRequestId,
          Referer: `${MAIN_ORIGIN}/`,
          Origin: MAIN_ORIGIN,
          'User-Agent': CHROME_UA,
        },
      });
      if (retryRes.ok) {
        streamRes = retryRes;
        clientNonce = retryClientNonce;
        requestId = retryRequestId;
      }
    }

    if (!streamRes.ok) throw new Error(`Stream API failed: ${streamRes.status}`);
    const envelope = (await streamRes.json()) as any;
    if (!envelope || envelope.v !== 1) throw new Error('Invalid envelope format');

    const cnBytes = hexToBytes(clientNonce);
    const snBytes = hexToBytes(envelope.sn);
    const tbArr = new Uint8Array(8);
    new DataView(tbArr.buffer).setBigInt64(0, BigInt(envelope.tb), false);
    const reqBytes = hexToBytes(requestId);
    const iv2Bytes = hexToBytes(envelope.iv2);
    const wkBytes = hexToBytes(envelope.wk);
    const tag2Bytes = hexToBytes(envelope.tag2);
    const iv1Bytes = hexToBytes(envelope.iv1);
    const ctBytesEnv = hexToBytes(envelope.ct);
    const tag1Bytes = hexToBytes(envelope.tag1);

    const cnPtr = writeBytes(exp, fns, cnBytes);
    const snPtr = writeBytes(exp, fns, snBytes);
    const tbPtr = writeBytes(exp, fns, tbArr);
    const reqPtr = writeBytes(exp, fns, reqBytes);
    const iv2Ptr = writeBytes(exp, fns, iv2Bytes);
    const wkPtr = writeBytes(exp, fns, wkBytes);
    const tag2Ptr = writeBytes(exp, fns, tag2Bytes);
    const iv1Ptr = writeBytes(exp, fns, iv1Bytes);
    const ctEnvPtr = writeBytes(exp, fns, ctBytesEnv);
    const tag1Ptr = writeBytes(exp, fns, tag1Bytes);

    const outPtr = exp[fns.alloc](ctBytesEnv.length);

    const decryptedLen = exp[fns.decryptEnvelope](
      cnPtr, cnBytes.length,
      snPtr, snBytes.length,
      tbPtr, 8,
      reqPtr, reqBytes.length,
      iv2Ptr, iv2Bytes.length,
      wkPtr, wkBytes.length,
      tag2Ptr, tag2Bytes.length,
      iv1Ptr, iv1Bytes.length,
      ctEnvPtr, ctBytesEnv.length,
      tag1Ptr, tag1Bytes.length,
      outPtr
    );

    if (decryptedLen <= 0) throw new Error('Envelope decryption failed');
    const decryptedBytes = readBytes(exp, fns, outPtr, decryptedLen);
    const jsonStr = new TextDecoder().decode(decryptedBytes);
    const result = JSON.parse(jsonStr);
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
    // Clear cached WASM on failure to prevent stale state on next attempt
    wasmExports = null;
    wasmFunctions = null;
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Failed to extract stream from Viduki',
    };
  }
}
