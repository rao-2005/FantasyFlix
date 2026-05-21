import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface SearchHistoryState {
  history: string[];
  addToHistory: (query: string) => void;
  removeFromHistory: (query: string) => void;
  clearHistory: () => void;
}

export const useSearchHistoryStore = create<SearchHistoryState>()(
  persist(
    (set) => ({
      history: [],
      
      addToHistory: (query) => {
        if (!query.trim()) return;
        set((state) => {
          // Remove if already exists to move to top
          const filtered = state.history.filter((q) => q.toLowerCase() !== query.toLowerCase());
          // Keep only last 20 items
          return { history: [query.trim(), ...filtered].slice(0, 20) };
        });
      },

      removeFromHistory: (query) => {
        set((state) => ({
          history: state.history.filter((q) => q !== query)
        }));
      },

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'search-history-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
