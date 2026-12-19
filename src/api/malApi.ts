import axios from 'axios';
import { recordIdMapping } from './idMapping';

const isBrowser = typeof window !== 'undefined' && !(window as any).electronAPI;
const MAL_CLIENT_ID = '6758400af250efccc7c74d0f2e41bf9e';
const MAL_BASE = isBrowser ? '/v2' : 'https://api.myanimelist.net/v2';

// Jikan (unofficial MAL REST wrapper) — used for genre filtering only
const JIKAN_BASE = 'https://api.jikan.moe/v4';

/**
 * Fetch the actual last-aired episode number for an ongoing series from Jikan.
 *
 * Strategy:
 *  1. GET /anime/{id}/episodes?page=1 → read `last_visible_page`
 *  2. GET /anime/{id}/episodes?page={lastPage} → read last item's `mal_id`
 *
 * For ongoing series, if the last Jikan page is full (100 eps), we add a small
 * buffer (+20) because Jikan typically lags 1–2 weeks behind actual broadcast.
 *
 * Returns null if Jikan is unreachable or returns no data.
 */
export async function fetchJikanLastEpisode(
  malId: number,
  isOngoing = true
): Promise<number | null> {
  try {
    const firstRes = await fetch(`${JIKAN_BASE}/anime/${malId}/episodes?page=1`);
    if (!firstRes.ok) return null;
    const firstData = await firstRes.json();
    const lastPage: number = firstData?.pagination?.last_visible_page ?? 1;

    if (lastPage <= 1) {
      const eps: any[] = firstData?.data ?? [];
      if (eps.length === 0) return null;
      const lastId = eps[eps.length - 1]?.mal_id ?? null;
      if (lastId === null) return null;
      // If page 1 is full AND series is ongoing, add buffer
      return isOngoing && eps.length >= 100 ? lastId + 20 : lastId;
    }

    const lastRes = await fetch(`${JIKAN_BASE}/anime/${malId}/episodes?page=${lastPage}`);
    if (!lastRes.ok) return null;
    const lastData = await lastRes.json();
    const eps: any[] = lastData?.data ?? [];
    if (eps.length === 0) return null;
    const lastId = eps[eps.length - 1]?.mal_id ?? null;
    if (lastId === null) return null;
    // If the last page is full (100 eps), Jikan hasn't indexed the very latest eps yet
    // Add a buffer so the episode list doesn't cut off before real airing eps
    return isOngoing && eps.length >= 100 ? lastId + 20 : lastId;
  } catch {
    return null;
  }
}

// Default fields to request from MAL API
const ANIME_FIELDS = [
  'id', 'title', 'main_picture', 'alternative_titles',
  'start_date', 'end_date', 'synopsis', 'mean', 'rank',
  'popularity', 'num_list_users', 'num_scoring_users',
  'media_type', 'status', 'genres', 'num_episodes',
  'start_season', 'source', 'average_episode_duration',
  'rating', 'studios',
].join(',');

// Detail fields (includes everything above plus characters, related, etc.)
const DETAIL_FIELDS = [
  ANIME_FIELDS,
  'pictures', 'related_anime', 'recommendations',
].join(',');

// ─── Request pacing ──────────────────────────────────────────────────────────
// Neither upstream is forgiving of bursts, and this app fans out: a search
// merges with TMDB results, a detail page asks MAL and AniList at once, and the
// Home rows would each ask for a ranking. Retrying a 429 after the fact still
// costs the round trip and the user's time, so requests are paced before they
// leave instead.
//
// Jikan publishes 3 req/s and 60 req/min. MAL's official API does not publish a
// number, so it gets a looser cap that still prevents a burst.

