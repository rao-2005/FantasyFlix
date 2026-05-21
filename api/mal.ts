/**
 * MyAnimeList (MAL) ID Lookup
 *
 * Uses the Jikan v4 API (https://jikan.moe) — a free, unofficial MAL REST
 * proxy that requires no API key.
 *
 * Jikan rate limits: 3 req/s, 60 req/min  → we cache aggressively.
 *
 * Usage:
 *   const malId = await fetchMalId('Attack on Titan');
 *   // → 16498
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';

const JIKAN_BASE = 'https://api.jikan.moe/v4';
const CACHE_KEY  = 'MAL_ID_CACHE';

/** In-memory cache: title (lower-cased) → malId */
const memCache: Record<string, number> = {};

/**
 * Return the MAL ID for the given anime title.
 * Returns `null` when no match is found or the request fails.
 *
 * Strategy:
 *  1. Check in-memory cache (instant).
 *  2. Check AsyncStorage (survives app restarts).
 *  3. Hit Jikan /anime?q=<title>&limit=5 and pick the closest match.
 *  4. Persist result to both caches.
 */
export async function fetchMalId(title: string): Promise<number | null> {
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

  // ── 3. Jikan API search ───────────────────────────────────────────────────
  try {
    const url = `${JIKAN_BASE}/anime?q=${encodeURIComponent(title)}&limit=5&sfw=false`;
    
    const res = await axios.get(url, {
      headers: { Accept: 'application/json' },
      timeout: 10_000
    });

    const results: any[] = res.data?.data ?? [];

    if (results.length === 0) return null;

    // Pick best match: prefer exact title match, otherwise use first result
    const titleLower = key;
    const exact = results.find(
      (r: any) =>
        r.title?.toLowerCase() === titleLower ||
        r.title_english?.toLowerCase() === titleLower
    );
    const best = exact ?? results[0];
    const malId: number = best.mal_id;

    // ── 4. Persist to both caches ─────────────────────────────────────────
    memCache[key] = malId;
    AsyncStorage.getItem(CACHE_KEY)
      .then(raw => {
        const cache: Record<string, number> = raw ? JSON.parse(raw) : {};
        cache[key] = malId;
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      })
      .catch(() => {});

    return malId;
  } catch (err) {
    console.warn('[MAL] fetchMalId error:', err);
    return null;
  }
}
