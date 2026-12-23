// Preload script
import { ipcRenderer } from 'electron'

// Expose continuity IPC bridge to the renderer
;(window as any).continuityBridge = {
  updateState: (state: any) => ipcRenderer.send('continuity:update-state', state),
  setActive: (data: { active: boolean; deviceId?: string; deviceName?: string }) =>
    ipcRenderer.send('continuity:set-active', data),
  onTransferRequested: (callback: () => void) => {
    ipcRenderer.on('continuity:transfer-requested', callback)
    return () => ipcRenderer.removeListener('continuity:transfer-requested', callback)
  },
}

// GPU status for the renderer (decides whether to drop backdrop blur on software rendering).
;(window as any).gpuAPI = {
  getStatus: () => ipcRenderer.invoke('gpu:status'),
}

const updatesAPI = {
  /** Current updater state */
  getState: () => ipcRenderer.invoke('update:getState'),
  /** Force a check now, even if the background check is disabled */
  check: () => ipcRenderer.invoke('update:check'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  /** Download the update the user accepted */
  download: () => ipcRenderer.invoke('update:download'),
  /** Restart now and install the downloaded update */
  install: () => ipcRenderer.invoke('update:install'),
  installNow: () => ipcRenderer.invoke('update:install'),
  /** Keep the download but don't restart — it applies when the app is closed */
  postpone: () => ipcRenderer.invoke('update:postpone'),
  /** Enable/disable the periodic background check */
  setAutoCheck: (enabled: boolean) => ipcRenderer.invoke('update:setAutoCheck', enabled),
  /** Subscribe to updater state changes; returns an unsubscribe function */
  onState: (callback: (state: any) => void) => {
    const handler = (_event: any, state: any) => callback(state)
    ipcRenderer.on('update:state', handler)
    return () => ipcRenderer.removeListener('update:state', handler)
  },
}

const vaplayerAPI = {
  extractStream: (params: { tmdbId: number; type: 'movie' | 'tv'; season?: number; episode?: number; imdbId?: string }) =>
    ipcRenderer.invoke('vaplayer:get-stream', params),
  fetchSubtitle: (url: string) =>
    ipcRenderer.invoke('vaplayer:fetch-subtitle', url),
}

const streamAPI = {
  extractStream: (params: {
    providerId?: string;
    tmdbId: number;
    type: 'movie' | 'tv';
    season?: number;
    episode?: number;
    embedUrl?: string;
    imdbId?: string;
    /** Groups the extractions of one parallel server race so they can be cancelled together. */
    runId?: string;
    /** Do not substitute VaPlayer's streams if this server fails (implied when runId is set). */
    noFallback?: boolean;
    /** 0-based server priority (lower = more important); orders the hidden-window queue. */
    priority?: number;
  }) => ipcRenderer.invoke('stream:get', params),
  fetchSubtitle: (url: string) =>
    ipcRenderer.invoke('stream:fetch-subtitle', url),
  /**
   * Abort every in-flight extraction of a run: hidden sniffer windows are destroyed, HTTP requests
   * aborted, pending extractStream() calls resolve with {success:false,error:'cancelled'}.
   * Idempotent; unknown ids are ignored. Call it as soon as a race winner is chosen.
   */
  cancelRun: (runId: string) => ipcRenderer.send('stream:cancel-run', runId),
  /**
   * Check that an extraction result is really playable (playlist loads + first segment returns
   * bytes) with the same Referer/Origin rules the player uses. Resolves {ok, reason?, ms, url?}.
   */
  probe: (res: any, timeoutMs?: number): Promise<{ ok: boolean; reason?: string; ms: number; url?: string }> =>
    ipcRenderer.invoke('stream:probe', res, timeoutMs),
  /**
   * Measured picture quality of an extracted stream: the bitrate the server really delivers
   * (segment sizes / durations), not the figure its manifest claims. Resolves null when it
   * cannot be established. Used by the 'quality' and 'balanced' server-search modes.
   */
  quality: (res: any, timeoutMs?: number, maxHeight?: number): Promise<{ bitrate: number; width: number; height: number; bpp: number; plausible: boolean } | null> =>
    ipcRenderer.invoke('stream:quality', res, timeoutMs, maxHeight),
  /** Picture heights an HLS master offers, highest first; [] when it is not a multi-resolution master. */
  variants: (url: string, headers?: Record<string, string>): Promise<number[]> =>
    ipcRenderer.invoke('stream:variants', url, headers),
  /** Subtitles for a title, independent of the server that produced the stream. */
  subtitles: (params: { tmdbId?: number | string; imdbId?: string; type: 'movie' | 'tv'; season?: number; episode?: number }):
    Promise<Array<{ label: string; lang: string; url: string }>> => ipcRenderer.invoke('stream:subtitles', params),
}

const permissionsAPI = {
  /** Current state of each permission the Settings panel shows */
  status: () => ipcRenderer.invoke('permissions:status'),
  /** Trigger the system prompt, where the OS allows an app to */
  request: (kind: 'microphone' | 'camera' | 'localNetwork') => ipcRenderer.invoke('permissions:request', kind),
  /** Reset the app's choice (macOS microphone / camera) so it asks again */
  revoke: (kind: 'microphone' | 'camera' | 'localNetwork') => ipcRenderer.invoke('permissions:revoke', kind),
  /** Open the system settings page for it */
  openSettings: (kind: 'microphone' | 'camera' | 'localNetwork') => ipcRenderer.invoke('permissions:openSettings', kind),
}

const watchPartyAPI = {
  /** Tell main whether this window hosts a party, so closing can wait for the room to be removed */
  setHosting: (hosting: boolean) => ipcRenderer.send('watchparty:hosting', hosting),
  /** Main asks for the room to be left before the app closes; returns an unsubscribe function */
  onLeaveRequest: (leave: () => Promise<void>) => {
    const handler = async () => {
      try { await leave() } finally { ipcRenderer.send('watchparty:left') }
    }
    ipcRenderer.on('watchparty:leave', handler)
    return () => ipcRenderer.removeListener('watchparty:leave', handler)
  },
}

const deviceAPI = {
  /** Hashed hardware id, stable across app reinstalls; null if the system will not give one */
  machineId: (): Promise<string | null> => ipcRenderer.invoke('device:machineId'),
  /** Hardware model and distribution, Linux only */
  linuxInfo: (): Promise<{ model: string; osVersion: string }> => ipcRenderer.invoke('device:linuxInfo'),
}

const downloadAPI = {
  /** Start a download - returns {success, localPath?, error?} */
  start: (params: {
    key: string;
    title: string;
    streamUrl: string;
    subtitleUrl?: string;
    subtitles?: Array<{ url: string; label?: string; lang?: string }>;
    replaces?: { localPath?: string; subtitlePaths?: string[] };
    referer?: string;
    filename?: string;
    providerName?: string;
    language?: string;
    /** Picture height to download from an HLS master (the quality picker's choice). */
    height?: number;
    /** The video file was saved by an earlier run; only the remaining files are left to fetch. */
    videoDone?: boolean;
  }) => ipcRenderer.invoke('download:start', params),

  /** Pause: stops the transfer and keeps everything downloaded so far for a later start */
  pause: (key: string) => ipcRenderer.invoke('download:pause', key),

  /** Tell the main process which keys still own saved parts; every other leftover is deleted */
  sweep: (keepKeys: string[]) => ipcRenderer.invoke('download:sweep', keepKeys),

  /** Cancel an active download */
  cancel: (key: string) => ipcRenderer.invoke('download:cancel', key),

  /** Get the downloads directory path */
  getDir: () => ipcRenderer.invoke('download:getDir'),

  /** Check if a local file still exists */
  checkExists: (localPath: string) => ipcRenderer.invoke('download:checkExists', localPath),

  /** Delete a downloaded file */
  deleteFile: (localPath: string) => ipcRenderer.invoke('download:deleteFile', localPath),

  /** Open downloads folder in system file manager */
  openFolder: () => ipcRenderer.invoke('download:openFolder'),

  /** Subscribe to progress events; returns an unsubscribe function */
  onProgress: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data)
    ipcRenderer.on('download:progress', handler)
    return () => ipcRenderer.removeListener('download:progress', handler)
  },
}

;(window as any).electronAPI = {
  ...((window as any).electronAPI || {}),
  updates: updatesAPI,
  vaplayer: vaplayerAPI,
  stream: streamAPI,
  download: downloadAPI,
  permissions: permissionsAPI,
  device: deviceAPI,
  watchParty: watchPartyAPI,
}
;(window as any).updaterBridge = updatesAPI


window.addEventListener('DOMContentLoaded', () => {
  const replaceText = (selector: string, text: string) => {
    const element = document.getElementById(selector)
    if (element) element.innerText = text
  }

  for (const dependency of ['chrome', 'node', 'electron']) {
    replaceText(`${dependency}-version`, process.versions[dependency] as string)
  }
})
