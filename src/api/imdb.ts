import axios from 'axios';
import { Movie } from './tmdb';

export interface ImdbSuggestionItem {
  id: string; // e.g. "tt11053238"
  l: string;  // title
  y?: number; // year
  s?: string; // stars / crew
  i?: {
    imageUrl: string;
    width?: number;
    height?: number;
  };
  q?: string; // "feature", "TV series", etc.
  qid?: string;
}

/**
 * Searches IMDb's instant suggestions for movies and TV series
 */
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
        // Keep feature films, movies, and TV series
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
        const isTv = (item.q || '').toLowerCase().includes('series') || (item.qid || '').toLowerCase().includes('series');
        const posterUrl = item.i?.imageUrl || '';
        return {
          id: item.id,
          imdb_id: item.id,
          title: item.l,
          name: item.l,
          poster_path: posterUrl,
          backdrop_path: posterUrl,
          overview: item.s ? `Starring: ${item.s}` : '',
          release_date: item.y ? String(item.y) : '',
          first_air_date: item.y ? String(item.y) : '',
          vote_average: 0,
          genre_ids: [],
          media_type: isTv ? 'tv' : 'movie',
        };
      });

    // Dedupe results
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
 * Fetches comprehensive metadata for an IMDb title using Cinemeta + IMDb suggestions.
 * For TV series, converts Cinemeta's flat `videos[]` array into the TMDB-compatible
 * `seasons[]` structure so MediaDetails can display all seasons and episodes correctly.
 */
export async function fetchImdbDetails(imdbId: string, type: 'movie' | 'tv' = 'movie'): Promise<any> {
  const cleanId = imdbId.startsWith('tt') ? imdbId : `tt${imdbId}`;

  // 1. Fetch Cinemeta metadata
  let cinemetaData: any = null;
  try {
    const cinemetaType = type === 'tv' ? 'series' : 'movie';
    const res = await axios.get(`https://v3-cinemeta.strem.io/meta/${cinemetaType}/${cleanId}.json`, {
      timeout: 8000,
    });
    cinemetaData = res.data?.meta;
  } catch (err) {
    console.warn(`[IMDb] Cinemeta fetch failed for ${cleanId}:`, err);
  }

  // 3. Fallback for poster image: query IMDb suggestions if Cinemeta has no poster
  let posterUrl = cinemetaData?.poster || '';
  let backdropUrl = cinemetaData?.background || posterUrl;

  if (!posterUrl) {
    try {
      const firstChar = cleanId[0].toLowerCase();
      const res = await axios.get(`https://v2.sg.media-imdb.com/suggestion/${firstChar}/${cleanId}.json`, {
        timeout: 4000,
      });
      const match = res.data?.d?.find((item: any) => item.id === cleanId);
      if (match?.i?.imageUrl) {
        posterUrl = match.i.imageUrl;
        if (!backdropUrl) backdropUrl = match.i.imageUrl;
      }
    } catch {}
  }

  // 4. Parse Cinemeta `videos` into TMDB-compatible seasons structure
  //    Cinemeta returns a flat array: [{season, episode, name, overview, thumbnail, ...}]
  //    TMDB expects: [{season_number, episode_count, episodes: [{episode_number, name, overview, still_path}]}]
  let seasons: any[] = [];
  let numberOfSeasons = 1;

  if (type === 'tv' && cinemetaData?.videos && Array.isArray(cinemetaData.videos)) {
    // Group episodes by season, excluding season 0 (specials/extras) unless it's all we have
    const seasonMap = new Map<number, any[]>();

    for (const v of cinemetaData.videos as any[]) {
      const s = v.season ?? 0;
      const e = v.episode ?? v.number ?? 0;
      if (s === 0 || e === 0) continue; // skip specials/invalid
      if (!seasonMap.has(s)) seasonMap.set(s, []);
      seasonMap.get(s)!.push({
        episode_number: e,
        name: v.name || `Episode ${e}`,
        overview: v.overview || v.description || '',
        // Cinemeta provides episode thumbnails at episodes.metahub.space
        still_path: v.thumbnail || null,
        air_date: v.firstAired || v.released || null,
        vote_average: parseFloat(v.rating || '0') || 0,
      });
    }

    if (seasonMap.size === 0) {
      // All entries were season 0 — include them as season 1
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

    // Sort season numbers, sort episodes within each season
    const sortedSeasonNums = Array.from(seasonMap.keys()).sort((a, b) => a - b);
    seasons = sortedSeasonNums.map(s => {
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

  // 5. Assemble standard MediaDetails payload
  const title = cinemetaData?.name || cleanId;
  const overview = cinemetaData?.description || '';

  // Full date when Cinemeta has one, otherwise the bare year. Never an invented 1 January: the
  // release gate treats a bare year as unknown, and the details page shows it as just the year.
  const year = String(cinemetaData?.year || cinemetaData?.releaseInfo || '').match(/\d{4}/)?.[0] || '';
  const releaseDate = String(cinemetaData?.released || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0] || year;

  const ratingStr = cinemetaData?.imdbRating;
  const voteAverage = parseFloat(ratingStr) || 0;

  const genres = (cinemetaData?.genres || []).map((g: string, idx: number) => ({
    id: idx + 1,
    name: g,
  }));

  const cast = (cinemetaData?.cast || []).map((actorName: string) => ({
    name: actorName,
    character: 'Cast',
    profile_path: null,
  }));

  const runtimeMinutes = parseInt(String(cinemetaData?.runtime || ''), 10) || undefined;

  return {
    id: cleanId,
    imdb_id: cleanId,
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
    // TV-specific: TMDB-compatible seasons structure populated from Cinemeta videos
    number_of_seasons: type === 'tv' ? numberOfSeasons : undefined,
    seasons: type === 'tv' ? seasons : undefined,
    credits: {
      cast,
      crew: (cinemetaData?.director || []).map((d: string) => ({
        name: d,
        job: 'Director',
      })),
    },
  };
}