/** Lets at most `perSecond` requests start in any rolling second. */
function createPacer(perSecond: number) {
  const recent: number[] = [];
  let tail: Promise<void> = Promise.resolve();

  async function slot(): Promise<void> {
    const now = Date.now();
    // Drop timestamps that have aged out of the window.
    while (recent.length && now - recent[0] >= 1000) recent.shift();

    if (recent.length >= perSecond) {
      const waitMs = 1000 - (now - recent[0]) + 5;
      await new Promise((r) => setTimeout(r, waitMs));
      return slot();
    }

    recent.push(Date.now());
  }

  // Serialised so concurrent callers queue rather than all reading the same
  // window and deciding together that there is room.
  return function pace(): Promise<void> {
    const mine = tail.then(slot);
    tail = mine.catch(() => undefined);
    return mine;
  };
}

const paceJikan = createPacer(3);
const paceMal = createPacer(6);

export const malApi = axios.create({
  baseURL: MAL_BASE,
  headers: {
    'X-MAL-CLIENT-ID': MAL_CLIENT_ID,
  },
  timeout: 15000,
});

// Retry interceptor (same pattern as the old AniList one)
malApi.interceptors.response.use(undefined, async (error: any) => {
  const config = error?.config;
  if (!config || config.__skipRetry) return Promise.reject(error);

  const status = error?.response?.status;
  const retryable =
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    error?.code === 'ECONNABORTED' ||
    !error?.response;

  config.__retryCount = config.__retryCount ?? 0;
  const MAX_RETRIES = 3;
  if (!retryable || config.__retryCount >= MAX_RETRIES) {
    return Promise.reject(error);
  }

  config.__retryCount += 1;
  const retryAfter = Number(error?.response?.headers?.['retry-after']);
  const delayMs =
    Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : Math.min(1000 * 2 ** (config.__retryCount - 1), 8000);

  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return malApi(config);
});

malApi.interceptors.request.use(async (config) => {
  await paceMal();
  return config;
});

// Jikan axios instance (separate, no auth needed)
const jikanApi = axios.create({
  baseURL: JIKAN_BASE,
  timeout: 15000,
});

jikanApi.interceptors.response.use(undefined, async (error: any) => {
  const config = error?.config;
  if (!config || config.__skipRetry) return Promise.reject(error);

  const status = error?.response?.status;
  const retryable =
    status === 429 || status === 500 || status === 502 || status === 503 ||
    status === 504 || error?.code === 'ECONNABORTED' || !error?.response;

  config.__retryCount = config.__retryCount ?? 0;
  if (!retryable || config.__retryCount >= 3) return Promise.reject(error);

  config.__retryCount += 1;
  const delayMs = Math.min(1000 * 2 ** (config.__retryCount - 1), 8000);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return jikanApi(config);
});

jikanApi.interceptors.request.use(async (config) => {
  await paceJikan();
  return config;
});

// ─── Genre ID mapping (MAL/Jikan genre IDs) ────────────────────────────────────
const GENRE_MAP: Record<string, number> = {
  'Action': 1,
  'Adventure': 2,
  'Comedy': 4,
  'Drama': 8,
  'Fantasy': 10,
  'Horror': 14,
  'Mystery': 7,
  'Psychological': 40,  // This is a theme in Jikan, not a genre
  'Romance': 22,
  'Sci-Fi': 24,
};

// ─── AniList GraphQL (supplementary metadata) ─────────────────────────────────

interface AniListMediaMeta {
  id: number;
  episodes: number | null;
  nextAiringEpisode: { episode: number } | null;
  status: string | null;
  characters: { edges: { node: any }[] };
}

/**
 * Fetch supplementary metadata from AniList GraphQL (episodes, airing status, characters).
 * AniList tracks current aired episode numbers for ongoing anime (which MAL reports as 0).
 */
async function fetchAniListMeta(malId: number): Promise<AniListMediaMeta | null> {
  try {
    const res = await axios.post(
      'https://graphql.anilist.co',
      {
        query: `query ($idMal: Int) {
          Media(idMal: $idMal, type: ANIME) {
            id
            episodes
            nextAiringEpisode { episode }
            status
            characters(sort: ROLE, role: MAIN) {
              edges {
                node {
                  id
                  name { full }
                  image { large }
                }
              }
            }
          }
        }`,
        variables: { idMal: malId },
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'FantasyFlix/1.0',
        },
        timeout: 6000,
      }
    );
    return res.data?.data?.Media ?? null;
  } catch {
    return null;
  }
}

