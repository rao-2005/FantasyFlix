/**
 * AniList client.
 *
 * AniList is a secondary id source here: anime is identified by its MyAnimeList
 * id throughout the app, and AniList is consulted only where MAL cannot answer.
 * Two things need it:
 *
 *  - `fetchAnilistId` — some servers address anime by AniList id rather than
 *    MAL id (see `providerUsesAnilistId` in animeProviders.ts).
 *  - `getFullEpisodeOffset` — some servers number a sequel's episodes
 *    continuously from the first season instead of restarting at 1.
 *
 * Public GraphQL API, no key. Rate limit is roughly 90 req/min, so both
 * functions cache and the client retries transient failures with backoff.
 */

import axios from 'axios';

const ANILIST_URL = 'https://graphql.anilist.co';
const CACHE_KEY = 'ANILIST_ID_CACHE';

const anilistApi = axios.create({
  baseURL: ANILIST_URL,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  timeout: 15000,
});

// Retry transient failures with backoff, honouring Retry-After when AniList sends it.
anilistApi.interceptors.response.use(undefined, async (error: any) => {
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
  return anilistApi(config);
});

// ─── Title → AniList id ──────────────────────────────────────────────────────

/** In-memory cache: title (lower-cased) → anilistId. 0 means "asked, no match". */
const memCache: Record<string, number> = {};

const SEARCH_QUERY = `
  query ($search: String) {
    Media(search: $search, type: ANIME) {
      id
      title { romaji english native }
    }
  }
`;

/**
 * Return the AniList id for a title, or null when there is no match.
 *
 * Prefer `getAnilistIdFromMal` in idMapping.ts when a MAL id is already in
 * hand — mapping by id is exact, whereas this is a title search and can match
 * the wrong entry for a franchise with many similarly named seasons.
 */
export async function fetchAnilistId(title: string): Promise<number | null> {
  if (!title?.trim()) return null;

  const key = title.trim().toLowerCase();

  if (memCache[key] !== undefined) return memCache[key] || null;

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const stored: Record<string, number> = JSON.parse(raw);
      if (stored[key] !== undefined) {
        memCache[key] = stored[key];
        return stored[key] || null;
      }
    }
  } catch {
    // A corrupt cache is not worth failing the lookup over.
  }

  try {
    const res = await anilistApi.post('', {
      query: SEARCH_QUERY,
      variables: { search: title },
    });

    const anilistId: number | undefined = res.data?.data?.Media?.id;
    if (!anilistId) return null;

    memCache[key] = anilistId;
    try {
      const current = localStorage.getItem(CACHE_KEY);
      const cache = current ? JSON.parse(current) : {};
      cache[key] = anilistId;
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      // Cache writes are best-effort.
    }

    return anilistId;
  } catch (err) {
    console.warn('[AniList] fetchAnilistId error:', err);
    return null;
  }
}

// ─── Absolute episode numbering ──────────────────────────────────────────────

/** Minimal query — only the PREQUEL relations for one media id. */
const PREQUEL_QUERY = `
  query($id: Int) {
    Media(id: $id, type: ANIME) {
      episodes
      relations {
        edges {
          relationType
          node { id type episodes }
        }
      }
    }
  }
`;

const _offsetCache = new Map<number, number>();

/**
 * Total episodes of everything preceding this entry in its PREQUEL chain.
 *
 * Add it to a season-relative episode number to get the absolute number that
 * some servers expect. Bleach TYBW "Calamity" episode 1 has an offset of 379,
 * so such a server wants episode 380.
 *
 * Cached per id, and returns 0 on any failure so a lookup problem degrades to
 * "no offset" rather than breaking playback.
 */
export async function getFullEpisodeOffset(id: number, depth = 0): Promise<number> {
  if (depth > 8) return 0; // guard against circular relations
  if (_offsetCache.has(id)) return _offsetCache.get(id)!;

  try {
    const { data } = await anilistApi.post('', { query: PREQUEL_QUERY, variables: { id } });
    const media = data?.data?.Media;
    if (!media) return 0;

    const prequels: any[] = (media.relations?.edges ?? []).filter(
      (e: any) => e.relationType === 'PREQUEL' && e.node?.type === 'ANIME',
    );

    if (prequels.length === 0) {
      _offsetCache.set(id, 0);
      return 0;
    }

    // Each direct prequel contributes its own episodes plus whatever precedes it.
    // Walked in parallel: a long franchise chain is several round trips deep and
    // AniList answers these independently.
    const totals = await Promise.all(
      prequels.map(async (edge: any) => {
        const prequelId: number = edge.node.id;
        const prequelEps: number = edge.node.episodes ?? 0;
        const beforePrequel = await getFullEpisodeOffset(prequelId, depth + 1);
        return beforePrequel + prequelEps;
      }),
    );

    const total = totals.reduce((sum, n) => sum + n, 0);
    _offsetCache.set(id, total);
    return total;
  } catch {
    return 0;
  }
}
