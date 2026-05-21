/**
 * AniList ID Lookup
 *
 * Uses the AniList public GraphQL API (https://graphql.anilist.co).
 * No API key required. Rate limit: ~90 req/min.
 *
 * Usage:
 *   const anilistId = await fetchAnilistId('Attack on Titan');
 *   // → 16498 (AniList ID, different from MAL ID)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_KEY = 'ANILIST_ID_CACHE';

/** In-memory cache: title (lower-cased) → anilistId */
const memCache: Record<string, number> = {};

const SEARCH_QUERY = `
  query ($search: String) {
    Media(search: $search, type: ANIME) {
      id
      title {
        romaji
        english
        native
      }
    }
  }
`;

/**
 * Return the AniList ID for the given anime title.
 * Returns `null` when no match is found or the request fails.
 *
 * Strategy:
 *  1. Check in-memory cache (instant).
 *  2. Check AsyncStorage (survives app restarts).
 *  3. Query AniList GraphQL API and persist the result.
 */
export async function fetchAnilistId(title: string): Promise<number | null> {
  if (!title?.trim()) return null;

  const key = title.trim().toLowerCase();

  // ── 1. In-memory cache ────────────────────────────────────────────────────
  if (memCache[key] !== undefined) return memCache[key] || null;

  // ── 2. AsyncStorage cache ─────────────────────────────────────────────────
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (raw) {
      const stored: Record<string, number> = JSON.parse(raw);
      if (stored[key] !== undefined) {
        memCache[key] = stored[key];
        return stored[key] || null;
      }
    }
  } catch {
    // ignore read errors
  }

  // ── 3. AniList GraphQL API ────────────────────────────────────────────────
  try {
    const res = await axios.post(ANILIST_ENDPOINT, {
      query: SEARCH_QUERY,
      variables: { search: title },
    }, {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      timeout: 10_000
    });

    const anilistId: number | undefined = res.data?.data?.Media?.id;

    if (!anilistId) return null;

    // ── 4. Persist to both caches ─────────────────────────────────────────
    memCache[key] = anilistId;
    AsyncStorage.getItem(CACHE_KEY)
      .then(raw => {
        const cache: Record<string, number> = raw ? JSON.parse(raw) : {};
        cache[key] = anilistId;
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      })
      .catch(() => {});

    return anilistId;
  } catch (err) {
    console.warn('[AniList] fetchAnilistId error:', err);
    return null;
  }
}
