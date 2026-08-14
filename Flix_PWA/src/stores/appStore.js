/**
 * App Store — Zustand + localStorage persistence.
 * Favorites, genres, languages, platforms, onboarding, dark mode, theme.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export const useAppStore = create(
  persist(
    (set, get) => ({
      hasOnboarded: false,
      isDarkMode: true,
      selectedGenreIds: [],
      selectedLanguageIds: [],
      selectedPlatformIds: [],
      activePlatform: null,
      activeLanguage: null,
      favoriteMovies: [],
      themeId: 'midnight',

      setHasOnboarded: (status) => set({ hasOnboarded: status }),
      setActivePlatform: (platformId) => set({ activePlatform: platformId }),
      setActiveLanguage: (languageId) => set({ activeLanguage: languageId }),
      setTheme: (id) => set({ themeId: id }),
      toggleDarkMode: () => set((state) => ({ isDarkMode: !state.isDarkMode })),

      toggleGenre: (genreId) => set((state) => {
        const isSelected = state.selectedGenreIds.includes(genreId);
        if (isSelected) {
          const newGenreIds = state.selectedGenreIds.filter(id => id !== genreId);
          return newGenreIds.length === 0 ? { selectedGenreIds: newGenreIds, selectedLanguageIds: [] } : { selectedGenreIds: newGenreIds };
        }
        return { selectedGenreIds: [...state.selectedGenreIds, genreId] };
      }),

      toggleLanguage: (languageId) => set((state) => {
        const isSelected = state.selectedLanguageIds.includes(languageId);
        return isSelected
          ? { selectedLanguageIds: state.selectedLanguageIds.filter(id => id !== languageId) }
          : { selectedLanguageIds: [...state.selectedLanguageIds, languageId] };
      }),

      togglePlatform: (platformId) => set((state) => {
        const isSelected = state.selectedPlatformIds.includes(platformId);
        return isSelected
          ? { selectedPlatformIds: state.selectedPlatformIds.filter(id => id !== platformId) }
          : { selectedPlatformIds: [...state.selectedPlatformIds, platformId] };
      }),

      toggleFavorite: (movie) => set((state) => {
        const isFav = state.favoriteMovies.some(m => m.id === movie.id);
        return isFav
          ? { favoriteMovies: state.favoriteMovies.filter(m => m.id !== movie.id) }
          : { favoriteMovies: [...state.favoriteMovies, { ...movie, addedAt: Date.now() }] };
      }),

      isFavorite: (movieId) => get().favoriteMovies.some(m => m.id === movieId),
    }),
    {
      name: 'flix-pwa-app-storage',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
