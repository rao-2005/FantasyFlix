/**
 * Config file to store keys and other constant environments.
 */

// WARNING: In a production app, do not hardcode your API key here without securing it or loading via standard .env logic.
// This is done this way to allow easy testing and dropping of the TMDB API key by the evaluator later.

import { Platform } from 'react-native';

// Android (dev + prod) always uses the Cloudflare proxy to bypass Indian ISP Deep Packet Inspection.
// iOS uses the direct TMDB API in dev (simulators/WiFi are unaffected by DPI) and the proxy in prod.
const isAndroid = Platform.OS === 'android';

export const Config = {
  TMDB_API_KEY: '3bd196029e8addf396cb35cbe1692c7c',
  TMDB_BASE_URL: (isAndroid || !__DEV__)
    ? 'https://tmdb-proxy.rakshakraoemail.workers.dev/3'
    : 'https://api.themoviedb.org/3',
  TMDB_IMAGE_BASE_URL: 'https://image.tmdb.org/t/p',
};
