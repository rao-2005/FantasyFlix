/**
 * Deciding whether a title is anime.
 *
 * This gate controls which detail page, which servers and which download
 * pipeline a title gets, so both kinds of mistake are expensive:
 *
 *  - A false positive sends a Western cartoon to MAL, where it does not exist,
 *    and strands the user on a page with no episodes.
 *  - A false negative plays an anime through the movie servers, which address
 *    titles by TMDB id and mostly do not carry it.
 *
 * The rule is therefore two signals that must agree, not one:
 *
 *   1. TMDB says it is Japanese animation — the Animation genre AND a Japanese
 *      origin. Animation alone is not enough: Arcane, Castlevania and
 *      Spider-Verse are all genre 16 and none of them belongs on MAL.
 *      Japanese origin alone is not enough either, or live-action Japanese
 *      drama such as Alice in Borderland would qualify.
 *   2. A real MAL entry exists for the title. `fetchMalId` requires a
 *      normalised title match rather than accepting the closest result, so a
 *      title TMDB mislabels as Japanese animation still falls back to the
 *      ordinary layout instead of opening an unrelated show.
 *
 * Anything that arrives from a MAL search is anime by construction and skips
 * all of this.
 */

import { fetchMalId } from './malApi';
import type { Movie } from './tmdb';

/** TMDB's Animation genre. */
const TMDB_ANIMATION_GENRE = 16;

/**
 * Fields TMDB returns on a search result that the `Movie` interface does not
 * declare. `searchMovies` spreads the raw item, so they are present at runtime.
 */
type TmdbOriginFields = {
  genre_ids?: number[];
  origin_country?: string[];
  original_language?: string;
};

/**
 * Cheap and synchronous: does TMDB describe this as Japanese animation?
 *
 * No network, so it is safe to call while rendering a list. A true result is
 * a candidate, not a verdict — confirm it with `resolveAnimeMalId` before
 * routing anywhere.
 */
export function looksLikeAnime(item: Movie & TmdbOriginFields): boolean {
  const isAnimation = Array.isArray(item.genre_ids)
    && item.genre_ids.includes(TMDB_ANIMATION_GENRE);
  if (!isAnimation) return false;

  const japaneseOrigin =
    (Array.isArray(item.origin_country) && item.origin_country.includes('JP'))
    || item.original_language === 'ja';

  return japaneseOrigin;
}

/**
 * The best title to search MAL with.
 *
 * MAL indexes romaji and English, and Jikan searches synonyms, so the plain
 * TMDB title is usually the right query. TV results carry `name` instead of
 * `title`.
 */
export function animeSearchTitle(item: Movie): string {
  return (item.title || item.name || '').trim();
}

/**
 * Confirm a candidate and return its MAL id, or null when it is not anime.
 *
 * Returns null rather than throwing: detection failing should leave a title on
 * the ordinary layout, never break the page it appears on.
 */
export async function resolveAnimeMalId(
  item: Movie & TmdbOriginFields,
): Promise<number | null> {
  if (!looksLikeAnime(item)) return null;

  const title = animeSearchTitle(item);
  if (!title) return null;

  try {
    return await fetchMalId(title);
  } catch {
    return null;
  }
}

/**
 * Shape a MAL entry like a TMDB search result so one list can render both.
 *
 * `media_type: 'anime'` is what routes the card to the anime detail page, and
 * `id` is the MAL id — which is why anime ids must stay namespaced wherever
 * they are stored alongside TMDB ids.
 */
export function malToSearchResult(entry: any): Movie & { malId: number } {
  const title: string = entry?.title?.english || entry?.title?.romaji || '';
  const year: number | null = entry?.seasonYear ?? null;

  return {
    id: entry.id,
    malId: entry.id,
    title,
    name: title,
    // Already absolute URLs, unlike TMDB's path fragments. Consumers that
    // build an image URL must check for this, which `animePosterUrl` does.
    poster_path: entry?.coverImage?.extraLarge || entry?.coverImage?.large || '',
    backdrop_path: entry?.bannerImage || '',
    overview: entry?.description || '',
    // Year only — MAL gives a season, not an air date, for most entries.
    first_air_date: year ? `${year}-01-01` : undefined,
    // MAL scores out of 100; the rest of the app shows TMDB's out of 10.
    vote_average: typeof entry?.averageScore === 'number' ? entry.averageScore / 10 : 0,
    genre_ids: [],
    media_type: 'anime',
    listUsers: entry?.listUsers ?? 0,
    altTitles: [entry?.title?.romaji, entry?.title?.native, ...(entry?.synonyms || [])].filter(Boolean),
  } as unknown as Movie & { malId: number };
}

/**
 * Poster URL for a card that may be either kind.
 *
 * MAL posters are absolute URLs; TMDB's are path fragments needing a host and
 * a size. Passing one to the other's builder yields a broken image, so every
 * shared card goes through here.
 */
export function posterUrlFor(
  posterPath: string | undefined | null,
  tmdbSize = 'w342',
): string | null {
  if (!posterPath) return null;
  if (/^https?:\/\//i.test(posterPath)) return posterPath;
  return `https://image.tmdb.org/t/p/${tmdbSize}${posterPath}`;
}

// ─── Merging MAL results into a TMDB result list ─────────────────────────────

const compareKey = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function yearOf(m: any): number | null {
  const y = parseInt(((m.release_date || m.first_air_date || '') as string).slice(0, 4), 10);
  return Number.isFinite(y) ? y : null;
}

/**
 * Is this TMDB/IMDb row the same work as a MAL entry?
 *
 * Same title is not enough. "One Piece" is both a 1999 anime and a 2023
 * live-action series, and a title-only match replaced BOTH rows with the anime,
 * deleting the live action. The year must also be compatible (within one, as
 * the sources disagree on release year), and a row that TMDB positively
 * identifies as non-animation can never be an anime's twin.
 */
function isTwin(row: any, anime: any): boolean {
  if (compareKey(row.title || row.name || '') !== compareKey(anime.title || anime.name || '')) return false;
  if (Array.isArray(row.genre_ids) && row.genre_ids.length > 0 && !row.genre_ids.includes(TMDB_ANIMATION_GENRE)) {
    return false;
  }
  const a = yearOf(row), b = yearOf(anime);
  return a === null || b === null || Math.abs(a - b) <= 1;
}

/**
 * Fold MAL results into the TMDB/IMDb list, replacing a work's other copies
 * with the MAL entry (it routes to the anime page and carries the id the anime
 * servers use) and appending MAL-only entries. Order is decided afterwards by
 * `rankSearchResults`, so this only has to get the *membership* right.
 */
export function mergeAnimeResults(tmdbResults: Movie[], animeResults: Movie[]): Movie[] {
  if (animeResults.length === 0) return tmdbResults;

  const claimed = new Set<Movie>();
  const kept = tmdbResults.filter((row) => {
    const twin = animeResults.find((a) => isTwin(row, a));
    if (twin) { claimed.add(twin); return false; }
    return true;
  });
  return [...kept, ...animeResults];
}
