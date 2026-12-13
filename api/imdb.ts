/**
 * IMDb / Cinemeta catalogue, for the titles TMDB does not carry.
 *
 * Regional releases are routinely missing from TMDB, and the phone only ever spoke TMDB numbers:
 * such a title could not be searched, opened, streamed or downloaded here at all, while the
 * desktop app has been serving them for a while. This is the phone side of that path, kept
 * deliberately close to the desktop implementation so the two stay comparable.
 *
 * Two upstreams, neither needing a key:
 *   - IMDb's instant-suggestion endpoint, for search. Undocumented, so every failure is swallowed
 *     and simply yields no extra results.
 *   - Cinemeta, for details. It is the only free source that answers by IMDb id with artwork and
 *     an episode list, and it is best effort: the gaps are filled in with neutral values below.
 *
 * Titles from here are keyed by their "tt…" id, so anything downstream must treat an id as
 * `number | string` and never do `Number(id)` on it.
 */
import axios from 'axios';
import { Movie } from './tmdb';

export interface ImdbSuggestionItem {
  id: string;        // e.g. "tt11053238"
  l: string;         // title
  y?: number;        // year
  s?: string;        // stars / crew
  i?: { imageUrl: string; width?: number; height?: number };
  q?: string;        // "feature", "TV series", …
  qid?: string;
}

/** True for an id that belongs to this path rather than to TMDB. */
export const isImdbId = (id: unknown): boolean =>
  typeof id === 'string' && /^tt\d+$/i.test(id.trim());

/** Searches IMDb's instant suggestions for movies and TV series. */
export async function searchImdb(query: string): Promise<Movie[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const firstChar = trimmed[0].toLowerCase();
    const cleanQuery = trimmed.replace(/[^a-zA-Z0-9 ]/g, '').replace(/\s+/g, '_').toLowerCase();
    const url = `https://v2.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanQuery)}.json`;

    const res = await axios.get(url, { timeout: 6000 });
    const items: ImdbSuggestionItem[] = res.data?.d || [];

    const parsed: Movie[] = items
      .filter((item) => {
        if (!item.id || !item.id.startsWith('tt')) return false;
        const q = (item.q || '').toLowerCase();
        const qid = (item.qid || '').toLowerCase();
        return (
          q.includes('feature') ||
          q.includes('series') ||
          q.includes('movie') ||
          qid.includes('movie') ||
          qid.includes('series')
        );
      })
      .map((item) => {
        const isTv =
          (item.q || '').toLowerCase().includes('series') ||
          (item.qid || '').toLowerCase().includes('series');
        const posterUrl = item.i?.imageUrl || '';
        return {
          id: item.id as any,            // a "tt…" id, deliberately not a number
          imdb_id: item.id,
          title: item.l,
          name: item.l,
          poster_path: posterUrl,
          backdrop_path: posterUrl,
          overview: item.s ? `Starring: ${item.s}` : '',
          release_date: item.y ? `${item.y}-01-01` : '',
          first_air_date: item.y ? `${item.y}-01-01` : '',
          vote_average: 7.0,
          genre_ids: [],
          media_type: isTv ? 'tv' : 'movie',
        } as unknown as Movie;
      });

    const seen = new Set<string>();
    const combined: Movie[] = [];
    for (const item of parsed) {
      const idStr = String(item.id);
      if (!seen.has(idStr)) {
        seen.add(idStr);
        combined.push(item);
      }
    }
    return combined;
  } catch (err) {
    console.warn('[IMDb] Search failed:', err);
    return [];
  }
}

/**
 * Details for an IMDb title, shaped exactly like a TMDB details payload.
 *
 * For a series, Cinemeta's flat `videos[]` is folded into TMDB's `seasons[]` so the details
 * screen and the episode list need no special case for these titles.
 */
