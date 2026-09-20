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

declare global {
  interface Window {
    electronAPI?: {
      updates?: ElectronUpdatesAPI;
      [key: string]: any;
    };
    updaterBridge?: ElectronUpdatesAPI;
    continuityBridge?: any;
  }
}
