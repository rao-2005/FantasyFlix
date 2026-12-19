import type {
  LocalEpisodePlayback, LocalSubtitle, StartStreamDownloadParams, StreamLookup, StreamOptionsResult,
} from '../../electron/ipc/anime/types';

// ── Auto-update shapes (mirrors electron/ipc/updater.ts) ────────────
export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'extracting'
  | 'ready'
  | 'up-to-date'
  | 'error'
  | 'unsupported';

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  progress: UpdateProgress | null;
  error: string | null;
  lastCheckedAt: number | null;
  autoCheck: boolean;
  /** 'auto' = the app installs it; 'manual' = we can only open the download page. */
  installMode: 'auto' | 'manual';
  manualReason: string | null;
  platform: string;
  isDev: boolean;
}

export interface UpdateInstallResult {
  ok: boolean;
  error?: string;
}

export interface ElectronUpdatesAPI {
  getState: () => Promise<UpdateState>;
  check: () => Promise<UpdateState>;
  checkForUpdates?: () => Promise<UpdateState>;
  download: () => Promise<UpdateState>;
  install: () => Promise<UpdateInstallResult>;
  installNow?: () => Promise<UpdateInstallResult>;
  postpone: () => Promise<UpdateState>;
  setAutoCheck: (enabled: boolean) => Promise<UpdateState>;
  onState: (callback: (state: UpdateState) => void) => () => void;
}

export interface ElectronStreamAPI {
  /** `runId` (optional) lets cancelRun() abort this extraction. */
  extractStream: (params: any) => Promise<any>;
  fetchSubtitle?: (url: string) => Promise<any>;
  /** Abort all in-flight extraction work started with this runId. */
  cancelRun?: (runId: string) => void;
  /** Verify an extracted result is actually playable (see streamApi.probeStream). */
  probe?: (res: any, timeoutMs?: number) => Promise<{ ok: boolean; reason?: string; ms: number }>;
  /** Subtitles for a title, independent of the chosen server. */
  subtitles?: (params: { tmdbId?: number | string; imdbId?: string; type: 'movie' | 'tv'; season?: number; episode?: number })
    => Promise<Array<{ label: string; lang: string; url: string; fps?: number; release?: string }>>;
}

/** Result of capturing one anime server (mirrors electron/ipc/anime/animeExtractor.ts). */
export interface AnimeStreamResult {
  success: boolean;
  providerId: string;
  streamUrls?: string[];
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
  error?: string;
}

/** The anime backend bridge (electron/preload.ts → `electronAPI.anime`). Separate from `stream`. */
export interface ElectronAnimeAPI {
  getStream: (params: {
    embedUrl: string; providerId?: string; probeOnly?: boolean; refresh?: boolean; runId?: string; priority?: number;
  }) => Promise<AnimeStreamResult>;
  cancelRun: (runId: string) => void;
  fetchSubtitle: (url: string) => Promise<{ success: boolean; data?: string; error?: string }>;
  downloads: {
    fetchStreamOptions: (lookup: StreamLookup, scanId?: string) => Promise<StreamOptionsResult>;
    cancelStreamOptions: (scanId: string) => Promise<void>;
    startStreamDownload: (params: StartStreamDownloadParams) => Promise<any>;
    findExisting: (animeTitle: string, episodeNum: number) => Promise<any>;
    fetchReleaseOptions: (title: string, epNum: number, romajiTitle?: string, isMovie?: boolean) => Promise<any[]>;
    startRelease: (option: any, animeTitle: string, episodeNum: number, coverUrl?: string, animeId?: number) => Promise<any>;
    cancel: (id: string) => Promise<any>;
    list: () => Promise<any[]>;
    delete: (path: string) => Promise<any>;
    openFile: (path: string) => Promise<any>;
    getMeta: (path: string) => Promise<any>;
    saveMeta: (path: string, meta: any) => Promise<any>;
    getEpisodePlayback: (path: string) => Promise<LocalEpisodePlayback | null>;
    listSubtitles: (videoPath: string) => Promise<LocalSubtitle[] | { lang: string; relativePath: string }[]>;
    onProgress: (callback: (data: any) => void) => () => void;
  };
  fileServer: { getPort: () => Promise<number>; getDownloadRoot: () => Promise<string> };
}

declare global {
  interface Window {
    electronAPI?: {
      updates?: ElectronUpdatesAPI;
      stream?: ElectronStreamAPI;
      anime?: ElectronAnimeAPI;
      [key: string]: any;
    };
    updaterBridge?: ElectronUpdatesAPI;
    continuityBridge?: any;
  }
}
