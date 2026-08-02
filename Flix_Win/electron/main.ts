import { app, BrowserWindow, session, ipcMain } from 'electron'
import { join } from 'path'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { autoUpdater } from 'electron-updater'
import log from 'electron-log'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import fetch from 'cross-fetch'

// ─── GPU / Video Performance (critical for smooth playback on Windows) ───────
// These must be set before app 'ready' fires.
app.commandLine.appendSwitch('enable-gpu-rasterization')
app.commandLine.appendSwitch('enable-zero-copy')
app.commandLine.appendSwitch('enable-hardware-overlays', 'single-fullscreen,single-on-top,underlay')
// Windows-native hardware video decode (D3D11) — replaces Linux-only VaapiVideoDecoder
app.commandLine.appendSwitch('enable-features', [
  'D3D11VideoDecoder',           // Windows hardware video decode via D3D11
  'D3D11NV12VideoSampling',      // NV12 format support (H.264/H.265)
  'UseSkiaRenderer',             // Skia GPU renderer instead of software
].join(','))
app.commandLine.appendSwitch('ignore-gpu-blocklist')        // override blocklist
app.commandLine.appendSwitch('enable-accelerated-video-decode')  // explicit hardware decode
// NOTE: deliberately NOT disabling the frame-rate limit or renderer
// backgrounding here. Uncapping the compositor makes the UI render at
// 300–1000fps, which cooks the CPU/GPU, causes fan spin / heat, and starves
// the video decoder on Windows (dropped frames). VSync-capped 60fps is
// correct for a video app. Per-window backgroundThrottling:false below keeps
// timers/continuity alive when the window is hidden without global cost.

const isDev = !!process.env.VITE_DEV_SERVER_URL

// In production, __dirname is dist-electron/ inside the asar.
// app.getAppPath() always resolves to the app root (where package.json lives).
const APP_ROOT = app.getAppPath()
process.env.DIST_ELECTRON = join(APP_ROOT, 'dist-electron')
process.env.DIST = join(APP_ROOT, 'dist')
process.env.VITE_PUBLIC = isDev
  ? join(APP_ROOT, 'public')
  : process.env.DIST

let win: BrowserWindow | null

const preload = join(__dirname, 'preload.js')
const devUrl = process.env.VITE_DEV_SERVER_URL
const indexHtml = join(process.env.DIST, 'index.html')

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    title: 'FantasyFlix',
    titleBarStyle: 'hidden',
    // On Windows: restore native close/min/max buttons with dark theme colors
    // On macOS: titleBarOverlay is ignored; traffic lights appear automatically
    titleBarOverlay: process.platform === 'win32' ? {
      color: '#000000',
      symbolColor: '#ffffff',
      height: 40,
    } : false,
    backgroundColor: '#000000',
    show: false,
    webPreferences: {
      preload,
      nodeIntegration: true,
      contextIsolation: false,
      webgl: true,
      // Allow embedded iframes (video providers) to autoplay
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  })

  // Show window immediately — don't wait for heavy JS to finish loading
  win.once('ready-to-show', () => {
    win?.show()
  })

  if (isDev && devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(indexHtml).catch((err) => {
      console.error('[FantasyFlix] Failed to load index.html:', err)
      console.error('[FantasyFlix] Attempted path:', indexHtml)
    })
  }

  // Open DevTools only in dev
  if (isDev) {
    win.webContents.openDevTools()
  }

  // Log any renderer-side load failures (helps debug blank screen)
  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    console.error(`[FantasyFlix] did-fail-load: ${code} ${desc} ${url}`)
  })

  // Prevent any new windows (popups / click ads) from opening
  win.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' }
  })

  // ─── Deferred heavy tasks (don't block startup) ────────────────────────
  // Wait 2 seconds after window shows, then init adblocker + auto-updater
  setTimeout(() => {
    // Ad-blocking at network level
    ElectronBlocker.fromPrebuiltAdsAndTracking(fetch).then((blocker) => {
      blocker.config.loadCosmeticFilters = false;
      blocker.enableBlockingInSession(session.defaultSession)
    }).catch((err) => {
      console.error('Failed to initialize adblocker', err)
    })

    // Auto updater: silently check on every launch (production only).
    // Updates download in the background and install the NEXT time the
    // user quits + reopens the app (no forced restarts).
    if (!isDev) {
      setupAutoUpdater()
      autoUpdater.checkForUpdates().catch((err) => {
        log.warn('[Updater] Startup check failed:', err?.message)
      })
    }
  }, 2000)
}

// ─── Continuity LAN Server ────────────────────────────────────────────────
// Lightweight HTTP server on port 47847 so mobile devices on the same WiFi
// can poll playback state directly (2s interval) instead of via Firebase (15s).

