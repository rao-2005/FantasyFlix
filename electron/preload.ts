// Preload script
import { ipcRenderer } from 'electron'
import type { StartStreamDownloadParams, StreamLookup } from './ipc/anime/types'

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
  quality: (res: any, timeoutMs?: number): Promise<{ bitrate: number; width: number; height: number; bpp: number; plausible: boolean } | null> =>
    ipcRenderer.invoke('stream:quality', res, timeoutMs),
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
  }) => ipcRenderer.invoke('download:start', params),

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

/**
 * Anime backend. Every channel is `anime:`-prefixed and the namespace is separate from
 * `stream` / `download`, so the movie pipeline's channels and behaviour are untouched.
 */
const animeAPI = {
  /** Capture a playable stream from an embed page. Pass a runId to cancel it with its race. */
  getStream: (params: { embedUrl: string; providerId?: string; probeOnly?: boolean; refresh?: boolean; runId?: string; priority?: number }) =>
    ipcRenderer.invoke('anime:get-stream', params) as Promise<{
      success: boolean
      providerId: string
      streamUrls?: string[]
      subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>
      error?: string
    }>,
  /** Abort every extraction still running for a race (fire-and-forget). */
  cancelRun: (runId: string) => ipcRenderer.send('anime:cancel-run', runId),
  fetchSubtitle: (url: string) =>
    ipcRenderer.invoke('anime:fetch-subtitle', url) as Promise<{ success: boolean; data?: string; error?: string }>,

  downloads: {
    // Direct-from-stream path
    fetchStreamOptions: (lookup: StreamLookup, scanId?: string) => ipcRenderer.invoke('anime:stream:fetchOptions', lookup, scanId),
    cancelStreamOptions: (scanId: string) => ipcRenderer.invoke('anime:stream:cancelOptions', scanId),
    startStreamDownload: (params: StartStreamDownloadParams) => ipcRenderer.invoke('anime:stream:startDownload', params),
    findExisting: (animeTitle: string, episodeNum: number) => ipcRenderer.invoke('anime:stream:findExisting', animeTitle, episodeNum),
    // AnimeTosho release path
    fetchReleaseOptions: (title: string, epNum: number, romajiTitle?: string, isMovie?: boolean) =>
      ipcRenderer.invoke('anime:downloads:fetchOptions', title, epNum, romajiTitle, isMovie),
    startRelease: (option: any, animeTitle: string, episodeNum: number, coverUrl?: string, animeId?: number) =>
      ipcRenderer.invoke('anime:downloads:start', option, animeTitle, episodeNum, coverUrl, animeId),
    // Shared library operations
    cancel: (id: string) => ipcRenderer.invoke('anime:downloads:cancel', id),
    list: () => ipcRenderer.invoke('anime:downloads:list'),
    delete: (path: string) => ipcRenderer.invoke('anime:downloads:delete', path),
    openFile: (path: string) => ipcRenderer.invoke('anime:downloads:openFile', path),
    getMeta: (path: string) => ipcRenderer.invoke('anime:downloads:getMeta', path),
    saveMeta: (path: string, meta: any) => ipcRenderer.invoke('anime:downloads:saveMeta', path, meta),
    getEpisodePlayback: (path: string) => ipcRenderer.invoke('anime:downloads:getEpisodePlayback', path),
    listSubtitles: (videoPath: string) =>
      ipcRenderer.invoke('anime:downloads:listSubtitles', videoPath) as Promise<{ lang: string; relativePath: string }[]>,
    onProgress: (callback: (data: any) => void) => {
      const handler = (_event: any, data: any) => callback(data)
      ipcRenderer.on('anime:downloads:progress', handler)
      return () => ipcRenderer.removeListener('anime:downloads:progress', handler)
    },
  },

  fileServer: {
    getPort: () => ipcRenderer.invoke('anime:fileServer:getPort') as Promise<number>,
    getDownloadRoot: () => ipcRenderer.invoke('anime:fileServer:getDownloadRoot') as Promise<string>,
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
  anime: animeAPI,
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
