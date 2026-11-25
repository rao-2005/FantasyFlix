/**
 * FilmU Multi-Language Stream Extractor for Flix_Win Electron process
 *
 * Implements stream extraction from FilmU (https://embed.filmu.in/#api)
 * Supports multi-language streams (English, Hindi, and other server tracks).
 */
import { net } from 'electron';
import log from './logger';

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
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
}

export async function extractFilmuStreamElectron(params: {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<FilmuExtractionResult> {
  const { tmdbId, imdbId, type, season = 1, episode = 1 } = params;

  try {
    log.info(`[FilmUExtractor] Starting direct extraction for ${type} tmdbId=${tmdbId} imdbId=${imdbId || 'none'}`);

    const languages: FilmuStreamLanguage[] = [];
    const streamUrls: string[] = [];
    const subtitles: Array<{ label?: string; lang?: string; file?: string; url?: string }> = [];

    // 1. Primary Singularity API (English / Default stream)
    try {
      const singularityEndpoint =
        type === 'tv'
          ? `${FILMU_ORIGIN}/api/singularity-tv?tmdb=${encodeURIComponent(tmdbId)}&s=${encodeURIComponent(season)}&e=${encodeURIComponent(episode)}`
          : `${FILMU_ORIGIN}/api/singularity-movie?id=${encodeURIComponent(tmdbId)}`;

      log.info(`[FilmUExtractor] Fetching primary stream from: ${singularityEndpoint}`);
      const res = await net.fetch(singularityEndpoint, {
        headers: {
          Accept: 'application/json',
          Referer: `${FILMU_ORIGIN}/`,
          Origin: FILMU_ORIGIN,
          'User-Agent': CHROME_UA,
        },
      });

      if (res.ok) {
        const data = (await res.json()) as any;
        const sources = data?.sources || [];
        for (const s of sources) {
          if (s.url) {
            streamUrls.push(s.url);

            let foundAudioTracks: string[] = [];
            try {
              const manifestRes = await net.fetch(s.url, {
                headers: {
                  Referer: `${FILMU_ORIGIN}/`,
                  Origin: FILMU_ORIGIN,
                  'User-Agent': CHROME_UA,
                },
              });
              if (manifestRes.ok) {
                const manifestText = await manifestRes.text();
                const audioRegex = /#EXT-X-MEDIA:TYPE=AUDIO,[^\r\n]*NAME="([^"]+)"[^\r\n]*/gi;
                let m: RegExpExecArray | null;
                while ((m = audioRegex.exec(manifestText)) !== null) {
                  if (m[1] && !foundAudioTracks.includes(m[1])) {
                    foundAudioTracks.push(m[1]);
                  }
                }

                // Also parse embedded subtitles from manifest
                const subRegex = /#EXT-X-MEDIA:TYPE=SUBTITLES,[^\r\n]*NAME="([^"]+)"[^\r\n]*URI="([^"]+)"/gi;
                let sm: RegExpExecArray | null;
                while ((sm = subRegex.exec(manifestText)) !== null) {
                  const subName = sm[1];
                  const subUri = sm[2];
                  const resolvedSubUrl = new URL(subUri, s.url).href;
                  subtitles.push({
                    label: subName,
                    lang: subName.slice(0, 2).toLowerCase(),
                    url: resolvedSubUrl.replace(/\.m3u8$/, '/00000.vtt'),
                  });
                }
              }
            } catch (manErr: any) {
              log.warn('[FilmUExtractor] Manifest track parsing error:', manErr.message);
            }

            if (foundAudioTracks.length > 0) {
              log.info(`[FilmUExtractor] Found ${foundAudioTracks.length} embedded audio tracks in manifest: ${foundAudioTracks.join(', ')}`);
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
      log.warn('[FilmUExtractor] Singularity stream fetch error:', e.message);
    }

    // 2. Fetch Multi-Language / Hindi Streams via FilmU internal proxy
    try {
      // Query VidRock / MeowTV via FilmU proxy
      const vidRockPath = `/scrape/VidRock/${type}/${tmdbId}?tmdbId=${tmdbId}${
        type === 'tv' ? `&season=${season}&episode=${episode}` : ''
      }`;
      const proxyUrl = `${FILMU_ORIGIN}/api/proxy?path=${encodeURIComponent(vidRockPath)}`;

      log.info(`[FilmUExtractor] Fetching secondary multi-mirror stream from: ${proxyUrl}`);
      const proxyRes = await net.fetch(proxyUrl, {
        headers: {
          Accept: 'application/json',
          Referer: `${FILMU_ORIGIN}/`,
          Origin: FILMU_ORIGIN,
          'User-Agent': CHROME_UA,
        },
      });

      if (proxyRes.ok) {
        const proxyData = (await proxyRes.json()) as any;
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
      log.warn('[FilmUExtractor] Proxy stream fetch error:', e.message);
    }

    // 3. Check if any streams were found
    if (streamUrls.length === 0) {
      log.warn('[FilmUExtractor] No direct streams found via API, falling through to sniffer');
      return {
        success: false,
        providerId: 'filmu',
        error: 'No direct streams found for FilmU',
      };
    }

    // Deduplicate languages and ensure default language is English or first
    const uniqueLanguages: FilmuStreamLanguage[] = [];
    const seenLangs = new Set<string>();
    for (const item of languages) {
      if (!seenLangs.has(item.language)) {
        seenLangs.add(item.language);
        uniqueLanguages.push(item);
      }
    }

    const defaultLang =
      uniqueLanguages.find((l) => l.language.toLowerCase() === 'english')?.language ||
      uniqueLanguages[0]?.language ||
      'English';

    log.info(
      `[FilmUExtractor] Extraction successful with ${streamUrls.length} stream(s) and ${uniqueLanguages.length} language(s): ${uniqueLanguages
        .map((l) => l.language)
        .join(', ')}`
    );

    return {
      success: true,
      providerId: 'filmu',
      title: type === 'tv' ? `Episode ${episode}` : undefined,
      streamUrls,
      languages: uniqueLanguages,
      selectedLanguage: defaultLang,
      subtitles,
    };
  } catch (err: any) {
    log.warn(`[FilmUExtractor] Direct extraction error: ${err.message}`);
    return {
      success: false,
      providerId: 'filmu',
      error: err.message || 'Failed to extract stream from FilmU',
    };
  }
}