// ─── Normalizer ────────────────────────────────────────────────────────────────
// Converts MAL API v2 response shapes to the normalized shape the UI expects

function normalizeMALAnime(node: any): any {
  const n = node.node ?? node;
  return {
    id: n.id,
    title: {
      english: n.alternative_titles?.en || n.title || null,
      romaji: n.title || null,
      native: n.alternative_titles?.ja || null,
    },
    coverImage: {
      extraLarge: n.main_picture?.large || n.main_picture?.medium || null,
      large: n.main_picture?.medium || n.main_picture?.large || null,
      medium: n.main_picture?.medium || null,
    },
    bannerImage: n.main_picture?.large || null,
    format: normalizeMediaType(n.media_type),
    episodes: n.num_episodes || null,
    averageScore: n.mean ? Math.round(n.mean * 10) : null,
    genres: (n.genres || []).map((g: any) => g.name),
    description: n.synopsis || null,
    seasonYear: n.start_season?.year || (n.start_date ? parseInt(n.start_date.slice(0, 4), 10) : null),
    status: normalizeStatus(n.status),
    duration: n.average_episode_duration ? Math.round(n.average_episode_duration / 60) : null,
    // Members who have it on a list — MAL's own popularity signal. Search ranking
    // uses it to break ties between equally good title matches.
    listUsers: typeof n.num_list_users === 'number' ? n.num_list_users : 0,
    synonyms: [
      ...(Array.isArray(n.alternative_titles?.synonyms) ? n.alternative_titles.synonyms : []),
      n.alternative_titles?.ja,
    ].filter(Boolean),
  };
}

function normalizeJikanAnime(n: any): any {
  return {
    id: n.mal_id,
    title: {
      english: n.title_english || n.title || null,
      romaji: n.title || null,
      native: n.title_japanese || null,
    },
    coverImage: {
      extraLarge: n.images?.jpg?.large_image_url || n.images?.jpg?.image_url || null,
      large: n.images?.jpg?.image_url || n.images?.jpg?.large_image_url || null,
      medium: n.images?.jpg?.small_image_url || n.images?.jpg?.image_url || null,
    },
    bannerImage: n.images?.jpg?.large_image_url || null,
    format: normalizeMediaType(n.type?.toLowerCase()),
    episodes: n.episodes || null,
    averageScore: n.score ? Math.round(n.score * 10) : null,
    genres: [...(n.genres || []), ...(n.themes || [])].map((g: any) => g.name),
    description: n.synopsis || null,
    seasonYear: n.year || (n.aired?.from ? parseInt(n.aired.from.slice(0, 4), 10) : null),
    status: normalizeStatus(n.status?.toLowerCase()),
    duration: n.duration ? parseDuration(n.duration) : null,
  };
}

function normalizeAniListAnime(m: any): any {
  return {
    id: m.idMal || m.id,
    title: {
      english: m.title?.english || m.title?.romaji || null,
      romaji: m.title?.romaji || m.title?.english || null,
      native: m.title?.native || null,
    },
    coverImage: {
      extraLarge: m.coverImage?.extraLarge || m.coverImage?.large || null,
      large: m.coverImage?.large || m.coverImage?.extraLarge || null,
      medium: m.coverImage?.medium || null,
    },
    bannerImage: m.bannerImage || null,
    format: normalizeMediaType(m.format),
    episodes: m.episodes || null,
    averageScore: m.averageScore || m.meanScore || null,
    genres: m.genres || [],
    description: m.description || null,
    seasonYear: m.seasonYear || null,
    status: normalizeStatus(m.status),
    duration: m.duration || null,
  };
}

