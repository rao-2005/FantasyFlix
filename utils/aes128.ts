/**
 * AES-128-CBC decryption in plain TypeScript, for HLS segments encrypted with
 * `#EXT-X-KEY:METHOD=AES-128`.
 *
 * Desktop decrypts with Node's `crypto.createDecipheriv('aes-128-cbc', ...)`. React Native has no
 * crypto module, and adding a native one for this alone is not worth a rebuild, so this is the
 * textbook table-driven inverse cipher (FIPS-197), checked against Node's implementation in
 * `scripts/test-phone-downloads.ts`. It works on whole 16-byte blocks and strips PKCS#7 padding,
 * which is what RFC 8216 specifies for AES-128 media segments.
 */

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
// Inverse round tables: T-tables for the combined InvSubBytes + InvMixColumns step.
const TD0 = new Uint32Array(256);
const TD1 = new Uint32Array(256);
const TD2 = new Uint32Array(256);
const TD3 = new Uint32Array(256);

(function buildTables() {
  // GF(2^8) log/antilog tables, generator 3.
  const exp = new Uint8Array(256);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x1b : 0);
    x &= 0xff;
  }
  const mul = (a: number, b: number) => (a && b ? exp[(log[a] + log[b]) % 255] : 0);
  const inv = (a: number) => (a ? exp[(255 - log[a]) % 255] : 0);

  for (let i = 0; i < 256; i++) {
    let s = inv(i);
    // Affine transform.
    s = s ^ ((s << 1) | (s >> 7)) ^ ((s << 2) | (s >> 6)) ^ ((s << 3) | (s >> 5)) ^ ((s << 4) | (s >> 4)) ^ 0x63;
    s &= 0xff;
    SBOX[i] = s;
    INV_SBOX[s] = i;
  }

  for (let i = 0; i < 256; i++) {
    const s = INV_SBOX[i];
    const t =
      (mul(s, 0x0e) << 24) | (mul(s, 0x09) << 16) | (mul(s, 0x0d) << 8) | mul(s, 0x0b);
    TD0[i] = t >>> 0;
    TD1[i] = ((t >>> 8) | (t << 24)) >>> 0;
    TD2[i] = ((t >>> 16) | (t << 16)) >>> 0;
    TD3[i] = ((t >>> 24) | (t << 8)) >>> 0;
  }
})();

const RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

/** Expand a 16-byte key into the 44-word decryption schedule (equivalent inverse cipher). */
function expandDecryptKey(key: Uint8Array): Uint32Array {
  if (key.length !== 16) throw new Error(`AES-128 key must be 16 bytes, got ${key.length}`);
  const w = new Uint32Array(44);
  for (let i = 0; i < 4; i++) {
    w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
  }
  for (let i = 4; i < 44; i++) {
    let t = w[i - 1];
    if (i % 4 === 0) {
      t = ((t << 8) | (t >>> 24)) >>> 0;
      t =
        ((SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) | (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff]) >>> 0;
      t = (t ^ (RCON[i / 4 - 1] << 24)) >>> 0;
    }
    w[i] = (w[i - 4] ^ t) >>> 0;
  }

  // Reverse the round order and apply InvMixColumns to the middle round keys.
  const d = new Uint32Array(44);
  for (let r = 0; r <= 10; r++) {
    for (let c = 0; c < 4; c++) {
      const k = w[(10 - r) * 4 + c];
      d[r * 4 + c] =
        r === 0 || r === 10
          ? k
          : (TD0[SBOX[k >>> 24]] ^ TD1[SBOX[(k >>> 16) & 0xff]] ^ TD2[SBOX[(k >>> 8) & 0xff]] ^ TD3[SBOX[k & 0xff]]) >>> 0;
    }
  }
  return d;
}

/**
 * Decrypt `data` (a multiple of 16 bytes) with AES-128-CBC and remove PKCS#7 padding.
 * Throws on a malformed length or padding, so a wrong key fails loudly instead of writing noise.
 */
