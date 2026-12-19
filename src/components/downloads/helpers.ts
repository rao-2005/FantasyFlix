/**
 * Formatters, the watch-progress lookup and the play/delete/cancel actions, shared by
 * the Downloads shelf and a single series' page.
 *
 * Kept free of JSX on purpose: a file that exports both components and plain helpers
 * makes React Fast Refresh fall back to a full page reload on every edit.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDownloadStore, DownloadItem } from '../../store/downloadStore';
import { useHistoryStore, historyMatches, HistoryItem } from '../../store/historyStore';
import { removeThen } from '../../utils/downloadsMotion';
import { hasEpisodes, hasSeasons, type MediaKind } from '../../types/media';

// ─── Format helpers ─────────────────────────────────────────────────────────
export function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSpeed(bps: number): string {
  if (!bps) return '';
  return `${formatBytes(bps)}/s`;
}

export function posterUrl(path?: string, size = 'w342'): string | null {
  if (!path) return null;
  return path.startsWith('http') ? path : `https://image.tmdb.org/t/p/${size}${path}`;
}

export const isActiveStatus = (s?: string) => s === 'downloading' || s === 'queued';

export const episodeLabel = (item: DownloadItem) =>
  item.media_type === 'tv'
    ? `S${item.season}E${item.episode} · ${item.episodeName || item.title}`
    : item.title;

// ─── Watch progress ─────────────────────────────────────────────────────────
export interface WatchProgress {
  pct: number;
  watchedMin: number;
  remainMin: number;
  finished: boolean;
}

/** Read raw watch progress & duration for a downloaded item from history or localStorage fallback. */
export function getSavedWatchProgress(history: HistoryItem[], item: DownloadItem): { progress: number; duration: number } {
  const match = history.find(h => historyMatches(h, item.tmdbId, item.title, item.media_type));

  let progress = 0;
  let duration = 0;

  if (item.media_type === 'tv') {
    const epKey = item.season != null && item.episode != null ? `s${item.season}e${item.episode}` : '';
    if (epKey && match?.episodes && match.episodes[epKey]) {
      progress = match.episodes[epKey].progress || 0;
      duration = match.episodes[epKey].duration || 0;
    } else if (match && match.seasonNumber === item.season && match.episodeNumber === item.episode) {
      progress = match.progress || 0;
      duration = match.duration || 0;
    }
    if (progress === 0 && epKey) {
      try {
        const stored = localStorage.getItem(`watch_prog_${item.tmdbId}_${epKey}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.progress > 0) {
            progress = parsed.progress;
            duration = parsed.duration || 0;
          }
        }
      } catch (e) { /* unreadable entry — treat as no progress */ }
    }
  } else {
    if (match) {
      progress = match.progress || 0;
      duration = match.duration || 0;
    }
    if (progress === 0) {
      try {
        const stored = localStorage.getItem(`watch_prog_${item.tmdbId}_movie`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.progress > 0) {
            progress = parsed.progress;
            duration = parsed.duration || 0;
          }
        }
      } catch (e) { /* unreadable entry — treat as no progress */ }
    }
  }

  return { progress, duration: duration || match?.duration || 0 };
}

/**
 * How much of this file the user has already watched. The player writes progress to the
 * history store, and older sessions wrote it straight to localStorage, so both are read.
 */
export function useWatchProgress(item: DownloadItem): WatchProgress | null {
  const history = useHistoryStore(s => s.history);
  return useMemo(() => {
    const { progress, duration: savedDuration } = getSavedWatchProgress(history, item);
    if (progress <= 0) return null;

    let duration = savedDuration;
    if (!duration || duration < 10) {
      duration = Math.max(progress + 300, 2700);
    }

    const pct = Math.round((progress / duration) * 100);
    if (pct < 2) return null;
    return {
      pct: Math.min(pct, 100),
      watchedMin: Math.floor(progress / 60),
      remainMin: Math.max(0, Math.ceil((duration - progress) / 60)),
      finished: pct >= 95,
    };
  }, [history, item.tmdbId, item.title, item.media_type, item.season, item.episode]);
}

// ─── Offline-first playback ─────────────────────────────────────────────────
const norm = (t?: string) => (t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The finished download of this title (and episode, for a series), if there is one.
 *
 * Ids are compared as strings across every id the caller has, because a download is stored under
 * whichever id the title was opened with (a TMDB number or an IMDb "tt…"), and the title that
 * is playing now may carry the other. The name is the fallback when no id lines up.
 */
export function findOfflineCopy(
  downloads: DownloadItem[],
  q: { ids: Array<string | number | undefined | null>; title?: string; type: MediaKind; season?: number; episode?: number },
): DownloadItem | undefined {
  const ids = new Set(q.ids.filter((v): v is string | number => v !== undefined && v !== null && v !== '').map(String));
  const title = norm(q.title);
  return downloads.find((d) => {
    if (d.status !== 'completed' || !d.localPath || d.media_type !== q.type) return false;
    // Episode-shaped kinds must match the episode, not just the title. Anime
    // numbers episodes flat, with no season, so season is only compared where
    // it means something.
    if (hasEpisodes(q.type) && d.episode !== q.episode) return false;
    if (hasSeasons(q.type) && d.season !== q.season) return false;
    return ids.has(String(d.tmdbId)) || (!!title && norm(d.title) === title);
  });
}

/** Route + state that plays a downloaded file in the player. */
export function offlineNavigation(item: DownloadItem, resumeSeconds = 0): { path: string; state: Record<string, unknown> } {
  const query = new URLSearchParams();
  if (item.media_type === 'tv' && item.season != null) {
    query.set('season', String(item.season));
    if (item.episode != null) query.set('episode', String(item.episode));
  }
  if (resumeSeconds > 0) query.set('progress', String(resumeSeconds));
  const qs = query.toString() ? `?${query.toString()}` : '';
  return {
    path: `/play/${item.media_type}/${item.tmdbId}${qs}`,
    state: {
      title: item.title,
      poster: item.poster_path,
      localFile: item.localPath,
      quality: item.quality,
      season: item.season,
      episode: item.episode,
      ...(resumeSeconds > 0 ? { progress: resumeSeconds } : {}),
      ...(item.language ? { selectedLanguage: item.language, language: item.language } : {}),
      // The file saved beside the video. The remote url is only a fallback (older downloads).
      subtitlePath: item.subtitleLocalPath || item.subtitleUrl,
      subtitleTracks: item.subtitleTracks,
    },
  };
}

/**
 * Play the downloaded copy if there is one, and report whether it did. Callers fall back to
 * streaming when this returns false. The file is checked on disk first: a row can outlive its
 * file (deleted in Finder), and that must stream instead of opening a dead path.
 */
export function useOfflineFirst() {
  const navigate = useNavigate();
  return async (q: Parameters<typeof findOfflineCopy>[1], resumeSeconds = 0): Promise<boolean> => {
    const copy = findOfflineCopy(useDownloadStore.getState().downloads, q);
    if (!copy?.localPath) return false;
    try {
      const exists = await (window as any).electronAPI?.download?.checkExists?.(copy.localPath);
      if (exists === false) return false;
    } catch { /* cannot check: trust the row */ }
    const nav = offlineNavigation(copy, resumeSeconds);
    navigate(nav.path, { state: nav.state });
    return true;
  };
}

// ─── Actions ────────────────────────────────────────────────────────────────
export function useDownloadActions() {
  const navigate = useNavigate();
  const removeDownload = useDownloadStore(s => s.removeDownload);
  const updateDownload = useDownloadStore(s => s.updateDownload);

  const play = (item: DownloadItem) => {
    if (!item.localPath) return;
    const { progress, duration } = getSavedWatchProgress(useHistoryStore.getState().history, item);
    const finished = duration > 0 && progress / duration >= 0.95;
    const resumeSec = progress > 5 && !finished ? Math.floor(progress) : 0;
    const nav = offlineNavigation(item, resumeSec);
    navigate(nav.path, { state: nav.state });
  };

  const removeNow = async (item: DownloadItem) => {
    const electronAPI = (window as any).electronAPI;
    if (isActiveStatus(item.status) && electronAPI?.download?.cancel) {
      await electronAPI.download.cancel(item.key);
    }
    if (electronAPI?.download?.deleteFile) {
      // The video and every subtitle track saved beside it; the subtitles used to be left behind.
      const files = [
        item.localPath,
        item.subtitleLocalPath,
        ...(item.subtitleTracks?.map(t => t.path) ?? []),
        ...(item.staleFiles ?? []),          // an earlier copy this row was replacing
      ].filter((p, i, all): p is string => !!p && all.indexOf(p) === i);
      for (const f of files) await electronAPI.download.deleteFile(f);
    }
    removeDownload(item.key);
  };

  /** Collapse the row where it stands first, so it is obvious which item went. */
  const remove = (item: DownloadItem, el: HTMLElement | null) => {
    removeThen(el, () => { void removeNow(item); });
  };

  const cancel = async (item: DownloadItem) => {
    const electronAPI = (window as any).electronAPI;
    if (electronAPI?.download?.cancel) await electronAPI.download.cancel(item.key);
    // Cancelling drops the row, so anything it was still responsible for goes with it.
    for (const f of item.staleFiles ?? []) await electronAPI?.download?.deleteFile?.(f);
    updateDownload(item.key, { status: 'cancelled' });
  };

  return { play, remove, cancel };
}

