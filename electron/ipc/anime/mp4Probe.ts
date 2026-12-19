import { readMediaPrefix } from './playbackProbe';
import { requestStream } from './http';
import type { StreamSource } from './types';

interface Track {
  index: number;
  lang: string;
}

interface Box {
  type: string;
  size: number;
  header: number;
}

function readBox(bytes: Buffer, offset: number, remaining: number): Box | undefined {
  if (offset + 8 > bytes.length) return;
  let size = bytes.readUInt32BE(offset);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > bytes.length) return;
    size = Number(bytes.readBigUInt64BE(offset + 8));
    header = 16;
  } else if (size === 0) {
    size = remaining;
  }
  if (!Number.isSafeInteger(size) || size < header || size > remaining) return;
  return { size, header, type: bytes.toString('ascii', offset + 4, offset + 8) };
}

function* boxes(bytes: Buffer): Generator<{ type: string; data: Buffer }> {
  for (let offset = 0; offset < bytes.length;) {
    const box = readBox(bytes, offset, bytes.length - offset);
    if (!box) return;
    yield { type: box.type, data: bytes.subarray(offset + box.header, offset + box.size) };
    offset += box.size;
  }
}

function child(bytes: Buffer, type: string): Buffer {
  for (const box of boxes(bytes)) if (box.type === type) return box.data;
  return Buffer.alloc(0);
}

function readLanguage(mdhd: Buffer): string {
  const offset = mdhd[0] === 1 ? 32 : 20;
  if (mdhd.length < offset + 2) return '';
  const code = mdhd.readUInt16BE(offset);
  const language = String.fromCharCode(96 + ((code >> 10) & 31), 96 + ((code >> 5) & 31), 96 + (code & 31));
  return /^[a-z]{3}$/.test(language) && language !== 'und' ? language : '';
}

/** Read MP4 track metadata with bounded HTTP ranges, including files with a trailing moov atom. */
export async function probeMp4(source: StreamSource, signal: AbortSignal): Promise<{
  audio: Track[]; subtitles: Track[]; hasVideo: boolean; height?: number; size: number;
}> {
  const readRange = async (start: number, length: number, unseekableLimit = length) => {
    const response = await requestStream(source.url, source.request, signal, {
      Range: `bytes=${start}-${start + length - 1}`,
    });
    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    if ((start !== 0 || response.status === 206) && (!range || Number(range[1]) !== start)) {
      void response.body?.cancel().catch(() => {});
      throw new Error('The provider could not seek in the MP4');
    }
    const size = Number(range?.[2] ?? response.headers.get('content-length') ?? 0);
    return { bytes: await readMediaPrefix(response, response.status === 206 ? length : unseekableLimit), size };
  };

  const prefix = await readRange(0, 4096, 256 * 1024);
  let metadata: Buffer | undefined;
  const end = prefix.size || prefix.bytes.length;
  const maxMetadataBytes = 8 * 1024 * 1024;
  for (let offset = 0, count = 0; offset < end && count < 64; count++) {
    const window = offset + 16 <= prefix.bytes.length || end <= prefix.bytes.length
      ? prefix.bytes.subarray(offset)
      : (await readRange(offset, 16)).bytes;
    const box = readBox(window, 0, end - offset);
    if (!box) break;
    if (box.type === 'moov' && box.size <= maxMetadataBytes) {
      const bytes = offset + box.size <= prefix.bytes.length
        ? prefix.bytes.subarray(offset, offset + box.size)
        : (await readRange(offset, box.size)).bytes;
      if (bytes.length === box.size) metadata = bytes.subarray(box.header);
      break;
    }
    offset += box.size;
  }

  if (!metadata) throw new Error('Could not read MP4 track metadata');
  let hasVideo = false;
  let height: number | undefined;
  const audio: Track[] = [];
  const subtitles: Track[] = [];
  let subtitleIndex = 0;
  for (const box of boxes(metadata)) {
    if (box.type !== 'trak') continue;
    const media = child(box.data, 'mdia');
    const handler = child(media, 'hdlr').toString('ascii', 8, 12);
    const lang = readLanguage(child(media, 'mdhd'));
    if (handler === 'vide') {
      hasVideo = true;
      const track = child(box.data, 'tkhd');
      if (track.length >= 8) height ||= (track.readUInt32BE(track.length - 4) >>> 16) || undefined;
    }
    if (handler === 'soun') audio.push({ index: audio.length, lang });
    if (['text', 'sbtl', 'subt', 'clcp'].includes(handler)) {
      const stsd = child(child(child(media, 'minf'), 'stbl'), 'stsd');
      const codec = stsd.toString('ascii', 12, 16);
      if (['tx3g', 'text', 'wvtt'].includes(codec)) subtitles.push({ index: subtitleIndex, lang });
      subtitleIndex++;
    }
  }
  return { audio, subtitles, hasVideo, height, size: prefix.size };
}
