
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
  /** Subtitle URL */
  subtitleUrl?: string;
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
        set((state) => ({
          downloads: state.downloads.map((d) =>
            d.key === key ? { ...d, ...data } : d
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
