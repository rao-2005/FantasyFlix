import { getDirectVidnestUrl, sniffStreamCapture } from './animeExtractor';
import { traceDevStep } from './trace';
import { requestPlaylist, requestStream, StreamHttpError, withRequestTimeout } from './http';
import { estimateBytes, variantLabel } from './m3u8';
import { probeMp4 } from './mp4Probe';
import { containsVideoSegment, readMediaPrefix } from './playbackProbe';
import { isForcedSubtitle } from './subtitleCues';
import type { HlsMediaPlaylist, HlsSegment, HlsVariant } from './m3u8';
import type {
  AudioMode, AudioSource, CapturedStream, SniffedMediaUrl, StreamLookup, StreamOptionsResult,
  StreamQualityOption, StreamSource, StreamSubtitle, StreamVersion,
} from './types';

type UnassignedSubtitle = Omit<StreamSubtitle, 'mode' | 'id'>;
type ResolvedAudio = AudioSource & { estimatedBytes?: number };
interface ResolvedVideo extends Omit<StreamVersion, 'audio'> {
  audio: Partial<Record<AudioMode, ResolvedAudio>>;
  manifestEstimate?: number;
  subtitles: UnassignedSubtitle[];
}

function audioMode(lang: string, name = ''): AudioMode | undefined {
  const label = name.trim().toLowerCase();
  if (/^(en|eng)([-_]|$)/i.test(lang)) return 'dub';
  if (/^(ja|jpn|jp)([-_]|$)/i.test(lang) || /^original\b|^sub$/i.test(label)) return 'sub';
  if (!lang || /^(und|mul)$/i.test(lang)) {
    if (/^english\b|^dub$/i.test(label)) return 'dub';
    if (/^japanese\b|^日本語$/i.test(label)) return 'sub';
  }
}

function assignAudio(
  tracks: Array<AudioSource & { name?: string; isDefault?: boolean }>,
  fallback?: AudioMode,
): ResolvedVideo['audio'] {
  const choices: ResolvedVideo['audio'] = {};
  for (const track of tracks) {
    const mode = audioMode(track.lang, track.name);
    if (mode && (!choices[mode] || track.isDefault)) choices[mode] = track;
  }
  if (fallback && !choices[fallback]) {
    const unassigned = tracks.filter(track => !audioMode(track.lang, track.name)
      && (fallback === 'sub' || !track.lang || /^(und|mul)$/i.test(track.lang)));
    const track = unassigned.find(track => track.isDefault) ?? unassigned[0];
    if (track) choices[fallback] = track;
  }
  return choices;
}

function mediaSource(
  capture: CapturedStream,
  candidate: SniffedMediaUrl,
): StreamSource {
  const { pageUrl, origin, userAgent, candidates } = capture;
  return { kind: candidate.kind, url: candidate.url, request: { pageUrl, origin, userAgent, candidate, candidates } };
}

function capturedSubtitles(capture: CapturedStream, video: StreamSource): UnassignedSubtitle[] {
  return capture.trackTags.filter(track => /^https?:\/\//i.test(track.src)).map(track => ({
    label: track.label || track.lang || 'Subtitles',
    lang: track.lang,
    isDefault: /english|^en\b/i.test(track.label || track.lang),
    forced: isForcedSubtitle(track.label),
    input: {
      kind: /\.m3u8(?:$|[?#])/i.test(track.src) ? 'playlist' : 'text',
      url: track.src,
      request: track.headers
        ? { ...video.request, candidate: { url: track.src, headers: track.headers } }
        : video.request,
    },
  }));
}

const SEGMENT_PROBE_BYTES = 2048;
const WRAPPED_SEGMENT_PROBE_BYTES = 96 * 1024;

function segmentBytes(response: Response, segment: HlsSegment): number | undefined {
  const rangeSize = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1];
  const size = segment.byteRange?.length ?? Number(rangeSize ?? (
    response.status === 200 ? response.headers.get('content-length') : undefined
  ));
  return Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

function mediaDuration(playlist: HlsMediaPlaylist, hint?: number): number {
  if (playlist.ended) return playlist.totalDuration;
  return hint && Number.isFinite(hint) && hint > 0 ? Math.max(hint, playlist.totalDuration) : 0;
}

