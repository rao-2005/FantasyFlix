import axios from 'axios';

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface SubtitleTrack {
  label: string;
  lang: string;
  url: string;
}

export interface ExtractedStreamData {
  success: boolean;
  error?: string;
  providerId: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: SubtitleTrack[];
  fileName?: string;
}

const CHROME_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

/**
 * Parses raw SRT or WebVTT content into structured time cues
 */
export function parseSubtitles(content: string): SubtitleCue[] {
  if (!content) return [];
  const normalized = content.replace(/\r\n|\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length === 0) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }

    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const match = timeLine.match(
      /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/
    );
    if (!match) continue;

    const parseTime = (h?: string, m?: string, s?: string, ms?: string) => {
      const hours = h ? parseInt(h, 10) : 0;
      const mins = m ? parseInt(m, 10) : 0;
      const secs = s ? parseInt(s, 10) : 0;
      const millis = ms ? parseInt(ms, 10) : 0;
      return hours * 3600 + mins * 60 + secs + millis / 1000;
    };

    const start = parseTime(match[1], match[2], match[3], match[4]);
    const end = parseTime(match[5], match[6], match[7], match[8]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<font[^>]*>/gi, '')
      .replace(/<\/font>/gi, '')
      .replace(/<(?!\/?(i|b|em|u)\b)[^>]+>/gi, '')
      .trim();

    if (text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

/**
 * Fetches subtitles from OpenSubtitles and merges them with default_subs from the provider
 */
async function fetchSubtitlesForTitle(params: {
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  defaultSubs?: any[];
}): Promise<SubtitleTrack[]> {
  const result: SubtitleTrack[] = [];
  const seen = new Set<string>();

  // 1. Include default_subs from API if any
  if (params.defaultSubs && Array.isArray(params.defaultSubs)) {
    for (const s of params.defaultSubs) {
      const url = s.url || s.file;
      if (!url) continue;
      const label = s.lang || s.label || 'Subtitles';
      const key = `${label}-${url}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({
          label,
          lang: s.code || s.lang || 'en',
          url,
        });
      }
    }
  }

  // 2. Fetch from OpenSubtitles REST API
  const cleanImdb = params.imdbId?.replace(/^tt/, '');
  if (cleanImdb) {
    try {
      const osUrl =
        params.type === 'tv'
          ? `https://rest.opensubtitles.org/search/episode-${params.episode || 1}/imdbid-${cleanImdb}/season-${params.season || 1}`
          : `https://rest.opensubtitles.org/search/imdbid-${cleanImdb}`;

      const osRes = await axios.get(osUrl, {
        headers: {
          'X-User-Agent': 'trailers.to-UA',
          Accept: 'application/json',
        },
        timeout: 6000,
      });

      if (Array.isArray(osRes.data) && osRes.data.length > 0) {
        for (const item of osRes.data) {
          const link = item.SubDownloadLink;
          if (!link) continue;
          const m = link.match(/\/vrf-([a-f0-9]+)\/(?:filead|file)\/(\d+)/i);
          if (!m) continue;

          const langName = item.LanguageName || item.SubLanguageID || 'Unknown';
          const isCC = item.SubHearingImpaired === '1' || item.SubHearingImpaired === 1;
          const label = `${langName}${isCC ? ' (CC)' : ''}`;
          const key = `${label}-${item.SubLanguageID}`;

          if (seen.has(key)) continue;
          seen.add(key);

          result.push({
            label,
            lang: item.ISO639 || item.SubLanguageID || 'en',
            url: `https://sub.wyzie.io/c/${m[1]}/id/${m[2]}?format=vtt&encoding=UTF-8`,
          });
        }
      }
    } catch (err: any) {
      console.warn('[VaPlayer] OpenSubtitles fetch error:', err.message);
    }
  }

  // Sort English first, then alphabetical
  result.sort((a, b) => {
    const aIsEng = a.label.toLowerCase().startsWith('english');
    const bIsEng = b.label.toLowerCase().startsWith('english');
    if (aIsEng && !bIsEng) return -1;
    if (!aIsEng && bIsEng) return 1;
    return a.label.localeCompare(b.label);
  });

  return result;
}

/**
 * Extracts raw stream URLs and subtitles directly from VaPlayer's API for mobile
 */
export async function extractVaPlayerStream(params: {
  tmdbId: number;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const { tmdbId, type, season = 1, episode = 1, imdbId } = params;

  try {
    const apiUrl = `https://streamdata.vaplayer.ru/api.php?tmdb=${tmdbId}&type=${type}${
      type === 'tv' ? `&season=${season}&episode=${episode}` : ''
    }`;

    const res = await axios.get(apiUrl, {
      headers: {
        Referer: 'https://nextgencloudfabric.com/',
        Origin: 'https://nextgencloudfabric.com',
        'User-Agent': CHROME_MOBILE_UA,
        Accept: 'application/json, text/plain, */*',
      },
      timeout: 8500,
    });

    const streamUrls = res.data?.data?.stream_urls;
    if (Array.isArray(streamUrls) && streamUrls.length > 0) {
      const resolvedImdb = res.data?.data?.imdb_id || imdbId;
      const subs = await fetchSubtitlesForTitle({
        imdbId: resolvedImdb,
        type,
        season,
        episode,
        defaultSubs: res.data?.data?.default_subs,
      });

      return {
        success: true,
        providerId: 'vaplayer',
        title: res.data?.data?.title,
        streamUrls,
        thumbnailsUrl: res.data?.data?.thumbnails_url,
        subtitles: subs,
        fileName: res.data?.data?.file_name,
      };
    }

    return {
      success: false,
      providerId: 'vaplayer',
      error: 'No stream mirrors returned by VaPlayer.',
    };
  } catch (err: any) {
    console.warn('[VaPlayer] Stream extraction error:', err.message);
    return {
      success: false,
      providerId: 'vaplayer',
      error: err.message || 'Failed to connect to VaPlayer stream API.',
    };
  }
}

/**
 * Downloads and parses subtitle text from wyzie / remote URL
 */
export async function fetchSubtitleContent(url: string): Promise<string> {
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': CHROME_MOBILE_UA,
        Accept: 'text/vtt, text/plain, */*',
      },
      timeout: 8000,
      responseType: 'text',
    });
    return res.data;
  } catch (err: any) {
    console.warn('[VaPlayer] Subtitle download error:', err.message);
    return '';
  }
}
