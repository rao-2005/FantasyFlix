import { parseM3U8 } from './m3u8';

type RequestMedia = (url: string, signal: AbortSignal) => Promise<Response>;

export async function readMediaPrefix(response: Response, limit = 96 * 1024): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, limit - length);
      chunks.push(part);
      length += part.byteLength;
    }
    return Buffer.concat(chunks);
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function containsVideoSegment(data: Buffer): boolean {
  // fMP4 track info is in the initialization segment. The player checks for
  // decoded video after loading, including for encrypted media.
  if (/^(ftyp|styp|moof|sidx)$/.test(data.toString('ascii', 4, 8))) return true;

  // MPEG-TS can start with an image. Locate aligned packets and look for a
  // video PES packet to distinguish a video rendition from an audio-only one.
  const packetSize = 188;
  const start = data.findIndex((byte, index) => byte === 0x47 &&
    data[index + packetSize] === 0x47 && data[index + packetSize * 2] === 0x47);
  for (let i = start; start >= 0 && i + 4 < data.length; i += packetSize) {
    if (data[i] !== 0x47 || !(data[i + 1] & 0x40) || !(data[i + 3] & 0x10)) continue;
    const payload = i + 4 + (data[i + 3] & 0x20 ? data[i + 4] + 1 : 0);
    if (payload + 4 > Math.min(i + packetSize, data.length)) continue;
    if (data[payload] === 0 && data[payload + 1] === 0 && data[payload + 2] === 1 &&
      (data[payload + 3] & 0xf0) === 0xe0) return true;
  }
  return false;
}

export async function verifyPlaybackUrl(url: string, request: RequestMedia): Promise<boolean> {
  const signal = AbortSignal.timeout(6000);
  const isPlaylist = /\.m3u8|\/playlist\b|\/(?:hls7?|pl|tou\/bp)\//i.test(url);
  if (!isPlaylist) {
    const response = await request(url, signal);
    return response.ok && containsVideoSegment(await readMediaPrefix(response));
  }

  let current = url;
  for (let depth = 0; depth < 3; depth++) {
    const response = await request(current, signal);
    if (!response.ok) return false;
    const playlist = parseM3U8(await response.text(), response.url || current);
    if (playlist.isMaster) {
      const variants = playlist.variants.filter((v) => v.height || !v.codecs || /avc|h26[45]|hev|hvc|av01|vp0?[89]/i.test(v.codecs));
      if (variants.length === 0) return false;
      variants.sort((a, b) => (a.bandwidth ?? 0) - (b.bandwidth ?? 0));
      current = variants[0].url;
      continue;
    }

    const segment = playlist.segments[0];
    if (!segment) return false;
    const media = await request(segment.url, signal);
    if (!media.ok) return false;
    const prefix = await readMediaPrefix(media);
    return segment.key ? prefix.length > 0 : containsVideoSegment(prefix);
  }
  return false;
}
