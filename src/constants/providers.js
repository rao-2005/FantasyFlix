/**
 * Provider Configuration — matches the Expo app's providers.ts exactly.
 */

export const PROVIDER_CONFIG_URL =
  'https://gist.githubusercontent.com/rao-2005/fd872104b96331cc1ae7d4bdf1951c6b/raw/providers.json';

export const DEFAULT_PROVIDERS = [
  {
    id: 'vaplayer', name: 'VaPlayer', enabled: true, icon: '🎬',
    movieUrl: 'https://vaplayer.ru/embed/movie/{tmdbId}',
    tvUrl: 'https://vaplayer.ru/embed/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://vaplayer.ru/embed/anime/{malId}/{season}/{episode}',
    animeIdType: 'mal',
  },
  {
    id: 'viduki', name: 'Viduki(multi-language)', enabled: true, icon: '🌐',
    movieUrl: 'https://viduki.net/2/movie/{tmdbId}',
    tvUrl: 'https://viduki.net/2/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'filmu', name: 'FilmU(multi-language)', enabled: true, icon: '🎬',
    movieUrl: 'https://embed.filmu.in/movie/{tmdbId}',
    tvUrl: 'https://embed.filmu.in/tv/{tmdbId}/{season}/{episode}',
  },
  {
    id: 'vidlink', name: 'VidLink', enabled: true, icon: '🌍',
    movieUrl: 'https://vidlink.pro/movie/{tmdbId}',
    tvUrl: 'https://vidlink.pro/tv/{tmdbId}/{season}/{episode}',
    animeUrl: 'https://vidlink.pro/anime/{tmdbId}/{season}/{episode}',
    animeIdType: 'tmdb',
  },
  {
    id: 'primesrc', name: 'PrimeSrc', enabled: true, icon: '📡',
    movieUrl: 'https://primesrc.me/embed/movie?tmdb={tmdbId}',
    tvUrl: 'https://primesrc.me/embed/tv?tmdb={tmdbId}&season={season}&episode={episode}',
    animeUrl: 'https://primesrc.me/embed/anime?mal={malId}&season={season}&episode={episode}',
    animeIdType: 'mal',
  }
];

/** Build the final embed URL from a template + context values */
export function buildEmbedUrl(template, ctx) {
  return template
    .replace('{tmdbId}', String(ctx.tmdbId))
    .replace('{imdbId}', ctx.imdbId ?? String(ctx.tmdbId))
    .replace('{malId}', ctx.malId != null ? String(ctx.malId) : String(ctx.tmdbId))
    .replace('{anilistId}', ctx.anilistId != null ? String(ctx.anilistId) : String(ctx.tmdbId))
    .replace('{season}', String(ctx.season ?? 1))
    .replace('{episode}', String(ctx.episode ?? 1));
}

/** Platform provider tiles for "Browse By Platform" */
export const PLATFORMS = [
  {
    slug: 'netflix', label: 'Netflix', accentColor: '#E50914',
    gradientColors: ['#E50914', '#8B0000'], emoji: '🎬',
    logoUrl: 'https://image.tmdb.org/t/p/original/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg',
    logoBgColor: '#000000',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 8 },
  },
  {
    slug: 'jiohotstar', label: 'JioHotstar', accentColor: '#0E6FD8',
    gradientColors: ['#0E6FD8', '#07398A'], emoji: '⭐',
    logoUrl: 'https://image.tmdb.org/t/p/original/kVqjgpcwvDJOhCupjcLzwwtOp52.jpg',
    logoBgColor: '#0D0E12',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 2336, watchRegion: 'IN' },
  },
  {
    slug: 'hulu', label: 'Hulu', accentColor: '#1CE783',
    gradientColors: ['#1CE783', '#0B7B44'], emoji: '📺',
    logoUrl: 'https://image.tmdb.org/t/p/original/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg',
    logoBgColor: '#1CE783',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 15 },
  },
  {
    slug: 'hbo', label: 'HBO', accentColor: '#A259FF',
    gradientColors: ['#A259FF', '#4B006E'], emoji: '🏆',
    logoUrl: 'https://image.tmdb.org/t/p/original/jbe4gVSfRlbPTdESXhEKpornsfu.jpg',
    logoBgColor: '#000000',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 1899 },
  },
  {
    slug: 'marvel', label: 'Marvel', accentColor: '#ED1D24',
    gradientColors: ['#ED1D24', '#7A0000'], emoji: '🦸',
    logoUrl: 'https://image.tmdb.org/t/p/original/hUzeosd33nzE5MCNsZxCGEKTXaQ.png',
    logoBgColor: '#ED1D24',
    fetchConfig: { queryType: 'company', companyIds: [420] },
  },
  {
    slug: 'prime', label: 'Prime Video', accentColor: '#00A8E1',
    gradientColors: ['#00A8E1', '#004A73'], emoji: '📦',
    logoUrl: 'https://image.tmdb.org/t/p/original/pvske1MyAoymrs5bguRfVqYiM9a.jpg',
    logoBgColor: '#00A8E1',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 9 },
  },
  {
    slug: 'disney', label: 'Disney+', accentColor: '#113CCF',
    gradientColors: ['#113CCF', '#07185C'], emoji: '✨',
    logoUrl: 'https://image.tmdb.org/t/p/original/97yvRBw1GzX7fXprcF80er19ot.jpg',
    logoBgColor: '#113CCF',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 337 },
  },
  {
    slug: 'dc', label: 'DC', accentColor: '#0078F0',
    gradientColors: ['#0078F0', '#002FA7'], emoji: '🦇',
    logoUrl: 'https://image.tmdb.org/t/p/original/53WLa6t6HKBpIEUSmsit29kBUOV.png',
    logoBgColor: '#0078F0',
    fetchConfig: { queryType: 'company', companyIds: [9993] },
  },
];

export function getPlatform(slug) {
  return PLATFORMS.find(p => p.slug === slug);
}
