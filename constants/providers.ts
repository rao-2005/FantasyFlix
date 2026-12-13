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
  // VaPlayer was replaced by VidFast (as on desktop). The provider store only keeps servers listed
  // here, so a remote config that still carries VaPlayer cannot bring it back.
  {
    id: 'vidfast',
    name: 'VidFast',
    enabled: true,
    movieUrl: 'https://vidfast.vc/movie/{tmdbId}?autoplay=true',
    tvUrl: 'https://vidfast.vc/tv/{tmdbId}/{season}/{episode}?autoplay=true',
  },
  {
    id: 'viduki',
    name: 'Viduki(multi-language)',
    enabled: true,
    movieUrl: 'https://www.viduki.net/2/movie/{tmdbId}',
    tvUrl: 'https://www.viduki.net/2/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'filmu',
    name: 'FilmU(multi-language)',
    enabled: true,
    movieUrl: 'https://embed.filmu.in/movie/{tmdbId}',
    tvUrl: 'https://embed.filmu.in/tv/{tmdbId}/{season}/{episode}',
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
    id: 'vidplus',
    name: 'VidPlus',
    enabled: true,
    movieUrl: 'https://player.vidplus.to/embed/movie/{tmdbId}',
    tvUrl: 'https://player.vidplus.to/embed/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidrock',
    name: 'VidRock',
    enabled: true,
    movieUrl: 'https://vidrock.net/movie/{tmdbId}',
    tvUrl: 'https://vidrock.net/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'toustream',
    name: 'TouStream',
    enabled: true,
    movieUrl: 'https://toustream.xyz/tou/movies/{tmdbId}',
    tvUrl: 'https://toustream.xyz/tou/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'videasy',
    name: 'VidEasy',
    enabled: true,
    movieUrl: 'https://player.videasy.net/movie/{tmdbId}',
    tvUrl: 'https://player.videasy.net/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidlink',
    name: 'VidLink',
    enabled: true,
    movieUrl: 'https://vidlink.pro/movie/{tmdbId}',
    tvUrl: 'https://vidlink.pro/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidrush',
    name: 'VidRush',
    enabled: true,
    movieUrl: 'https://vidsync.xyz/embed/movie/{tmdbId}?autoPlay=true',
    tvUrl: 'https://vidsync.xyz/embed/tv/{tmdbId}/{season}/{episode}?autoPlay=true&autoNext=true',
  },
];

/** Build the final embed URL from a template + context values */
export function buildEmbedUrl(
  template: string,
  ctx: {
    tmdbId: number | string;
    imdbId?: string;
    malId?: number | null;
    anilistId?: number | null;
    season?: number;
    episode?: number;
  }
): string {
  // A title TMDB does not carry arrives with no usable TMDB id (0, or the "tt…" id itself in the
  // tmdbId slot). Servers are addressed by TMDB id, so the IMDb id is the only thing left to ask
  // with: some of them do answer it. Without this the request went out as `/movie/0`.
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
  if (url.includes('player.videasy.net')) {
    url = url.replace('player.videasy.net', 'player.videasy.to');
  }

  return url;
}