function normalizeMALAnimeDetail(n: any): any {
  const base = normalizeMALAnime({ node: n });

  // Characters are not available from MAL API directly — return empty
  base.characters = { edges: [] };

  // nextAiringEpisode — MAL doesn't provide this directly
  // For ongoing anime, we'll set it based on status
  base.nextAiringEpisode = null;
  if (n.status === 'currently_airing' && !n.num_episodes) {
    // For ongoing shows without a known episode count
    base.nextAiringEpisode = null;
  }

  return base;
}

function normalizeMediaType(type?: string): string | null {
  if (!type) return null;
  const map: Record<string, string> = {
    'tv': 'TV',
    'movie': 'MOVIE',
    'ova': 'OVA',
    'ona': 'ONA',
    'special': 'SPECIAL',
    'music': 'MUSIC',
    'tv_special': 'SPECIAL',
    'cm': 'SPECIAL',
    'pv': 'SPECIAL',
  };
  return map[type.toLowerCase()] || type.toUpperCase();
}

function normalizeStatus(status?: string): string | null {
  if (!status) return null;
  const map: Record<string, string> = {
    'currently_airing': 'RELEASING',
    'finished_airing': 'FINISHED',
    'not_yet_aired': 'NOT_YET_RELEASED',
    'airing': 'RELEASING',
    'complete': 'FINISHED',
    'upcoming': 'NOT_YET_RELEASED',
  };
  return map[status.toLowerCase()] || status;
}

function parseDuration(durationStr: string): number | null {
  // Jikan returns things like "24 min per ep" or "1 hr 45 min"
  const hrMatch = durationStr.match(/(\d+)\s*hr/i);
  const minMatch = durationStr.match(/(\d+)\s*min/i);
  let mins = 0;
  if (hrMatch) mins += parseInt(hrMatch[1], 10) * 60;
  if (minMatch) mins += parseInt(minMatch[1], 10);
  return mins || null;
}

// ─── Public API functions (drop-in replacements for the old anilist.ts exports) ─

export async function getTrendingAnime(page = 1): Promise<any[]> {
  const limit = 20;
  const offset = (page - 1) * limit;
  const { data } = await malApi.get('/anime/ranking', {
    params: {
      ranking_type: 'airing',
      limit,
      offset,
      fields: ANIME_FIELDS,
    },
  });
  return (data.data || []).map(normalizeMALAnime);
}

export async function searchAnime(query: string, page = 1): Promise<any[]> {
  const normalised = query.replace(/\s+/g, ' ').trim();
  // The MAL v2 API answers anything under 3 characters with a 400. Asking would only burn a
  // request (and its retry) on every one of the first keystrokes, so don't.
  if (normalised.length < 3) return [];

  const limit = 30;
  const offset = (page - 1) * limit;

  try {
    const { data } = await malApi.get('/anime', {
      params: {
        q: normalised,
        limit,
        offset,
        fields: ANIME_FIELDS,
      },
    });
    let results = (data.data || []).map(normalizeMALAnime);

    // Fallback A: multi-word query returned nothing — retry with top 3 longest
    // significant words. Handles partial or slightly misspelled multi-word titles.
    if (results.length === 0 && normalised.split(' ').length > 1) {
      const fallbackQuery = normalised
        .split(' ')
        .filter((w: string) => w.length >= 3)
        .sort((a: string, b: string) => b.length - a.length)
        .slice(0, 3)
        .join(' ');

      if (fallbackQuery && fallbackQuery !== normalised) {
        const { data: fallback } = await malApi.get('/anime', {
          params: { q: fallbackQuery, limit, offset, fields: ANIME_FIELDS },
        });
        results = (fallback.data || []).map(normalizeMALAnime);
      }
    }

    // Fallback B: single-word query returned nothing — retry using prefix
    if (results.length === 0 && normalised.split(' ').length === 1 && normalised.length > 6) {
      const prefixQuery = normalised.slice(0, Math.max(3, Math.floor(normalised.length * 0.6)));
      const { data: fallback } = await malApi.get('/anime', {
        params: { q: prefixQuery, limit, offset, fields: ANIME_FIELDS },
      });
      results = (fallback.data || []).map(normalizeMALAnime);
    }

    return results;
  } catch (err) {
    console.warn('[malApi] searchAnime failed:', err);
    return [];
  }
}

