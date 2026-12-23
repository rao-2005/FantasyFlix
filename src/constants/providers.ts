/**
 * Provider Configuration
 *
 * Providers are loaded from a remote URL at runtime so they can be updated
 * without shipping a new app version. If the remote fetch fails, the app
 * falls back to DEFAULT_PROVIDERS defined here.
 *
 * To add/remove a provider without an app update:
 *  1. Host a JSON file matching the ProviderRemoteConfig schema on any
 *     static URL (e.g. a GitHub Gist raw link).
 *  2. Set PROVIDER_CONFIG_URL below to that URL.
 *  3. Edit the hosted JSON — the app will pick it up within 1 hour
 *     (or immediately on next cold start after the cache expires).
 *
 * URL Templates support these placeholders:
 *   {tmdbId}    - TMDB numeric ID
 *   {imdbId}    - IMDB ID (tt-prefixed, if available)
 *   {malId}     - MyAnimeList numeric ID (anime only; falls back to tmdbId)
 *   {anilistId} - AniList numeric ID     (anime only; falls back to tmdbId)
 *   {season}    - Season number (TV only)
 *   {episode}   - Episode number (TV only)
 */

export interface ProviderConfig {
  id: string;
  name: string;
  /** Show / hide in the provider selector */
  enabled: boolean;
  /** URL template for movies */
  movieUrl: string;
  /** URL template for TV episodes */
  tvUrl: string;
  /**
   * URL template for Anime episodes.
   * Supports {malId} and {anilistId} in addition to the standard placeholders.
   */
  animeUrl?: string;
  /**
   * Which anime ID system the animeUrl template uses.
   *  'mal'     → fetches MyAnimeList ID  → resolves {malId}
   *  'anilist' → fetches AniList ID      → resolves {anilistId}
   *  'tmdb'    → uses TMDB ID as-is      → resolves {tmdbId}  (default)
   *
   * The VideoPlayer reads ALL enabled providers' animeIdType values and
   * fetches whichever ID types are needed in parallel so switching providers
   * mid-session is instant.
   */
  animeIdType?: 'mal' | 'anilist' | 'tmdb';
  /** Optional emoji shown in the selector pill */
  icon?: string;
}

export interface ProviderRemoteConfig {
  version: number;
  lastUpdated: string;
  providers: ProviderConfig[];
}

/**
 * 🌐 Remote config URL
 * Replace with your hosted providers.json (e.g. GitHub Gist raw URL).
 * Example: 'https://raw.githubusercontent.com/YOU/REPO/main/providers.json'
 */
export const PROVIDER_CONFIG_URL =
  'https://gist.githubusercontent.com/rao-2005/fd872104b96331cc1ae7d4bdf1951c6b/raw/providers.json';

/** Local fallback — used when the remote fetch fails or hasn't run yet. */
export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'vidfast',
    name: 'VidFast',
    enabled: true,
    movieUrl: 'https://vidfast.pro/movie/{tmdbId}?autoplay=true',
    tvUrl: 'https://vidfast.pro/tv/{tmdbId}/{season}/{episode}?autoplay=true',
  },
  {
    id: 'viduki',
    name: 'Viduki(multi-language)',
    enabled: true,
    movieUrl: 'https://viduki.net/2/movie/{tmdbId}',
    tvUrl: 'https://viduki.net/2/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'filmu',
    name: 'FilmU(multi-language)',
    enabled: true,
    movieUrl: 'https://vidly.pro/movie/{tmdbId}',
    tvUrl: 'https://vidly.pro/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidora',
    name: 'Vidora(multi-language)',
    enabled: true,
    movieUrl: 'https://vidora.ac/movie/{tmdbId}?autoplay=true',
    tvUrl: 'https://vidora.ac/tv/{tmdbId}/{season}/{episode}?autoplay=true',
  },
  {
    id: 'cinesrc',
    name: 'CineSrc',
    enabled: true,
    movieUrl: 'https://cinesrc.st/embed/movie/{tmdbId}',
    tvUrl: 'https://cinesrc.st/embed/tv/{tmdbId}?s={season}&e={episode}',
  },
  {
    id: 'vidrock',
    name: 'VidRock',
    enabled: true,
    movieUrl: 'https://vidrock.net/movie/{tmdbId}',
    tvUrl: 'https://vidrock.net/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidlink',
    name: 'VidLink',
    enabled: true,
    movieUrl: 'https://vidlink.pro/movie/{tmdbId}',
    tvUrl: 'https://vidlink.pro/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidstuck',
    name: 'VidStuck',
    enabled: true,
    movieUrl: 'https://vidstuck.cc/embed/movie/{tmdbId}',
    tvUrl: 'https://vidstuck.cc/embed/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidy',
    name: 'Vidy(multi-language)',
    enabled: true,
    movieUrl: 'https://www.vidy.st/movie/{tmdbId}?autoplay=true',
    tvUrl: 'https://www.vidy.st/tv/{tmdbId}/{season}/{episode}?autoplay=true',
  },
  {
    id: 'vidrift',
    name: 'VidRift(multi-language)',
    enabled: true,
    movieUrl: 'https://embed.vidrift.net/embed/movie/{tmdbId}',
    tvUrl: 'https://embed.vidrift.net/embed/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidnest',
    name: 'VidNest',
    enabled: true,
    movieUrl: 'https://vidnest.fun/movie/{tmdbId}',
    tvUrl: 'https://vidnest.fun/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'atlantic',
    name: 'Atlantic',
    enabled: true,
    movieUrl: 'https://atlantic.st/embed/movie/{tmdbId}',
    tvUrl: 'https://atlantic.st/embed/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidzee',
    name: 'VidZee(multi-language)',
    enabled: true,
    movieUrl: 'https://player.vidzee.wtf/embed/movie/{tmdbId}',
    tvUrl: 'https://player.vidzee.wtf/embed/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'cineflix',
    name: 'CineFlix',
    enabled: true,
    movieUrl: 'https://cineflix.click/embed/movie/{tmdbId}?autoplay=1&muted=1',
    tvUrl: 'https://cineflix.click/embed/tv/{tmdbId}/{season}/{episode}?autoplay=1&muted=1',
  },
];

