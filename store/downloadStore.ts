import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** One stream a download can use, as saved with the row so it can be resumed (no cookies). */
export interface SavedStream {
  url: string;
  kind: 'hls' | 'mp4';
  headers?: Record<string, string>;
  embedUrl: string;
  source: string;
  language?: string;
  subtitles?: { url: string; label?: string; lang?: string }[];
}

/**
 * Everything needed to run (or resume) a download again, saved with its row: the queue is rebuilt
 * from these, so nothing depends on a loop in memory.
 */
export interface DownloadRequest {
  providerId?: string;
  imdbId?: string;
  /** Exact audio track label ("Russian (SET Russia)") or language the user chose. */
  language?: string;
  /** Tallest video height chosen. */
  maxHeight?: number;
  /** Every subtitle language chosen. */
  subtitleLangs?: string[];
  /** Streams the picker found for this episode, tried first. */
  source?: { providerId: string; providerName: string; candidates: SavedStream[]; languages: string[]; subtitles: SavedStream['subtitles'] };
  /** The stream the current run is using (what a resume tries first). */
  chosen?: SavedStream;
  /** Files of an earlier copy this download replaces; removed only once the new one is in place. */
  staleFiles?: string[];
  /** Queue position; lower runs first. */
  order: number;
  /** Set by Resume: the next run continues the kept part instead of starting over. */
  resuming?: boolean;
  /** Direct MP4: what identified the file the kept bytes came from. */
  mp4?: { total: number; etag?: string; lastModified?: string };
  /** The video is in place and only the subtitle step is left. */
  videoReady?: boolean;
}

export interface DownloadItem {
  /** Unique key: tmdbId_movie  or  tmdbId_tvS1E2 */
  key: string;
  tmdbId: number | string;
  title: string;
  poster_path: string;
  media_type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  /** The vidvault URL that opens the quality-picker page */
  downloadUrl: string;
  addedAt: number;
  /** True local file path for offline playback (single file, or index.m3u8 for HLS) */
  localUri?: string;
  /** Folder holding HLS segments + playlist — delete this whole dir to remove */
  folderUri?: string;
  /** Size of the finished file in bytes (set when the download completes) */
  sizeBytes?: number;
  /** Runtime of an HLS download in seconds (from EXTINF sums) */
  durationSeconds?: number;
  /** 0..1 */
  progress?: number;
  /** 'cancelled' is transient: updateDownload removes the row instead of storing it. */
  status?: 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled';
  /** What a running download is doing: queued behind another extraction, finding the stream, transferring, or moving files into place. */
  stage?: 'waiting' | 'finding' | 'downloading' | 'finalizing';
  /** Why the download failed, for the user. */
  error?: string;
  /** A note shown with the row (a paused download that could not continue, a restart). */
  note?: string;
  /** What is needed to run or resume the download again. */
  request?: DownloadRequest;
  /** Bytes received so far (running downloads). */
  downloadedBytes?: number;
  /** Estimated total size; exact only once finished. */
  totalBytes?: number;
  /** Smoothed transfer speed in bytes/s. */
  speed?: number;
  /** True while the transfer is paused on a lost connection; it resumes by itself. */
  waitingForNetwork?: boolean;
  /** Audio language of the download, when the stream offered a choice. */
  language?: string;
  /** Video quality label, e.g. "1080p". */
  quality?: string;
  /** Subtitle file of downloads made before several could be saved; newer ones use `subtitles`. */
  subtitleUri?: string;
  /** Subtitle files saved with the download (.vtt or .srt), in the order they were picked. */
  subtitles?: { label: string; lang: string; uri: string }[];
}

interface DownloadState {
  downloads: DownloadItem[];
  addDownload: (item: Omit<DownloadItem, 'addedAt'>) => void;
  removeDownload: (key: string) => void;
  updateDownload: (key: string, data: Partial<DownloadItem>) => void;
  hasDownload: (key: string) => boolean;
  clearDownloads: () => void;
}

export const useDownloadStore = create<DownloadState>()(
  persist(
    (set, get) => ({
      downloads: [],

      addDownload: (item) => {
        const newItem: DownloadItem = { ...item, addedAt: Date.now() };
        set((state) => {
          const filtered = state.downloads.filter((d) => d.key !== item.key);
          return { downloads: [newItem, ...filtered] };
        });
      },

      removeDownload: (key) => {
        set((state) => ({
          downloads: state.downloads.filter((d) => d.key !== key),
        }));
      },

      updateDownload: (key, data) => {
        // A cancelled download leaves no trace: it is removed, not kept as a "cancelled" row.
        if (data.status === 'cancelled') {
          set((state) => ({ downloads: state.downloads.filter((d) => d.key !== key) }));
          return;
        }
        set((state) => ({
          downloads: state.downloads.map((d) => 
            d.key === key ? { ...d, ...data } : d
          ),
        }));
      },

      hasDownload: (key) => {
        return get().downloads.some((d) => d.key === key);
      },

      clearDownloads: () => set({ downloads: [] }),
    }),
    {
      name: 'downloads-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // A row still "downloading" when the app starts was cut off when the app last closed: the
      // work that was running it is gone (its temporary files are swept on launch). Show it as
      // failed so it can be retried, instead of a progress bar that never moves.
      // A row with what it needs to run again comes back as Paused with its progress, to be
      // resumed by the user. Older rows without that are failed, as before.
      merge: (persisted: any, current) => ({
        ...current,
        ...(persisted ?? {}),
        downloads: ((persisted?.downloads ?? []) as DownloadItem[])
          .filter((d) => d.status !== 'cancelled')
          .map((d) => d.status !== 'downloading'
            ? d
            : d.request
              ? { ...d, status: 'paused' as const, note: 'Paused when the app closed', stage: undefined, speed: 0, waitingForNetwork: false }
              : { ...d, status: 'error' as const, error: 'Interrupted when the app closed', stage: undefined, speed: 0, waitingForNetwork: false, progress: 0 }),
      }),
    }
  )
);

/** Build a vidvault URL for the given media */
export function buildVidVaultUrl(params: {
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const { tmdbId, mediaType, season, episode } = params;
  if (mediaType === 'tv') {
    return `https://vidvault.ru/tv/${tmdbId}${season}/${episode}`;
  }
  return `https://vidvault.ru/movie/${tmdbId}`;
}

/** Build a canonical download key */
export function buildDownloadKey(params: {
  /** TMDB id, or an IMDb "tt…" id for a title TMDB does not carry. */
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const { tmdbId, mediaType, season, episode } = params;
  if (mediaType === 'tv') {
    return `${tmdbId}_tv_s${season}e${episode}`;
  }
  return `${tmdbId}_movie`;
}

/** Human-readable byte size: "1.24 GB", "843 MB", "500 KB". Empty when 0. */
export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / 1024 / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / 1024 / 1024;
  if (mb >= 1) return `${mb.toFixed(0)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Human-readable runtime from seconds: "43 min". Empty when unknown. */
export function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return '';
  const totalMin = Math.round(seconds / 60);
  return `${totalMin} min`;
}