export function getCurrentSeason(): { season: string; year: number } {
  const month = new Date().getMonth() + 1;
  const year = new Date().getFullYear();
  let season: string;
  if (month <= 3) season = 'winter';
  else if (month <= 6) season = 'spring';
  else if (month <= 9) season = 'summer';
  else season = 'fall';
  return { season, year };
}

export async function getSeasonalAnime(page = 1): Promise<any[]> {
  const { season, year } = getCurrentSeason();
  const limit = 20;
  const offset = (page - 1) * limit;
  const { data } = await malApi.get(`/anime/season/${year}/${season}`, {
    params: {
      limit,
      offset,
      fields: ANIME_FIELDS,
      sort: 'anime_num_list_users',
    },
  });
  return (data.data || []).map(normalizeMALAnime);
}

export async function getUpcomingAnime(page = 1): Promise<any[]> {
  const limit = 20;
  const offset = (page - 1) * limit;
  const { data } = await malApi.get('/anime/ranking', {
    params: {
      ranking_type: 'upcoming',
      limit,
      offset,
      fields: ANIME_FIELDS,
    },
  });
  return (data.data || []).map(normalizeMALAnime);
}

export async function getAllTimePopular(page = 1): Promise<any[]> {
  const limit = 20;
  const offset = (page - 1) * limit;
  const { data } = await malApi.get('/anime/ranking', {
    params: {
      ranking_type: 'bypopularity',
      limit,
      offset,
      fields: ANIME_FIELDS,
    },
  });
  return (data.data || []).map(normalizeMALAnime);
}

export async function getAnimeByGenre(genre: string, page = 1): Promise<any[]> {
  // 1. Try AniList GraphQL (fast, reliable, genre filtering supported natively)
  try {
    const res = await axios.post(
      'https://graphql.anilist.co',
      {
        query: `
          query ($genre: String, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              media(type: ANIME, genre: $genre, sort: POPULARITY_DESC) {
                id
                idMal
                title { romaji english native }
                coverImage { extraLarge large medium }
                bannerImage
                format
                episodes
                averageScore
                genres
                description
                seasonYear
                status
                duration
              }
            }
          }
        `,
        variables: {
          genre,
          page,
          perPage: 20,
        },
      },
      { timeout: 8000 }
    );
    const media = res.data?.data?.Page?.media;
    if (Array.isArray(media) && media.length > 0) {
      return media.map(normalizeAniListAnime);
    }
  } catch (anilistErr) {
    console.warn(`[malApi] AniList genre search failed for "${genre}":`, anilistErr);
  }

  // 2. Fallback to Jikan
  const genreId = GENRE_MAP[genre];
  if (genreId) {
    try {
      const { data } = await jikanApi.get('/anime', {
        params: {
          genres: String(genreId),
          order_by: 'popularity',
          page,
          limit: 20,
          sfw: true,
        },
      });
      const list = (data.data || []).map(normalizeJikanAnime);
      if (list.length > 0) return list;
    } catch (err) {
      console.warn(`[malApi] Jikan genre search failed for "${genre}":`, err);
    }
  }

  // 3. Fallback to all-time popular
  try {
    return await getAllTimePopular(page);
  } catch {
    return [];
  }
}

const PLAYER_FIELDS = [
  'id', 'title', 'main_picture', 'alternative_titles',
  'start_date', 'status', 'num_episodes', 'average_episode_duration',
].join(',');

const DETAILS_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Full records from `getAnimeDetails` — genres, characters, the lot.
 *
 * `getAnimePlayerMeta` reads this but deliberately never writes to it: it asks
 * for PLAYER_FIELDS only, so its record has no genres and no characters.
 * Storing that here would let a detail page open later, find a "hit", and
 * render with half its content missing.
 */
const detailsCache = new Map<number, { data: any; expiresAt: number }>();
const detailsInflight = new Map<number, Promise<any>>();

