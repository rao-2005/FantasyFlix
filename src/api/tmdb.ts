import type { MediaKind } from '../types/media';

import axios from 'axios';
import { Config } from '../constants/config';
import { debugLog } from '../utils/debugLog';
import { fetchImdbDetails, searchImdb } from './imdb';

export interface Movie {
  id: number | string;
  title?: string;
  name?: string;
  poster_path: string;
  backdrop_path: string;
  overview: string;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  genre_ids: number[];
  media_type?: MediaKind;
  imdb_id?: string;
}

export interface Genre {
  id: number;
  name: string;
}

// ─── Core Fetch Layer ────────────────────────────────────────────────────────
// Uses axios with per-request timeouts, abort signal bridging, and automatic
// retry with back-off. Every public API function returns a safe fallback
// (empty array / null) on failure so callers never need try/catch.

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRIES = 2;
const RETRY_DELAY_MS = 800;

// ─── Concurrency Semaphore ───────────────────────────────────────────────────
// Android's HTTP stack drops connections when too many simultaneous requests
// hit the same host. Cap at 3 in-flight requests; extras queue and wait.

const MAX_CONCURRENT = 3;
let _activeRequests = 0;
const _requestQueue: Array<() => void> = [];

const acquireSlot = (): Promise<void> =>
  new Promise(resolve => {
    if (_activeRequests < MAX_CONCURRENT) {
      _activeRequests++;
      resolve();
    } else {
      _requestQueue.push(() => { _activeRequests++; resolve(); });
    }
  });

const releaseSlot = () => {
  _activeRequests--;
  const next = _requestQueue.shift();
  if (next) next();
};

/**
 * Wraps axios.get with:
 *  - Concurrency limiting (max 3 simultaneous on Android)
 *  - External AbortSignal bridging
 *  - Automatic retry with linear back-off
 */
const fetchWithTimeout = async (
  url: string,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    retries?: number;
  } = {}
): Promise<{ ok: boolean; status: number; json: () => Promise<any> }> => {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal: externalSignal,
    retries = DEFAULT_RETRIES,
  } = options;

  // Extract endpoint name for logging (e.g. '/trending/all/day' from full URL)
  const endpoint = url.replace(Config.TMDB_BASE_URL, '').split('?')[0];
  let attempt = 0;

  while (attempt <= retries) {
    if (externalSignal?.aborted) {
      const err = new Error('AbortError');
      err.name = 'AbortError';
      throw err;
    }

    // Acquire a concurrency slot — queues if MAX_CONCURRENT are already in-flight
    await acquireSlot();

    const t0 = Date.now();
    const source = axios.CancelToken.source();
    let abortHandler: (() => void) | null = null;

    try {
      // Bridge external AbortSignal → axios CancelToken
      if (externalSignal) {
        abortHandler = () => source.cancel('AbortError');
        if (typeof externalSignal.addEventListener === 'function') {
          externalSignal.addEventListener('abort', abortHandler);
        } else {
          (externalSignal as any).onabort = abortHandler;
        }
      }

      // Execute fetch with a timeout so requests don't hang indefinitely on slow networks
      const response = await axios.get(url, {
        cancelToken: source.token,
        timeout: timeoutMs,
        validateStatus: () => true, // Don't throw on HTTP errors
      });

      const elapsed = Date.now() - t0;
      if (response.status >= 200 && response.status < 300) {
        debugLog(`API: ${endpoint} OK ${response.status} ${elapsed}ms`);
      } else {
        debugLog(`API: ${endpoint} FAIL ${response.status} ${elapsed}ms`);
      }

      return {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        json: async () => response.data,
      };
    } catch (error: any) {
      // Propagate intentional cancellation immediately (no retry)
      if (axios.isCancel(error) || error?.name === 'AbortError' || error?.message === 'AbortError') {
        debugLog(`API: ${endpoint} ABORT ${Date.now() - t0}ms`);
        const err = new Error('AbortError');
        err.name = 'AbortError';
        throw err;
      }

      attempt++;
      const elapsed = Date.now() - t0;
      if (attempt > retries) {
        const code = error?.response?.status || error?.code || 'NET_ERR';
        debugLog(`API: ${endpoint} ERR ${code} ${elapsed}ms ${error?.message?.slice(0,40)}`);
        throw error;
      }

      // Wait before retry
      await new Promise(res => setTimeout(res, RETRY_DELAY_MS));
    } finally {
      // Always release the concurrency slot (even on error/abort)
      releaseSlot();
      // Clean up the abort listener
      if (externalSignal && abortHandler) {
        if (typeof externalSignal.removeEventListener === 'function') {
          externalSignal.removeEventListener('abort', abortHandler);
        } else {
          (externalSignal as any).onabort = null;
        }
      }
    }
  }

  throw new Error('Unreachable');
};