/** Build the final embed URL from a template + context values */
export function buildEmbedUrl(
  template: string,
  ctx: {
    tmdbId?: number | string;
    imdbId?: string;
    malId?: number | null;
    anilistId?: number | null;
    season?: number;
    episode?: number;
  }
): string {
  if (!template) return '';
  const effectiveId =
    ctx.tmdbId && !isNaN(Number(ctx.tmdbId)) && Number(ctx.tmdbId) > 0
      ? String(ctx.tmdbId)
      : ctx.imdbId || String(ctx.tmdbId || '');

  let url = template
    .replace('{tmdbId}',    effectiveId)
    .replace('{imdbId}',    ctx.imdbId ?? effectiveId)
    .replace('{malId}',     ctx.malId     != null ? String(ctx.malId)     : effectiveId)
    .replace('{anilistId}', ctx.anilistId != null ? String(ctx.anilistId) : effectiveId)
    .replace('{season}',    String(ctx.season  ?? 1))
    .replace('{episode}',   String(ctx.episode ?? 1));

  // Handle known domain migrations
  // (FilmU moved to vidly.pro; the server config in Firestore still has the old address.)
  url = url.replace('https://embed.filmu.in/', 'https://vidly.pro/');

  return url;
}


// ─── What the app shows, and in what order ──────────────────────────────────
// The provider list in Firestore is shared with the other apps, so how THIS app presents it is
// decided here, not by editing the database. Anything in the remote list that is hidden below is
// dropped on load, and pinned servers are moved to the front.

/** Servers the desktop app no longer offers. */
export const HIDDEN_PROVIDER_IDS = [
  'vaplayer',
  // Removed on 2026-12-23: no stream on any title tested. Listed here because the server config in
  // Firestore still names them, and an old pick saved on this computer may too.
  'toustream', 'vidplus', 'videasy', 'vidrush', 'vidsync',
];

/** Servers shown first, in this order. */
export const PINNED_FIRST_PROVIDER_IDS = ['vidfast'];

/** The server used when nothing else has been chosen (first run, or a saved server that is gone). */
export const DEFAULT_PROVIDER_ID = PINNED_FIRST_PROVIDER_IDS[0];

/** Apply the hide / pin rules to a provider list, keeping everyone else's relative order. */
export function arrangeProviders<T extends { id: string }>(list: T[]): T[] {
  const visible = list.filter(p => !HIDDEN_PROVIDER_IDS.includes(p.id));
  const pinned = PINNED_FIRST_PROVIDER_IDS
    .map(id => visible.find(p => p.id === id))
    .filter((p): p is T => !!p);
  const rest = visible.filter(p => !PINNED_FIRST_PROVIDER_IDS.includes(p.id));
  return [...pinned, ...rest];
}

/**
 * A server id remembered from the past (watch history, a shared link) made safe to use now:
 * a hidden server such as VaPlayer, or no id at all, becomes the default server.
 */
export function normalizeServer(id?: string | null): string {
  return !id || HIDDEN_PROVIDER_IDS.includes(id) ? DEFAULT_PROVIDER_ID : id;
}
