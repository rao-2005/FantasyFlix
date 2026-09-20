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
  const electronAPI = (window as any).electronAPI;

  // Primary in Electron: IPC to main process (handles Referer & sniffer fallback)
  if (electronAPI?.vaplayer?.extractStream) {
    try {
      const res = await electronAPI.vaplayer.extractStream(params);
      if (res && res.success) {
        return res;
      }
      if (res?.error) {
        throw new Error(res.error);
      }
    } catch (e: any) {
      console.warn('[VaPlayer] IPC stream extraction failed:', e);
    }
  }

  // Web / Fallback attempt directly
  try {
    const apiUrl = `https://streamdata.vaplayer.ru/api.php?tmdb=${params.tmdbId}&type=${params.type}${
      params.type === 'tv' ? `&season=${params.season || 1}&episode=${params.episode || 1}` : ''
    }`;

    const res = await fetch(apiUrl, {
      headers: {
        Accept: 'application/json, text/plain, */*',
      },
    });

    const data = await res.json();
    if (data?.data?.stream_urls && Array.isArray(data.data.stream_urls) && data.data.stream_urls.length > 0) {
      return {
        success: true,
        title: data.data.title,
        streamUrls: data.data.stream_urls,
        thumbnailsUrl: data.data.thumbnails_url,
        subtitles: data.data.default_subs || [],
        fileName: data.data.file_name,
      };
    }
  } catch (err: any) {
    console.warn('[VaPlayer] Direct fetch failed:', err);
  }

  return {
    success: false,
    error: 'Failed to extract stream for this title.',
  };
}

export async function fetchSubtitleContent(url: string): Promise<string | null> {
  const electronAPI = (window as any).electronAPI;

  if (electronAPI?.vaplayer?.fetchSubtitle) {
    try {
      const res = await electronAPI.vaplayer.fetchSubtitle(url);
      if (res && res.success && typeof res.data === 'string') {
        return res.data;
      }
    } catch (e) {
      console.warn('[Subtitles] IPC fetch failed, falling back to fetch():', e);
    }
  }

  try {
    const res = await fetch(url);
    if (res.ok) {
      return await res.text();
    }
  } catch (err) {
    console.error('[Subtitles] Direct fetch failed:', err);
  }

  return null;
}
