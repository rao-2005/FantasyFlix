/**
 * What kind of thing is being watched.
 *
 * The app used to carry `'movie' | 'tv'` and derive it with
 * `type === 'tv' ? 'tv' : 'movie'`, which silently turns every unrecognised
 * value into a movie. Anime is a third kind, so that shape no longer works:
 * an anime would have been played as a movie, with the wrong layout and the
 * wrong servers, and with no error to show for it.
 *
 * Two distinctions matter and only one of them used to be expressible:
 *
 *  - "does this have episodes?"  → `hasEpisodes()`  (tv AND anime)
 *  - "is this a TMDB TV show?"   → `kind === 'tv'`  (tv only)
 *
 * Most existing `mediaType === 'tv'` checks mean the first: history keys,
 * resume, next-episode, the S1E3 label. Those must accept anime too.
 * A few mean the second: TMDB season fetches, TMDB cast, the segments API.
 * Those must keep rejecting anime, because an anime carries a MAL id and
 * handing that to TMDB returns somebody else's show.
 *
 * Conflating the two is how this breaks quietly, so each call site is
 * classified rather than swept.
 */

export type MediaKind = 'movie' | 'tv' | 'anime';

/** Every kind, for building tabs and filters without hardcoding the list. */
export const MEDIA_KINDS: readonly MediaKind[] = ['movie', 'tv', 'anime'] as const;

function isMediaKind(value: unknown): value is MediaKind {
  return value === 'movie' || value === 'tv' || value === 'anime';
}

/**
 * Read a kind off a route param, a stored record or an API payload.
 *
 * Unknown values still fall back to `'movie'` — a URL the user typed by hand
 * should not blank the screen — but in development the fallback complains,
 * so a kind we forgot to thread through shows up while it is being written
 * rather than as a mysteriously movie-shaped anime later.
 */
export function normalizeMediaKind(raw?: string | null): MediaKind {
  if (isMediaKind(raw)) return raw;
  if (import.meta.env?.DEV && raw != null && raw !== '') {
    console.warn(
      `[media] unrecognised media kind ${JSON.stringify(raw)} — treating it as a movie. ` +
      `If this is a new kind, add it to MediaKind in src/types/media.ts.`
    );
  }
  return 'movie';
}

/**
 * True when the thing is watched one episode at a time.
 *
 * Use this for anything episode-shaped: progress keys, resume, "next episode",
 * the episode label, batch downloads. Anime counts.
 */
export function hasEpisodes(kind: MediaKind): boolean {
  return kind === 'tv' || kind === 'anime';
}

/**
 * True when the thing's numbering is season-relative (S2E3) rather than one
 * flat run of episodes.
 *
 * Anime is deliberately NOT season-shaped here. One MAL entry is one season
 * and sequels get their own MAL id, so an anime has a single flat episode
 * list and no season picker.
 */
export function hasSeasons(kind: MediaKind): boolean {
  return kind === 'tv';
}

/**
 * True when ids and metadata for this kind come from TMDB.
 *
 * Guard every TMDB call with this. Anime is identified by a MyAnimeList id,
 * and a MAL id handed to TMDB resolves to an unrelated title rather than
 * failing, so a missing guard here returns confidently wrong data.
 */
export function usesTmdb(kind: MediaKind): boolean {
  return kind === 'movie' || kind === 'tv';
}

/** True when ids for this kind come from MyAnimeList. */
export function usesMal(kind: MediaKind): boolean {
  return kind === 'anime';
}

/** The `/media/:type/:id` and `/play/:type/:id` segment for a kind. */
export function routeSegment(kind: MediaKind): string {
  return kind;
}

/** Human-readable, for tabs and empty states. */
export function kindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'movie': return 'Movie';
    case 'tv':    return 'Series';
    case 'anime': return 'Anime';
  }
}

/**
 * How an episode is written for this kind.
 *
 * Series are season-relative (`S2E3`); anime is one flat run (`Ep 14`), which
 * is how MAL numbers it and how every anime server addresses it.
 */
export function episodeLabelFor(
  kind: MediaKind,
  season?: number | null,
  episode?: number | null,
): string {
  if (!hasEpisodes(kind) || episode == null) return '';
  if (hasSeasons(kind)) return `S${season ?? 1}E${episode}`;
  return `Ep ${episode}`;
}

// ─── Storing anime beside TMDB-keyed records ─────────────────────────────────

/**
 * The id an anime is stored under in history, favourites and downloads.
 *
 * Anime is identified by a MyAnimeList id, which is a small integer drawn from
 * the same range as TMDB's. The stores key records by a bare id string and
 * `historyMatches` compares ids *before* it compares kinds, so an anime stored
 * as "21" (One Piece on MAL) would match a movie stored as "21" on TMDB and
 * the two would share a progress record.
 *
 * Prefixing removes the overlap entirely, and cannot collide with a TMDB
 * number or an IMDb "tt..." id either.
 *
 * The prefix is a storage detail: routes still carry the bare MAL id, so
 * `/media/anime/52991` stays readable.
 */
export function animeStoreId(malId: number | string): string {
  return `mal:${malId}`;
}

/** The MAL id back out of a stored id, or null if it is not an anime record. */
export function parseAnimeStoreId(id: string | number | null | undefined): number | null {
  if (typeof id !== 'string' || !id.startsWith('mal:')) return null;
  const n = Number(id.slice(4));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** True when a stored id belongs to an anime record. */
export function isAnimeStoreId(id: string | number | null | undefined): boolean {
  return parseAnimeStoreId(id) !== null;
}

// ─── Routes ──────────────────────────────────────────────────────────────────

/**
 * The detail-page path for a stored record.
 *
 * Stores keep an anime's id namespaced (`mal:52991`) but routes carry the bare
 * MAL id, so this unwraps it. Getting this wrong is not a cosmetic bug: a
 * record routed as `/media/movie/mal:52991` reaches MediaDetails, which does
 * `Number(id)`, gets NaN, and sits on its loading skeleton forever.
 *
 * The kind is also taken from the record rather than derived with a
 * `=== 'tv' ? 'tv' : 'movie'` ternary, which silently turns anime into a movie.
 */
export function detailRoute(kind: MediaKind, storedId: string | number): string {
  const malId = parseAnimeStoreId(storedId);
  if (malId !== null) return `/media/anime/${malId}`;
  if (kind === 'anime') return `/media/anime/${storedId}`;
  return `/media/${kind}/${storedId}`;
}

/**
 * The player path for a stored record.
 *
 * Anime is addressed by a flat episode number (`?ep=`), not season and
 * episode, because one MAL entry is one season.
 */
export function playRoute(
  kind: MediaKind,
  storedId: string | number,
  opts: { season?: number; episode?: number; progress?: number } = {},
): string {
  const malId = parseAnimeStoreId(storedId);
  const params = new URLSearchParams();

  if (kind === 'anime' || malId !== null) {
    if (opts.episode) params.set('ep', String(opts.episode));
    if (opts.progress && opts.progress > 0) params.set('progress', String(opts.progress));
    const qs = params.toString();
    return `/play/anime/${malId ?? storedId}${qs ? `?${qs}` : ''}`;
  }

  if (hasSeasons(kind) && opts.season && opts.episode) {
    params.set('season', String(opts.season));
    params.set('episode', String(opts.episode));
  }
  if (opts.progress && opts.progress > 0) params.set('progress', String(opts.progress));
  const qs = params.toString();
  return `/play/${kind}/${storedId}${qs ? `?${qs}` : ''}`;
}
