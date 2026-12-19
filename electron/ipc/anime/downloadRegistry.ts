/**
 * Shared registry for all active downloads (AnimeTosho + video-provider streams).
 *
 * Both download paths register into the SAME map and broadcast through the SAME
 * `downloads:progress` channel, because the renderer's download store replaces
 * its entire map on every broadcast — two independent broadcasters would clobber
 * each other's entries.
 */

import { app, BrowserWindow } from 'electron';
import fs from 'fs';
import path from 'path';
import type http from 'http';

export const DOWNLOAD_ROOT = path.join(app.getPath('userData'), 'AnimeDownloads');

if (!fs.existsSync(DOWNLOAD_ROOT)) {
  fs.mkdirSync(DOWNLOAD_ROOT, { recursive: true });
}

export function safeFilename(input: string): string {
  return input.replace(/[^a-zA-Z0-9._\- ]/g, '').trim().substring(0, 100);
}

export interface ActiveDownload {
  id: string;
  animeTitle: string;
  episodeNumber: number;
  quality: string;
  progress: number;
  status: 'queued' | 'downloading' | 'paused' | 'done' | 'error' | 'cancelled';
  /** 'AnimeTosho' or the video provider id — surfaced in the UI. */
  source?: string;
  error?: string;
  localPath: string;
  coverPath?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  speed?: number; // bytes per second
  waitingForNetwork?: boolean;
  finalizing?: boolean;
}

export interface DownloadEntry {
  data: ActiveDownload;
  /** AnimeTosho path: the raw http request + file stream (destroyed on cancel). */
  req?: http.ClientRequest;
  stream?: fs.WriteStream;
  /** Stream path: aborts the in-flight HLS/mp4 fetch on cancel. */
  abort?: AbortController;
  destination?: string;
}

export const activeDownloads = new Map<string, DownloadEntry>();

export function getMainWindow(): BrowserWindow | null {
  const windows = BrowserWindow.getAllWindows();
  return windows.length > 0 ? windows[0] : null;
}

export function broadcastProgress(): void {
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    const payloads = Array.from(activeDownloads.values()).map(d => d.data);
    win.webContents.send('anime:downloads:progress', payloads);
  }
}
