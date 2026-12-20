import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore } from '../store/historyStore';

/** Re-key favourites and history saved under an IMDb id to the title's TMDB record. */
export function adoptTmdbRecord(imdbId: string, data: any) {
  const id = String(data.id);
  const title: string = data.title || data.name;

  useFavoritesStore.setState(s => {
    if (!s.favorites.some(f => f.id === imdbId)) return s;
    if (s.favorites.some(f => f.id === id)) return { favorites: s.favorites.filter(f => f.id !== imdbId) };
    return {
      favorites: s.favorites.map(f => f.id !== imdbId ? f : {
        id,
        addedAt: f.addedAt,
        media_type: data.media_type,
        title,
        name: data.name,
        poster_path: data.poster_path,
        backdrop_path: data.backdrop_path,
        overview: data.overview,
        vote_average: data.vote_average,
        release_date: data.release_date,
        first_air_date: data.first_air_date,
      }),
    };
  });

  useHistoryStore.setState(s => ({
    history: s.history.map(h => h.id !== imdbId && !h.aliases?.includes(imdbId) ? h : {
      ...h,
      id,
      aliases: [...new Set([...(h.aliases || []), String(h.id), imdbId])].filter(a => a !== id),
      type: data.media_type,
      title,
      thumbnail: data.poster_path || h.thumbnail,
      backdrop: data.backdrop_path || h.backdrop,
    }),
  }));
}
