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
  }) => ipcRenderer.invoke('stream:get', params),
  fetchSubtitle: (url: string) =>
    ipcRenderer.invoke('stream:fetch-subtitle', url),
}

;(window as any).electronAPI = {
  ...((window as any).electronAPI || {}),
  updates: updatesAPI,
  vaplayer: vaplayerAPI,
  stream: streamAPI,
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
