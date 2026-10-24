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
 * Curated Coastalwood (Tulu Cinema) Hits
 * Complete metadata, IMDb IDs, and verified Amazon IMDb posters
 */
export const COASTALWOOD_TULU_HITS: Movie[] = [
  {
    id: 'tt11053238',
    imdb_id: 'tt11053238',
    title: 'Girgit',
    name: 'Girgit',
    overview: 'The film is a laughter and roller coaster ride, where a young man falls in love with the girl of his dreams and has to navigate hilarious situations to win her over.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BMDZlNDU2MGUtZjQxMi00NTljLWE3YjUtN2YwZmQzNGYzNDVmXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BMDZlNDU2MGUtZjQxMi00NTljLWE3YjUtN2YwZmQzNGYzNDVmXkEyXkFqcGc@._V1_.jpg',
    vote_average: 8.3,
    release_date: '2019-08-23',
    genre_ids: [35, 10749],
    media_type: 'movie',
  },
  {
    id: 'tt4511480',
    imdb_id: 'tt4511480',
    title: 'Chaali Polilu',
    name: 'Chaali Polilu',
    overview: 'Three good-for-nothing friends named Pandu, Damu, and Manju try various get-rich-quick schemes, ending up in a hilarious web of troubles.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BNzk2NDdiNzctNzBjNS00MjlmLWFiZWUtYTFlODMwODBjMTgxXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BNzk2NDdiNzctNzBjNS00MjlmLWFiZWUtYTFlODMwODBjMTgxXkEyXkFqcGc@._V1_.jpg',
    vote_average: 8.1,
    release_date: '2014-10-31',
    genre_ids: [35, 18],
    media_type: 'movie',
  },
  {
    id: 'tt3164130',
    imdb_id: 'tt3164130',
    title: 'Oriyardori Asal',
    name: 'Oriyardori Asal',
    overview: 'A milestone comedy blockbuster in Tulu cinema depicting the humorous rivalry, love story, and everyday misunderstandings of tenants in a traditional compound.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BYjM0YjU0MWItOTA5NS00MDc2LWIxMmYtNjc0NzkwNjRlNThjXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BYjM0YjU0MWItOTA5NS00MDc2LWIxMmYtNjc0NzkwNjRlNThjXkEyXkFqcGc@._V1_.jpg',
    vote_average: 8.4,
    release_date: '2011-05-27',
    genre_ids: [35],
    media_type: 'movie',
  },
  {
    id: 'tt8431140',
    imdb_id: 'tt8431140',
    title: 'Appe Teacher',
    name: 'Appe Teacher',
    overview: 'A light-hearted family comedy drama revolving around an eccentric village teacher and the comical characters of the neighborhood.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BYThlOWUyN2EtZjJjNy00ZjdjLWFlOGItZWFkYmYwNDFjOTQwXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BYThlOWUyN2EtZjJjNy00ZjdjLWFlOGItZWFkYmYwNDFjOTQwXkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.6,
    release_date: '2018-03-23',
    genre_ids: [35, 18],
    media_type: 'movie',
  },
  {
    id: 'tt17545220',
    imdb_id: 'tt17545220',
    title: 'Raj Sounds and Lights',
    name: 'Raj Sounds and Lights',
    overview: 'Rishi, the son of a well-known event manager, struggles to prove his capabilities to his father while managing a grand chaotic wedding event.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BNDc2NGUyYTgtNThlNS00ZWIzLWJmOGUtOWY3ZjdkNGYwMmU1XkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BNDc2NGUyYTgtNThlNS00ZWIzLWJmOGUtOWY3ZjdkNGYwMmU1XkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.3,
    release_date: '2022-05-20',
    genre_ids: [35, 18],
    media_type: 'movie',
  },
  {
    id: 'tt38737395',
    imdb_id: 'tt38737395',
    title: 'Pilibail Yamunakka',
    name: 'Pilibail Yamunakka',
    overview: 'Yamunakka is a powerful and respected matriarch in Pilibail. A romantic comedy intertwined with family pride and witty punchlines.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BMjk5Y2ZhNWUtNDhiOC00MjBkLThjNzMtMWM1Zjk1YTBjMmFmXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BMjk5Y2ZhNWUtNDhiOC00MjBkLThjNzMtMWM1Zjk1YTBjMmFmXkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.8,
    release_date: '2016-12-09',
    genre_ids: [35, 10749],
    media_type: 'movie',
  },
  {
    id: 'tt21113488',
    imdb_id: 'tt21113488',
    title: 'Kantara (Tulu Version)',
    name: 'Kantara (Tulu Version)',
    overview: 'When greed paves the way for betrayal and murder, a young tribal man reluctantly dons the traditions of his ancestors to seek justice in the holy Bhoota Kola tradition.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BMmUzMDYwOTYtZjEwYS00Mzg3LWE4M2QtYTc0MDYzOTZkN2JkXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BZWNmMTQ3MzItZGE1MC00MDk0LTg0N2UtYTYyMzdiNmFmOGQyXkEyXkFqcGc@._V1_.jpg',
    vote_average: 8.2,
    release_date: '2022-12-02',
    genre_ids: [28, 18, 53],
    media_type: 'movie',
  },
  {
    id: 'tt8438136',
    imdb_id: 'tt8438136',
    title: 'Paddayi',
    name: 'Paddayi',
    overview: 'Based on Shakespeare\'s Macbeth, Paddayi is the tale of newlyweds Madhava and Sugandhi from the Mogaveera fishing community in coastal Karnataka.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BZTU5NTFmZjEtZWM1Yy00MTU3LWE4MzMtOTI2MjU1NWJjMGUxXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BZTU5NTFmZjEtZWM1Yy00MTU3LWE4MzMtOTI2MjU1NWJjMGUxXkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.5,
    release_date: '2018-07-13',
    genre_ids: [18, 80],
    media_type: 'movie',
  },
  {
    id: 'tt2782780',
    imdb_id: 'tt2782780',
    title: 'Telikeda Bolli',
    name: 'Telikeda Bolli',
    overview: 'Directed by P. H. Vishwanath and written by Devadas Kapikad, this romantic drama comedy showcases the vibrancy of Coastalwood.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BZmUyMmE3YzktMDk0Zi00ZjI1LTk1YmYtNjA2ZjFkMGUzY2Y2XkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BZmUyMmE3YzktMDk0Zi00ZjI1LTk1YmYtNjA2ZjFkMGUzY2Y2XkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.2,
    release_date: '2012-12-06',
    genre_ids: [35, 10749],
    media_type: 'movie',
  },
  {
    id: 'tt4711688',
    imdb_id: 'tt4711688',
    title: 'Dhand',
    name: 'Dhand',
    overview: 'A fierce action drama highlighting youth fighting injustice and drug cartels in Mangalore, directed by Pravin Licardo.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BN2U5MmM2OWYtNDlmZi00MjQ4LWI1ZmItY2E4MzMwN2JkODhjXkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BN2U5MmM2OWYtNDlmZi00MjQ4LWI1ZmItY2E4MzMwN2JkODhjXkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.4,
    release_date: '2015-05-29',
    genre_ids: [28, 18],
    media_type: 'movie',
  },
  {
    id: 'tt22896262',
    imdb_id: 'tt22896262',
    title: 'Circus',
    name: 'Circus',
    overview: 'Directed by Roopesh Shetty, Circus takes you through a whirlwind of situational comedy, family bonding, and high energy laughter.',
    poster_path: 'https://m.media-amazon.com/images/M/MV5BYzA0MTIzYjYtYWI5NC00ZGEzLThhM2UtYWM3MDQ2OWE2NzQ2XkEyXkFqcGc@._V1_.jpg',
    backdrop_path: 'https://m.media-amazon.com/images/M/MV5BYzA0MTIzYjYtYWI5NC00ZGEzLThhM2UtYWM3MDQ2OWE2NzQ2XkEyXkFqcGc@._V1_.jpg',
    vote_average: 7.9,
    release_date: '2023-06-23',
    genre_ids: [35],
    media_type: 'movie',
  },
];