/**
 * Light records from `getAnimePlayerMeta`, kept apart from the full ones above.
 *
 * The player asks for this on every episode change, so without a cache of its
 * own each switch costs a MAL round trip plus an AniList one.
 */
const playerMetaCache = new Map<number, { data: any; expiresAt: number }>();
const playerMetaInflight = new Map<number, Promise<any>>();

export async function getAnimePlayerMeta(id: number): Promise<any> {
  // A full record already satisfies everything the player needs.
  const full = detailsCache.get(id);
  if (full && full.expiresAt > Date.now()) {
    return full.data;
  }

  const cached = playerMetaCache.get(id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const inflight = playerMetaInflight.get(id);
  if (inflight) return inflight;

  const request = fetchPlayerMeta(id);
  playerMetaInflight.set(id, request);
  try {
    const result = await request;
    playerMetaCache.set(id, { data: result, expiresAt: Date.now() + DETAILS_CACHE_TTL_MS });
    return result;
  } finally {
    playerMetaInflight.delete(id);
  }
}

async function fetchPlayerMeta(id: number): Promise<any> {
  const [malRes, alRes] = await Promise.all([
    malApi.get(`/anime/${id}`, { params: { fields: PLAYER_FIELDS }, timeout: 5000, __skipRetry: true } as any).catch(() => null),
    axios
      .post(
        'https://graphql.anilist.co',
        {
          query: `query ($idMal: Int) {
            Media(idMal: $idMal, type: ANIME) {
              id
              title { romaji english native }
              coverImage { extraLarge large medium }
              episodes
              nextAiringEpisode { episode }
              status
              duration
            }
          }`,
          variables: { idMal: id },
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'FantasyFlix/1.0',
          },
          timeout: 4500,
        }
      )
      .then((res) => res.data?.data?.Media ?? null)
      .catch(() => null),
  ]);

  if (alRes?.id) {
    recordIdMapping(id, alRes.id);
  }

  const malData = malRes?.data;
  if (!malData?.id && !alRes?.id) {
    throw new Error('Anime not found');
  }

  const base = malData?.id
    ? normalizeMALAnimeDetail(malData)
    : normalizeAniListAnime(alRes);

  let calculatedEpisodes: number | null = base.episodes ?? null;
  if (alRes?.episodes && alRes.episodes > 0) {
    calculatedEpisodes = alRes.episodes;
  } else if (alRes?.nextAiringEpisode?.episode && alRes.nextAiringEpisode.episode > 1) {
    calculatedEpisodes = alRes.nextAiringEpisode.episode - 1;
  } else if (malData?.num_episodes && malData.num_episodes > 0) {
    calculatedEpisodes = malData.num_episodes;
  } else if (malData?.status === 'currently_airing' && malData?.start_date) {
    try {
      const start = new Date(malData.start_date).getTime();
      const diffWeeks = Math.floor((Date.now() - start) / (7 * 24 * 60 * 60 * 1000));
      if (diffWeeks > 0) {
        calculatedEpisodes = Math.max(1, Math.round(diffWeeks * 0.92));
      }
    } catch {}
  }

  return {
    ...base,
    episodes: calculatedEpisodes,
    duration: base.duration ?? alRes?.duration ?? null,
    anilistId: alRes?.id ?? null,
  };
}

