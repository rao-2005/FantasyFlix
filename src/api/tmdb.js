/**
 * TMDB API — All TMDB calls via Cloudflare proxy to avoid CORS.
 * Matches the Expo app's api/tmdb.ts exactly.
 */

const API_KEY = '3bd196029e8addf396cb35cbe1692c7c';
const BASE_URL = 'https://tmdb-proxy.rakshakraoemail.workers.dev/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p';

const buildUrl = (path, params = {}) => {
  const url = new URL(`${BASE_URL}${path}`);
  url.searchParams.append('api_key', API_KEY);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined) url.searchParams.append(k, String(v));
  });
  return url.toString();
};

const fetchJson = async (url, signal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  return res.json();
};

export const getImageUrl = (path, width = 'w500') => {
  if (!path) return null;
  return `${IMAGE_BASE}/${width}${path}`;
};

export const fetchGenres = async (signal) => {
  try {
    const [movieData, tvData] = await Promise.all([
      fetchJson(buildUrl('/genre/movie/list'), signal),
      fetchJson(buildUrl('/genre/tv/list'), signal),
    ]);
    const merged = [...(movieData?.genres || []), ...(tvData?.genres || [])];
    return Array.from(new Map(merged.map(g => [g.id, g])).values());
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return [];
  }
};

export const discoverMovies = async (genreIds = [], page = 1, languages = [], signal) => {
  try {
    const params = {
      page, sort_by: 'popularity.desc', include_adult: false, include_video: false,
    };
    if (genreIds.length > 0) params.with_genres = genreIds.join('|');
    if (languages.length > 0) params.with_original_language = languages.join('|');

    const [movieData, tvData] = await Promise.all([
      fetchJson(buildUrl('/discover/movie', params), signal),
      fetchJson(buildUrl('/discover/tv', params), signal),
    ]);

    return [
      ...(movieData?.results || []).map(m => ({ ...m, media_type: 'movie' })),
      ...(tvData?.results || []).map(t => ({ ...t, media_type: 'tv' })),
    ].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return [];
  }
};

export const fetchTrendingMovies = async (page = 1, signal) => {
  try {
    const data = await fetchJson(buildUrl('/trending/all/day', { page }), signal);
    if (data?.results) {
      const results = data.results.filter(i => i.media_type === 'movie' || i.media_type === 'tv');
      if (results.length > 0) return results;
    }
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
  }
  return discoverMovies([], page, [], signal);
};

export const fetchMovieDetails = async (id, type = 'movie', signal) => {
  try {
    const data = await fetchJson(
      buildUrl(`/${type}/${id}`, { append_to_response: 'credits,videos,external_ids' }),
      signal
    );
    return data ? { ...data, media_type: type } : null;
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return null;
  }
};

export const searchMovies = async (query, page = 1, signal) => {
  if (!query.trim()) return [];
  try {
    const data = await fetchJson(buildUrl('/search/multi', { query, page, include_adult: false }), signal);
    return (data?.results || []).filter(i => i.media_type === 'tv' || i.media_type === 'movie');
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return [];
  }
};

export const fetchSeasonDetails = async (id, seasonNumber, signal) => {
  try {
    return await fetchJson(buildUrl(`/tv/${id}/season/${seasonNumber}`), signal);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return null;
  }
};

export const fetchByProvider = async (config, page = 1, languages = [], signal) => {
  try {
    const params = {
      page, sort_by: 'popularity.desc', include_adult: false,
      watch_region: config.watchRegion || 'US',
      with_watch_monetization_types: 'flatrate',
    };
    if (languages.length > 0) params.with_original_language = languages.join('|');
    if (config.queryType === 'watch_provider' && config.watchProviderId) {
      params.with_watch_providers = config.watchProviderId;
    } else if (config.queryType === 'company' && config.companyIds) {
      params.with_companies = config.companyIds.join('|');
    } else if (config.queryType === 'keyword' && config.keywordIds) {
      params.with_keywords = config.keywordIds.join('|');
    }

    const [movieData, tvData] = await Promise.all([
      fetchJson(buildUrl('/discover/movie', params), signal),
      fetchJson(buildUrl('/discover/tv', params), signal),
    ]);

    return [
      ...(movieData?.results || []).map(m => ({ ...m, media_type: 'movie' })),
      ...(tvData?.results || []).map(t => ({ ...t, media_type: 'tv' })),
    ].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return [];
  }
};

// AniList ID lookup for anime content
export const fetchAnilistId = async (title) => {
  try {
    const query = `query ($search: String) { Media(search: $search, type: ANIME) { id idMal } }`;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { search: title } }),
    });
    const data = await res.json();
    return data?.data?.Media?.id || null;
  } catch { return null; }
};

// MAL ID lookup via AniList
export const fetchMalId = async (title) => {
  try {
    const query = `query ($search: String) { Media(search: $search, type: ANIME) { idMal } }`;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { search: title } }),
    });
    const data = await res.json();
    return data?.data?.Media?.idMal || null;
  } catch { return null; }
};

const genreThumbnailCache = {};
const CACHE_KEY = 'GENRE_THUMBNAILS';

export const fetchGenreThumbnail = async (genreId) => {
  if (genreThumbnailCache[genreId]) {
    return genreThumbnailCache[genreId];
  }

  try {
    const storedCache = localStorage.getItem(CACHE_KEY);
    if (storedCache) {
      const parsed = JSON.parse(storedCache);
      if (parsed[genreId]) {
        genreThumbnailCache[genreId] = parsed[genreId];
        return parsed[genreId];
      }
    }
  } catch (err) {
    console.warn('Error reading genre cache:', err);
  }

  try {
    const [movieRes, tvRes] = await Promise.all([
      fetch(buildUrl('/discover/movie', {
        with_genres: genreId,
        sort_by: 'popularity.desc',
        page: 1,
        include_adult: false
      })),
      fetch(buildUrl('/discover/tv', {
        with_genres: genreId,
        sort_by: 'popularity.desc',
        page: 1
      }))
    ]);

    let allItems = [];
    if (movieRes.ok) {
      const movieData = await movieRes.json();
      allItems = [...(movieData.results || [])];
    }
    if (tvRes.ok) {
      const tvData = await tvRes.json();
      allItems = [...allItems, ...(tvData.results || [])];
    }

    const withBackdrop = allItems.filter(i => i.backdrop_path);
    let finalUrl = null;

    if (withBackdrop.length > 0) {
      const pickedIndex = (genreId * 7) % Math.min(withBackdrop.length, 10);
      finalUrl = getImageUrl(withBackdrop[pickedIndex].backdrop_path, 'original');
    } else {
      const withPoster = allItems.filter(i => i.poster_path);
      if (withPoster.length > 0) {
        const pickedIndex = (genreId * 3) % Math.min(withPoster.length, 10);
        finalUrl = getImageUrl(withPoster[pickedIndex].poster_path, 'w500');
      }
    }

    if (finalUrl) {
      genreThumbnailCache[genreId] = finalUrl;
      try {
        const storedCache = localStorage.getItem(CACHE_KEY);
        const cacheObj = storedCache ? JSON.parse(storedCache) : {};
        cacheObj[genreId] = finalUrl;
        localStorage.setItem(CACHE_KEY, JSON.stringify(cacheObj));
      } catch (err) {
        console.warn('Error saving genre cache:', err);
      }
    }
    return finalUrl;
  } catch {
    return null;
  }
};
