import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { requireFromMain } from '../../lazyRequire';

const run = promisify(execFile);

export function runFfmpeg(args: string[], signal?: AbortSignal, timeout = 120_000) {
  let ffmpeg = 'ffmpeg';
  try {
    const binary = requireFromMain('ffmpeg-static');
    if (typeof binary === 'string') ffmpeg = binary.replace('app.asar', 'app.asar.unpacked');
  } catch {}

  return run(ffmpeg, ['-nostdin', '-hide_banner', ...args], {
    signal,
    timeout,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
}

export async function remuxMpegTs(input: string, output: string, signal?: AbortSignal): Promise<void> {
  // Some MPEG-TS downloads start with an image. Autodetection can mux that image
  // as the video track and bury the actual episode packets inside it.
  await runFfmpeg([
    '-loglevel', 'error', '-y',
    '-f', 'mpegts', '-i', input,
    '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', output,
  ], signal);
}
