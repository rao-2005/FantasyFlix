/**
 * Ordering search results.
 *
 * Results come from three places — TMDB, IMDb suggestions and MyAnimeList —
 * each with its own ordering and none comparable to the others. The old merge
 * just concatenated them (IMDb first), which is why a search for "one piece"
 * put a podcast ahead of the live-action series.
 *
 * Nothing here knows about any particular title. The order is decided by two
 * things any search box should respect:
 *
 *  1. How well the title matches what was typed. An exact match beats one that
 *     merely starts with the query, which beats one that contains every word,
 *     and so on. This is what puts both the anime and the live action of
 *     "One Piece" ahead of "One Piece: Into the Grand Line (podcast)".
 *  2. Among equally good matches, how popular each is — measured against the
 *     other results from the *same source*. TMDB's popularity is a float in the
 *     tens, MAL's is a member count in the millions; comparing them raw would
 *     let one source drown the other. Scaling each to its own best result makes
 *     "the most popular exact match from each source" rank alike.
 *
 * Original order is the final tiebreak, so each source's own relevance ranking
 * still counts for anything the rules above cannot separate.
 */

import type { Movie } from './tmdb';

type Rankable = Movie & {
  popularity?: number;
  vote_count?: number;
  /** MAL members, carried through from the normalized anime record. */
  listUsers?: number;
  /** Alternate titles (MAL synonyms, native title). */
  altTitles?: string[];
};

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Match tier, 0 (unrelated) to 4 (exact). */
function matchTier(query: string, titles: string[]): number {
  const q = norm(query);
  if (!q) return 0;
  const qTokens = q.split(' ');

  let best = 0;
  for (const raw of titles) {
    const t = norm(raw);
    if (!t) continue;
    if (t === q) return 4;

    let tier = 0;
    if (t.startsWith(q + ' ') || t.startsWith(q)) tier = 3;
    else {
      const tTokens = new Set(t.split(' '));
      const hit = qTokens.filter((tok) => tTokens.has(tok) || t.includes(tok)).length;
      if (hit === qTokens.length) tier = 2;
      else if (hit > 0) tier = 1;
    }
    if (tier > best) best = tier;
  }
  return best;
}

/** Which source an item came from, inferred from its shape. */
function sourceOf(m: Rankable): 'mal' | 'imdb' | 'tmdb' {
  if (m.media_type === 'anime') return 'mal';
  if (typeof m.id === 'string' && m.id.startsWith('tt')) return 'imdb';
  return 'tmdb';
}

function rawPopularity(m: Rankable): number {
  if (sourceOf(m) === 'mal') return m.listUsers ?? 0;
  return (m.popularity ?? 0) + (m.vote_count ?? 0) * 0.01;
}

/**
 * Sort results by match quality, then per-source popularity. Pure: the same
 * input always gives the same order, whichever search finished first.
 */
export function rankSearchResults<T extends Movie>(query: string, items: T[]): T[] {
  if (items.length < 2) return items;

  // Best popularity within each source, so scores can be scaled per source.
  const maxBySource: Record<string, number> = {};
  for (const m of items as Rankable[]) {
    const s = sourceOf(m);
    maxBySource[s] = Math.max(maxBySource[s] ?? 0, Math.log1p(rawPopularity(m)));
  }

  const scored = (items as Rankable[]).map((m, index) => {
    const titles = [m.title || '', m.name || '', ...(m.altTitles || [])];
    const tier = matchTier(query, titles);
    const src = sourceOf(m);
    const max = maxBySource[src] || 0;
    // IMDb suggestions carry no popularity at all; give them a neutral middle
    // rather than zero, so they are not unfairly buried below TMDB twins.
    const pop = max > 0 ? Math.log1p(rawPopularity(m)) / max : src === 'imdb' ? 0.5 : 0;
    return { m: m as unknown as T, tier, pop, index };
  });

  scored.sort((a, b) => b.tier - a.tier || b.pop - a.pop || a.index - b.index);
  return scored.map((s) => s.m);
}
