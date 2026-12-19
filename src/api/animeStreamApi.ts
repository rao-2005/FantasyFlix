/**
 * Renderer side of the anime stream capture (`electronAPI.anime`, see electron/ipc/anime).
 * Separate from `streamApi.ts` so a change to one pipeline's contract cannot reach the other.
 */

export interface AnimeSubtitle { label?: string; lang?: string; file?: string; url?: string }

export type AnimeStreamOutcome =
  | { ok: true; providerId: string; streamUrls: string[]; subtitles: AnimeSubtitle[] }
  | { ok: false; providerId: string; error: string; cancelled: boolean };

let runCounter = 0;
/** A race's id. Everything the race starts is tagged with it so one call can abort the lot. */
export function newAnimeRunId(): string {
  runCounter += 1;
  return `anime-${Date.now().toString(36)}-${runCounter}`;
}

export function cancelAnimeRun(runId: string | null | undefined): void {
  if (!runId) return;
  try {
    (window as any).electronAPI?.anime?.cancelRun?.(runId);
  } catch (e) {
    console.warn('[animeStream] cancelRun failed:', e);
  }
}

export async function fetchAnimeStream(params: {
  providerId: string;
  embedUrl: string;
  runId?: string;
  /** Lower runs first when more servers are waiting than there are capture slots. */
  priority?: number;
  /** Skip the capture cache, e.g. when the viewer asks to retry a stale result. */
  refresh?: boolean;
  /** Return as soon as playability is verified, without validating subtitle tracks. */
  probeOnly?: boolean;
}): Promise<AnimeStreamOutcome> {
  const api = (window as any).electronAPI?.anime;
  if (typeof api?.getStream !== 'function') {
    return { ok: false, providerId: params.providerId, error: 'Anime playback needs the desktop app.', cancelled: false };
  }
  try {
    const res = await api.getStream(params);
    if (res?.success && Array.isArray(res.streamUrls) && res.streamUrls.length > 0) {
      return { ok: true, providerId: params.providerId, streamUrls: res.streamUrls, subtitles: res.subtitles ?? [] };
    }
    const error = String(res?.error ?? 'No stream found');
    return { ok: false, providerId: params.providerId, error, cancelled: error === 'cancelled' };
  } catch (e: any) {
    return { ok: false, providerId: params.providerId, error: e?.message ?? 'Extraction failed', cancelled: false };
  }
}
