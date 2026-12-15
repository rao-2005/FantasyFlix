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
  // First attempt: full WASM path (works on desktop/Node environments where WebAssembly exists)
  if (typeof WebAssembly !== 'undefined') {
    try {
      return await extractVidukiViaWasm(params);
    } catch (err: any) {
      console.warn('[VidukiExtractor] Direct WASM path failed:', err.message);
      wasmExports = null;
      wasmFunctions = null;
    }
  }

  // On Hermes (React Native mobile runtime), WebAssembly is not available in the native JS thread.
  // Indicate that the hidden WebView WASM bridge should run.
  return {
    success: false,
    providerId: 'viduki',
    error: 'WASM_BRIDGE_REQUIRED',
  };
}

/**
 * Generates self-contained HTML that executes Viduki WASM envelope decryption
 * inside a hidden WebView (which supports WebAssembly natively on both iOS and Android).
 */
export function getVidukiWasmExtractorHtml(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const { tmdbId, imdbId = '', type, season = 1, episode = 1 } = params;
  const tmdbEndpoint =
    type === 'tv'
      ? `/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
      : `/movie/${encodeURIComponent(tmdbId)}`;
  const imdbEndpoint = imdbId
    ? type === 'tv'
      ? `/tv/${encodeURIComponent(imdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
      : `/movie/${encodeURIComponent(imdbId)}`
    : '';

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
<script>
${getVidukiWasmExtractorScript(params)}
</script>
</body>
</html>`;
}

/**
 * The bridge as a bare script, for injecting into a real https://viduki.net page.
 *
 * Inline HTML with `baseUrl` only pretends to be on viduki.net: its requests go out with no real
 * origin, and the site refused them ("Failed to fetch"), so the bridge never got past its first
 * request. Run inside a page actually loaded from viduki.net, the fetches are same-site, exactly
 * as the site's own player makes them.
 */
// viduki.net 301s to www.viduki.net, so load the www page directly (its origin is what the
// multilang API's CORS check echoes back).
export const VIDUKI_BRIDGE_PAGE = 'https://www.viduki.net/makima-manifest.json';

export function getVidukiWasmExtractorScript(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const { tmdbId, imdbId = '', type, season = 1, episode = 1 } = params;
  const tmdbEndpoint =
    type === 'tv'
      ? `/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
      : `/movie/${encodeURIComponent(tmdbId)}`;
  const imdbEndpoint = imdbId
    ? type === 'tv'
      ? `/tv/${encodeURIComponent(imdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
      : `/movie/${encodeURIComponent(imdbId)}`
    : '';

  return `
(async function() {
  if (window.__vidukiBridgeRan) return;
  window.__vidukiBridgeRan = true;
  // Fetch from the origin this page really is on, so every request is same-origin (www or not).
  var __h = location.hostname;
  var __pageOrigin = (__h === 'viduki.net' || __h.slice(-11) === '.viduki.net') ? location.origin : 'https://www.viduki.net';
  var MAIN_ORIGIN = __pageOrigin;
  var MULTILANG_API = 'https://multilang-api.viduki.net';

  function postMsg(data) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(data));
    }
  }

  function hexToBytes(hex) {
    var bytes = new Uint8Array(hex.length / 2);
    for (var i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }

  function bytesToHex(bytes) {
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  // Manifest is now { u, e: [8 mangled export names] }; names change per build, order does not.
  var FN_ALLOC = 0, FN_RESET = 1, FN_WRITE_BYTE = 2, FN_READ_BYTE = 3, FN_VERIFY_PEPPER = 4, FN_DECRYPT = 6;

  // Wire blobs are JSON strings in a custom 64-char alphabet: 4-byte header + ciphertext.
  var WIRE_ALPHABET = 'KXpN7W3G9C' + 'ojEd825gus' + 'xeFMOJfYiV' + 'hcytIRmDnkTw4rS60HzA' + 'lQqZU1bLBa' + 'Pv-_';
  function decodeWire(text) {
    var out = new Uint8Array(Math.floor((text.length * 6) / 8));
    var acc = 0, bits = 0, len = 0;
    for (var i = 0; i < text.length; i++) {
      var v = WIRE_ALPHABET.indexOf(text.charAt(i));
      if (v < 0) throw new Error('bad frame character in Viduki wire data');
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; out[len++] = (acc >> bits) & 255; }
      acc &= (1 << bits) - 1;
    }
    return out.subarray(0, len);
  }
  function splitWire(text) {
    var bytes = decodeWire(text);
    if (bytes.length < 4) throw new Error('Viduki wire data too short');
    return { header: bytes.subarray(0, 4), body: bytes.subarray(4) };
  }

  function writeBytes(exp, fns, bytes) {
    var ptr = exp[fns[FN_ALLOC]](bytes.length);
    for (var i = 0; i < bytes.length; i++) {
      exp[fns[FN_WRITE_BYTE]](ptr, i, bytes[i]);
    }
    return ptr;
  }

  function readBytes(exp, fns, ptr, len) {
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      out[i] = exp[fns[FN_READ_BYTE]](ptr, i);
    }
    return out;
  }

  function sha256_sync(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    var i, j;
    var result = '';
    var words = [];
    var asciiBitLength = ascii.length * 8;
    var hash = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
    var k = [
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
      var w = words.slice(i, i + 16);
      var oldHash = hash.slice(0);
      for (j = 0; j < 64; j++) {
        var s0 = rightRotate(w[j - 15], 7) ^ rightRotate(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rightRotate(w[j - 2], 17) ^ rightRotate(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = j < 16 ? (w[j] || 0) : (w[j - 16] + s0 + w[j - 7] + s1) | 0;
        var ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
        var maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
        var temp1 = (hash[7] + (rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25)) + ch + k[j] + w[j]) | 0;
        var temp2 = ((rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22)) + maj) | 0;
        hash = [(temp1 + temp2) | 0, hash[0], hash[1], hash[2], (hash[3] + temp1) | 0, hash[4], hash[5], hash[6]];
      }
      for (j = 0; j < 8; j++) hash[j] = (hash[j] + oldHash[j]) | 0;
    }
    for (i = 0; i < 8; i++) {
      for (j = 3; j >= 0; j--) {
        var b = (hash[i] >> (8 * j)) & 255;
        result += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  function solveAltcha(challengeObj) {
    var maxNumber = challengeObj.maxnumber || 100000;
    var salt = challengeObj.salt || '';
    var target = challengeObj.challenge;
    for (var n = 0; n < maxNumber; n++) {
      if (sha256_sync(salt + n) === target) {
        return btoa(JSON.stringify({
          algorithm: 'SHA-256',
          challenge: target,
          number: n,
          salt: challengeObj.salt,
          signature: challengeObj.signature,
          took: 10
        }));
      }
    }
    return null;
  }

  // The same proof-of-work, hashed natively. The pure-JS loop above runs up to 100,000 SHA-256s
  // twice per extraction; on a phone WebView that alone could outlast the bridge's timeout, which
  // dropped Viduki to the sniffer (one stream, no language list). WebCrypto does the same work in
  // native code, in batches so the event loop is not flooded with 100k pending promises.
  async function solveAltchaFast(challengeObj) {
    if (!(window.crypto && window.crypto.subtle && window.TextEncoder)) return solveAltcha(challengeObj);
    var maxNumber = challengeObj.maxnumber || 100000;
    var salt = challengeObj.salt || '';
    var target = challengeObj.challenge;
    var enc = new TextEncoder();
    var BATCH = 2000;
    for (var start = 0; start < maxNumber; start += BATCH) {
      var end = Math.min(maxNumber, start + BATCH);
      var jobs = [];
      for (var n = start; n < end; n++) jobs.push(crypto.subtle.digest('SHA-256', enc.encode(salt + n)));
      var digests = await Promise.all(jobs);
      for (var i = 0; i < digests.length; i++) {
        if (bytesToHex(new Uint8Array(digests[i])) === target) {
          return btoa(JSON.stringify({
            algorithm: 'SHA-256', challenge: target, number: start + i,
            salt: challengeObj.salt, signature: challengeObj.signature, took: 10
          }));
        }
      }
    }
    return null;
  }

  var __t0 = Date.now();
  function step(name) { postMsg({ type: 'VIDUKI_STEP', step: name, ms: Date.now() - __t0 }); }

  function getRandomBytes(len) {
    var arr = new Uint8Array(len);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return bytesToHex(arr);
  }

  try {
    step('start');
    var manifestRes = await fetch(MAIN_ORIGIN + '/makima-manifest.json');
    var manifest = await manifestRes.json();
    var fns = manifest.e || manifest.exports;
    var rawUrl = manifest.u || manifest.url;
    if (!rawUrl || typeof rawUrl !== 'string') throw new Error('Manifest has no wasm url');
    if (!Array.isArray(fns) || fns.length < 8) throw new Error('Manifest exports unusable');
    var wasmUrl = rawUrl.indexOf('http') === 0 ? rawUrl : (MAIN_ORIGIN + rawUrl);
    var wasmRes = await fetch(wasmUrl);
    var wasmBuf = await wasmRes.arrayBuffer();
    var instObj = await WebAssembly.instantiate(wasmBuf, {
      env: { abort: function() { throw new Error('wasm abort'); } }
    });
    var exp = instObj.instance.exports;
    step('wasm');

    var altchaRes = await fetch(MULTILANG_API + '/altcha-challenge');
    step('challenge'); var altcha = await solveAltchaFast(await altchaRes.json()); step('solved');
    if (!altcha) throw new Error('Altcha challenge solve failed');

    var bootRes = await fetch(MULTILANG_API + '/bootstrap', {
      headers: { 'X-Altcha': altcha }
    });
    var bootData = await bootRes.json();
    var nonce = bootData.n;
    if (!nonce) throw new Error('No nonce from bootstrap');

    var pepperAltchaRes = await fetch(MULTILANG_API + '/altcha-challenge');
    var pepperAltcha = await solveAltchaFast(await pepperAltchaRes.json());
    step('pepper-solved');

    var pepperRes = await fetch(MULTILANG_API + '/pepper-key', {
      headers: { 'X-Nonce': nonce, 'X-Altcha': pepperAltcha }
    });
    if (!pepperRes.ok) throw new Error('Pepper-key failed: ' + pepperRes.status);
    var pepperWire = await pepperRes.json();
    if (typeof pepperWire !== 'string') throw new Error('Bad pepper envelope (expected a string)');

    var pw = splitWire(pepperWire);
    exp[fns[FN_RESET]]();
    var nonceBytes = hexToBytes(nonce);
    var pHeaderPtr = writeBytes(exp, fns, pw.header);
    var pBodyPtr = writeBytes(exp, fns, pw.body);
    var pNoncePtr = writeBytes(exp, fns, nonceBytes);
    var okPepper = exp[fns[FN_VERIFY_PEPPER]](
      pHeaderPtr, pw.header.length,
      pBodyPtr, pw.body.length,
      pNoncePtr, nonceBytes.length
    );
    if (!(okPepper > 0)) throw new Error('Failed to load pepper key');
    step('pepper');

    var clientNonce = getRandomBytes(16);
    var requestId = getRandomBytes(16);
    var endpoint = '${tmdbEndpoint}';

    step('stream-request');
    var streamRes = await fetch(MULTILANG_API + endpoint, {
      headers: {
        'X-Nonce': nonce,
        'X-Client-Nonce': clientNonce,
        'X-Request-Id': requestId
      }
    });

    if (!streamRes.ok && '${imdbEndpoint}') {
      clientNonce = getRandomBytes(16);
      requestId = getRandomBytes(16);
      streamRes = await fetch(MULTILANG_API + '${imdbEndpoint}', {
        headers: {
          'X-Nonce': nonce,
          'X-Client-Nonce': clientNonce,
          'X-Request-Id': requestId
        }
      });
    }

    step('stream-status-' + streamRes.status);
    if (!streamRes.ok) throw new Error('Stream API returned ' + streamRes.status);
    var envelope = await streamRes.json();
    if (typeof envelope !== 'string') throw new Error('Invalid stream envelope (expected a string)');

    step('stream-body');
    var ew = splitWire(envelope);
    var cnBytes = hexToBytes(clientNonce);
    var reqBytes = hexToBytes(requestId);
    exp[fns[FN_RESET]]();
    var eHeaderPtr = writeBytes(exp, fns, ew.header);
    var eBodyPtr = writeBytes(exp, fns, ew.body);
    var cnPtr = writeBytes(exp, fns, cnBytes);
    var reqPtr = writeBytes(exp, fns, reqBytes);
    var outPtr = exp[fns[FN_ALLOC]](ew.body.length);
    var decryptedLen = exp[fns[FN_DECRYPT]](
      eHeaderPtr, ew.header.length,
      eBodyPtr, ew.body.length,
      cnPtr, cnBytes.length,
      reqPtr, reqBytes.length,
      outPtr
    );

    if (!(decryptedLen > 0)) throw new Error('Stream payload decryption failed');
    var decryptedBytes = readBytes(exp, fns, outPtr, decryptedLen);
    var jsonStr = new TextDecoder().decode(decryptedBytes);
    var result = JSON.parse(jsonStr);

    var streams = result.streams || [];
    if (!Array.isArray(streams) || streams.length === 0) {
      throw new Error('No streams returned from Viduki');
    }

    var defaultLang = streams.find(function(s) {
      return (s.language || '').toLowerCase() === 'english';
    })?.language || streams[0].language;

    var activeStream = streams.find(function(s) {
      return s.language === defaultLang;
    }) || streams[0];

    var streamUrls = [activeStream.url].concat(
      streams.filter(function(s) { return s.url !== activeStream.url; }).map(function(s) { return s.url; })
    );

    postMsg({
      type: 'VIDUKI_SUCCESS',
      result: {
        success: true,
        streamUrls: streamUrls,
        languages: streams,
        selectedLanguage: defaultLang,
        title: '${type}' === 'tv' ? ('Episode ' + ${episode}) : undefined
      }
    });
  } catch (err) {
    postMsg({ type: 'VIDUKI_ERROR', error: err.message || 'Viduki extraction failed' });
  }
})();
true;`;
}

async function extractVidukiPureJS(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<VidukiExtractionResult> {
  const { tmdbId, imdbId, type, season = 1, episode = 1 } = params;

  try {
    // Solve Altcha to get authorization token
    const altcha = await getAltcha(MULTILANG_API);

    // Bootstrap for nonce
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

    // Try the /streams endpoint (plain JSON, no WASM decryption needed)
    const endpoint =
      type === 'tv'
        ? `/streams/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `/streams/movie/${encodeURIComponent(tmdbId)}`;

    let streamRes: any;
    const headers = {
      Accept: 'application/json',
      'X-Nonce': nonce,
      'X-Client-Nonce': getRandomBytes(16),
      'X-Request-Id': getRandomBytes(16),
      Referer: `${MAIN_ORIGIN}/`,
      Origin: MAIN_ORIGIN,
      'User-Agent': CHROME_UA,
    };

    try {
      streamRes = await axios.get(`${MULTILANG_API}${endpoint}`, { headers, timeout: 8000 });
    } catch (fetchErr: any) {
      // Try with imdbId if tmdbId fails
      if (imdbId) {
        const imdbEndpoint =
          type === 'tv'
            ? `/streams/tv/${encodeURIComponent(imdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
            : `/streams/movie/${encodeURIComponent(imdbId)}`;
        streamRes = await axios.get(`${MULTILANG_API}${imdbEndpoint}`, {
          headers: { ...headers, 'X-Client-Nonce': getRandomBytes(16), 'X-Request-Id': getRandomBytes(16) },
          timeout: 8000,
        });
      } else {
        throw fetchErr;
      }
    }

    const result = streamRes.data;
    const streams: VidukiStreamLanguage[] = result?.streams || result?.languages || [];

    if (!Array.isArray(streams) || streams.length === 0) {
      return {
        success: false,
        providerId: 'viduki',
        error: 'Viduki pure-JS: no streams in response',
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
    console.warn('[VidukiExtractor] Pure-JS fallback error:', err.message);
    return {
      success: false,
      providerId: 'viduki',
      error: err.message || 'Viduki pure-JS extraction failed',
    };
  }
}

async function extractVidukiViaWasm(params: {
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
    console.warn('[VidukiExtractor] WASM extraction error:', err.message);
    wasmExports = null;
    wasmFunctions = null;
    throw err; // Re-throw so caller can fall back to pure-JS
  }
}