const LAN_PORT = 47847

let lanPlaybackState: Record<string, any> = {
  isPlaying: false,
  activeDeviceId: null,
  activeDeviceName: null,
  updatedAt: 0,
}

let lanDeviceId: string | null = null
let lanDeviceName: string | null = null

const lanServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  // CORS headers so any origin can fetch
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Content-Type', 'application/json')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = req.url || ''

  if (url === '/continuity/ping') {
    res.writeHead(200)
    res.end(JSON.stringify({
      ok: true,
      deviceId: lanDeviceId,
      deviceName: lanDeviceName,
    }))
    return
  }

  if (url === '/continuity/status') {
    res.writeHead(200)
    res.end(JSON.stringify(lanPlaybackState))
    return
  }

  if (url === '/continuity/transfer' && req.method === 'POST') {
    // Another device wants to take over playback
    if (win) {
      win.webContents.send('continuity:transfer-requested')
    }
    res.writeHead(200)
    res.end(JSON.stringify({ ok: true }))
    return
  }

  res.writeHead(404)
  res.end(JSON.stringify({ error: 'not found' }))
})

let lanServerRunning = false

function startLanServer() {
  if (lanServerRunning) return
  lanServer.listen(LAN_PORT, '0.0.0.0', () => {
    lanServerRunning = true
    console.log(`[Continuity] LAN server listening on port ${LAN_PORT}`)
  })
  lanServer.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Continuity] Port ${LAN_PORT} in use, LAN server disabled`)
    } else {
      console.error('[Continuity] LAN server error:', err)
    }
  })
}

function stopLanServer() {
  if (!lanServerRunning) return
  lanServer.close()
  lanServerRunning = false
}

// IPC handlers for renderer ↔ main communication
ipcMain.on('continuity:update-state', (_event, state: Record<string, any>) => {
  lanPlaybackState = { ...lanPlaybackState, ...state }
})

ipcMain.on('continuity:set-active', (_event, data: { active: boolean, deviceId?: string, deviceName?: string }) => {
  if (data.active) {
    lanDeviceId = data.deviceId || null
    lanDeviceName = data.deviceName || null
    startLanServer()
  } else {
    stopLanServer()
  }
})

// ─── Auto-Updater IPC Bridge ──────────────────────────────────────────────
// Sends a `updater:status` event to the renderer with a typed payload so the
// Settings page can display real-time update progress without polling.

type UpdaterStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available';    version: string; releaseNotes?: string }
  | { state: 'not-available'; version: string }
  | { state: 'downloading'; percent: number; bytesPerSecond: number; transferred: number; total: number }
  | { state: 'downloaded';   version: string }
  | { state: 'error';        message: string }

function sendUpdaterStatus(status: UpdaterStatus) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('updater:status', status)
  }
}

function setupAutoUpdater() {
  autoUpdater.logger = log
  // Download silently in background; apply on next quit+reopen
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => {
    sendUpdaterStatus({ state: 'checking' })
  })

  autoUpdater.on('update-available', (info) => {
    sendUpdaterStatus({
      state: 'available',
      version: info.version,
      releaseNotes: typeof info.releaseNotes === 'string'
        ? info.releaseNotes
        : undefined,
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    sendUpdaterStatus({ state: 'not-available', version: info.version })
  })

  autoUpdater.on('download-progress', (progressObj) => {
    sendUpdaterStatus({
      state: 'downloading',
      percent: Math.round(progressObj.percent),
      bytesPerSecond: progressObj.bytesPerSecond,
      transferred: progressObj.transferred,
      total: progressObj.total,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdaterStatus({ state: 'downloaded', version: info.version })
  })

  autoUpdater.on('error', (err) => {
    sendUpdaterStatus({ state: 'error', message: err?.message ?? 'Unknown error' })
    log.error('[Updater] Error:', err)
  })
}

// Renderer can trigger a manual check from the Settings page
ipcMain.on('updater:check', () => {
  if (!isDev) {
    autoUpdater.checkForUpdates().catch((err) => {
      sendUpdaterStatus({ state: 'error', message: err?.message ?? 'Check failed' })
    })
  } else {
    // In dev, simulate the "up to date" response so the UI can be tested
    setTimeout(() => sendUpdaterStatus({ state: 'not-available', version: app.getVersion() }), 1200)
  }
})

// Renderer can trigger immediate install (restarts app now instead of on next quit)
ipcMain.on('updater:install', () => {
  autoUpdater.quitAndInstall(false, true)
})

// Renderer can ask for current app version
ipcMain.handle('updater:get-version', () => app.getVersion())

// ─── App lifecycle ────────────────────────────────────────────────────────

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  win = null
  stopLanServer()
  if (process.platform !== 'darwin') app.quit()
})
