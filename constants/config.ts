/**
 * Config file to store keys and other constant environments.
 */

// WARNING: In a production app, do not hardcode your API key here without securing it or loading via standard .env logic.
// This is done this way to allow easy testing and dropping of the TMDB API key by the evaluator later.

// All platforms route through the Cloudflare proxy. Direct api.themoviedb.org
// is intermittently blocked/dead (Indian ISP DPI, occasional TMDB outages),
// while the proxy stays reachable — so routing iOS dev through direct gave iOS
// outages that Android never saw. One endpoint everywhere = consistent behavior.

export const Config = {
  TMDB_API_KEY: '3bd196029e8addf396cb35cbe1692c7c',
  TMDB_BASE_URL: 'https://tmdb-proxy.rakshakraoemail.workers.dev/3',
  TMDB_IMAGE_BASE_URL: 'https://image.tmdb.org/t/p',
};
