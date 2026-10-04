
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface HistoryItem {
  id: string;              // movie/series ID
  type: 'movie' | 'tv';
  title: string;
  thumbnail: string;
  backdrop?: string;       // landscape backdrop / thumbnail
  progress: number;        // seconds watched
  duration: number;        // total duration in seconds
  lastWatchedAt: number;   // Date.now() — update this EVERY time

  // for series only:
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;

  // player state:
  selectedProvider?: string;      // e.g. "Cinesrc", "VaPlayer" etc — exact provider name
  selectedProviderId?: string;    // e.g. "cinesrc", "vaplayer" — exact provider ID
  selectedProviderIndex?: number; // index in provider list as backup
  selectedMirror?: number;        // 0-indexed mirror number
  selectedLanguage?: string;      // e.g. "Hindi", "English" etc — last selected audio language
}

interface HistoryState {
  history: HistoryItem[];
  addToHistory: (item: Partial<HistoryItem> & { id: string | number, type: 'movie' | 'tv' }) => void;
  updateItem: (id: string | number, updates: Partial<HistoryItem>) => void;
  removeFromHistory: (id: string | number) => void;
  getHistoryItem: (id: string | number) => HistoryItem | undefined;
  clearHistory: () => void;
}

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set, get) => ({
      history: [],

      addToHistory: (item) => {
        const now = Date.now();

        set((state) => {
          const stringId = String(item.id);
          const existing = state.history.find(h => String(h.id) === stringId);
          const updatedItem: HistoryItem = {
            id: stringId,
            type: existing?.type || item.type,
            title: item.title ?? existing?.title ?? '',
            thumbnail: item.thumbnail ?? existing?.thumbnail ?? '',
            backdrop: item.backdrop ?? existing?.backdrop,
            progress: item.progress ?? existing?.progress ?? 0,
            duration: item.duration ?? existing?.duration ?? 0,
            lastWatchedAt: now,

            seasonNumber: item.seasonNumber ?? existing?.seasonNumber,
            episodeNumber: item.episodeNumber ?? existing?.episodeNumber,
            episodeTitle: item.episodeTitle ?? existing?.episodeTitle,

            selectedProvider: item.selectedProvider ?? existing?.selectedProvider,
            selectedProviderId: item.selectedProviderId ?? existing?.selectedProviderId,
            selectedProviderIndex: item.selectedProviderIndex ?? existing?.selectedProviderIndex,
            selectedMirror: item.selectedMirror ?? existing?.selectedMirror ?? 0,
            selectedLanguage: item.selectedLanguage ?? existing?.selectedLanguage,
          };

          const filtered = state.history.filter((h) => String(h.id) !== stringId);
          return { history: [updatedItem, ...filtered].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt) };
        });
      },

      updateItem: (id, updates) => {
        set((state) => {
          const stringId = String(id);
          const index = state.history.findIndex(h => String(h.id) === stringId);
          if (index === -1) return state;
          const updated = [...state.history];
          updated[index] = { ...updated[index], ...updates };
          return { history: updated };
        });
      },

      removeFromHistory: (id) => {
        set((state) => ({
          history: state.history.filter((h) => String(h.id) !== String(id))
        }));
      },

      getHistoryItem: (id) => {
        return (get().history || []).find(h => String(h.id) === String(id));
      },

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'watch-history-storage',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
