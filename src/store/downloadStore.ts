
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Everything needed to start this download again after a pause, a restart or a crash, without
 * going back to the modal: which server and what was chosen. Never holds cookies or tokens.
 */
export interface DownloadJob {
  /** Provider id ("vidrift"); the row's `providerId` holds the display name instead. */
  providerId: string;
  /** Display name sent to the main process (decides how separate audio is handled). */
  providerName: string;
  imdbId?: string;
  /** Picture height chosen in the quality picker. */
  height?: number;
  /** Exact audio track label chosen (e.g. "Russian (SET Russia)"). */
  language?: string;
  qualityLabel: string;
  filename: string;
  /** Every chosen subtitle track, saved after the video. */
  subtitles: Array<{ url: string; label: string; lang: string }>;
  /** Their labels, to pick the same ones again when the server is searched anew. */
  subtitleLabels: string[];
  /** Servers a fresh batch episode may fall back on when the chosen one has nothing for it. */
  fallbackIds?: string[];
  /** 'batch' rows run one at a time, in episode order; a single download starts at once. */
  lane: 'batch' | 'single';
  /** The files of the earlier copy this download replaces. */
  replaces?: { localPath?: string; subtitlePaths?: string[] };
}

export interface DownloadItem {
  /** Unique key: tmdbId_movie  or  tmdbId_tvS1E2 */
  key: string;
  tmdbId: number;
  title: string;
  poster_path: string;
  media_type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  episodeName?: string;
  /** The m3u8 or direct stream URL */
  streamUrl: string;
  /** Quality label e.g. "1080p", "720p" */
  quality?: string;
  /** Language label e.g. "English", "Hindi" */
  language?: string;
  /** Subtitle URL (remote; where it was fetched from) */
  subtitleUrl?: string;
  /** Path of the first subtitle file saved next to the video (older downloads have only this) */
  subtitleLocalPath?: string;
  /** Every subtitle track saved next to the video, for offline playback */
  subtitleTracks?: Array<{ label: string; lang: string; path: string }>;
  addedAt: number;
  /** True local file path for offline playback */
  localPath?: string;
  progress?: number;
  status?: 'queued' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled';
  error?: string;
  /** Total bytes */
  totalBytes?: number;
  /** Downloaded bytes */
  downloadedBytes?: number;
  /** Speed in bytes/s */
  speed?: number;
  /** Provider that was used */
  providerId?: string;
  /** True while the transfer is paused on a lost network connection; it resumes by itself. */
  waitingForNetwork?: boolean;
  /** True once every byte is downloaded and the file is being assembled into its final form. */
  finalizing?: boolean;
  /**
   * Files from an earlier copy of this download that a re-download is replacing. The row owns
   * them until the new copy completes (main deletes them then) or the row is deleted; without
   * this, replacing a row orphaned the old files the moment the new attempt failed.
   */
  staleFiles?: string[];
  /** What is needed to run (or resume) this download. Rows without it cannot be resumed. */
  job?: DownloadJob;
  /** False while the transfer cannot be paused (finalizing, or the ffmpeg fallback). */
  pausable?: boolean;
  /** One line of explanation shown on the row ("started over", "link expired, try again"). */
  notice?: string;
  /** The video file is saved; only subtitles remain. */
  videoSaved?: boolean;
}

interface DownloadState {
  downloads: DownloadItem[];
  addDownload: (item: Omit<DownloadItem, 'addedAt'>) => void;
  removeDownload: (key: string) => void;
  updateDownload: (key: string, data: Partial<DownloadItem>) => void;
  hasDownload: (key: string) => boolean;
  getDownload: (key: string) => DownloadItem | undefined;
  clearDownloads: () => void;
  clearCompleted: () => void;
}

