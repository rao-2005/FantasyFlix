/**
 * CineFlix relays several sources (https://cineflix.click/sp/hls/<base64url JSON>.m3u8, the JSON
 * field "u" names the real source) and moves to the next one when a source fails. Port of
 * desktop's acceptCineflix in electron/ipc/streamExtractor.ts: a captured link is taken only when
 * it is a MASTER playlist, its key (if any) answers 200, and its first segment holds real video
 * (a 70-byte PNG placeholder is what a dead source serves).
 */
import { CHROME_UA } from '../utils/streamHeaders';

const HEAD = { 'User-Agent': CHROME_UA, Referer: 'https://cineflix.click/', Accept: '*/*' };

export const CINEFLIX_PAGE = /^https:\/\/cineflix\.click\//i;
export const CINEFLIX_TIMEOUT_MS = 27_000;

async function get(url: string, range?: string): Promise<{ status: number; bytes: Uint8Array; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: range ? { ...HEAD, Range: range } : HEAD, signal: ctrl.signal });
    const buf = new Uint8Array(await r.arrayBuffer());
    let text = '';
    if (buf.length < 262144) { try { text = new TextDecoder().decode(buf); } catch { /* binary */ } }
    return { status: r.status, bytes: buf, text };
  } finally {
    clearTimeout(timer);
  }
}

const abs = (base: string, ref: string) => {
  if (/^https?:\/\//i.test(ref)) return ref;
  if (ref.startsWith('/')) return base.replace(/^(https?:\/\/[^/]+).*$/, '$1') + ref;
  return base.replace(/[^/]*(\?.*)?$/, '') + ref;
};

export async function acceptCineflixLink(url: string): Promise<boolean> {
  try {
    const master = await get(url);
    const variant = master.text.match(/#EXT-X-STREAM-INF[^\n]*\n\s*([^#\s]\S*)/)?.[1];
    if (master.status !== 200 || !variant) return false;
    const mediaUrl = abs(url, variant);
    const media = await get(mediaUrl);
    if (media.status !== 200) return false;
    const key = media.text.match(/#EXT-X-KEY:[^\n]*URI="([^"]+)"/)?.[1];
    if (key && (await get(abs(mediaUrl, key), 'bytes=0-63')).status !== 200) return false;
    const lines = media.text.split(/\r?\n/);
    const first = lines.find((l) => l.trim() && !l.startsWith('#')) ?? media.text.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/)?.[1];
    if (!first) return false;
    const seg = await get(abs(mediaUrl, first.trim()), 'bytes=0-65535');
    if (seg.status !== 200 && seg.status !== 206) return false;
    const b = seg.bytes;
    const isPng = b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    return b.length >= 1000 && !isPng;
  } catch {
    return false;
  }
}
