import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Movie } from '../api/tmdb';
import { ThemeID } from '../constants/theme';

export type FavoriteMovie = Movie & { addedAt?: number };

interface AppState {
  hasOnboarded: boolean;
  isDarkMode: boolean;
  selectedGenreIds: number[];
  selectedLanguageIds: string[];
  selectedPlatformIds: string[];
  activePlatform: string | null;
  activeLanguage: string | null;
  favoriteMovies: FavoriteMovie[];
  themeId: ThemeID;
  setHasOnboarded: (status: boolean) => void;
  setActivePlatform: (platformId: string | null) => void;
  setActiveLanguage: (languageId: string | null) => void;
  setTheme: (id: ThemeID) => void;
  toggleDarkMode: () => void;
  toggleGenre: (genreId: number) => void;
  toggleLanguage: (languageId: string) => void;
  togglePlatform: (platformId: string) => void;
  toggleFavorite: (movie: Movie) => void;
  isFavorite: (movieId: number) => boolean;
}

export const useAppStore = create<AppState>()(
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
      themeId: 'default',
      
      setHasOnboarded: (status) => set({ hasOnboarded: status }),
      setActivePlatform: (platformId) => set({ activePlatform: platformId }),
      setActiveLanguage: (languageId) => set({ activeLanguage: languageId }),
      setTheme: (id) => set({ themeId: id }),
      toggleDarkMode: () => set((state) => ({ isDarkMode: !state.isDarkMode })),
      
      toggleGenre: (genreId) => set((state) => {
        const isSelected = state.selectedGenreIds.includes(genreId);
        if (isSelected) {
          const newGenreIds = state.selectedGenreIds.filter(id => id !== genreId);
          if (newGenreIds.length === 0) {
            return { selectedGenreIds: newGenreIds, selectedLanguageIds: [] };
          }
          return { selectedGenreIds: newGenreIds };
        } else {
          return { selectedGenreIds: [...state.selectedGenreIds, genreId] };
        }
      }),

      toggleLanguage: (languageId) => set((state) => {
        const isSelected = state.selectedLanguageIds.includes(languageId);
        if (isSelected) {
          return { selectedLanguageIds: state.selectedLanguageIds.filter(id => id !== languageId) };
        } else {
          return { selectedLanguageIds: [...state.selectedLanguageIds, languageId] };
        }
      }),

      togglePlatform: (platformId) => set((state) => {
        const isSelected = state.selectedPlatformIds.includes(platformId);
        if (isSelected) {
          return { selectedPlatformIds: state.selectedPlatformIds.filter(id => id !== platformId) };
        } else {
          return { selectedPlatformIds: [...state.selectedPlatformIds, platformId] };
        }
      }),
      
      toggleFavorite: (movie) => set((state) => {
        const isFav = state.favoriteMovies.some(m => m.id === movie.id);
        if (isFav) {
          return { favoriteMovies: state.favoriteMovies.filter(m => m.id !== movie.id) };
        } else {
          return { favoriteMovies: [...state.favoriteMovies, { ...movie, addedAt: Date.now() }] };
        }
      }),
      
      isFavorite: (movieId) => get().favoriteMovies.some(m => m.id === movieId),
    }),
    {
      name: 'movie-app-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