/**
 * Searches IMDb's instant suggestions for movies and TV series
 */
export async function searchImdb(query: string): Promise<Movie[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // 1. Check curated Tulu titles first
  const queryLower = trimmed.toLowerCase();
  const matchedCurated = COASTALWOOD_TULU_HITS.filter(
    (m) =>
      (m.title && m.title.toLowerCase().includes(queryLower)) ||
      (m.name && m.name.toLowerCase().includes(queryLower)) ||
      (m.overview && m.overview.toLowerCase().includes(queryLower))
  );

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
          release_date: item.y ? `${item.y}-01-01` : '',
          first_air_date: item.y ? `${item.y}-01-01` : '',
          vote_average: 7.0,
          genre_ids: [],
          media_type: isTv ? 'tv' : 'movie',
        };
      });

    // Merge curated hits with live IMDb search (avoiding duplicates)
    const seen = new Set<string>();
    const combined: Movie[] = [];

    for (const item of [...matchedCurated, ...parsed]) {
      const idStr = String(item.id);
      if (!seen.has(idStr)) {
        seen.add(idStr);
        combined.push(item);
      }
    }

    return combined;
  } catch (err) {
    console.warn('[IMDb] Search failed, falling back to curated:', err);
    return matchedCurated;
  }
}

/**
 * Fetches comprehensive metadata for an IMDb title using Cinemeta + IMDb suggestions.
 * For TV series, converts Cinemeta's flat `videos[]` array into the TMDB-compatible
 * `seasons[]` structure so MediaDetails can display all seasons and episodes correctly.
 */
