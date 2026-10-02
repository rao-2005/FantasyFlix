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
    id: 'vaplayer',
    name: 'VaPlayer',
    enabled: true,
    icon: '🎬',
    movieUrl: 'https://vaplayer.ru/embed/movie/{tmdbId}',
    tvUrl: 'https://vaplayer.ru/embed/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://vaplayer.ru/embed/anime/{malId}/{season}/{episode}',
    animeIdType: 'mal',
  },
  {
    id: 'vidrock',
    name: 'VidRock',
    enabled: true,
    icon: '⚡',
    movieUrl: 'https://vidrock.net/movie/{tmdbId}',
    tvUrl: 'https://vidrock.net/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'cinesrc',
    name: 'CineSrc',
    enabled: true,
    icon: '🍿',
    movieUrl: 'https://cinesrc.st/embed/movie/{tmdbId}',
    tvUrl: 'https://cinesrc.st/embed/tv/{tmdbId}?s={season}&e={episode}',
  },
  {
    id: 'toustream',
    name: 'TouStream',
    enabled: true,
    icon: '🔥',
    movieUrl: 'https://toustream.xyz/tou/movies/{tmdbId}',
    tvUrl: 'https://toustream.xyz/tou/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidrush',
    name: 'VidRush',
    enabled: true,
    icon: '🚀',
    movieUrl: 'https://vidsync.xyz/embed/movie/{tmdbId}?autoPlay=true',
    tvUrl: 'https://vidsync.xyz/embed/tv/{tmdbId}/{season}/{episode}?autoPlay=true&autoNext=true',
  },
  {
    id: 'vidlink',
    name: 'VidLink',
    enabled: true,
    icon: '🌍',
    movieUrl: 'https://vidlink.pro/movie/{tmdbId}',
    tvUrl: 'https://vidlink.pro/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://vidlink.pro/anime/{tmdbId}/{season}/{episode}',
    animeIdType: 'tmdb',
  },
  {
    id: 'vidsync',
    name: 'VidSync',
    enabled: true,
    icon: '📡',
    movieUrl: 'https://vidsync.xyz/embed/movie/{tmdbId}?autoPlay=true',
    tvUrl: 'https://vidsync.xyz/embed/tv/{tmdbId}/{season}/{episode}?autoPlay=true&autoNext=true',
  },
  {
    id: 'vidnest',
    name: 'VidNest',
    enabled: true,
    icon: '🌐',
    movieUrl: 'https://vidnest.fun/movie/{tmdbId}',
    tvUrl: 'https://vidnest.fun/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://vidnest.fun/anime/{malId}/{season}/{episode}',
    animeIdType: 'mal',
  },
  {
    id: 'vidplus',
    name: 'VidPlus',
    enabled: true,
    icon: '✨',
    movieUrl: 'https://player.vidplus.to/embed/movie/{tmdbId}',
    tvUrl: 'https://player.vidplus.to/embed/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://player.vidplus.to/embed/anime/{anilistId}/{season}/{episode}',
    animeIdType: 'anilist',
  },
  {
    id: 'primesrc',
    name: 'PrimeSrc',
    enabled: true,
    icon: '💎',
    movieUrl: 'https://primesrc.me/embed/movie?tmdb={tmdbId}',
    tvUrl: 'https://primesrc.me/embed/tv?tmdb={tmdbId}&season={season}&episode={episode}',
    animeUrl: 'https://primesrc.me/embed/anime?mal={malId}&season={season}&episode={episode}',
    animeIdType: 'mal',
  },
];

/** Build the final embed URL from a template + context values */
export function buildEmbedUrl(
  template: string,
  ctx: {
    tmdbId: number;
    imdbId?: string;
    malId?: number | null;
    anilistId?: number | null;
    season?: number;
    episode?: number;
  }
): string {
  let url = template
    .replace('{tmdbId}',    String(ctx.tmdbId))
    .replace('{imdbId}',    ctx.imdbId ?? String(ctx.tmdbId))
    .replace('{malId}',     ctx.malId     != null ? String(ctx.malId)     : String(ctx.tmdbId))
    .replace('{anilistId}', ctx.anilistId != null ? String(ctx.anilistId) : String(ctx.tmdbId))
    .replace('{season}',    String(ctx.season  ?? 1))
    .replace('{episode}',   String(ctx.episode ?? 1));

  // Handle known domain migrations
  if (url.includes('player.videasy.net')) {
    url = url.replace('player.videasy.net', 'player.videasy.to');
  }

  return url;
}
