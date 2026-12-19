import fs from 'node:fs';
import path from 'node:path';
import { DOWNLOAD_ROOT } from './downloadRegistry';
import { isClosedCaption, parseSubtitleCues, subtitleLabel } from './subtitleCues';
import type { LocalEpisodePlayback } from './types';

export const EPISODE_SUFFIX = '.episode.json';
export const EPISODE_MEDIA_PREFIX = '.episode-media-';

export interface EpisodeManifest extends LocalEpisodePlayback {
  version: 1;
  mediaDirectory: string;
  size: number;
  failedSubtitleCount?: number;
}

export function isEpisodeManifest(name: string): boolean {
  return name.endsWith(EPISODE_SUFFIX);
}

function isOwnedMediaDirectory(name: unknown): name is string {
  return typeof name === 'string' && /^\.episode-media-[a-zA-Z0-9]{6}$/.test(name);
}

function readManifest(manifestPath: string): EpisodeManifest | null {
  try {
    if (!isEpisodeManifest(manifestPath) || !fs.lstatSync(manifestPath).isFile()) return null;
    const manifest: EpisodeManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.version !== 1 || !isOwnedMediaDirectory(manifest.mediaDirectory)) return null;
    return manifest;
  } catch {
    return null;
  }
}

function libraryTitleDirectory(file: string): string | null {
  try {
    const root = fs.realpathSync(DOWNLOAD_ROOT);
    const title = fs.realpathSync(path.dirname(file));
    return path.dirname(title) === root ? title : null;
  } catch {
    return null;
  }
}

export function getEpisodeManifest(file: string): EpisodeManifest | null {
  const title = libraryTitleDirectory(file);
  return title ? readManifest(path.join(title, path.basename(file))) : null;
}

export async function getEpisodePlayback(file: string): Promise<LocalEpisodePlayback | null> {
  const title = libraryTitleDirectory(file);
  if (!title) return null;
  const manifest = readManifest(path.join(title, path.basename(file)));
  if (!manifest) return null;
  try {
    const directory = path.join(title, manifest.mediaDirectory);
    if (!fs.lstatSync(directory).isDirectory()) return null;
    const relativePath = (name: string) => {
      if (!/^[\w.-]+\.(?:mp4|m3u8|vtt)$/.test(name)) throw new Error('Invalid local episode path');
      const full = path.join(directory, name);
      if (!fs.lstatSync(full).isFile()) throw new Error('Missing local episode file');
      return path.relative(fs.realpathSync(DOWNLOAD_ROOT), full);
    };
    const modes: LocalEpisodePlayback['modes'] = {};
    for (const mode of ['sub', 'dub'] as const) {
      const cut = manifest.modes[mode];
      if (!cut) continue;
      const videoPath = relativePath(cut.path);
      const subtitles = await Promise.all(cut.subtitles.map(async track => {
        const captionPath = relativePath(track.path);
        let label = track.label;
        if (mode === 'dub' && !track.forced && !isClosedCaption(label) && /^(en|eng)(?:$|[-_])/.test(track.lang)) {
          const text = await fs.promises.readFile(path.join(directory, track.path), 'utf8').catch(() => '');
          label = subtitleLabel(label, parseSubtitleCues(text));
        }
        return { ...track, label, path: captionPath };
      }));
      modes[mode] = { path: videoPath, subtitles };
    }
    if (!modes.sub && !modes.dub) return null;
    const defaultMode = (manifest.defaultMode === 'dub' && modes.dub) || !modes.sub ? 'dub' : 'sub';
    return { defaultMode, modes };
  } catch {
    return null;
  }
}

export function deleteEpisodeManifest(file: string): boolean {
  const title = libraryTitleDirectory(file);
  if (!title || !isEpisodeManifest(file)) return false;
  const manifestPath = path.join(title, path.basename(file));
  const manifest = readManifest(manifestPath);
  fs.rmSync(manifestPath, { force: true });
  if (manifest) fs.rmSync(path.join(title, manifest.mediaDirectory), { recursive: true, force: true });
  return true;
}

/** Retire incomplete and superseded media directories once no player can be using them. */
export function sweepEpisodeMedia(): void {
  try {
    for (const folder of fs.readdirSync(DOWNLOAD_ROOT, { withFileTypes: true })) {
      if (!folder.isDirectory()) continue;
      const directory = path.join(DOWNLOAD_ROOT, folder.name);
      const files = fs.readdirSync(directory, { withFileTypes: true });
      const referenced = new Set(files.filter(file => file.isFile() && isEpisodeManifest(file.name))
        .map(file => readManifest(path.join(directory, file.name))?.mediaDirectory));
      for (const file of files) {
        if (file.isDirectory() && isOwnedMediaDirectory(file.name) && !referenced.has(file.name)) {
          fs.rmSync(path.join(directory, file.name), { recursive: true, force: true });
        }
      }
    }
  } catch { /* The library can still open if a directory is unreadable. */ }
}