// ─── URL Builder ─────────────────────────────────────────────────────────────

const buildUrl = (path: string, queryParams: Record<string, any> = {}) => {
  const url = new URL(`${Config.TMDB_BASE_URL}${path}`);
  url.searchParams.append('api_key', Config.TMDB_API_KEY);

  Object.entries(queryParams).forEach(([key, value]) => {
    if (value !== undefined) {
      url.searchParams.append(key, String(value));
    }
  });

  return url.toString();
};

// ─── Memory Cache for Movie Details ─────────────────────────────────────────

const detailsCache: Record<string, { data: any; timestamp: number }> = {};
const DETAILS_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

// ─── Public API Functions ────────────────────────────────────────────────────
// Every function catches all errors internally and returns a safe fallback.
// Callers never need try/catch — they just get empty results on failure.

export const fetchGenres = async (signal?: AbortSignal): Promise<Genre[]> => {
  try {
    // Sequential to prevent connection pool exhaustion on cellular networks
    const movieRes = await fetchWithTimeout(buildUrl('/genre/movie/list'), { signal });
    const movieData = movieRes.ok ? await movieRes.json() : { genres: [] };

    const tvRes = await fetchWithTimeout(buildUrl('/genre/tv/list'), { signal });
    const tvData = tvRes.ok ? await tvRes.json() : { genres: [] };

    const merged = [...(movieData.genres || []), ...(tvData.genres || [])];
    return Array.from(new Map(merged.map(item => [item.id, item])).values()) as Genre[];
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return [];
  }
};

