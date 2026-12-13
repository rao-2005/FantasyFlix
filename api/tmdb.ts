import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { Config } from '../constants/config';
import { fetchImdbDetails, isImdbId, searchImdb } from './imdb';
import { debugLog } from '../utils/debugLog';

export interface Movie {
  id: number;
  title?: string;
  name?: string;
  poster_path: string;
  backdrop_path: string;
  overview: string;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  genre_ids: number[];
  media_type?: 'movie' | 'tv';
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


// ─── TMDB Health Check ───────────────────────────────────────────────────────
// Distinguishes "TMDB is down" from other detail-fetch failures. Called only
// on demand (retry press / fresh screen load) — NEVER polled on a timer.
//
// Deliberately does NOT go through fetchWithTimeout: that path shares the
// 3-slot concurrency semaphore, so during an outage the health probe would
// queue behind every hung data request and take minutes. A direct axios call
// with a short timeout reports up/down in seconds even when the data fetch
// pool is saturated.

/** Whether the phone can reach the internet at all. Either address answering is enough. */
export const hasInternet = async (): Promise<boolean> => {
  const reach = (url: string) => axios.get(url, { timeout: 5_000, validateStatus: () => true, headers: { 'Cache-Control': 'no-cache' } });
  try {
    await Promise.any([reach('https://www.gstatic.com/generate_204'), reach('https://1.1.1.1/cdn-cgi/trace')]);
    return true;
  } catch {
    return false;
  }
};

/** 'offline' when the phone has no connection, 'down' when it has one but TMDB does not answer. */
export const checkTmdbHealth = async (): Promise<'up' | 'down' | 'offline'> => {
  const ask = async (timeout: number) => {
    try {
      const res = await axios.get(buildUrl('/configuration'), {
        timeout,
        validateStatus: () => true,
        // Without this the phone's HTTP cache answers, and a dead connection looks healthy.
        headers: { 'Cache-Control': 'no-cache' },
      });
      return res.status >= 200 && res.status < 500;
    } catch {
      return false;
    }
  };
  if (await ask(6_000)) return 'up';
  if (!(await hasInternet())) return 'offline';
  // Connected, but slow (a download can fill the line): one more, longer try before blaming TMDB.
  return (await ask(12_000)) ? 'up' : 'down';
};

export const fetchMovieDetails = async (
  id: number | string,
  type: 'movie' | 'tv' = 'movie',
  signal?: AbortSignal
): Promise<any> => {
  // 1. Check memory cache first (instant, works offline-ish)
  const cacheKey = `${type}_${id}`;
  const cached = detailsCache[cacheKey];
  if (cached && Date.now() - cached.timestamp < DETAILS_CACHE_TTL) {
    return cached.data;
  }

  // A title that only exists on IMDb (most often a regional release) is described by Cinemeta
  // instead, in the same shape TMDB would have returned. Cached here like any other details.
  if (isImdbId(id)) {
    const viaImdb = await fetchImdbDetails(String(id), type);
    if (viaImdb) detailsCache[cacheKey] = { data: viaImdb, timestamp: Date.now() };
    return viaImdb;
  }

  // 2. Fetch from network with generous timeout and retries
  try {
    const response = await fetchWithTimeout(
      buildUrl(`/${type}/${id}`, { append_to_response: 'credits,videos,external_ids' }),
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

/**
 * Search, across TMDB and IMDb.
 *
 * TMDB alone misses a lot of regional cinema, and a title that cannot be found cannot be played:
 * IMDb's suggestions are merged in on the first page only (later pages are TMDB's own paging),
 * and they come first, because a query that TMDB answered poorly is exactly the case where they
 * matter. IMDb entries are keyed by their "tt…" id and are deduplicated against TMDB's by IMDb
 * id and by title+year, so a title both sources have appears once, as TMDB's richer record.
 */
export const searchMovies = async (query: string, page = 1, signal?: AbortSignal): Promise<Movie[]> => {
  if (!query.trim()) return [];
  try {
    const [response, imdbResults] = await Promise.all([
      fetchWithTimeout(buildUrl('/search/multi', { query, page, include_adult: false }), { signal }),
      page === 1 ? searchImdb(query) : Promise.resolve([] as Movie[]),
    ]);
    const tmdbResults: Movie[] = response.ok
      ? (await response.json()).results.filter(
          (item: any) => item.media_type === 'tv' || item.media_type === 'movie'
        )
      : [];

    if (imdbResults.length === 0) return tmdbResults;

    const yearOf = (m: any) => String(m.release_date || m.first_air_date || '').slice(0, 4);
    const titleOf = (m: any) => String(m.title || m.name || '').trim().toLowerCase();
    const tmdbKeys = new Set<string>();
    for (const m of tmdbResults) {
      const anyM = m as any;
      if (anyM.imdb_id) tmdbKeys.add(String(anyM.imdb_id));
      tmdbKeys.add(`${titleOf(m)}|${yearOf(m)}`);
    }

    const extras = imdbResults.filter((m) => {
      const anyM = m as any;
      if (anyM.imdb_id && tmdbKeys.has(String(anyM.imdb_id))) return false;
      return !tmdbKeys.has(`${titleOf(m)}|${yearOf(m)}`);
    });

    return [...extras, ...tmdbResults];
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchSeasonDetails = async (id: number, seasonNumber: number, signal?: AbortSignal): Promise<any> => {
  try {
    const response = await fetchWithTimeout(buildUrl(`/tv/${id}/season/${seasonNumber}`), { signal });
    return response.ok ? await response.json() : null;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return null;
  }
};

/**
 * Resolve an IMDb id ("tt1234567") to a TMDB id.
 *
 * The desktop app can hold a title whose id IS an IMDb id (its IMDb/Cinemeta search path builds
 * catalogue entries that way), and it puts that id straight into a watch-party room and into
 * continuity broadcasts. The phone only ever spoke TMDB numbers, so `Number('tt123…')` came out
 * NaN, the details request 404'd, and joining such a party died on "Unable to load details.
 * Please check your internet connection." — which blamed the network for a id-format mismatch.
 */
type TmdbFindResult = { tmdbId: number; type: 'movie' | 'tv' } | null;

/**
 * Cache for findTmdbByImdbId, holding BOTH outcomes.
 *
 * The `null` - "TMDB does not carry this title" - is the expensive answer: 8 s, retried once, and
 * a season download used to pay it per episode. A request that never reached TMDB is NOT cached,
 * so a dead cell connection or an aborted screen does not condemn the title for the whole session.
 * Concurrent callers (every server in a race asks at once) share one request.
 */
const tmdbByImdbCache = new Map<string, TmdbFindResult>();
const tmdbByImdbInFlight = new Map<string, Promise<TmdbFindResult>>();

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
      { signal, timeoutMs: 8000, retries: 1 }
    );
    if (!res.ok) throw new Error(`find ${imdbId}: HTTP ${res.status}`);
    const data = await res.json();
    if (data.tv_results?.length > 0) return { tmdbId: data.tv_results[0].id, type: 'tv' };
    if (data.movie_results?.length > 0) return { tmdbId: data.movie_results[0].id, type: 'movie' };
    return null;   // TMDB answered and has no such title
  })();

  tmdbByImdbInFlight.set(imdbId, task);
  try {
    const result = await task;
    tmdbByImdbCache.set(imdbId, result);   // caches the `null` as well
    if (result === null) debugLog(`TMDB: ${imdbId} has no TMDB record (cached for this session)`);
    return result;
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return null;                           // transport failure: deliberately left uncached
  } finally {
    tmdbByImdbInFlight.delete(imdbId);
  }
};

// Helper for images
export const getImageUrl = (
  path: string,
  width: 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' | 'original' = 'w500'
) => {
  if (!path) return null;
  // IMDb and Cinemeta hand back whole URLs, not TMDB's "/abc.jpg" paths. Prefixing one with
  // TMDB's image host produced a broken image for every regional title.
  if (/^https?:\/\//i.test(path)) return path;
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
    const storedCache = await AsyncStorage.getItem(CACHE_KEY);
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

    // 4. Update caches
    if (finalUrl) {
      genreThumbnailCache[genreId] = finalUrl;
      AsyncStorage.getItem(CACHE_KEY).then(current => {
        const cache = current ? JSON.parse(current) : {};
        cache[genreId] = finalUrl;
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      }).catch(() => { });
    }

    return finalUrl;
  } catch {
    return null;
  }
};