export async function fetchImdbDetails(imdbId: string, type: 'movie' | 'tv' = 'movie'): Promise<any> {
  const cleanId = imdbId.startsWith('tt') ? imdbId : `tt${imdbId}`;

  // 1. Check if this is one of our curated Coastalwood titles
  const curated = COASTALWOOD_TULU_HITS.find((m) => m.id === cleanId || m.imdb_id === cleanId);

  // 2. Fetch Cinemeta metadata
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
  let posterUrl = cinemetaData?.poster || curated?.poster_path || '';
  let backdropUrl = cinemetaData?.background || curated?.backdrop_path || posterUrl;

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
  const title = cinemetaData?.name || curated?.title || curated?.name || cleanId;
  const overview =
    cinemetaData?.description ||
    curated?.overview ||
    'An acclaimed regional cinematic presentation.';

  const year = cinemetaData?.year || cinemetaData?.releaseInfo || (curated?.release_date ? curated.release_date.slice(0, 4) : '');
  const releaseDate = year ? `${year}-01-01` : (curated?.release_date || '');

  const ratingStr = cinemetaData?.imdbRating;
  const voteAverage = ratingStr ? parseFloat(ratingStr) : (curated?.vote_average || 7.5);

  const genres = (cinemetaData?.genres || []).map((g: string, idx: number) => ({
    id: idx + 1,
    name: g,
  }));

  const cast = (cinemetaData?.cast || []).map((actorName: string) => ({
    name: actorName,
    character: 'Cast',
    profile_path: null,
  }));

  const runtimeMinutes = parseInt(String(cinemetaData?.runtime || '135'), 10) || 135;

  const trailers = (cinemetaData?.trailers || []).map((t: any) => ({
    key: t.source || t.id,
    site: 'YouTube',
    type: 'Trailer',
    official: true,
  }));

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
    vote_count: 500,
    genres: genres.length > 0 ? genres : [{ id: 1, name: 'Drama' }, { id: 2, name: 'Comedy' }],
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
    videos: {
      results: trailers,
    },
  };
}
