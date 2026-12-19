import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import log from '../logger';
import { remuxMpegTs } from './remuxMpegTs';

const mediaTypes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/iso.segment',
  '.vtt': 'text/vtt',
  '.jpg': 'image/jpeg',
};

async function containsMpegTs(filePath: string): Promise<boolean> {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const sample = buffer.subarray(0, bytesRead);
    // Existing downloads can have a PNG sample followed by raw TS packets
    // inside an MP4 container. Check for consecutive 188-byte packet starts.
    for (let offset = sample.indexOf(0x47); offset >= 0 && offset + 5 * 188 < bytesRead; offset = sample.indexOf(0x47, offset + 1)) {
      if ([1, 2, 3, 4, 5].every((packet) => sample[offset + packet * 188] === 0x47)) return true;
    }
    return false;
  } finally {
    await file.close();
  }
}

function parseRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function pipeDownload(stream: Readable, res: http.ServerResponse) {
  stream.on('error', (err) => res.destroy(err));
  res.once('close', () => stream.destroy());
  stream.pipe(res);
}

export function createLocalFileServer(downloadRoot: string): http.Server {
  const root = fs.realpathSync(downloadRoot);
  const cache = new Map<string, { version: string; playable: Promise<string> }>();
  let cacheDir: string | undefined;

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');

    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const source = await fs.promises.realpath(path.join(root, pathname));
      // Anything that resolves outside the downloads root is refused, symlinks included.
      if (!source.startsWith(root + path.sep)) {
        res.writeHead(404).end();
        return;
      }
      const original = await fs.promises.stat(source);
      if (!original.isFile()) {
        res.writeHead(404).end();
        return;
      }

      let playable = source;
      const extension = path.extname(source).toLowerCase();
      if (url.searchParams.has('playback') && (extension === '.mp4' || extension === '.ts')) {
        const version = `${original.size}:${original.mtimeMs}`;
        const cached = cache.get(source);
        if (cached?.version === version) {
          playable = await cached.playable;
        } else {
          const preparation = (async () => {
            if (extension === '.mp4' && !(await containsMpegTs(source))) return source;
            cacheDir ??= fs.mkdtempSync(path.join(tmpdir(), 'fantasyrealm-playback-'));
            const output = path.join(cacheDir, `${randomUUID()}.mp4`);
            try {
              await remuxMpegTs(source, output);
              return output;
            } catch (err) {
              await fs.promises.rm(output, { force: true });
              throw err;
            }
          })();
          cache.set(source, { version, playable: preparation });
          try {
            playable = await preparation;
          } catch (err) {
            if (cache.get(source)?.playable === preparation) cache.delete(source);
            throw err;
          }
        }
      }

      if (res.destroyed) return;
      const size = playable === source ? original.size : (await fs.promises.stat(playable)).size;
      const range = req.headers.range ? parseRange(req.headers.range, size) : null;
      res.setHeader('Accept-Ranges', 'bytes');
      if (req.headers.range && !range) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return;
      }
      res.setHeader('Content-Type', mediaTypes[path.extname(playable).toLowerCase()] ?? 'application/octet-stream');
      if (range) {
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
        res.setHeader('Content-Length', range.end - range.start + 1);
      } else {
        res.setHeader('Content-Length', size);
      }
      res.writeHead(range ? 206 : 200);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      pipeDownload(fs.createReadStream(playable, range ?? undefined), res);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        res.writeHead(404).end();
      } else {
        log.error('[FileServer] Could not open download:', err.message);
        res.writeHead(500).end();
      }
    }
  });

  server.once('close', () => {
    if (cacheDir) {
      try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch {}
    }
  });
  return server;
}
