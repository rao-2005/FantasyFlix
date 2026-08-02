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

// ─── Updater Bridge ──────────────────────────────────────────────────────────
// Exposes auto-updater controls to the renderer (Settings page).
;(window as any).updaterBridge = {
  /** Ask main to check for updates right now. */
  checkForUpdates: () => ipcRenderer.send('updater:check'),

  /** Quit and install the already-downloaded update immediately. */
  installNow: () => ipcRenderer.send('updater:install'),

  /** Get the current installed app version string. */
  getVersion: (): Promise<string> => ipcRenderer.invoke('updater:get-version'),

  /**
   * Subscribe to update status events pushed from the main process.
   * Returns an unsubscribe function.
   */
  onStatus: (callback: (status: any) => void) => {
    const handler = (_: any, status: any) => callback(status)
    ipcRenderer.on('updater:status', handler)
    return () => ipcRenderer.removeListener('updater:status', handler)
  },
}

window.addEventListener('DOMContentLoaded', () => {
  const replaceText = (selector: string, text: string) => {
    const element = document.getElementById(selector)
    if (element) element.innerText = text
  }

  for (const dependency of ['chrome', 'node', 'electron']) {
    replaceText(`${dependency}-version`, process.versions[dependency] as string)
  }
})
