import { promises as fs } from 'node:fs';
import { traceDevStep } from './trace';
import { requestPlaylist, readStreamText, requestStream, StreamRetries, withRequestTimeout } from './http';
import { runFfmpeg } from './remuxMpegTs';
import { formatVttCue, parseSubtitleCues, subtitleLabel, subtitleSeconds, type SubtitleCue } from './subtitleCues';
import type { StreamSubtitle } from './types';
import type { StagedMedia } from './animeHls';

const videoStartTimes = new WeakMap<StagedMedia, Promise<number>>();

function videoStartTime(video: StagedMedia, signal: AbortSignal): Promise<number> {
  let start = videoStartTimes.get(video);
  if (!start) {
    start = runFfmpeg([
      '-loglevel', 'info', ...(video.mpegTs ? ['-f', 'mpegts'] : []), '-i', video.path,
      '-map', '0:V:0', '-t', '0', '-c', 'copy', '-f', 'null', '-',
    ], signal).then(({ stderr }) => Number(/^\s*Duration:[^\n]+?start:\s*(-?\d+(?:\.\d+)?)/m.exec(stderr)?.[1] ?? 0));
    videoStartTimes.set(video, start);
  }
  return start;
}

function mapOffset(text: string): number | undefined {
  const map = /^(?:\uFEFF)?X-TIMESTAMP-MAP[=:](.+)$/m.exec(text)?.[1];
  const local = map && /LOCAL:([^,\r\n]+)/.exec(map)?.[1];
  const mpegTs = map && /MPEGTS:(\d+)/.exec(map)?.[1];
  if (local && mpegTs) {
    const offset = Number(mpegTs) / 90_000 - subtitleSeconds(local);
    if (Number.isFinite(offset)) return offset;
  }
}

export async function saveEpisodeCaption(
  track: StreamSubtitle,
  video: StagedMedia,
  output: string,
  signal: AbortSignal,
  retries: StreamRetries,
): Promise<string> {
  const input = track.input;
  const read = (url: string, request: Exclude<StreamSubtitle['input'], { kind: 'embedded' }>['request']) =>
    retries.run(signal, async () => readStreamText(
      await requestStream(url, request, withRequestTimeout(signal))));
  let cues: SubtitleCue[];
  if (input.kind === 'embedded') {
    await runFfmpeg([
      '-loglevel', 'error', '-y', ...(video.mpegTs ? ['-f', 'mpegts'] : []), '-i', video.path,
      '-map', `0:s:${input.index}`, '-f', 'webvtt', output,
    ], signal);
    cues = parseSubtitleCues(await fs.readFile(output, 'utf8'));
  } else if (input.kind === 'text') {
    const body = await read(input.url, input.request);
    if (!body.trimStart().startsWith('#EXTM3U')) {
      cues = parseSubtitleCues(body);
    } else {
      cues = await playlistCues(input.url, input.request);
    }
  } else {
    cues = await playlistCues(input.url, input.request);
  }

  const vtt = new Set(cues.sort((a, b) => a.start - b.start).map(formatVttCue));
  if (vtt.size === 0) throw new Error('Subtitle track has no usable cues');
  await fs.writeFile(output, 'WEBVTT\n\n' + [...vtt].join('\n\n') + '\n');
  const label = subtitleLabel(track.label, cues);
  traceDevStep('Saved WebVTT subtitle', { label, mode: track.mode, cues: vtt.size });
  return label;

  async function playlistCues(url: string, request: Exclude<StreamSubtitle['input'], { kind: 'embedded' }>['request']) {
    const { playlist } = await retries.run(signal, () =>
      requestPlaylist({ kind: 'hls', url, request }, withRequestTimeout(signal)));
    if (playlist.isMaster) throw new Error('Expected a subtitle media playlist');
    const all: SubtitleCue[] = [];
    let elapsed = 0;
    const timestampWrap = 2 ** 33 / 90_000;
    for (const segment of playlist.segments) {
      const text = await read(segment.url, request);
      const map = mapOffset(text);
      let offset = 0;
      if (map !== undefined) {
        // FFmpeg subtracts the input's start time when muxing each downloaded cut.
        const difference = map - await videoStartTime(video, signal);
        offset = difference + Math.round((elapsed - difference) / timestampWrap) * timestampWrap;
      }
      for (const cue of parseSubtitleCues(text)) {
        const start = Math.max(0, cue.start + offset);
        const end = cue.end + offset;
        if (end > start) all.push({ ...cue, start, end });
      }
      elapsed += segment.duration;
    }
    return all;
  }
}