export async function fetchImdbDetails(
  imdbId: string,
  type: 'movie' | 'tv' = 'movie'
): Promise<any> {
  const cleanId = imdbId.startsWith('tt') ? imdbId : `tt${imdbId}`;

  let cinemetaData: any = null;
  try {
    const cinemetaType = type === 'tv' ? 'series' : 'movie';
    const res = await axios.get(
      `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${cleanId}.json`,
      { timeout: 8000 }
    );
    cinemetaData = res.data?.meta;
  } catch (err) {
    console.warn(`[IMDb] Cinemeta fetch failed for ${cleanId}:`, err);
  }

  // Poster fallback: ask IMDb's suggestions when Cinemeta has no artwork.
  let posterUrl = cinemetaData?.poster || '';
  let backdropUrl = cinemetaData?.background || posterUrl;
  if (!posterUrl) {
    try {
      const firstChar = cleanId[0].toLowerCase();
      const res = await axios.get(
        `https://v2.sg.media-imdb.com/suggestion/${firstChar}/${cleanId}.json`,
        { timeout: 4000 }
      );
      const match = res.data?.d?.find((item: any) => item.id === cleanId);
      if (match?.i?.imageUrl) {
        posterUrl = match.i.imageUrl;
        if (!backdropUrl) backdropUrl = match.i.imageUrl;
      }
    } catch {}
  }

  // Cinemeta: [{season, episode, name, overview, thumbnail, …}]
  // TMDB:     [{season_number, episode_count, episodes: [{episode_number, name, still_path, …}]}]
  let seasons: any[] = [];
  let numberOfSeasons = 1;

  if (type === 'tv' && Array.isArray(cinemetaData?.videos)) {
    const seasonMap = new Map<number, any[]>();

    for (const v of cinemetaData.videos as any[]) {
      const s = v.season ?? 0;
      const e = v.episode ?? v.number ?? 0;
      if (s === 0 || e === 0) continue;     // specials / unnumbered
      if (!seasonMap.has(s)) seasonMap.set(s, []);
      seasonMap.get(s)!.push({
        episode_number: e,
        name: v.name || `Episode ${e}`,
        overview: v.overview || v.description || '',
        still_path: v.thumbnail || null,
        air_date: v.firstAired || v.released || null,
        vote_average: parseFloat(v.rating || '0') || 0,
      });
    }

    if (seasonMap.size === 0) {
      // Everything was season 0: show it as season 1 rather than nothing.
      for (const v of cinemetaData.videos as any[]) {
        const e = v.episode ?? v.number ?? 0;
        if (e === 0) continue;
        if (!seasonMap.has(1)) seasonMap.set(1, []);
        seasonMap.get(1)!.push({
          episode_number: e,
          name: v.name || `Episode ${e}`,
          overview: v.overview || v.description || '',
          still_path: v.thumbnail || null,
          air_date: v.firstAired || v.released || null,
        });
      }
    }

    seasons = Array.from(seasonMap.keys())
      .sort((a, b) => a - b)
      .map((s) => {
        const eps = seasonMap.get(s)!.sort((a: any, b: any) => a.episode_number - b.episode_number);
        return {
          season_number: s,
          episode_count: eps.length,
          episodes: eps,
          name: `Season ${s}`,
          poster_path: posterUrl,
        };
      });

    numberOfSeasons = seasons.length || 1;
  }

  const title = cinemetaData?.name || cleanId;
  const overview = cinemetaData?.description || '';
  const year = cinemetaData?.year || cinemetaData?.releaseInfo || '';
  const releaseDate = year ? `${String(year).slice(0, 4)}-01-01` : '';
  const ratingStr = cinemetaData?.imdbRating;
  const voteAverage = ratingStr ? parseFloat(ratingStr) : 0;

  const genres = (cinemetaData?.genres || []).map((g: string, idx: number) => ({
    id: idx + 1,
    name: g,
  }));
  const cast = (cinemetaData?.cast || []).map((actorName: string) => ({
    name: actorName,
    character: '',
    profile_path: null,
  }));
  const runtimeMinutes = parseInt(String(cinemetaData?.runtime || ''), 10) || 0;

  return {
    id: cleanId,
    imdb_id: cleanId,
    external_ids: { imdb_id: cleanId },
    title,
    name: title,
    overview,
    poster_path: posterUrl,
    backdrop_path: backdropUrl,
    release_date: releaseDate,
    first_air_date: releaseDate,
    vote_average: voteAverage,
    vote_count: 0,
    genres,
    runtime: runtimeMinutes,
    status: cinemetaData?.status || 'Released',
    tagline: cinemetaData?.tagline || '',
    media_type: type,
    number_of_seasons: type === 'tv' ? numberOfSeasons : undefined,
    seasons: type === 'tv' ? seasons : undefined,
    credits: {
      cast,
      crew: (cinemetaData?.director || []).map((d: string) => ({ name: d, job: 'Director' })),
    },
    /** Marks the payload as coming from here, for anything that wants to know. */
    __source: 'imdb',
  };
}