export const discoverMovies = async (
  genreIds: number[],
  page = 1,
  languages: string[] = [],
  signal?: AbortSignal
): Promise<Movie[]> => {
  try {
    const params: Record<string, any> = {
      page,
      sort_by: 'popularity.desc',
      include_adult: false,
      include_video: false,
    };

    if (genreIds.length > 0) params.with_genres = genreIds.join('|');
    if (languages.length > 0) params.with_original_language = languages.join('|');

    // Sequential requests — the semaphore in fetchWithTimeout handles concurrency limiting
    const movieRes = await fetchWithTimeout(buildUrl('/discover/movie', params), { signal });
    const movieData = movieRes.ok ? await movieRes.json() : { results: [] };

    const tvRes = await fetchWithTimeout(buildUrl('/discover/tv', params), { signal });
    const tvData = tvRes.ok ? await tvRes.json() : { results: [] };

    return [
      ...movieData.results.map((m: any) => ({ ...m, media_type: 'movie' })),
      ...tvData.results.map((t: any) => ({ ...t, media_type: 'tv' }))
    ].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchTrendingMovies = async (page = 1, signal?: AbortSignal): Promise<Movie[]> => {
  try {
    const response = await fetchWithTimeout(
      buildUrl('/trending/all/day', { page }),
      { signal, retries: 1 } // Fewer retries — fall back to discover quickly if endpoint is unstable
    );
    if (response.ok) {
      const data = await response.json();
      const results = data.results.filter((item: any) => item.media_type === 'movie' || item.media_type === 'tv');
      if (results.length > 0) return results;
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    // Fall through to discover fallback below
  }

  // Fallback: /trending/all/day unavailable — use discover sorted by popularity (same content quality)
  return discoverMovies([], page, [], signal);
};


/**
 * What is popular in a given country right now, for the home banner.
 *
 * Movies and series are fetched separately (TMDB filters them on different date fields),
 * restricted to titles that ORIGINATE in that country, recent, and rated enough that the
 * ranking is not noise. The two lists are interleaved so the banner is not all one kind.
 * Returns an empty list when nothing usable comes back; the caller then shows the standard
 * worldwide picks, so this can only improve the banner, never empty it.
 */
export const fetchRegionalHero = async (countryCode: string, signal?: AbortSignal): Promise<Movie[]> => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const common = {
    with_origin_country: countryCode,
    sort_by: 'popularity.desc',
    include_adult: false,
    'vote_count.gte': 20,
  };

  const get = async (path: string, params: Record<string, any>, type: 'movie' | 'tv'): Promise<Movie[]> => {
    try {
      const res = await fetchWithTimeout(buildUrl(path, params), { signal, retries: 1 });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.results || [])
        .filter((m: any) => m.backdrop_path && m.overview && m.overview.length > 30)
        .map((m: any) => ({ ...m, media_type: type }));
    } catch (error: any) {
      if (error?.name === 'AbortError') throw error;
      return [];
    }
  };

  const [movies, shows] = await Promise.all([
    get('/discover/movie', { ...common, region: countryCode, 'primary_release_date.gte': daysAgo(300), 'primary_release_date.lte': daysAgo(-14) }, 'movie'),
    get('/discover/tv', { ...common, 'first_air_date.gte': daysAgo(400) }, 'tv'),
  ]);

  const out: Movie[] = [];
  for (let i = 0; i < Math.max(movies.length, shows.length); i++) {
    if (movies[i]) out.push(movies[i]);
    if (shows[i]) out.push(shows[i]);
  }
  return out;
};

type TmdbFindResult = { tmdbId: number; type: 'movie' | 'tv' } | null;

/**
 * Cache for findTmdbByImdbId, holding BOTH outcomes.
 *
 * A `null` - "TMDB does not carry this title" - is cached too, because it is the expensive answer:
 * each miss costs 6 s x 2 attempts, and a season download used to pay it once per episode. A
 * request that failed to reach TMDB at all is NOT cached, so an outage or an aborted request does
 * not condemn the title for the rest of the session.
 */
const tmdbByImdbCache = new Map<string, TmdbFindResult>();
const tmdbByImdbInFlight = new Map<string, Promise<TmdbFindResult>>();

/** Resolves an IMDb ID (tt-prefixed) to a TMDB numeric ID via the /find endpoint.
 *  Returns { tmdbId, type } or null if not found. Cached per session; concurrent
 *  callers for the same id share one request. */
export const findTmdbByImdbId = async (
  imdbId: string,
  signal?: AbortSignal
): Promise<TmdbFindResult> => {
  const cached = tmdbByImdbCache.get(imdbId);
  if (cached !== undefined) return cached;

  const pending = tmdbByImdbInFlight.get(imdbId);
  if (pending) return await pending;

  const task = (async (): Promise<TmdbFindResult> => {
    const res = await fetchWithTimeout(
      buildUrl(`/find/${imdbId}`, { external_source: 'imdb_id' }),
      { signal, timeoutMs: 6000, retries: 1 }
    );
    if (!res.ok) throw new Error(`find ${imdbId}: HTTP ${res.status}`);
    const data = await res.json();
    if (data.tv_results?.length > 0) {
      return { tmdbId: data.tv_results[0].id, type: 'tv' };
    }
    if (data.movie_results?.length > 0) {
      return { tmdbId: data.movie_results[0].id, type: 'movie' };
    }
    return null;   // TMDB answered and has no such title
  })();

  tmdbByImdbInFlight.set(imdbId, task);
  try {
    const result = await task;
    tmdbByImdbCache.set(imdbId, result);   // caches the `null` as well
    if (result === null) console.warn(`[TMDB] ${imdbId} has no TMDB record (cached for this session)`);
    return result;
  } catch {
    return null;                           // transport failure: deliberately left uncached
  } finally {
    tmdbByImdbInFlight.delete(imdbId);
  }
};

/** Fetch movies/shows similar to the given TMDB ID.
 *  For IMDb IDs, first resolves to a TMDB ID via /find, then queries similar+recommendations.
 *  Falls back to Cinemeta genre catalog if TMDB resolution fails. */
export const fetchSimilar = async (
  id: number | string,
  type: 'movie' | 'tv' = 'movie',
  signal?: AbortSignal
): Promise<Movie[]> => {
  // Guard: reject NaN (happens when caller does Number('tt...'))
  if (typeof id === 'number' && isNaN(id)) return [];
  if (!id && id !== 0) return [];

  // Coerce numeric strings that are NOT IMDb IDs to actual numbers
  if (typeof id === 'string' && !id.startsWith('tt') && /^\d+$/.test(id)) {
    id = Number(id);
  }

  // ── IMDb ID path ──────────────────────────────────────────────────────────
  if (typeof id === 'string' && id.startsWith('tt')) {
    // 1. Try resolving to a TMDB ID so we can use TMDB's rich recommendations
    const resolved = await findTmdbByImdbId(id, signal);
    if (resolved) {
      const resolvedType = resolved.type;
      try {
        const [simRes, recRes] = await Promise.all([
          fetchWithTimeout(buildUrl(`/${resolvedType}/${resolved.tmdbId}/similar`, { page: 1 }), { signal }),
          fetchWithTimeout(buildUrl(`/${resolvedType}/${resolved.tmdbId}/recommendations`, { page: 1 }), { signal }),
        ]);
        const simData = simRes.ok ? await simRes.json() : { results: [] };
        const recData = recRes.ok ? await recRes.json() : { results: [] };

        const seen = new Set<number>();
        const merged: Movie[] = [];
        for (const item of [...(recData.results || []), ...(simData.results || [])]) {
          if (!seen.has(item.id) && (item.poster_path || item.backdrop_path)) {
            seen.add(item.id);
            merged.push({ ...item, media_type: resolvedType });
          }
        }
        if (merged.length > 0) return merged;
      } catch (error: any) {
        if (error?.name === 'AbortError') throw error;
      }
    }

    // 2. Fallback: genre-based search via TMDB discover using metadata from Cinemeta
    try {
      const cinemetaType = type === 'tv' ? 'series' : 'movie';
      const metaRes = await fetch(`https://v3-cinemeta.strem.io/meta/${cinemetaType}/${id}.json`);
      if (metaRes.ok) {
        const metaData = await metaRes.json();
        const genres: string[] = metaData?.meta?.genres || metaData?.meta?.genre || [];

        if (genres.length > 0) {
          // Map genre names to TMDB genre IDs for discover
          const genreMap: Record<string, number> = {
            'Action': 28, 'Adventure': 12, 'Animation': 16, 'Comedy': 35,
            'Crime': 80, 'Documentary': 99, 'Drama': 18, 'Family': 10751,
            'Fantasy': 14, 'History': 36, 'Horror': 27, 'Music': 10402,
            'Mystery': 9648, 'Romance': 10749, 'Science Fiction': 878, 'Sci-Fi': 878,
            'Thriller': 53, 'War': 10752, 'Western': 37,
            // TV genre IDs
            'Action & Adventure': 10759, 'Kids': 10762, 'News': 10763,
            'Reality': 10764, 'Soap': 10766, 'Talk': 10767,
          };
          const genreIds = genres.map(g => genreMap[g]).filter(Boolean);

          if (genreIds.length > 0) {
            const discoverType = type === 'tv' ? 'tv' : 'movie';
            const res = await fetchWithTimeout(
              buildUrl(`/discover/${discoverType}`, {
                with_genres: genreIds.slice(0, 2).join(','),
                sort_by: 'vote_count.desc',
                page: 1,
              }),
              { signal }
            );
            if (res.ok) {
              const data = await res.json();
              const results: Movie[] = (data.results || [])
                .filter((item: any) => item.poster_path && String(item.id) !== String(id))
                .map((item: any) => ({ ...item, media_type: discoverType as 'movie' | 'tv' }))
                .slice(0, 20);
              if (results.length > 0) return results;
            }
          }
        }
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') throw error;
    }

    // 3. Absolute fallback: trending content so section is never empty
    try {
      const trendType = type === 'tv' ? 'tv' : 'movie';
      const res = await fetchWithTimeout(buildUrl(`/trending/${trendType}/week`, { page: 1 }), { signal, retries: 1 });
      if (res.ok) {
        const data = await res.json();
        return (data.results || [])
          .filter((item: any) => item.poster_path)
          .map((item: any) => ({ ...item, media_type: trendType as 'movie' | 'tv' }))
          .slice(0, 20);
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') throw error;
    }

    return [];
  }

  // ── TMDB numeric ID path ──────────────────────────────────────────────────
  try {
    const [simRes, recRes] = await Promise.all([
      fetchWithTimeout(buildUrl(`/${type}/${id}/similar`, { page: 1 }), { signal }),
      fetchWithTimeout(buildUrl(`/${type}/${id}/recommendations`, { page: 1 }), { signal }),
    ]);

    const simData = simRes.ok ? await simRes.json() : { results: [] };
    const recData = recRes.ok ? await recRes.json() : { results: [] };

    const seen = new Set<number>();
    const merged: Movie[] = [];
    for (const item of [...(recData.results || []), ...(simData.results || [])]) {
      if (!seen.has(item.id) && (item.poster_path || item.backdrop_path)) {
        seen.add(item.id);
        merged.push({ ...item, media_type: type });
      }
    }

    // If TMDB similar/recommendations returned nothing, fall back to genre discover
    if (merged.length === 0) {
      const detailRes = await fetchWithTimeout(buildUrl(`/${type}/${id}`, {}), { signal });
      if (detailRes.ok) {
        const detail = await detailRes.json();
        const genreIds = (detail.genres || []).map((g: any) => g.id).slice(0, 2);
        if (genreIds.length > 0) {
          const discRes = await fetchWithTimeout(
            buildUrl(`/discover/${type}`, { with_genres: genreIds.join(','), sort_by: 'popularity.desc', page: 1 }),
            { signal }
          );
          if (discRes.ok) {
            const disc = await discRes.json();
            return (disc.results || [])
              .filter((item: any) => item.poster_path && item.id !== id)
              .map((item: any) => ({ ...item, media_type: type }))
              .slice(0, 20);
          }
        }
      }
    }

    return merged;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return [];
  }
};


export const fetchMovieDetails = async (
  id: number | string,
  type: 'movie' | 'tv' = 'movie',
  signal?: AbortSignal
): Promise<any> => {
  // If this is an IMDb ID, resolve via IMDb / Cinemeta
  if (typeof id === 'string' && id.startsWith('tt')) {
    return fetchImdbDetails(id, type);
  }

  // 1. Check memory cache first (instant, works offline-ish)
  const cacheKey = `${type}_${id}`;
  const cached = detailsCache[cacheKey];
  if (cached && Date.now() - cached.timestamp < DETAILS_CACHE_TTL) {
    return cached.data;
  }

  // 2. Fetch from network with generous timeout and retries
  // For TV shows, append_to_response includes seasons so we get episode counts per season
  try {
    const appendFields = type === 'tv'
      ? 'credits,external_ids,seasons'
      : 'credits,external_ids';
    const response = await fetchWithTimeout(
      buildUrl(`/${type}/${id}`, { append_to_response: appendFields }),
      { timeoutMs: 20_000, signal, retries: 3 }
    );
    if (!response.ok) return null;
    const data = await response.json();
    const result = { ...data, media_type: type };
    detailsCache[cacheKey] = { data: result, timestamp: Date.now() };
    return result;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    // Return null for genuine failures — caller shows retry UI
    return null;
  }
};

export const searchMovies = async (query: string, page = 1, signal?: AbortSignal): Promise<Movie[]> => {
  if (!query.trim()) return [];
  try {
    const [tmdbRes, imdbResults] = await Promise.all([
      fetchWithTimeout(buildUrl('/search/multi', { query, page, include_adult: false }), { signal })
        .then(async res => (res.ok ? (await res.json()).results || [] : []))
        .catch(() => []),
      page === 1 ? searchImdb(query) : Promise.resolve([]),
    ]);

    const tmdbFiltered = tmdbRes
      .filter((item: any) => item.media_type === 'tv' || item.media_type === 'movie')
      .map((item: any) => ({ ...item, id: item.id }));

    // Merge without duplicates.
    //
    // The same work arrives under different ids from TMDB and IMDb, so ids alone
    // cannot dedupe. Title alone cannot either: it collapsed distinct works that
    // share a name — the 1999 anime and the 2023 live action of One Piece are
    // both "One Piece" — into whichever arrived first, silently dropping the
    // other. A repeat is therefore the same title AND a compatible year. The year
    // is allowed to differ by one, because IMDb and TMDB disagree on release
    // year often enough (festival vs. wide release) that exact equality would let
    // real duplicates through; a missing year on either side counts as compatible.
    const yearOf = (m: any): number | null => {
      const raw = (m.release_date || m.first_air_date || '').slice(0, 4);
      const y = parseInt(raw, 10);
      return Number.isFinite(y) ? y : null;
    };
    const sameWork = (a: any, b: any): boolean => {
      const ya = yearOf(a), yb = yearOf(b);
      return ya === null || yb === null || Math.abs(ya - yb) <= 1;
    };

    const seenIds = new Set<string | number>();
    const byTitle = new Map<string, Movie[]>();
    const combined: Movie[] = [];

    for (const m of [...imdbResults, ...tmdbFiltered]) {
      if (seenIds.has(m.id)) continue;
      const normTitle = (m.title || m.name || '').trim().toLowerCase();
      if (normTitle) {
        const sameTitle = byTitle.get(normTitle) || [];
        if (sameTitle.some((other) => sameWork(other, m))) continue;
        sameTitle.push(m);
        byTitle.set(normTitle, sameTitle);
      }
      seenIds.add(m.id);
      combined.push(m);
    }

    return combined;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchSeasonDetails = async (id: number | string, seasonNumber: number, signal?: AbortSignal): Promise<any> => {
  try {
    const response = await fetchWithTimeout(buildUrl(`/tv/${id}/season/${seasonNumber}`), { signal });
    return response.ok ? await response.json() : null;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return null;
  }
};

// Helper for images
export const getImageUrl = (
  path: string,
  width: 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' | 'original' = 'w500'
) => {
  if (!path) return null;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${Config.TMDB_IMAGE_BASE_URL}/${width}${path}`;
};

// ─── Provider-based discovery ────────────────────────────────────────────────

export type ProviderQueryType = 'watch_provider' | 'company' | 'keyword';

export interface ProviderFetchConfig {
  queryType: ProviderQueryType;
  /** watch_provider ID (Netflix=8, Hulu=15, HBOMax=384, JioHotstar=2336) */
  watchProviderId?: number;
  /** Region for watch providers (e.g., 'IN', 'US') */
  watchRegion?: string;
  /** TMDB company IDs (Marvel=420, DC=9993) */
  companyIds?: number[];
  /** TMDB keyword IDs */
  keywordIds?: number[];
}

export const fetchByProvider = async (
  config: ProviderFetchConfig,
  page = 1,
  languages: string[] = [],
  signal?: AbortSignal
): Promise<Movie[]> => {
  try {
    const baseParams: Record<string, any> = {
      page,
      sort_by: 'popularity.desc',
      include_adult: false,
      watch_region: config.watchRegion || 'US',
      with_watch_monetization_types: 'flatrate',
    };

    if (languages.length > 0) {
      baseParams.with_original_language = languages.join('|');
    }

    if (config.queryType === 'watch_provider' && config.watchProviderId) {
      baseParams.with_watch_providers = config.watchProviderId;
    } else if (config.queryType === 'company' && config.companyIds) {
      baseParams.with_companies = config.companyIds.join('|');
    } else if (config.queryType === 'keyword' && config.keywordIds) {
      baseParams.with_keywords = config.keywordIds.join('|');
    }

    // Sequential to prevent connection pool exhaustion
    const movieRes = await fetchWithTimeout(buildUrl('/discover/movie', baseParams), { signal });
    const movieData = movieRes.ok ? await movieRes.json() : { results: [] };

    const tvRes = await fetchWithTimeout(buildUrl('/discover/tv', baseParams), { signal });
    const tvData = tvRes.ok ? await tvRes.json() : { results: [] };

    const combined = [
      ...movieData.results.map((m: any) => ({ ...m, media_type: 'movie' as const })),
      ...tvData.results.map((t: any) => ({ ...t, media_type: 'tv' as const })),
    ];

    return combined.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    console.warn('Error fetching by provider:', error);
    return [];
  }
};

// ─── Genre Thumbnails ────────────────────────────────────────────────────────

const genreThumbnailCache: Record<number, string> = {};
const CACHE_KEY = 'GENRE_THUMBNAILS';

export const fetchGenreThumbnail = async (genreId: number): Promise<string | null> => {
  // 1. Check in-memory cache
  if (genreThumbnailCache[genreId]) {
    return genreThumbnailCache[genreId];
  }

  // 2. Check persistent cache (AsyncStorage)
  try {
    const storedCache = await localStorage.getItem(CACHE_KEY);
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
    // 3. Fetch both movie and TV data in parallel
    const [movieRes, tvRes] = await Promise.all([
      fetchWithTimeout(buildUrl('/discover/movie', {
        with_genres: genreId,
        sort_by: 'popularity.desc',
        page: 1,
        include_adult: false
      })),
      fetchWithTimeout(buildUrl('/discover/tv', {
        with_genres: genreId,
        sort_by: 'popularity.desc',
        page: 1
      }))
    ]);

    let allItems: any[] = [];
    if (movieRes.ok) {
      const movieData = await movieRes.json();
      allItems = [...(movieData.results || [])];
    }
    if (tvRes.ok) {
      const tvData = await tvRes.json();
      allItems = [...allItems, ...(tvData.results || [])];
    }

    const withBackdrop = allItems.filter((i: any) => i.backdrop_path);
    let finalUrl: string | null = null;

    if (withBackdrop.length > 0) {
      const pickedIndex = (genreId * 7) % Math.min(withBackdrop.length, 10);
      finalUrl = getImageUrl(withBackdrop[pickedIndex].backdrop_path, 'original');
    } else {
      const withPoster = allItems.filter((i: any) => i.poster_path);
      if (withPoster.length > 0) {
        const pickedIndex = (genreId * 3) % Math.min(withPoster.length, 10);
        finalUrl = getImageUrl(withPoster[pickedIndex].poster_path, 'w500');
      }
    }

    if (finalUrl) {
      genreThumbnailCache[genreId] = finalUrl;
      try {
        const current = localStorage.getItem(CACHE_KEY);
        const cache = current ? JSON.parse(current) : {};
        cache[genreId] = finalUrl;
        localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      } catch (e) { }
    }

    return finalUrl;
  } catch {
    return null;
  }
};
