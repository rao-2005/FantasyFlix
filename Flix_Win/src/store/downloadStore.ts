
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface DownloadItem {
  /** Unique key: tmdbId_movie  or  tmdbId_tvS1E2 */
  key: string;
  tmdbId: number;
  title: string;
  poster_path: string;
  media_type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  episodeName?: string;
  /** The m3u8 or direct stream URL */
  streamUrl: string;
  /** Quality label e.g. "1080p", "720p" */
  quality?: string;
  /** Language label e.g. "English", "Hindi" */
  language?: string;
  /** Subtitle URL (remote; where it was fetched from) */
  subtitleUrl?: string;
  /** Path of the first subtitle file saved next to the video (older downloads have only this) */
  subtitleLocalPath?: string;
  /** Every subtitle track saved next to the video, for offline playback */
  subtitleTracks?: Array<{ label: string; lang: string; path: string }>;
  addedAt: number;
  /** True local file path for offline playback */
  localPath?: string;
  progress?: number;
  status?: 'queued' | 'downloading' | 'completed' | 'error' | 'cancelled';
  error?: string;
  /** Total bytes */
  totalBytes?: number;
  /** Downloaded bytes */
  downloadedBytes?: number;
  /** Speed in bytes/s */
  speed?: number;
  /** Provider that was used */
  providerId?: string;
  /** True while the transfer is paused on a lost network connection; it resumes by itself. */
  waitingForNetwork?: boolean;
  /** True once every byte is downloaded and the file is being assembled into its final form. */
  finalizing?: boolean;
  /**
   * Files from an earlier copy of this download that a re-download is replacing. The row owns
   * them until the new copy completes (main deletes them then) or the row is deleted; without
   * this, replacing a row orphaned the old files the moment the new attempt failed.
   */
  staleFiles?: string[];
}

interface DownloadState {
  downloads: DownloadItem[];
  addDownload: (item: Omit<DownloadItem, 'addedAt'>) => void;
  removeDownload: (key: string) => void;
  updateDownload: (key: string, data: Partial<DownloadItem>) => void;
  hasDownload: (key: string) => boolean;
  getDownload: (key: string) => DownloadItem | undefined;
  clearDownloads: () => void;
  clearCompleted: () => void;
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
        // Doing it here means every screen that reports progress gets it for free.
        if (data.status === 'cancelled') {
          set((state) => ({ downloads: state.downloads.filter((d) => d.key !== key) }));
          return;
        }
        set((state) => ({
          downloads: state.downloads.map((d) =>
            d.key === key
              // Once the new copy is complete the old files have been deleted; stop tracking them.
              ? { ...d, ...data, ...(data.status === 'completed' ? { staleFiles: undefined } : {}) }
              : d
          ),
        }));
      },

      hasDownload: (key) => {
        return get().downloads.some((d) => d.key === key);
      },

      getDownload: (key) => {
        return get().downloads.find((d) => d.key === key);
      },

      clearDownloads: () => set({ downloads: [] }),

      clearCompleted: () => {
        set((state) => ({
          downloads: state.downloads.filter(
            (d) => d.status !== 'completed' && d.status !== 'error' && d.status !== 'cancelled'
          ),
        }));
      },
    }),
    {
      name: 'downloads-storage',
      storage: createJSONStorage(() => localStorage),
      // On launch, drop anything that cannot be real any more: cancelled rows from older
      // versions, and downloads that were still queued or running when the app last closed
      // (the process that was running them is gone, so they would sit there as ghosts).
      merge: (persisted: any, current) => ({
        ...current,
        ...(persisted ?? {}),
        downloads: ((persisted?.downloads ?? []) as DownloadItem[])
          .filter((d) => d.status !== 'cancelled')
          .flatMap((d): DownloadItem[] => {
            if (d.status !== 'queued' && d.status !== 'downloading') return [d];
            // Interrupted by closing the app. With nothing else on disk to account for, drop it;
            // if it was replacing an earlier copy, keep a visible row that still owns those files
            // so deleting it cleans them up instead of leaving them behind.
            return d.staleFiles?.length
              ? [{ ...d, status: 'error', error: 'Interrupted when the app closed', speed: 0, waitingForNetwork: false, finalizing: false }]
              : [];
          }),
      }),
    }
  )
);

/** Build a canonical download key */
export function buildDownloadKey(params: {
  tmdbId: number;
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

/** Build a series folder key (groups all episodes of a show) */
export function buildSeriesKey(tmdbId: number): string {
  return `series_${tmdbId}`;
}
