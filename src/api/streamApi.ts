export function isHlsStreamUrl(url: string): boolean {
  return (
    url.includes('.m3u8') ||
    url.includes('/playlist/') ||
    url.includes('/pl/') ||
    url.includes('/hls/') ||
    url.includes('/tou/bp/') ||
    url.includes('totallyacdn.cc')
  );
}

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

/** Result of natively verifying that an extracted stream can really be played. */
export interface StreamProbeResult {
  ok: boolean;
  reason?: string;
  ms: number;
  /** Which mirror actually played (TV: index into streamUrls; desktop: its URL). */
  index?: number;
  url?: string;
}

/**
 * Put the mirror that the probe proved playable first, so playback never starts on a dead
 * mirror that was listed ahead of it. No-op when the probe gave no hint.
 */
export function applyProbeOrder(res: ExtractedStreamData, pr: StreamProbeResult): void {
  const urls = res.streamUrls;
  if (!pr.ok || !urls || urls.length < 2) return;
  let i = -1;
  if (typeof pr.index === 'number' && pr.index > 0 && pr.index < urls.length) i = pr.index;
  else if (pr.url) i = urls.indexOf(pr.url);
  if (i > 0) res.streamUrls = [urls[i], ...urls.slice(0, i), ...urls.slice(i + 1)];
}

/**
 * Abort all in-flight extraction work (hidden windows / WebViews / requests) that was started
 * with this `runId`. Fire-and-forget; a no-op when the native side has no cancel support.
 */
export function cancelStreamRun(runId: string | null | undefined): void {
  if (!runId) return;
  try {
    const api = (window as any).electronAPI?.stream;
    if (typeof api?.cancelRun === 'function') api.cancelRun(runId);
  } catch (e) {
    console.warn('[StreamApi] cancelRun failed:', e);
  }
}

/**
 * Ask the native layer whether an extracted result is actually playable (playlist + first
 * segment / first bytes reachable with the player's Referer/Origin rules). Extraction success
 * alone is not enough: a server can return URLs on dead hosts. When the native side has no
 * probe support (or throws), the result is treated as OK so behaviour is unchanged.
 */
export async function probeStream(res: ExtractedStreamData, timeoutMs = 6000): Promise<StreamProbeResult> {
  const t0 = Date.now();
  try {
    const api = (window as any).electronAPI?.stream;
    if (typeof api?.probe !== 'function') return { ok: true, ms: 0 };
    const out = await Promise.race([
      api.probe(res, timeoutMs),
      new Promise<StreamProbeResult>(r =>
        setTimeout(() => r({ ok: false, reason: 'probe timeout', ms: Date.now() - t0 }), timeoutMs + 2000)
      ),
    ]);
    if (out && typeof out.ok === 'boolean') return { ok: out.ok, reason: out.reason, ms: out.ms ?? (Date.now() - t0) };
    return { ok: true, ms: Date.now() - t0 };
  } catch (e: any) {
    console.warn('[StreamApi] probe failed unexpectedly, treating as ok:', e);
    return { ok: true, reason: e?.message, ms: Date.now() - t0 };
  }
}

/**
 * Subtitles for a title, asked for directly instead of taking whatever the winning server happened
 * to include. Sniffer-based providers return none, which is why the captions list could come up
 * empty on a title that has 20+ tracks available.
 */
export async function fetchSubtitlesForTitle(params: {
  tmdbId?: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): Promise<Array<{ label: string; lang: string; url: string; fps?: number; release?: string }>> {
  try {
    const api = (window as any).electronAPI?.stream;
    if (typeof api?.subtitles !== 'function') return [];
    const out = await api.subtitles(params);
    return Array.isArray(out) ? out : [];
  } catch (e: any) {
    console.warn('[StreamApi] subtitle fetch failed:', e?.message || e);
    return [];
  }
}

export async function fetchProviderStream(params: {
  providerId: string;
  tmdbId?: number | string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  embedUrl: string;
  imdbId?: string;
  /** Unique id of the race run; natives register in-flight work under it for cancelRun(). */
  runId?: string;
  /** 0-based priority within the run (0 = highest). Natives order their sniffer queue by it. */
  priority?: number;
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
