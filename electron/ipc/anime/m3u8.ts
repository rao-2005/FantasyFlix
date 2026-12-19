/**
 * Minimal M3U8 (HLS) playlist parser — no dependencies.
 *
 * Ported verbatim from the phone app (src/services/stream/M3U8.ts). It is pure
 * TypeScript with no React-Native imports, so it runs unchanged in the Electron
 * main process.
 *
 * Handles the subset the stream download system needs:
 *  - Master playlists: EXT-X-STREAM-INF variants + EXT-X-MEDIA subtitle renditions
 *  - Media playlists: EXTINF segments, EXT-X-KEY (AES-128), EXT-X-MAP (fMP4 init)
 */

export interface HlsVariant {
  url: string;
  bandwidth?: number;
  averageBandwidth?: number;
  resolution?: string;   // "1920x1080"
  height?: number;       // 1080
  codecs?: string;
  subtitleGroupId?: string;
  audioGroupId?: string;
}

export interface HlsSubtitleRendition {
  url: string;
  name: string;
  lang: string;
  isDefault: boolean;
  forced: boolean;
  groupId: string;
}

export interface HlsAudioRendition {
  url?: string;
  name: string;
  lang: string;
  isDefault: boolean;
  groupId: string;
}

export interface HlsMasterPlaylist {
  isMaster: true;
  variants: HlsVariant[];
  subtitles: HlsSubtitleRendition[];
  audio: HlsAudioRendition[];
}

export interface HlsKey {
  method: string;        // "AES-128", "NONE", "SAMPLE-AES"
  uri?: string;
  iv?: string;           // hex string with 0x prefix
}

export interface HlsSegment {
  url: string;
  duration: number;
  /** Media sequence number — used as the default AES IV. */
  sequence: number;
  key: HlsKey | null;
  byteRange?: { length: number; offset: number };
}

export interface HlsMediaPlaylist {
  isMaster: false;
  segments: HlsSegment[];
  totalDuration: number;
  /** fMP4 init segment (EXT-X-MAP), if present. */
  initSegment?: HlsSegment;
  /** True when segments are fMP4 (.m4s / EXT-X-MAP present) rather than MPEG-TS. */
  isFmp4: boolean;
  targetDuration: number;
  ended: boolean;
}

export type HlsPlaylist = HlsMasterPlaylist | HlsMediaPlaylist;

/** Resolve a possibly-relative playlist URI against the playlist's own URL. */
export function resolveUrl(base: string, uri: string): string {
  if (/^https?:\/\//i.test(uri)) return uri;
  try {
    return new URL(uri, base).toString();
  } catch {
    if (uri.startsWith('//')) return base.split('://')[0] + ':' + uri;
    if (uri.startsWith('/')) {
      const m = base.match(/^(https?:\/\/[^/]+)/i);
      return (m ? m[1] : base) + uri;
    }
    return base.substring(0, base.lastIndexOf('/') + 1) + uri;
  }
}

/** Parse attribute list like: BANDWIDTH=1280000,RESOLUTION=1920x1080,URI="sub.m3u8" */
function parseAttrs(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    let v = m[2];
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    attrs[m[1]] = v;
  }
  return attrs;
}

export function isMasterPlaylist(text: string): boolean {
  return text.includes('#EXT-X-STREAM-INF');
}

export function parseM3U8(text: string, playlistUrl: string): HlsPlaylist {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  if (!lines.length || !lines[0].startsWith('#EXTM3U')) {
    throw new Error('Not a valid M3U8 playlist');
  }
  return isMasterPlaylist(text)
    ? parseMaster(lines, playlistUrl)
    : parseMedia(lines, playlistUrl);
}

