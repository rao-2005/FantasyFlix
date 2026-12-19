import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { traceDevStep } from './trace';
import type { StagedMedia } from './animeHls';
import { runFfmpeg } from './remuxMpegTs';
import type { AudioMode } from './types';

export interface StagedAudio {
  media: StagedMedia;
  index: number;
  lang: string;
}

export interface StagedCut {
  video: StagedMedia;
  audio: StagedAudio;
  bandwidth?: number;
}

interface AudioProbe {
  codec: string;
  fingerprint: string;
}

function inputArgs(input: StagedMedia): string[] {
  return [...(input.mpegTs ? ['-f', 'mpegts'] : []), '-i', input.path];
}

async function probeAudio(audio: StagedAudio, signal: AbortSignal): Promise<AudioProbe> {
  const { stdout, stderr } = await runFfmpeg([
    '-loglevel', 'info', ...inputArgs(audio.media), '-map', `0:a:${audio.index}`,
    '-c:a', 'pcm_s16le', '-ac', '1', '-ar', '8000', '-f', 'hash', '-hash', 'sha256', '-',
  ], signal);

  const fingerprint = stdout.trim();
  if (!/^SHA256=[0-9a-f]{64}$/i.test(fingerprint) ||
    fingerprint.endsWith('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')) {
    throw new Error('The audio track is empty');
  }
  const codecs = [...stderr.matchAll(/^\s*Stream #0:\d+(?:\[[^\]]+\])?(?:\([^)]+\))?: Audio: (\w+)/gm)];
  return { fingerprint, codec: codecs[audio.index]?.[1] ?? '' };
}

function trackLanguage(mode: AudioMode, lang: string) {
  if (mode === 'dub') return 'en';
  return /^(jpn|ja|jp)?$/i.test(lang) ? 'ja' : (/^[a-z]+(?:-[a-z]+)?$/i.test(lang) ? lang : 'ja');
}

async function muxEpisodeHls(
  dir: string,
  video: StagedMedia,
  audio: Record<AudioMode, StagedAudio>,
  probes: Record<AudioMode, AudioProbe>,
  defaultMode: AudioMode,
  bandwidth: number | undefined,
  signal: AbortSignal,
): Promise<string> {
  const sources = [video];
  const mapAudio = (track: StagedAudio) => {
    let input = sources.findIndex(source => source.path === track.media.path);
    if (input < 0) input = sources.push(track.media) - 1;
    return `${input}:a:${track.index}`;
  };
  const subMap = mapAudio(audio.sub);
  const dubMap = mapAudio(audio.dub);
  await runFfmpeg([
    '-loglevel', 'error', '-y', ...sources.flatMap(inputArgs),
    '-map', '0:V:0', '-map', subMap, '-map', dubMap,
    '-c:v', 'copy', '-c:a:0', probes.sub.codec === 'aac' ? 'copy' : 'aac',
    '-c:a:1', probes.dub.codec === 'aac' ? 'copy' : 'aac',
    '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_flags', 'single_file',
    '-hls_playlist_type', 'vod', '-hls_time', '6',
    '-var_stream_map', 'v:0 a:0 a:1',
    '-hls_segment_filename', join(dir, 'rendition_%v.m4s'), join(dir, 'rendition_%v.m3u8'),
  ], signal, 300_000);

  for (const index of [0, 1, 2]) {
    const playlist = await fs.readFile(join(dir, `rendition_${index}.m3u8`), 'utf8');
    if (!playlist.includes('#EXTINF:') || !playlist.includes('#EXT-X-ENDLIST')) {
      throw new Error('Could not package a complete offline HLS rendition');
    }
  }

  const name = 'episode.m3u8';
  const rendition = (mode: AudioMode, number: number) => {
    const label = mode === 'sub' ? 'Sub' : 'Dub';
    const preferred = defaultMode === mode ? 'YES' : 'NO';
    const lang = trackLanguage(mode, audio[mode].lang);
    return `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="${label}",DEFAULT=${preferred},AUTOSELECT=YES,LANGUAGE="${lang}",URI="rendition_${number}.m3u8"`;
  };
  await fs.writeFile(join(dir, name), [
    '#EXTM3U', '#EXT-X-VERSION:7', rendition('sub', 1), rendition('dub', 2),
    `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth || 5_000_000},AUDIO="audio"`,
    'rendition_0.m3u8', '',
  ].join('\n'));
  return name;
}

async function muxCut(
  dir: string,
  mode: AudioMode,
  video: StagedMedia,
  audio: StagedAudio,
  probe: AudioProbe,
  signal: AbortSignal,
): Promise<string> {
  const embedded = video.path === audio.media.path;
  const name = `${mode}.mp4`;
  await runFfmpeg([
    '-loglevel', 'error', '-y', ...inputArgs(video), ...(embedded ? [] : inputArgs(audio.media)),
    '-map', '0:V:0', '-map', `${embedded ? 0 : 1}:a:${audio.index}`,
    '-c:v', 'copy', '-c:a', probe.codec === 'aac' ? 'copy' : 'aac',
    '-metadata:s:a:0', `language=${trackLanguage(mode, audio.lang)}`,
    join(dir, name),
  ], signal, 300_000);
  return name;
}

async function verifyAudio(mode: AudioMode, audio: StagedAudio, signal: AbortSignal): Promise<AudioProbe> {
  try {
    traceDevStep('Verifying downloaded audio track', { mode, track: audio.index });
    const result = await probeAudio(audio, signal);
    traceDevStep('Audio track decoded', { mode, codec: result.codec });
    return result;
  } catch {
    signal.throwIfAborted();
    throw new Error(`This provider’s ${mode === 'sub' ? 'Sub' : 'Dub'} audio could not be decoded`);
  }
}

export async function packageEpisodeMedia(
  dir: string,
  cuts: Partial<Record<AudioMode, StagedCut>>,
  sharedVideo: boolean,
  defaultMode: AudioMode,
  signal: AbortSignal,
): Promise<Partial<Record<AudioMode, string>>> {
  const { sub, dub } = cuts;
  if (!sub || !dub) {
    const cut = cuts[defaultMode];
    if (!cut) throw new Error('The download has no audio track');
    const probe = await verifyAudio(defaultMode, cut.audio, signal);
    traceDevStep('Muxing an offline MP4 file', { mode: defaultMode });
    return { [defaultMode]: await muxCut(dir, defaultMode, cut.video, cut.audio, probe, signal) };
  }

  const subProbe = await verifyAudio('sub', sub.audio, signal);
  const dubProbe = await verifyAudio('dub', dub.audio, signal);
  if (subProbe.fingerprint === dubProbe.fingerprint) {
    throw new Error('This provider returned the same audio for Sub and Dub');
  }

  if (sharedVideo) {
    traceDevStep('Muxing both audio tracks into offline HLS');
    const name = await muxEpisodeHls(dir, sub.video, { sub: sub.audio, dub: dub.audio },
      { sub: subProbe, dub: dubProbe }, defaultMode, sub.bandwidth, signal);
    return { sub: name, dub: name };
  }
  traceDevStep('Muxing separate Sub and Dub MP4 files');
  const subPath = await muxCut(dir, 'sub', sub.video, sub.audio, subProbe, signal);
  const dubPath = await muxCut(dir, 'dub', dub.video, dub.audio, dubProbe, signal);
  return { sub: subPath, dub: dubPath };
}
