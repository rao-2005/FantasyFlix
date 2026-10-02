/**
 * Viduki Multi-Language Stream Extractor
 * Uses WASM & Altcha envelope decryption to fetch direct streams for all languages in one shot.
 */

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

  const manifestRes = await fetch(`${MAIN_ORIGIN}/makima-manifest.json`, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
  });
  if (!manifestRes.ok) throw new Error(`Failed to load manifest: ${manifestRes.status}`);
  const manifest = await manifestRes.json();
  wasmFunctions = manifest.exports;

  const wasmUrl = manifest.url.startsWith('http') ? manifest.url : `${MAIN_ORIGIN}${manifest.url}`;
  const wasmRes = await fetch(wasmUrl, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
  });
  if (!wasmRes.ok) throw new Error(`Failed to load wasm: ${wasmRes.status}`);
  const wasmBuffer = await wasmRes.arrayBuffer();

  const { instance } = await WebAssembly.instantiate(wasmBuffer, {
    env: { abort: () => { throw new Error('wasm abort'); } },
  });
  wasmExports = instance.exports;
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
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle not available');
  const maxNumber = challengeObj.maxnumber || 1000000;
  const salt = new TextEncoder().encode(challengeObj.salt);
  const target = challengeObj.challenge;
  const algo = challengeObj.algorithm || 'SHA-256';

  for (let n = 0; n < maxNumber; n++) {
    const numStr = String(n);
    const buf = new Uint8Array(salt.length + numStr.length);
    buf.set(salt, 0);
    for (let i = 0; i < numStr.length; i++) {
      buf[salt.length + i] = numStr.charCodeAt(i);
    }
    const hash = await subtle.digest(algo, buf);
    const hashHex = bytesToHex(new Uint8Array(hash));
    if (hashHex === target) {
      const payload = {
        algorithm: algo,
        challenge: target,
        number: n,
        salt: challengeObj.salt,
        signature: challengeObj.signature,
        took: 10,
      };
      const jsonStr = JSON.stringify(payload);
      return typeof btoa !== 'undefined' ? btoa(jsonStr) : Buffer.from(jsonStr).toString('base64');
    }
    if ((n & 4095) === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return null;
}

async function getAltcha(base: string): Promise<string> {
  const res = await fetch(`${base}/altcha-challenge`, {
    headers: {
      Accept: 'application/json',
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    },
  });
  if (!res.ok) throw new Error(`Altcha challenge error: ${res.status}`);
  const data = await res.json();
  const solution = await solveAltcha(data);
  if (!solution) throw new Error('Could not solve Altcha challenge');
  return solution;
}

function getRandomBytes(len: number): string {
  const arr = new Uint8Array(len);
  globalThis.crypto.getRandomValues(arr);
  return bytesToHex(arr);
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

export async function extractVidukiStreamDirect(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<VidukiExtractionResult> {
  const { tmdbId, type, season = 1, episode = 1 } = params;

  try {
    const { exports: exp, fns } = await getWasm();

    // 1. Altcha challenge for bootstrap
    const altcha = await getAltcha(MULTILANG_API);

    // 2. Bootstrap
    const bootRes = await fetch(`${MULTILANG_API}/bootstrap`, {
      headers: {
        Accept: 'application/json',
        'X-Altcha': altcha,
        Referer: `${MAIN_ORIGIN}/`,
        Origin: MAIN_ORIGIN,
        'User-Agent': CHROME_UA,
      },
    });
    if (!bootRes.ok) throw new Error(`Bootstrap failed: ${bootRes.status}`);
    const bootData = await bootRes.json();
    const nonce = bootData.n;
    if (!nonce) throw new Error('No nonce from bootstrap');

    // 3. Pepper key
    const pepperAltcha = await getAltcha(MULTILANG_API);
    const pepperRes = await fetch(`${MULTILANG_API}/pepper-key`, {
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
    const pepperData = await pepperRes.json();

    // Decrypt pepper key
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

    // 4. Fetch movie/tv stream endpoint
    const endpoint =
      type === 'tv'
        ? `/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `/movie/${encodeURIComponent(tmdbId)}`;

    const clientNonce = getRandomBytes(16);
    const requestId = getRandomBytes(16);

    const streamRes = await fetch(`${MULTILANG_API}${endpoint}`, {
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
    if (!streamRes.ok) throw new Error(`Stream API failed: ${streamRes.status}`);
    const envelope = await streamRes.json();
    if (!envelope || envelope.v !== 1) throw new Error('Invalid envelope format');

    // 5. Decrypt envelope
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

    const streams: VidukiStreamLanguage[] = result.streams || [];
    if (!Array.isArray(streams) || streams.length === 0) {
      return {
        success: false,
        providerId: 'viduki',
        error: 'No multi-language streams returned by Viduki.',
      };
    }

    const defaultLang =
      streams.find((s) => s.language?.toLowerCase() === 'english')?.language || streams[0].language;

    // Filter or order streams: active language stream first, followed by others as mirrors/fallbacks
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
    console.warn('[VidukiExtractor] Direct extraction error:', err.message);
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Failed to extract stream from Viduki',
    };
  }
}
