/**
 * Viduki Multi-Language Stream Extractor
 * Uses WASM & Altcha envelope decryption to fetch direct streams for all languages in one shot.
 * Uses axios with preserved headers to avoid 403 Forbidden.
 */
import axios from 'axios';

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

  const manifestRes = await axios.get(`${MAIN_ORIGIN}/makima-manifest.json`, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
    timeout: 7000,
  });
  const manifest = manifestRes.data;
  wasmFunctions = manifest.exports;

  const wasmUrl = manifest.url.startsWith('http') ? manifest.url : `${MAIN_ORIGIN}${manifest.url}`;
  const wasmRes = await axios.get(wasmUrl, {
    headers: { 'User-Agent': CHROME_UA, Referer: `${MAIN_ORIGIN}/` },
    responseType: 'arraybuffer',
    timeout: 10000,
  });

  const { instance } = await WebAssembly.instantiate(wasmRes.data, {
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

/** Fast pure synchronous SHA-256 for solving Altcha in <50ms */
function sha256_sync(ascii: string): string {
  function rightRotate(value: number, amount: number) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let i: number, j: number;
  let result = '';
  const words: number[] = [];
  const asciiBitLength = ascii.length * 8;
  let hash: number[] = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
  const k: number[] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  for (i = 0; i < ascii.length; i++) {
    words[i >> 2] |= ascii.charCodeAt(i) << ((3 - i % 4) * 8);
  }
  words[asciiBitLength >> 5] |= 0x80 << (24 - asciiBitLength % 32);
  words[(((asciiBitLength + 64) >> 9) << 4) + 15] = asciiBitLength;

  for (i = 0; i < words.length; i += 16) {
    const w = words.slice(i, i + 16);
    const oldHash = hash.slice(0);
    for (j = 0; j < 64; j++) {
      const s0 = rightRotate(w[j - 15], 7) ^ rightRotate(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rightRotate(w[j - 2], 17) ^ rightRotate(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = j < 16 ? (w[j] || 0) : (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp1 = (hash[7] + (rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25)) + ch + k[j] + w[j]) | 0;
      const temp2 = ((rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22)) + maj) | 0;
      hash = [(temp1 + temp2) | 0, hash[0], hash[1], hash[2], (hash[3] + temp1) | 0, hash[4], hash[5], hash[6]];
    }
    for (j = 0; j < 8; j++) hash[j] = (hash[j] + oldHash[j]) | 0;
  }
  for (i = 0; i < 8; i++) {
    for (j = 3; j >= 0; j--) {
      const b = (hash[i] >> (8 * j)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

function solveAltcha(challengeObj: any): string | null {
  const maxNumber = challengeObj.maxnumber || 100000;
  const salt = challengeObj.salt || '';
  const target = challengeObj.challenge;

  for (let n = 0; n < maxNumber; n++) {
    const hashHex = sha256_sync(salt + n);
    if (hashHex === target) {
      const payload = {
        algorithm: 'SHA-256',
        challenge: target,
        number: n,
        salt: challengeObj.salt,
        signature: challengeObj.signature,
        took: 10,
      };
      const jsonStr = JSON.stringify(payload);
      return typeof btoa !== 'undefined'
        ? btoa(jsonStr)
        : (typeof Buffer !== 'undefined' ? Buffer.from(jsonStr).toString('base64') : '');
    }
  }
  return null;
}

async function getAltcha(base: string): Promise<string> {
  const res = await axios.get(`${base}/altcha-challenge`, {
    headers: {
      Accept: 'application/json',
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    },
    timeout: 5000,
  });
  const solution = solveAltcha(res.data);
  if (!solution) throw new Error('Could not solve Altcha challenge');
  return solution;
}

function getRandomBytes(len: number): string {
  const arr = new Uint8Array(len);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
  }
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
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<VidukiExtractionResult> {
  const { tmdbId, imdbId, type, season = 1, episode = 1 } = params;

  try {
    const { exports: exp, fns } = await getWasm();

    // 1. Altcha challenge for bootstrap
    const altcha = await getAltcha(MULTILANG_API);

    // 2. Bootstrap
    const bootRes = await axios.get(`${MULTILANG_API}/bootstrap`, {
      headers: {
        Accept: 'application/json',
        'X-Altcha': altcha,
        Referer: `${MAIN_ORIGIN}/`,
        Origin: MAIN_ORIGIN,
        'User-Agent': CHROME_UA,
      },
      timeout: 6000,
    });
    const nonce = bootRes.data?.n;
    if (!nonce) throw new Error('No nonce from bootstrap');

    // 3. Pepper key
    const pepperAltcha = await getAltcha(MULTILANG_API);
    const pepperRes = await axios.get(`${MULTILANG_API}/pepper-key`, {
      headers: {
        Accept: 'application/json',
        'X-Nonce': nonce,
        'X-Altcha': pepperAltcha,
        Referer: `${MAIN_ORIGIN}/`,
        Origin: MAIN_ORIGIN,
        'User-Agent': CHROME_UA,
      },
      timeout: 6000,
    });
    const pepperData = pepperRes.data;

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
    let endpoint =
      type === 'tv'
        ? `/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `/movie/${encodeURIComponent(tmdbId)}`;

    let clientNonce = getRandomBytes(16);
    let requestId = getRandomBytes(16);

    let streamRes: any;
    try {
      streamRes = await axios.get(`${MULTILANG_API}${endpoint}`, {
        headers: {
          Accept: 'application/json',
          'X-Nonce': nonce,
          'X-Client-Nonce': clientNonce,
          'X-Request-Id': requestId,
          Referer: `${MAIN_ORIGIN}/`,
          Origin: MAIN_ORIGIN,
          'User-Agent': CHROME_UA,
        },
        timeout: 8000,
      });
    } catch (fetchErr: any) {
      // If TMDB ID fails with 404/500 and imdbId is available, retry with imdbId (matches Flix_Win desktop)
      if (imdbId) {
        const imdbEndpoint =
          type === 'tv'
            ? `/tv/${encodeURIComponent(imdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
            : `/movie/${encodeURIComponent(imdbId)}`;
        clientNonce = getRandomBytes(16);
        requestId = getRandomBytes(16);
        streamRes = await axios.get(`${MULTILANG_API}${imdbEndpoint}`, {
          headers: {
            Accept: 'application/json',
            'X-Nonce': nonce,
            'X-Client-Nonce': clientNonce,
            'X-Request-Id': requestId,
            Referer: `${MAIN_ORIGIN}/`,
            Origin: MAIN_ORIGIN,
            'User-Agent': CHROME_UA,
          },
          timeout: 8000,
        });
      } else {
        throw fetchErr;
      }
    }

    const envelope = streamRes.data;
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
    wasmExports = null;
    wasmFunctions = null;
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Failed to extract stream from Viduki',
    };
  }
}