function rangedPlaylistBytes(playlist: HlsMediaPlaylist): number | undefined {
  if (!playlist.ended || !playlist.segments.every(segment => (segment.byteRange?.length ?? 0) > 0)) return;
  const bytes = playlist.segments.reduce((size, segment) => size + segment.byteRange!.length, 0)
    + (playlist.initSegment?.byteRange?.length ?? 0);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

async function sampleSegment(video: StreamSource, segment: HlsSegment, signal: AbortSignal, limit: number) {
  const offset = segment.byteRange?.offset ?? 0;
  const bytes = Math.min(limit, segment.byteRange?.length ?? limit);
  const response = await requestStream(segment.url, video.request, signal, {
    Range: `bytes=${offset}-${offset + bytes - 1}`,
  }).catch(error => {
    if (segment.byteRange || !(error instanceof StreamHttpError) || ![400, 403, 405, 416].includes(error.status)) {
      throw error;
    }
    // Some CDNs reject Range requests. In that case, stop reading locally.
    return requestStream(segment.url, video.request, signal);
  });
  if (offset > 0 && response.status !== 206) {
    void response.body?.cancel().catch(() => {});
    return { prefix: Buffer.alloc(0) };
  }
  return { prefix: await readMediaPrefix(response, bytes), size: segmentBytes(response, segment) };
}

async function verifyHlsVideo(video: StreamSource, playlist: HlsMediaPlaylist, signal: AbortSignal) {
  for (const segment of playlist.segments.slice(0, 2)) {
    try {
      const { prefix, size } = await sampleSegment(video, segment, signal, SEGMENT_PROBE_BYTES);
      const bitrate = size && segment.duration > 0 ? size * 8 / segment.duration : undefined;
      if (!prefix.length || /^\s*(?:<!doctype|<html|\{"error")/i.test(prefix.toString('utf8', 0, 32))) continue;
      if (segment.key || containsVideoSegment(prefix)) return { bitrate };
      if (prefix.length === SEGMENT_PROBE_BYTES && (segment.byteRange?.length ?? Infinity) > prefix.length) {
        // Some providers put an image before their MPEG-TS packets.
        const wrapped = await sampleSegment(video, segment, signal, WRAPPED_SEGMENT_PROBE_BYTES);
        if (containsVideoSegment(wrapped.prefix)) {
          const fullSize = wrapped.size ?? size;
          return { bitrate: fullSize && segment.duration > 0 ? fullSize * 8 / segment.duration : undefined };
        }
      }
    } catch {
      signal.throwIfAborted();
    }
  }
}

async function inspectAudio(source: StreamSource, signal: AbortSignal, durationHint: number) {
  const { playlist } = await requestPlaylist(source, withRequestTimeout(signal, 4000), 'probe');
  if (playlist.isMaster || !playlist.segments.length) return null;
  const knownSize = rangedPlaylistBytes(playlist);
  if (knownSize) return { estimatedBytes: knownSize };

  const segment = playlist.segments[Math.floor(playlist.segments.length / 2)];
  const duration = mediaDuration(playlist, durationHint);
  if (duration && segment.duration > 0) {
    try {
      const offset = segment.byteRange?.offset ?? 0;
      const response = await requestStream(segment.url, source.request, withRequestTimeout(signal, 2000), {
        Range: `bytes=${offset}-${offset}`,
      });
      void response.body?.cancel().catch(() => {});
      const size = segmentBytes(response, segment);
      return { estimatedBytes: estimateBytes(size && size * 8 / segment.duration, duration) };
    } catch {
      // Size metadata is optional once the audio playlist is usable.
    }
  }
  return {};
}

function hasVideoVariant(variant: HlsVariant): boolean {
  return Boolean(variant.height) || !variant.codecs || /avc|h26[45]|hev|hvc|av01|vp0?[89]/i.test(variant.codecs);
}

export async function inspectStreamCandidate(
  capture: CapturedStream,
  candidate: SniffedMediaUrl,
  signal: AbortSignal,
  fallback?: AudioMode,
  durationHint?: number,
): Promise<ResolvedVideo[]> {
  const source = mediaSource(capture, candidate);
  const captions = capturedSubtitles(capture, source);
  if (source.kind === 'mp4') {
    const mp4 = await probeMp4(source, signal);
    traceDevStep('Read MP4 track metadata', {
      height: mp4.height, video: mp4.hasVideo, audioTracks: mp4.audio.length, subtitleTracks: mp4.subtitles.length, bytes: mp4.size,
    });
    if (!mp4.hasVideo || !mp4.audio.length) return [];
    for (const track of mp4.subtitles) {
      captions.push({
        label: /^(en|eng)$/.test(track.lang) ? 'English' : (track.lang || 'Subtitles'),
        lang: track.lang,
        isDefault: /^(en|eng)$/.test(track.lang),
        forced: false,
        input: { kind: 'embedded', index: track.index },
      });
    }
    return [{
      video: source,
      audio: assignAudio(mp4.audio, fallback),
      quality: mp4.height ? `${mp4.height}p` : 'Source',
      height: mp4.height,
      estimatedBytes: mp4.size || undefined,
      subtitles: captions,
    }];
  }

  const { url, playlist } = await requestPlaylist(source, signal, 'probe');
  if (!playlist.isMaster) {
    const sample = await verifyHlsVideo(source, playlist, signal);
    traceDevStep('Checked HLS video segments', { playable: Boolean(sample), bitrate: sample?.bitrate });
    if (!sample) return [];
    return [{
      video: { ...source, url },
      audio: assignAudio([{ index: 0, lang: '' }], fallback),
      quality: 'Source',
      estimatedBytes: rangedPlaylistBytes(playlist) ?? estimateBytes(sample.bitrate, mediaDuration(playlist, durationHint)),
      subtitles: captions,
    }];
  }

  const results: ResolvedVideo[] = [];
  const seen = new Set<string>();
  const audioChecks = new Map<string, ReturnType<typeof inspectAudio>>();
  for (const variant of playlist.variants.filter(hasVideoVariant).slice(0, 12)) {
    signal.throwIfAborted();
    const video = { ...source, url: variant.url };
    try {
      const media = await requestPlaylist(video, withRequestTimeout(signal, 4000), 'probe');
      if (media.playlist.isMaster) continue;
      const sample = await verifyHlsVideo(video, media.playlist, withRequestTimeout(signal, 4000));
      traceDevStep('Checked HLS rendition', {
        quality: variantLabel(variant), playable: Boolean(sample), bitrate: sample?.bitrate,
      });
      if (!sample) continue;
      const duration = mediaDuration(media.playlist, durationHint);

      let embeddedIndex = 0;
      const tracks = playlist.audio.filter(track => track.groupId === variant.audioGroupId);
      const audio = assignAudio(tracks.length ? tracks.map(track => ({
        ...track,
        index: track.url ? 0 : embeddedIndex++,
        source: track.url ? { ...source, url: track.url } : undefined,
      })) : [{ index: 0, lang: '' }], fallback);

      await Promise.all((['sub', 'dub'] as const).map(async mode => {
        const track = audio[mode];
        const rendition = track?.source;
        if (!track || !rendition) return;
        let check = audioChecks.get(rendition.url);
        if (!check) {
          check = inspectAudio(rendition, signal, duration).catch(() => null);
          audioChecks.set(rendition.url, check);
        }
        const details = await check;
        if (details) audio[mode] = { ...track, ...details };
        else delete audio[mode];
        traceDevStep('Checked HLS audio', { mode, language: track.lang, playable: Boolean(details), bytes: details?.estimatedBytes });
      }));

      const quality = variantLabel(variant);
      const languages = Object.keys(audio).join(',');
      const key = `${quality} ${languages}`;
      if (!languages || seen.has(key)) continue;
      seen.add(key);
      const renditions: UnassignedSubtitle[] = playlist.subtitles
        .filter(track => !variant.subtitleGroupId || track.groupId === variant.subtitleGroupId)
        .map(track => ({
          label: track.name,
          lang: track.lang,
          isDefault: track.isDefault,
          forced: track.forced || isForcedSubtitle(track.name),
          input: { kind: 'playlist', url: track.url, request: source.request },
        }));
      results.push({
        video: { ...video, url: media.url },
        audio,
        quality,
        height: variant.height,
        bandwidth: variant.bandwidth,
        estimatedBytes: rangedPlaylistBytes(media.playlist)
          ?? (tracks.some(track => track.url) ? undefined : estimateBytes(variant.averageBandwidth, duration))
          ?? estimateBytes(sample.bitrate, duration),
        manifestEstimate: estimateBytes(variant.averageBandwidth ?? variant.bandwidth, duration),
        subtitles: [...renditions, ...captions],
      });
    } catch (error) {
      traceDevStep('HLS rendition check failed', { quality: variantLabel(variant), reason: String(error) });
      if (signal.aborted) break;
    }
  }
  return results;
}

async function resolveEmbed(
  embedUrl: string,
  providerId: string,
  signal: AbortSignal,
  fallback: AudioMode,
  durationHint?: number,
  refresh = false,
): Promise<ResolvedVideo[]> {
  traceDevStep('Resolving episode version', { provider: providerId, mode: fallback });
  const capture = await sniffStreamCapture(embedUrl, providerId, { signal, refresh });
  traceDevStep('Captured media and subtitle requests for verification', {
    provider: providerId, candidates: capture.candidates.length, subtitles: capture.trackTags.length,
  });
  const deadline = withRequestTimeout(signal, 18_000);
  // Vidnest's player already uses the direct CDN link when the wrapper stalls.
  const candidates = [...capture.candidates].sort((a, b) => rankCandidate(a) - rankCandidate(b))
    .flatMap(candidate => {
      const direct = providerId === 'vidnest' || providerId === 'vidnest-pahe'
        ? getDirectVidnestUrl(candidate.url)
        : undefined;
      return direct ? [{ ...candidate, url: direct, headers: null }, candidate] : [candidate];
    });
  let first: ResolvedVideo[] = [];
  let alternate: ResolvedVideo[] = [];
  for (const candidate of candidates.slice(0, 10)) {
    if (deadline.aborted) break;
    try {
      traceDevStep('Probing captured stream', { kind: candidate.kind, url: candidate.url });
      const results = await inspectStreamCandidate(capture, candidate, withRequestTimeout(deadline, 10_000), fallback, durationHint);
      if (results.some(video => video.audio.sub && video.audio.dub)) {
        if (results.some(video => video.audio.sub && video.audio.dub && video.subtitles.some(track => !track.forced))) {
          return results;
        }
        first = results;
      }
      if (!first.length && results.some(video => video.audio[fallback])) {
        first = results;
        // A master exposes more context than the media playlist it triggered.
        if (candidate.kind === 'hls' && /master/i.test(candidate.url)) break;
      }
      if (!alternate.length && results.some(video => video.audio.sub || video.audio.dub)) alternate = results;
    } catch (error) {
      traceDevStep('Captured stream probe failed', { kind: candidate.kind, reason: String(error) });
      if (signal.aborted) signal.throwIfAborted();
    }
  }
  signal.throwIfAborted();
  return first.length ? first : alternate;
}

function rankCandidate(candidate: SniffedMediaUrl): number {
  if (candidate.kind !== 'hls') return 2;
  return /master|\/playlist\b/i.test(candidate.url) ? 0 : 1;
}

function subtitleChoices(tracks: UnassignedSubtitle[], mode: StreamSubtitle['mode']): StreamSubtitle[] {
  const unique = new Set<string>();
  const ids = new Map<string, number>();
  return tracks.flatMap(track => {
    const key = track.input.kind === 'embedded' ? `embedded:${track.input.index}` : track.input.url;
    if (unique.has(key)) return [];
    unique.add(key);
    const id = JSON.stringify([mode, track.lang, track.label.toLowerCase(), track.forced]);
    const ordinal = ids.get(id) ?? 0;
    ids.set(id, ordinal + 1);
    return [{ ...track, mode, id: `${id}:${ordinal}` }];
  });
}

function sumSizes(first?: number, second?: number): number | undefined {
  return first !== undefined && second !== undefined ? first + second : undefined;
}

function version(video: ResolvedVideo, audio: ResolvedAudio): StreamVersion {
  return {
    video: video.video,
    quality: video.quality,
    height: video.height,
    bandwidth: video.bandwidth,
    estimatedBytes: sumSizes(video.estimatedBytes, audio.source ? audio.estimatedBytes : 0) ?? video.manifestEstimate,
    audio,
  };
}

function sameAudio(a: StreamVersion, b: StreamVersion): boolean {
  return (a.audio.source?.url ?? a.video.url) === (b.audio.source?.url ?? b.video.url)
    && a.audio.index === b.audio.index;
}

function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `≈ ${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `≈ ${Math.round(bytes / 1e6)} MB`;
  return `≈ ${Math.max(1, Math.round(bytes / 1000))} KB`;
}

function pair(sub: ResolvedVideo, dub: ResolvedVideo, sharedVideo: boolean): StreamQualityOption[] {
  if (!sub.audio.sub || !dub.audio.dub) return [];
  const original = version(sub, sub.audio.sub);
  const dubbed = version(dub, dub.audio.dub);
  if (sameAudio(original, dubbed)) return [];
  let estimatedBytes = sumSizes(original.estimatedBytes, dubbed.estimatedBytes);
  if (sharedVideo) {
    estimatedBytes = original.audio.source && dubbed.audio.source
      ? sumSizes(original.estimatedBytes, dub.audio.dub.estimatedBytes)
      : (original.audio.source ? original : dubbed).estimatedBytes;
  }
  const sizeLabel = estimatedBytes ? formatSize(estimatedBytes) : '';
  const subtitles = sharedVideo ? subtitleChoices(sub.subtitles, 'both')
    : [...subtitleChoices(sub.subtitles, 'sub'), ...subtitleChoices(dub.subtitles, 'dub')];
  return [{ sub: original, dub: dubbed, sharedVideo, sizeLabel, estimatedBytes, subtitles }];
}

function preferredDub(sub: ResolvedVideo, choices: ResolvedVideo[]): ResolvedVideo | undefined {
  if (!sub.height) return choices[0];
  const byHeight = choices.filter(choice => choice.height).sort((a, b) => b.height! - a.height!);
  return byHeight.find(dub => dub.height! <= sub.height!) ?? byHeight.at(-1) ?? choices[0];
}

function singleOptions(videos: ResolvedVideo[], mode: AudioMode): StreamQualityOption[] {
  const seen = new Set<string>();
  return videos.flatMap(video => {
    const track = video.audio[mode];
    if (!track || seen.has(video.quality)) return [];
    seen.add(video.quality);
    const cut = version(video, track);
    const estimatedBytes = cut.estimatedBytes;
    const details = {
      sharedVideo: false as const,
      sizeLabel: estimatedBytes ? formatSize(estimatedBytes) : '',
      estimatedBytes,
      subtitles: subtitleChoices(video.subtitles, mode),
    };
    return [mode === 'sub' ? { ...details, sub: cut } : { ...details, dub: cut }];
  });
}

const hasFullSub = (option: StreamQualityOption) =>
  option.subtitles.some(track => track.mode !== 'dub' && !track.forced);

export async function fetchStreamOptions(
  lookup: StreamLookup,
  signal: AbortSignal = AbortSignal.timeout(90_000),
  { refresh = false, onlyMode }: { refresh?: boolean; onlyMode?: AudioMode } = {},
): Promise<StreamOptionsResult> {
  const urls = lookup.embedUrls;
  const sharedEmbed = urls.sub === urls.dub;
  const preferred = onlyMode ?? lookup.preferredMode ?? 'sub';
  const other = preferred === 'sub' ? 'dub' : 'sub';
  const resolve = (mode: AudioMode) => resolveEmbed(
    urls[mode], lookup.providerId, signal, sharedEmbed ? 'sub' : mode, lookup.durationSeconds, refresh,
  )
    .catch(error => {
      signal.throwIfAborted();
      traceDevStep('Episode version lookup failed', { mode, reason: String(error) });
      return [];
    });
  const sharedOptions = (videos: ResolvedVideo[]) => videos.flatMap(video => pair(video, video, true));

  const first = await resolve(preferred);
  traceDevStep('Resolved episode candidates', { mode: preferred, count: first.length });
  const paired = onlyMode ? [] : sharedOptions(first);
  const needsOther = onlyMode ? !first.some(video => video.audio[onlyMode]) : !paired.some(hasFullSub);
  const second = !sharedEmbed && needsOther ? await resolve(other) : [];
  if (second.length) traceDevStep('Resolved episode candidates', { mode: other, count: second.length });
  if (!onlyMode && second.length) {
    paired.push(...sharedOptions(second));
    const subChoices = preferred === 'sub' ? first : second;
    const dubChoices = (preferred === 'dub' ? first : second).filter(video => video.audio.dub);
    for (const sub of subChoices) {
      const dub = preferredDub(sub, dubChoices);
      if (dub) paired.push(...pair(sub, dub, false));
    }
  }

  const preferredOptions = paired.length ? [] : singleOptions([...first, ...second], preferred);
  const alternateOptions = paired.length || onlyMode ? [] : singleOptions([...second, ...first], other)
    .filter(option => !preferredOptions.some(primary => sameAudio(primary[preferred]!, option[other]!)));
  const options = paired.length ? paired : [...preferredOptions, ...alternateOptions];
  if (!options.length) {
    return { options: [], error: 'This provider could not supply a downloadable stream for this episode.' };
  }

  const pairedHeight = (option: StreamQualityOption) => option.sub && option.dub
    ? Math.min(option.sub.height ?? 0, option.dub.height ?? 0)
    : ((option.sub ?? option.dub)?.height ?? 0);
  const pairedBandwidth = (option: StreamQualityOption) => (option.sub?.bandwidth ?? 0) + (option.dub?.bandwidth ?? 0);
  options.sort((first, second) =>
    Number(Boolean(second[preferred])) - Number(Boolean(first[preferred]))
    || Number(hasFullSub(second)) - Number(hasFullSub(first))
    || pairedHeight(second) - pairedHeight(first)
    || (second.sub?.height ?? 0) - (first.sub?.height ?? 0)
    || (second.dub?.height ?? 0) - (first.dub?.height ?? 0)
    || Number(second.sharedVideo) - Number(first.sharedVideo)
    || pairedBandwidth(second) - pairedBandwidth(first));
  return { options };
}
