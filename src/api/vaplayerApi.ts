import { fetchProviderStream, fetchSubtitleContent } from './streamApi';

export interface VaPlayerStreamData {
  success: boolean;
  error?: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
  fileName?: string;
}

export async function fetchVaPlayerStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<VaPlayerStreamData> {
  const embedUrl =
    params.type === 'tv'
      ? `https://vaplayer.ru/embed/tv/${params.tmdbId}/${params.season || 1}/${params.episode || 1}`
      : `https://vaplayer.ru/embed/movie/${params.tmdbId}`;

  return fetchProviderStream({
    providerId: 'vaplayer',
    tmdbId: params.tmdbId,
    type: params.type,
    season: params.season,
    episode: params.episode,
    embedUrl,
  });
}

export { fetchSubtitleContent };