export async function getAnimeDetails(id: number): Promise<any> {
  const cached = detailsCache.get(id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = detailsInflight.get(id);
  if (inflight) return inflight;

  const request = (async () => {
    // Fetch MAL data and AniList metadata in parallel
    const [malRes, alMeta] = await Promise.all([
      malApi.get(`/anime/${id}`, { params: { fields: DETAIL_FIELDS } }),
      fetchAniListMeta(id).catch(() => null),
    ]);

    if (alMeta?.id) {
      recordIdMapping(id, alMeta.id);
    }

    const data = malRes.data;
    if (!data || !data.id) {
      throw new Error('Anime not found');
    }

    const normalized = normalizeMALAnimeDetail(data);
    normalized.anilistId = alMeta?.id ?? null;

    // ── Episode count resolution (same strategy as phone app) ──────────
    // 1) AniList explicit episodes count (if finished/known)
    // 2) AniList nextAiringEpisode - 1 (for ongoing series like One Piece)
    // 3) MAL num_episodes if > 0
    // 4) Estimated from start_date if currently airing
    let calculatedEpisodes: number | null = null;

    if (alMeta?.episodes && alMeta.episodes > 0) {
      calculatedEpisodes = alMeta.episodes;
    } else if (alMeta?.nextAiringEpisode?.episode && alMeta.nextAiringEpisode.episode > 1) {
      calculatedEpisodes = alMeta.nextAiringEpisode.episode - 1;
    } else if (data.num_episodes && data.num_episodes > 0) {
      calculatedEpisodes = data.num_episodes;
    } else if (data.status === 'currently_airing' && data.start_date) {
      try {
        const start = new Date(data.start_date).getTime();
        const diffWeeks = Math.floor((Date.now() - start) / (7 * 24 * 60 * 60 * 1000));
        if (diffWeeks > 0) {
          calculatedEpisodes = Math.max(1, Math.round(diffWeeks * 0.92));
        }
      } catch { }
    }

    normalized.episodes = calculatedEpisodes;

    // Next airing episode info
    if (alMeta?.nextAiringEpisode?.episode) {
      normalized.nextAiringEpisode = { episode: alMeta.nextAiringEpisode.episode };
    } else if (data.status === 'currently_airing' && calculatedEpisodes) {
      normalized.nextAiringEpisode = { episode: calculatedEpisodes + 1 };
    }

    // ── Characters: prefer AniList (fast GraphQL), fallback to Jikan ────
    if (alMeta?.characters?.edges?.length) {
      normalized.characters = {
        edges: alMeta.characters.edges.slice(0, 10).map((e: any) => ({
          node: {
            id: e.node?.id,
            name: { full: e.node?.name?.full || 'Unknown' },
            image: { large: e.node?.image?.large || null },
          },
        })),
      };
    } else {
      // Fallback to Jikan for characters
      try {
        const charRes = await jikanApi.get(`/anime/${id}/characters`);
        const mainChars = (charRes.data?.data || [])
          .filter((c: any) => c.role === 'Main')
          .slice(0, 10)
          .map((c: any) => ({
            node: {
              id: c.character?.mal_id,
              name: { full: c.character?.name || 'Unknown' },
              image: { large: c.character?.images?.jpg?.image_url || null },
            },
          }));
        normalized.characters = { edges: mainChars };
      } catch {
        // Character fetch is non-critical — keep empty
      }
    }

    detailsCache.set(id, { data: normalized, expiresAt: Date.now() + DETAILS_CACHE_TTL_MS });
    return normalized;
  })().finally(() => {
    detailsInflight.delete(id);
  });

  detailsInflight.set(id, request);
  return request;
}

/**
 * MAL's per-anime recommendation list. Returns recommended MAL IDs in MAL's
 * own relevance order, deduplicated. Failures are non-critical for discovery.
 */
export async function getAnimeRecommendationIds(
  animeId: number,
  limit = 12,
): Promise<number[]> {
  try {
    const { data } = await malApi.get(`/anime/${animeId}/recommendations`);
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const entry of data?.data ?? []) {
      const recommendedId = entry?.node?.id;
      if (typeof recommendedId === 'number' && !seen.has(recommendedId)) {
        seen.add(recommendedId);
        ids.push(recommendedId);
      }
      if (ids.length >= limit) break;
    }
    return ids;
  } catch {
    return [];
  }
}

// ─── Title → MAL id ──────────────────────────────────────────────────────────
// Used by anime detection: a TMDB result that looks like anime is confirmed by
// resolving it to a real MAL entry. No confident match means it is not treated
// as anime, so the matching here decides whether a title gets the anime layout.

const MAL_ID_CACHE_KEY = 'MAL_ID_CACHE';

