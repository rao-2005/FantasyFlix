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
  /** True local file path for offline playback */
  localUri?: string;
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
