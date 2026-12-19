import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { MediaKind } from '../types/media';

export interface FavoriteItem {
  id: string;
  media_type: MediaKind;
  title: string;
  name?: string;
  poster_path?: string;
  backdrop_path?: string;
  overview?: string;
  vote_average?: number;
  release_date?: string;
  first_air_date?: string;
  addedAt: number;
}

interface FavoritesState {
  favorites: FavoriteItem[];
  addFavorite: (item: any) => void;
  removeFavorite: (id: string | number) => void;
  toggleFavorite: (item: any) => boolean; // returns new isFav state
  isFavorite: (id: string | number | undefined | null) => boolean;
  clearFavorites: () => void;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set, get) => ({
      favorites: [],

      addFavorite: (item: any) => {
        if (!item || item.id === undefined || item.id === null) return;
        const stringId = String(item.id);
        // An explicit media_type always wins. Anime carries both `name` and an
        // air date, so the inference below would otherwise label it 'tv'.
        const mediaType = (item.media_type || (item.first_air_date || item.name ? 'tv' : 'movie')) as MediaKind;
        const displayTitle = item.title || item.name || 'Untitled';

        set((state) => {
          if (state.favorites.some((f) => String(f.id) === stringId)) {
            return state; // Already in favorites
          }

          const newFavorite: FavoriteItem = {
            id: stringId,
            media_type: mediaType,
            title: displayTitle,
            name: item.name,
            poster_path: item.poster_path,
            backdrop_path: item.backdrop_path,
            overview: item.overview,
            vote_average: item.vote_average,
            release_date: item.release_date,
            first_air_date: item.first_air_date,
            addedAt: Date.now(),
          };

          return { favorites: [newFavorite, ...state.favorites] };
        });
      },

      removeFavorite: (id: string | number) => {
        const stringId = String(id);
        set((state) => ({
          favorites: state.favorites.filter((f) => String(f.id) !== stringId),
        }));
      },

      toggleFavorite: (item: any) => {
        if (!item || item.id === undefined || item.id === null) return false;
        const stringId = String(item.id);
        const exists = get().favorites.some((f) => String(f.id) === stringId);

        if (exists) {
          get().removeFavorite(stringId);
          return false;
        } else {
          get().addFavorite(item);
          return true;
        }
      },

      isFavorite: (id: string | number | undefined | null) => {
        if (id === undefined || id === null) return false;
        const stringId = String(id);
        return get().favorites.some((f) => String(f.id) === stringId);
      },

      clearFavorites: () => set({ favorites: [] }),
    }),
    {
      name: 'fantasyflix_local_favorites',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