export const useDownloadStore = create<DownloadState>()(
  persist(
    (set, get) => ({
      downloads: [],

      addDownload: (item) => {
        const newItem: DownloadItem = { ...item, addedAt: Date.now() };
        set((state) => {
          const filtered = state.downloads.filter((d) => d.key !== item.key);
          return { downloads: [newItem, ...filtered] };
        });
      },

      removeDownload: (key) => {
        set((state) => ({
          downloads: state.downloads.filter((d) => d.key !== key),
        }));
      },

      updateDownload: (key, data) => {
        // A paused row is only changed by the user (or by finishing): late progress from the run
        // that was just stopped must not flip it back to downloading.
        const cur = get().downloads.find((d) => d.key === key);
        if (cur?.status === 'paused' && data.status && !['paused', 'completed', 'cancelled'].includes(data.status)) return;
        // A cancelled download leaves no trace: it is removed, not kept as a "cancelled" row.
        // Doing it here means every screen that reports progress gets it for free.
        if (data.status === 'cancelled') {
          set((state) => ({ downloads: state.downloads.filter((d) => d.key !== key) }));
          return;
        }
        set((state) => ({
          downloads: state.downloads.map((d) =>
            d.key === key
              // Once the new copy is complete the old files have been deleted; stop tracking them.
              ? { ...d, ...data, ...(data.status === 'completed' ? { staleFiles: undefined } : {}) }
              : d
          ),
        }));
      },

      hasDownload: (key) => {
        return get().downloads.some((d) => d.key === key);
      },

      getDownload: (key) => {
        return get().downloads.find((d) => d.key === key);
      },

      clearDownloads: () => set({ downloads: [] }),

      clearCompleted: () => {
        set((state) => ({
          downloads: state.downloads.filter(
            (d) => d.status !== 'completed' && d.status !== 'error' && d.status !== 'cancelled'
          ),
        }));
      },
    }),
    {
      name: 'downloads-storage',
      storage: createJSONStorage(() => localStorage),
      // On launch: cancelled rows from older versions are dropped. A download that was still
      // queued or running when the app last closed (or crashed) comes back PAUSED with the
      // progress it had, and the user resumes it; only rows that have nothing to resume from
      // (older versions) are dropped, or kept as a failed row when they own files to clean up.
      merge: (persisted: any, current) => ({
        ...current,
        ...(persisted ?? {}),
        downloads: ((persisted?.downloads ?? []) as DownloadItem[])
          .filter((d) => d.status !== 'cancelled')
          .flatMap((d): DownloadItem[] => {
            if (d.status !== 'queued' && d.status !== 'downloading') return [d];
            if (d.job) {
              return [{ ...d, status: 'paused', speed: 0, waitingForNetwork: false, pausable: undefined,
                notice: d.notice || 'Interrupted when the app closed. Press Resume to continue.' }];
            }
            return d.staleFiles?.length
              ? [{ ...d, status: 'error', error: 'Interrupted when the app closed', speed: 0, waitingForNetwork: false, finalizing: false }]
              : [];
          }),
      }),
      // Temp folders belong to paused rows only; everything else left on disk by a lost run is
      // cleaned up now that the rows are known (the main process cannot know which are paused).
      onRehydrateStorage: () => (state) => {
        setTimeout(() => {
          const keys = (state?.downloads ?? []).filter((d) => d.status === 'paused').map((d) => d.key);
          try { (window as any).electronAPI?.download?.sweep?.(keys); } catch { /* not in Electron */ }
        }, 0);
      },
    }
  )
);

/** Build a canonical download key */
export function buildDownloadKey(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const { tmdbId, mediaType, season, episode } = params;
  if (mediaType === 'tv') {
    return `${tmdbId}_tv_s${season}e${episode}`;
  }
  return `${tmdbId}_movie`;
}

/** Build a series folder key (groups all episodes of a show) */
export function buildSeriesKey(tmdbId: number): string {
  return `series_${tmdbId}`;
}

/**
 * Fold one progress event from the main process into the row. Every screen that shows progress
 * used to carry its own copy of this mapping; they all call this one now.
 */
export function applyDownloadProgress(data: any): void {
  // A pause is decided here, by the user's click. The main process also reports it when its run
  // has fully stopped, which can arrive after the user already resumed, so it is not applied.
  if (!data || data.status === 'paused') return;
  const patch: Partial<DownloadItem> = { status: data.status };
  if (typeof data.progress === 'number') patch.progress = data.progress;
  if (data.localPath) patch.localPath = data.localPath;
  if (data.subtitlePath) patch.subtitleLocalPath = data.subtitlePath;
  if (Array.isArray(data.subtitleTracks) && data.subtitleTracks.length) patch.subtitleTracks = data.subtitleTracks;
  if (data.status === 'downloading') {
    if (data.speed > 0) patch.speed = data.speed;
    patch.error = undefined;
  } else {
    patch.speed = 0;
  }
  if (typeof data.downloadedBytes === 'number') patch.downloadedBytes = data.downloadedBytes;
  if (typeof data.totalBytes === 'number') patch.totalBytes = data.totalBytes;
  patch.waitingForNetwork = !!data.waitingForNetwork;
  patch.finalizing = !!data.finalizing;
  if (data.canPause !== undefined) patch.pausable = data.canPause;
  if (typeof data.notice === 'string') patch.notice = data.notice || undefined;
  if (data.status === 'completed') patch.notice = undefined;
  if (data.videoSaved) patch.videoSaved = true;
  if (data.error) patch.error = data.error;
  if (data.providerName) patch.providerId = data.providerName;
  useDownloadStore.getState().updateDownload(data.key, patch);
}