export function aes128CbcDecrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error(`AES-128 ciphertext length ${data.length} is not a multiple of 16`);
  }
  if (iv.length !== 16) throw new Error(`AES-128 IV must be 16 bytes, got ${iv.length}`);

  const rk = expandDecryptKey(key);
  const out = new Uint8Array(data.length);

  let p0 = ((iv[0] << 24) | (iv[1] << 16) | (iv[2] << 8) | iv[3]) >>> 0;
  let p1 = ((iv[4] << 24) | (iv[5] << 16) | (iv[6] << 8) | iv[7]) >>> 0;
  let p2 = ((iv[8] << 24) | (iv[9] << 16) | (iv[10] << 8) | iv[11]) >>> 0;
  let p3 = ((iv[12] << 24) | (iv[13] << 16) | (iv[14] << 8) | iv[15]) >>> 0;

  for (let off = 0; off < data.length; off += 16) {
    const c0 = ((data[off] << 24) | (data[off + 1] << 16) | (data[off + 2] << 8) | data[off + 3]) >>> 0;
    const c1 = ((data[off + 4] << 24) | (data[off + 5] << 16) | (data[off + 6] << 8) | data[off + 7]) >>> 0;
    const c2 = ((data[off + 8] << 24) | (data[off + 9] << 16) | (data[off + 10] << 8) | data[off + 11]) >>> 0;
    const c3 = ((data[off + 12] << 24) | (data[off + 13] << 16) | (data[off + 14] << 8) | data[off + 15]) >>> 0;

    let s0 = c0 ^ rk[0];
    let s1 = c1 ^ rk[1];
    let s2 = c2 ^ rk[2];
    let s3 = c3 ^ rk[3];

    let k = 4;
    for (let r = 1; r < 10; r++) {
      const t0 = TD0[s0 >>> 24] ^ TD1[(s3 >>> 16) & 0xff] ^ TD2[(s2 >>> 8) & 0xff] ^ TD3[s1 & 0xff] ^ rk[k];
      const t1 = TD0[s1 >>> 24] ^ TD1[(s0 >>> 16) & 0xff] ^ TD2[(s3 >>> 8) & 0xff] ^ TD3[s2 & 0xff] ^ rk[k + 1];
      const t2 = TD0[s2 >>> 24] ^ TD1[(s1 >>> 16) & 0xff] ^ TD2[(s0 >>> 8) & 0xff] ^ TD3[s3 & 0xff] ^ rk[k + 2];
      const t3 = TD0[s3 >>> 24] ^ TD1[(s2 >>> 16) & 0xff] ^ TD2[(s1 >>> 8) & 0xff] ^ TD3[s0 & 0xff] ^ rk[k + 3];
      s0 = t0; s1 = t1; s2 = t2; s3 = t3;
      k += 4;
    }

    const o0 = ((INV_SBOX[s0 >>> 24] << 24) | (INV_SBOX[(s3 >>> 16) & 0xff] << 16) | (INV_SBOX[(s2 >>> 8) & 0xff] << 8) | INV_SBOX[s1 & 0xff]) ^ rk[40] ^ p0;
    const o1 = ((INV_SBOX[s1 >>> 24] << 24) | (INV_SBOX[(s0 >>> 16) & 0xff] << 16) | (INV_SBOX[(s3 >>> 8) & 0xff] << 8) | INV_SBOX[s2 & 0xff]) ^ rk[41] ^ p1;
    const o2 = ((INV_SBOX[s2 >>> 24] << 24) | (INV_SBOX[(s1 >>> 16) & 0xff] << 16) | (INV_SBOX[(s0 >>> 8) & 0xff] << 8) | INV_SBOX[s3 & 0xff]) ^ rk[42] ^ p2;
    const o3 = ((INV_SBOX[s3 >>> 24] << 24) | (INV_SBOX[(s2 >>> 16) & 0xff] << 16) | (INV_SBOX[(s1 >>> 8) & 0xff] << 8) | INV_SBOX[s0 & 0xff]) ^ rk[43] ^ p3;

    out[off] = o0 >>> 24; out[off + 1] = (o0 >>> 16) & 0xff; out[off + 2] = (o0 >>> 8) & 0xff; out[off + 3] = o0 & 0xff;
    out[off + 4] = o1 >>> 24; out[off + 5] = (o1 >>> 16) & 0xff; out[off + 6] = (o1 >>> 8) & 0xff; out[off + 7] = o1 & 0xff;
    out[off + 8] = o2 >>> 24; out[off + 9] = (o2 >>> 16) & 0xff; out[off + 10] = (o2 >>> 8) & 0xff; out[off + 11] = o2 & 0xff;
    out[off + 12] = o3 >>> 24; out[off + 13] = (o3 >>> 16) & 0xff; out[off + 14] = (o3 >>> 8) & 0xff; out[off + 15] = o3 & 0xff;

    p0 = c0; p1 = c1; p2 = c2; p3 = c3;
  }

  const pad = out[out.length - 1];
  if (pad < 1 || pad > 16) throw new Error('AES-128 padding is invalid (wrong key or IV?)');
  for (let i = out.length - pad; i < out.length; i++) {
    if (out[i] !== pad) throw new Error('AES-128 padding is invalid (wrong key or IV?)');
  }
  return out.subarray(0, out.length - pad);
}

/** Parse an `IV=0x…` attribute into 16 bytes (left-padded with zeros). */
export function parseHexIv(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '').padStart(32, '0').slice(-32);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

/** RFC 8216 implicit IV: the media sequence number as a 128-bit big-endian integer. */
export function ivForSequence(seq: number): Uint8Array {
  const iv = new Uint8Array(16);
  let n = Math.max(0, Math.floor(seq));
  for (let i = 15; i >= 0 && n > 0; i--) {
    iv[i] = n % 256;
    n = Math.floor(n / 256);
  }
  return iv;
}
