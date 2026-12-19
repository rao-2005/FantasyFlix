/**
 * Types for the direct-from-stream (video provider) download system on desktop.
 *
 * Ported from the phone app (src/services/stream/StreamCaptureTypes.ts). Fully
 * separate from the AnimeTosho path — AnimeToshoProvider is not touched.
 */

/** A single media URL sniffed from inside an embed page. */
export interface SniffedMediaUrl {
  url: string;
  kind: 'hls' | 'mp4';
  /** Request headers the browser attached to this request (Referer/Origin/UA/Cookie). */
  headers: Record<string, string> | null;
}

/** A subtitle found in the player or in its network requests. */
export interface SniffedTrackTag {
  src: string;
  label: string;
  lang: string;
  headers?: Record<string, string>;
}

/** Everything captured from one sniffing session of an embed page. */
export interface CapturedStream {
  candidates: SniffedMediaUrl[];
  /** URL of the embed page — used as Referer for stream requests. */
  pageUrl: string;
  /** Origin of the embed page — used as Origin header. */
  origin: string;
  /** The sniffer window's user agent — replayed on stream requests. */
  userAgent: string;
  trackTags: SniffedTrackTag[];
}

export type AudioMode = 'sub' | 'dub';

export interface StreamLookup {
  providerId: string;
  embedUrls: Record<AudioMode, string>;
  episodeNumber?: number;
  durationSeconds?: number;
  preferredMode?: AudioMode;
}

export interface StreamRequestContext {
  pageUrl: string;
  origin: string;
  userAgent: string;
  candidate: Pick<SniffedMediaUrl, 'url' | 'headers'>;
  candidates: SniffedMediaUrl[];
}

export interface StreamSource {
  kind: 'hls' | 'mp4';
  url: string;
  request: StreamRequestContext;
}

export interface AudioSource {
  /** Omitted when the audio is already in the video input. */
  source?: StreamSource;
  index: number;
  lang: string;
}

export interface StreamSubtitle {
  id: string;
  mode: AudioMode | 'both';
  label: string;
  lang: string;
  isDefault: boolean;
  forced: boolean;
  input: { kind: 'text' | 'playlist'; url: string; request: StreamRequestContext }
       | { kind: 'embedded'; index: number };
}

export interface StreamVersion {
  video: StreamSource;
  audio: AudioSource;
  quality: string;
  height?: number;
  bandwidth?: number;
  estimatedBytes?: number;
}

interface StreamOptionDetails {
  sizeLabel: string;
  estimatedBytes?: number;
  subtitles: StreamSubtitle[];
}

export type StreamQualityOption = StreamOptionDetails & (
  | { sub: StreamVersion; dub: StreamVersion; sharedVideo: boolean }
  | { sub: StreamVersion; dub?: never; sharedVideo: false }
  | { sub?: never; dub: StreamVersion; sharedVideo: false }
);

export interface StreamOptionsResult {
  options: StreamQualityOption[];
  error?: string;
}

export interface StartStreamDownloadParams {
  lookup: StreamLookup;
  option: StreamQualityOption;
  animeTitle: string;
  episodeNum: number;
  defaultMode: AudioMode;
  coverUrl?: string;
  selectedSubtitleIds: string[];
  animeId?: number;
}

export interface LocalSubtitle {
  label: string;
  lang: string;
  forced: boolean;
  path: string;
}

export interface LocalEpisodePlayback {
  defaultMode: AudioMode;
  modes: Partial<Record<AudioMode, { path: string; subtitles: LocalSubtitle[] }>>;
}