/** title (lower-cased) → malId. 0 records "asked, no match" so we stop asking. */
const malIdMemCache: Record<string, number> = {};

/** Strip punctuation and collapse whitespace so "Re:ZERO" matches "Re Zero". */
function loosen(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Resolve a title to a MyAnimeList id, or null when nothing matches confidently.
 *
 * A loose match is worse than no match here: returning the wrong id sends the
 * user to another show's episode list. So a result only counts when its title,
 * English title or a synonym matches once punctuation and case are normalised.
 * A merely similar-looking first result is rejected.
 */
export async function fetchMalId(title: string): Promise<number | null> {
  if (!title?.trim()) return null;

  const key = title.trim().toLowerCase();
  if (malIdMemCache[key] !== undefined) return malIdMemCache[key] || null;

  try {
    const raw = localStorage.getItem(MAL_ID_CACHE_KEY);
    if (raw) {
      const stored: Record<string, number> = JSON.parse(raw);
      if (stored[key] !== undefined) {
        malIdMemCache[key] = stored[key];
        return stored[key] || null;
      }
    }
  } catch {
    // A corrupt cache should not stop the lookup.
  }

  const remember = (malId: number) => {
    malIdMemCache[key] = malId;
    try {
      const current = localStorage.getItem(MAL_ID_CACHE_KEY);
      const cache = current ? JSON.parse(current) : {};
      cache[key] = malId;
      localStorage.setItem(MAL_ID_CACHE_KEY, JSON.stringify(cache));
    } catch {
      // Best-effort.
    }
  };

  /** True when any of an entry's titles matches the query once normalised. */
  const titlesMatch = (candidates: (string | undefined | null)[]) => {
    const wanted = loosen(title);
    return candidates
      .filter((c): c is string => !!c)
      .some((c) => loosen(c) === wanted);
  };

  try {
    // The official API first. Jikan searches synonyms, which matches more, but
    // it is a free service that goes unreachable often enough that detection
    // cannot depend on it: a Jikan outage would quietly send every anime back
    // to the movie layout. MAL answers reliably, so it decides, and Jikan only
    // gets a turn when MAL finds nothing.
    const { data } = await malApi.get('/anime', {
      params: { q: title, limit: 5, fields: 'id,title,alternative_titles' },
    });

    const nodes: any[] = (data?.data ?? []).map((d: any) => d.node).filter(Boolean);
    const official = nodes.find((n: any) =>
      titlesMatch([
        n.title,
        n.alternative_titles?.en,
        n.alternative_titles?.ja,
        ...(Array.isArray(n.alternative_titles?.synonyms) ? n.alternative_titles.synonyms : []),
      ]),
    );

    if (official?.id) {
      remember(official.id);
      return official.id;
    }
  } catch (err) {
    // Fall through to Jikan rather than giving up — a MAL hiccup should not be
    // the end of it either.
    console.warn('[MAL] fetchMalId: official search failed, trying Jikan:', err);
  }

  try {
    const { data } = await jikanApi.get('/anime', {
      params: { q: title, limit: 5, sfw: false },
    });

    const results: any[] = data?.data ?? [];
    const match = results.find((r: any) =>
      titlesMatch([
        r.title,
        r.title_english,
        r.title_japanese,
        ...(Array.isArray(r.titles) ? r.titles.map((t: any) => t?.title) : []),
        ...(Array.isArray(r.title_synonyms) ? r.title_synonyms : []),
      ]),
    );

    if (!match?.mal_id) {
      // Deliberately not falling back to results[0]: a near miss here is how a
      // title ends up showing somebody else's episodes. Both sources have now
      // answered and neither matched, so this is a real miss worth caching.
      remember(0);
      return null;
    }

    remember(match.mal_id);
    return match.mal_id;
  } catch (err) {
    // Not cached — both sources being unreachable is a transient condition that
    // should be retried later, unlike a genuine "this is not anime".
    console.warn('[MAL] fetchMalId error:', err);
    return null;
  }
}
