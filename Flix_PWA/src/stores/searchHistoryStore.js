/**
 * Search History Store — recent search queries.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export const useSearchHistoryStore = create(
  persist(
    (set) => ({
      history: [],

      addToHistory: (query) => {
        if (!query.trim()) return;
        set((state) => {
          const filtered = state.history.filter(q => q.toLowerCase() !== query.toLowerCase());
          return { history: [query.trim(), ...filtered].slice(0, 20) };
        });
      },

      removeFromHistory: (query) => {
        set((state) => ({ history: state.history.filter(q => q !== query) }));
      },

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'flix-pwa-search-history',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
