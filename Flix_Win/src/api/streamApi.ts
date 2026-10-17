export interface ExtractedStreamData {
  success: boolean;
  error?: string;
  providerId: string;
  title?: string;
  streamUrls?: string[];
  thumbnailsUrl?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
  fileName?: string;
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
}

export async function fetchProviderStream(params: {
  providerId: string;
  tmdbId?: number | string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  embedUrl: string;
  imdbId?: string;
}): Promise<ExtractedStreamData> {
  const electronAPI = (window as any).electronAPI;

  // Primary in Electron: IPC to main process (runs sniffer / direct API)
  if (electronAPI?.stream?.extractStream) {
    try {
      const res = await electronAPI.stream.extractStream(params);
      if (res && res.success) {
        return res;
      }
      if (res?.error) {
        return {
          success: false,
          providerId: params.providerId,
          error: res.error,
        };
      }
    } catch (e: any) {
      console.warn(`[StreamApi] IPC extraction failed for ${params.providerId}:`, e);
      return {
        success: false,
        providerId: params.providerId,
        error: e.message || `Failed to extract stream for ${params.providerId}`,
      };
    }
  }

  // Fallback for vaplayer when running purely in web browser dev mode without Electron
  if (params.providerId === 'vaplayer') {
    try {
      const apiUrl = `https://streamdata.vaplayer.ru/api.php?tmdb=${params.tmdbId}&type=${params.type}${
        params.type === 'tv' ? `&season=${params.season || 1}&episode=${params.episode || 1}` : ''
      }`;
      const res = await fetch(apiUrl, {
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      const data = await res.json();
      if (data?.data?.stream_urls && Array.isArray(data.data.stream_urls) && data.data.stream_urls.length > 0) {
        return {
          success: true,
          providerId: 'vaplayer',
          title: data.data.title,
          streamUrls: data.data.stream_urls,
          thumbnailsUrl: data.data.thumbnails_url,
          subtitles: data.data.default_subs || [],
          fileName: data.data.file_name,
        };
      }
    } catch (err: any) {
      console.warn('[StreamApi] Direct VaPlayer fetch failed:', err);
    }
  }

  return {
    success: false,
    providerId: params.providerId,
    error: `Stream extraction is not available for ${params.providerId} in this environment.`,
  };
}

export async function fetchSubtitleContent(url: string): Promise<string | null> {
  const electronAPI = (window as any).electronAPI;

  if (electronAPI?.stream?.fetchSubtitle) {
    try {
      const res = await electronAPI.stream.fetchSubtitle(url);
      if (res && res.success && typeof res.data === 'string') {
        return res.data;
      }
    } catch (e) {
      console.warn('[Subtitles] stream IPC fetch failed:', e);
    }
  } else if (electronAPI?.vaplayer?.fetchSubtitle) {
    try {
      const res = await electronAPI.vaplayer.fetchSubtitle(url);
      if (res && res.success && typeof res.data === 'string') {
        return res.data;
      }
    } catch (e) {
      console.warn('[Subtitles] vaplayer IPC fetch failed:', e);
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
