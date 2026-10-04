import axios from 'axios';

/**
 * FilmU Multi-Language Stream Extractor
 * Fetches streams from FilmU (https://embed.filmu.in/#api)
 */

const FILMU_ORIGIN = 'https://embed.filmu.in';
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export interface FilmuStreamLanguage {
  language: string;
  url: string;
  headers?: Record<string, string>;
  type?: string;
}

export interface FilmuExtractionResult {
  success: boolean;
  providerId: 'filmu';
  error?: string;
  title?: string;
  streamUrls?: string[];
  languages?: FilmuStreamLanguage[];
  selectedLanguage?: string;
}

export async function extractFilmuStreamDirect(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<FilmuExtractionResult> {
  const { tmdbId, imdbId, type, season = 1, episode = 1 } = params;

  try {
    const languages: FilmuStreamLanguage[] = [];
    const streamUrls: string[] = [];

    // 1. Primary Singularity API
    try {
      const endpoint =
        type === 'tv'
          ? `${FILMU_ORIGIN}/api/singularity-tv?tmdb=${encodeURIComponent(tmdbId)}&s=${encodeURIComponent(season)}&e=${encodeURIComponent(episode)}`
          : `${FILMU_ORIGIN}/api/singularity-movie?id=${encodeURIComponent(tmdbId)}`;

      const res = await axios.get(endpoint, {
        headers: {
          Accept: 'application/json',
          Referer: `${FILMU_ORIGIN}/`,
          Origin: FILMU_ORIGIN,
          'User-Agent': CHROME_UA,
        },
        timeout: 7000,
      });

      if (res.status === 200 && res.data) {
        const sources = res.data?.sources || [];
        for (const s of sources) {
          if (s.url) {
            streamUrls.push(s.url);

            let foundAudioTracks: string[] = [];
            try {
              const manifestRes = await axios.get(s.url, {
                headers: {
                  Referer: `${FILMU_ORIGIN}/`,
                  Origin: FILMU_ORIGIN,
                  'User-Agent': CHROME_UA,
                },
                timeout: 5000,
              });
              if (manifestRes.status === 200 && typeof manifestRes.data === 'string') {
                const manifestText = manifestRes.data;
                const audioRegex = /#EXT-X-MEDIA:TYPE=AUDIO,[^\r\n]*NAME="([^"]+)"[^\r\n]*/gi;
                let m: RegExpExecArray | null;
                while ((m = audioRegex.exec(manifestText)) !== null) {
                  if (m[1] && !foundAudioTracks.includes(m[1])) {
                    foundAudioTracks.push(m[1]);
                  }
                }
              }
            } catch (manErr: any) {
              console.warn('[FilmU] Manifest track parsing error:', manErr.message);
            }

            if (foundAudioTracks.length > 0) {
              for (const track of foundAudioTracks) {
                languages.push({
                  language: track,
                  url: s.url,
                  headers: { Referer: `${FILMU_ORIGIN}/` },
                  type: s.type || 'm3u8',
                });
              }
            } else {
              languages.push({
                language: 'English',
                url: s.url,
                headers: { Referer: `${FILMU_ORIGIN}/` },
                type: s.type || 'm3u8',
              });
            }
          }
        }
      }
    } catch (e: any) {
      console.warn('[FilmU] Primary stream fetch error:', e.message);
    }

    // 2. Fetch Multi-Language / Hindi Streams via FilmU internal proxy
    try {
      const vidRockPath = `/scrape/VidRock/${type}/${tmdbId}?tmdbId=${tmdbId}${
        type === 'tv' ? `&season=${season}&episode=${episode}` : ''
      }`;
      const proxyUrl = `${FILMU_ORIGIN}/api/proxy?path=${encodeURIComponent(vidRockPath)}`;

      const proxyRes = await axios.get(proxyUrl, {
        headers: {
          Accept: 'application/json',
          Referer: `${FILMU_ORIGIN}/`,
          Origin: FILMU_ORIGIN,
          'User-Agent': CHROME_UA,
        },
        timeout: 6000,
      });

      if (proxyRes.status === 200 && proxyRes.data) {
        const proxyData = proxyRes.data;
        const pSources = proxyData?.sources || [];
        let mirrorIdx = 2;
        for (const s of pSources) {
          if (s.url && !streamUrls.includes(s.url)) {
            streamUrls.push(s.url);
            const rawLabel = `${s.name || ''} ${s.lang || ''} ${s.title || ''}`.trim();
            const lower = rawLabel.toLowerCase();
            let langName = '';
            if (lower.includes('hindi') || lower.includes('hin') || lower === 'hi') langName = 'Hindi';
            else if (lower.includes('tamil') || lower.includes('tam') || lower === 'ta') langName = 'Tamil';
            else if (lower.includes('telugu') || lower.includes('tel') || lower === 'te') langName = 'Telugu';
            else if (lower.includes('kannada') || lower.includes('kan') || lower === 'kn') langName = 'Kannada';
            else if (lower.includes('malayalam') || lower.includes('mal') || lower === 'ml') langName = 'Malayalam';
            else if (lower.includes('bengali') || lower.includes('ben') || lower === 'bn') langName = 'Bengali';
            else if (lower.includes('spanish') || lower.includes('latino') || lower === 'es') langName = 'Spanish';
            else if (lower.includes('portuguese') || lower.includes('brasil') || lower === 'pt') langName = 'Portuguese';
            else if (lower.includes('french') || lower === 'fr') langName = 'French';
            else if (lower.includes('german') || lower === 'de') langName = 'German';
            else if (lower.includes('italian') || lower === 'it') langName = 'Italian';
            else if (lower.includes('japanese') || lower === 'ja') langName = 'Japanese';
            else if (lower.includes('korean') || lower === 'ko') langName = 'Korean';
            else if (lower.includes('russian') || lower === 'ru') langName = 'Russian';
            else {
              langName = `English (Mirror ${mirrorIdx++})`;
            }

            languages.push({
              language: langName,
              url: s.url,
              headers: { Referer: `${FILMU_ORIGIN}/` },
              type: s.type || 'm3u8',
            });
          }
        }
      }
    } catch (e: any) {
      console.warn('[FilmU] Proxy stream fetch error:', e.message);
    }

    if (streamUrls.length === 0) {
      return {
        success: false,
        providerId: 'filmu',
        error: 'No direct streams found for FilmU',
      };
    }

    const uniqueLanguages: FilmuStreamLanguage[] = [];
    const seenLangs = new Set<string>();
    for (const item of languages) {
      if (!seenLangs.has(item.language)) {
        seenLangs.add(item.language);
        uniqueLanguages.push(item);
      }
    }

    const defaultLang =
      uniqueLanguages.find((l) => l.language.toLowerCase().includes('english'))?.language ||
      uniqueLanguages[0]?.language ||
      'English';

    return {
      success: true,
      providerId: 'filmu',
      title: type === 'tv' ? `Episode ${episode}` : undefined,
      streamUrls,
      languages: uniqueLanguages,
      selectedLanguage: defaultLang,
    };
  } catch (err: any) {
    console.warn('[FilmUExtractor] Direct extraction error:', err.message);
    return {
      success: false,
      providerId: 'filmu',
      error: err.message || 'Failed to extract stream from FilmU',
    };
  }
}
