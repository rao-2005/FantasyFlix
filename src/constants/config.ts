/**
 * Config file to store keys and other constant environments.
 */

// WARNING: In a production app, do not hardcode your API key here without securing it or loading via standard .env logic.
// This is done this way to allow easy testing and dropping of the TMDB API key by the evaluator later.



// Desktop always uses the Cloudflare proxy — direct api.themoviedb.org is
// blocked by Indian ISP Deep Packet Inspection on home networks (dev included),
// while the proxy works everywhere. Images (image.tmdb.org) are not blocked.

export const Config = {
  TMDB_API_KEY: '3bd196029e8addf396cb35cbe1692c7c',
  TMDB_BASE_URL: 'https://tmdb-proxy.rakshakraoemail.workers.dev/3',
  TMDB_IMAGE_BASE_URL: 'https://image.tmdb.org/t/p',
};
