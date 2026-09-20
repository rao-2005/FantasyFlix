import AsyncStorage from '@react-native-async-storage/async-storage';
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
  progress?: number;
  status?: 'downloading' | 'completed' | 'error';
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
    }
  )
);

/** Build a vidvault URL for the given media */
export function buildVidVaultUrl(params: {
  tmdbId: number;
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