function parseMaster(lines: string[], playlistUrl: string): HlsMasterPlaylist {
  const variants: HlsVariant[] = [];
  const subtitles: HlsSubtitleRendition[] = [];
  const audio: HlsAudioRendition[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = parseAttrs(line.substring('#EXT-X-STREAM-INF:'.length));
      // The variant URI is the next non-comment line
      let j = i + 1;
      while (j < lines.length && lines[j].startsWith('#')) j++;
      if (j >= lines.length) continue;
      const resolution = attrs['RESOLUTION'];
      const height = resolution ? parseInt(resolution.split('x')[1], 10) : undefined;
      variants.push({
        url: resolveUrl(playlistUrl, lines[j]),
        bandwidth: attrs['BANDWIDTH'] ? parseInt(attrs['BANDWIDTH'], 10) : undefined,
        averageBandwidth: attrs['AVERAGE-BANDWIDTH'] ? parseInt(attrs['AVERAGE-BANDWIDTH'], 10) : undefined,
        resolution,
        height: height && !isNaN(height) ? height : undefined,
        codecs: attrs['CODECS'],
        subtitleGroupId: attrs['SUBTITLES'],
        audioGroupId: attrs['AUDIO'],
      });
      i = j;
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttrs(line.substring('#EXT-X-MEDIA:'.length));
      if (attrs['TYPE'] === 'SUBTITLES' && attrs['URI']) {
        subtitles.push({
          url: resolveUrl(playlistUrl, attrs['URI']),
          name: attrs['NAME'] || attrs['LANGUAGE'] || 'Unknown',
          lang: attrs['LANGUAGE'] || '',
          isDefault: attrs['DEFAULT'] === 'YES',
          forced: attrs['FORCED'] === 'YES',
          groupId: attrs['GROUP-ID'] || '',
        });
      } else if (attrs['TYPE'] === 'AUDIO') {
        audio.push({
          url: attrs['URI'] ? resolveUrl(playlistUrl, attrs['URI']) : undefined,
          name: attrs['NAME'] || '',
          lang: attrs['LANGUAGE'] || '',
          isDefault: attrs['DEFAULT'] === 'YES',
          groupId: attrs['GROUP-ID'] || '',
        });
      }
    }
  }

  // Highest quality first
  variants.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
  return { isMaster: true, variants, subtitles, audio };
}

function parseMedia(lines: string[], playlistUrl: string): HlsMediaPlaylist {
  const segments: HlsSegment[] = [];
  let currentKey: HlsKey | null = null;
  let pendingDuration = 0;
  let initSegment: HlsSegment | undefined;
  let mediaSequence = 0;
  let targetDuration = 10;
  let ended = false;
  let pendingByteRange: { length: number; offset: number } | undefined;
  let lastByteRangeEnd = 0;

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = parseInt(line.split(':')[1], 10) || 0;
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = parseInt(line.split(':')[1], 10) || 10;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttrs(line.substring('#EXT-X-KEY:'.length));
      currentKey = attrs['METHOD'] === 'NONE'
        ? null
        : {
            method: attrs['METHOD'] || 'AES-128',
            uri: attrs['URI'] ? resolveUrl(playlistUrl, attrs['URI']) : undefined,
            iv: attrs['IV'],
          };
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttrs(line.substring('#EXT-X-MAP:'.length));
      if (attrs['URI']) {
        const [length, offset = 0] = (attrs['BYTERANGE'] ?? '').split('@').map(Number);
        const byteRange = length > 0 ? { length, offset } : undefined;
        initSegment = {
          url: resolveUrl(playlistUrl, attrs['URI']), sequence: mediaSequence, key: currentKey, duration: 0, byteRange,
        };
      }
    } else if (line.startsWith('#EXTINF:')) {
      pendingDuration = parseFloat(line.substring('#EXTINF:'.length)) || 0;
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const [len, off] = line.substring('#EXT-X-BYTERANGE:'.length).split('@');
      const length = parseInt(len, 10);
      const offset = off !== undefined ? parseInt(off, 10) : lastByteRangeEnd;
      pendingByteRange = { length, offset };
      lastByteRangeEnd = offset + length;
    } else if (line.startsWith('#EXT-X-ENDLIST')) {
      ended = true;
    } else if (!line.startsWith('#')) {
      segments.push({
        url: resolveUrl(playlistUrl, line),
        duration: pendingDuration,
        sequence: mediaSequence + segments.length,
        key: currentKey,
        byteRange: pendingByteRange,
      });
      pendingDuration = 0;
      pendingByteRange = undefined;
    }
  }

  const isFmp4 = Boolean(initSegment) || segments.some(s => /\.m4s(\?|$)/i.test(s.url));
  return {
    isMaster: false,
    segments,
    totalDuration: segments.reduce((sum, s) => sum + s.duration, 0),
    initSegment,
    isFmp4,
    targetDuration,
    ended,
  };
}

/** Human-readable quality label for a variant: "1080p" or "High (4.2 Mbps)". */
export function variantLabel(v: HlsVariant): string {
  if (v.height) return `${v.height}p`;
  if (v.bandwidth) {
    const mbps = v.bandwidth / 1_000_000;
    if (mbps >= 3) return `High (${mbps.toFixed(1)} Mbps)`;
    if (mbps >= 1.2) return `Medium (${mbps.toFixed(1)} Mbps)`;
    return `Low (${mbps.toFixed(1)} Mbps)`;
  }
  return 'Auto';
}

/** Rough size estimate for a variant: bandwidth (bits/s) × duration (s) / 8. */
export function estimateBytes(bandwidth: number | undefined, durationSec: number): number | undefined {
  if (!bandwidth || !durationSec) return undefined;
  const bytes = Math.round((bandwidth / 8) * durationSec);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}
