/**
 * History Store — Watch history with progress tracking.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export const useHistoryStore = create(
  persist(
    (set, get) => ({
      history: [],

      addToHistory: (item) => {
        const now = Date.now();
        set((state) => {
          const stringId = String(item.id);
          const existing = state.history.find(h => String(h.id) === stringId);
          const updatedItem = {
            id: stringId,
            type: existing?.type || item.type,
            title: item.title ?? existing?.title ?? '',
            thumbnail: item.thumbnail ?? existing?.thumbnail ?? '',
            progress: item.progress ?? existing?.progress ?? 0,
            duration: item.duration ?? existing?.duration ?? 0,
            lastWatchedAt: now,
            seasonNumber: item.seasonNumber ?? existing?.seasonNumber,
            episodeNumber: item.episodeNumber ?? existing?.episodeNumber,
            selectedProvider: item.selectedProvider ?? existing?.selectedProvider,
            selectedProviderIndex: item.selectedProviderIndex ?? existing?.selectedProviderIndex,
          };
          const filtered = state.history.filter(h => String(h.id) !== stringId);
          return { history: [updatedItem, ...filtered].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt) };
        });
      },

      removeFromHistory: (id) => {
        set((state) => ({ history: state.history.filter(h => String(h.id) !== String(id)) }));
      },

      getHistoryItem: (id) => get().history.find(h => String(h.id) === String(id)),

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'flix-pwa-watch-history',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
