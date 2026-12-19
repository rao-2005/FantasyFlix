// Side-effect import, and deliberately first: devUserData.ts performs the dev
// userData redirect, and module bodies run in import order. It has to land
// before any module that computes a userData path at its top level.
import { isDev } from './devUserData';

import { app, BrowserWindow, session, ipcMain, shell, Menu, nativeImage } from 'electron'
import { join } from 'path'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { homedir } from 'os'

// Ensure application name is consistently FantasyFlix across all platforms & menus
app.name = 'FantasyFlix'
app.setName('FantasyFlix')
// Stable Windows taskbar identity (grouping, pinned icon) — matches build.appId.
if (process.platform === 'win32') app.setAppUserModelId('com.flix.win')
// Stable Linux desktop/Wayland app_id so GNOME/Zorin/KDE match fantasyflix.desktop.
if (process.platform === 'linux' && typeof (app as any).setDesktopName === 'function') {
  (app as any).setDesktopName('fantasyflix.desktop')
}

import log from './ipc/logger'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import fetch from 'cross-fetch'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { setupUpdaterIPC, handleBeforeQuit, teardownUpdater } from './ipc/updater'
import { setupStreamExtractorIPC } from './ipc/streamExtractor'
import { setupDownloadManagerIPC } from './ipc/downloadManager'
import { setupAnimeExtractorIPC } from './ipc/anime/animeExtractor'
import { setupAnimeDownloadsIPC } from './ipc/anime/animeDownloads'
import { createLocalFileServer } from './ipc/anime/localFileServer'
import { DOWNLOAD_ROOT as ANIME_DOWNLOAD_ROOT } from './ipc/anime/downloadRegistry'
import { setupDeviceInfoIPC } from './ipc/deviceInfo'
import { setupWatchPartyCloseIPC, holdCloseForWatchParty, holdQuitForWatchParty } from './ipc/watchPartyClose'
import { installPermissionLockdown, configurePermissionPolicy, setupPermissionsIPC } from './ipc/permissions'
import { enforceKillSwitch } from './killSwitch'

// A two-finger sideways swipe on a trackpad is Chromium's "overscroll history navigation", which
// walks the app back a page. In a media app that gesture lands constantly while scrolling a row of
// posters sideways, throwing the viewer out of what they were browsing. Turning the feature off
// stops the navigation while leaving ordinary horizontal scrolling untouched.
app.commandLine.appendSwitch('disable-features', 'OverscrollHistoryNavigation')

// On macOS the switch above is not the whole story: AppKit reports the swipe through the
// `AppleEnableSwipeNavigateWithScrolls` user default, and while that is on, Chromium still
// performs the back navigation. Turning it off for THIS app only (the bundle id, never the
// global domain) leaves the rest of the system's gestures exactly as the user set them.
if (process.platform === 'darwin') {
  try {
    const { execFile } = require('node:child_process') as typeof import('node:child_process')
    execFile('defaults', ['write', app.getName(), 'AppleEnableSwipeNavigateWithScrolls', '-bool', 'false'], () => {})
    const bundleId = (app as any).getBundleId?.()
    if (bundleId) {
      execFile('defaults', ['write', bundleId, 'AppleEnableSwipeNavigateWithScrolls', '-bool', 'false'], () => {})
    }
  } catch {
    // Best effort only: the CSS `overscroll-behavior` rules still hold the line.
  }
}

// ─── GPU / Video Performance (critical for smooth playback on Windows) ───────
// These must be set before app 'ready' fires.
app.commandLine.appendSwitch('enable-gpu-rasterization')
if (process.platform !== 'win32') {
  // On Windows these are already Chromium's behaviour (D3D11 shared textures, DirectComposition),
  // and forcing them on a flaky virtual GPU driver is a crash risk, so they stay off there.
  app.commandLine.appendSwitch('enable-zero-copy')
  app.commandLine.appendSwitch('enable-hardware-overlays', 'single-fullscreen,single-on-top,underlay')
}
// NOTE: do NOT add disable-gpu-process-crash-limit. On a VM whose driver keeps crashing the GPU
// process it makes the window sit blank forever; the default (fall back to software after 3
// crashes) is what keeps the app usable.
// Platform-specific hardware video decoding features
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('enable-features', [
    'D3D11VideoDecoder',           // Windows hardware video decode via D3D11
    'D3D11NV12VideoSampling',      // NV12 format support (H.264/H.265)
    'UseSkiaRenderer',             // Skia GPU renderer instead of software
    'PlatformHEVCDecoderSupport',  // Hardware HEVC/H.265 decode support
  ].join(','))
} else if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', [
    'VaapiVideoDecoder',           // Linux hardware video decode via VA-API
    'VaapiIgnoreDriverChecks',     // Allow VA-API on various Linux GPU drivers
    'CanvasOopRasterization',      // Out-of-process rasterization
    'UseSkiaRenderer',             // Skia GPU renderer
    'PlatformHEVCDecoderSupport',  // Hardware HEVC decode support
  ].join(','))
} else {
  app.commandLine.appendSwitch('enable-features', [
    'UseSkiaRenderer',
    'PlatformHEVCDecoderSupport',
  ].join(','))
}
if (process.platform === 'win32') {
  // Pin ANGLE to Direct3D 11 so Chromium never settles on a slower/software backend.
  app.commandLine.appendSwitch('use-angle', 'd3d11')
}
app.commandLine.appendSwitch('ignore-gpu-blocklist')        // override blocklist
app.commandLine.appendSwitch('enable-accelerated-video-decode')  // explicit hardware decode
// NOTE: deliberately NOT disabling the frame-rate limit or renderer
// backgrounding here. Uncapping the compositor makes the UI render at
// 300–1000fps, which cooks the CPU/GPU, causes fan spin / heat, and starves
// the video decoder on Windows (dropped frames). VSync-capped 60fps is
// correct for a video app. Per-window backgroundThrottling:false below keeps
// timers/continuity alive when the window is hidden without global cost.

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

// No web page we load may ever prompt the user for a permission. Installed at module load, so it
// is in place before the first window or extraction session is created. See ipc/permissions.ts.
configurePermissionPolicy({ mainWindow: () => win, devUrl })
installPermissionLockdown()
const indexHtml = join(process.env.DIST, 'index.html')

// ─── Single instance ─────────────────────────────────────────────────────────
// The macOS update helper relaunches the app right after swapping the bundle, so
// a user clicking the dock icon during that window would otherwise start a second
// instance racing the first over the same userData directory.
function acquireSingleInstanceLock(): boolean {
  let got = app.requestSingleInstanceLock()
  // Relaunched by "Quit & Update": the old instance may still be shutting down and holding the
  // lock. Wait for it (up to 10s) instead of exiting, or the app never comes back.
  if (!got && process.env.FF_UPDATE_RELAUNCH === '1') {
    const sleeper = new Int32Array(new SharedArrayBuffer(4))
    for (let i = 0; i < 40 && !got; i++) {
      Atomics.wait(sleeper, 0, 0, 250)
      got = app.requestSingleInstanceLock()
    }
  }
  delete process.env.FF_UPDATE_RELAUNCH
  return got
}

const gotSingleInstanceLock = acquireSingleInstanceLock()

if (!gotSingleInstanceLock) {
  log.warn('[Main] Another instance is already running — quitting this one')
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
}

// Packaged builds only contain dist/ and dist-electron/ (see "files" in package.json), so
// build/icon.png and public/icon.png do not exist inside app.asar. The old lookup therefore
// resolved to a missing file and Windows showed a black taskbar icon. dist/icon.png is the
// copy Vite makes from public/, and is always present when packaged.
const appIconPath = [
  join(process.env.DIST!, 'icon.png'),
  join(APP_ROOT, 'build', 'icon.png'),
  join(APP_ROOT, 'public', 'icon.png'),
].find((p) => existsSync(p)) ?? join(APP_ROOT, 'build', 'icon.png');

function getWindowIcon(): Electron.NativeImage | string {
  if (process.platform === 'linux' && existsSync(appIconPath)) {
    const img = nativeImage.createFromPath(appIconPath)
    if (!img.isEmpty()) return img.resize({ width: 256, height: 256 })
  }
  return appIconPath
}

function ensureLinuxDesktopEntry(): void {
  if (process.platform !== 'linux' || !app.isPackaged) return
  if (existsSync('/usr/share/applications/fantasyflix.desktop')) return
  if (!existsSync(appIconPath)) return
  try {
    const xdgData = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
    const iconDir = join(xdgData, 'icons', 'hicolor', '512x512', 'apps')
    const appDir = join(xdgData, 'applications')
    const iconDest = join(iconDir, 'fantasyflix.png')
    const desktopDest = join(appDir, 'fantasyflix.desktop')
    mkdirSync(iconDir, { recursive: true })
    mkdirSync(appDir, { recursive: true })
    writeFileSync(iconDest, readFileSync(appIconPath))
    // The tar.gz launches through a wrapper script beside the real binary (scripts/afterPack.js).
    const execTarget = process.env.APPIMAGE || process.execPath.replace(/\.bin$/, '')
    const desktopContent = [
      '[Desktop Entry]',
      'Name=FantasyFlix',
      'Comment=Stream movies and TV shows with real-time watch party and custom video player.',
      `Exec="${execTarget}" %U`,
      `Icon=${iconDest}`,
      'Terminal=false',
      'Type=Application',
      'Categories=AudioVideo;Video;Player;',
      'StartupWMClass=FantasyFlix',
      'StartupNotify=true',
      '',
    ].join('\n')
    writeFileSync(desktopDest, desktopContent)
  } catch (err) {
    log.warn('[Main] Failed to register Linux desktop entry:', err)
  }
}

function createWindow() {
  if (!gotSingleInstanceLock) {
    log.warn('[Main] Skipping startup — this is the losing second instance')
    return
  }

  win = new BrowserWindow({
    icon: getWindowIcon(),
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    title: 'FantasyFlix',
    autoHideMenuBar: true,
    ...(process.platform !== 'linux' ? {
      titleBarStyle: 'hidden' as const,
      // On Windows: restore native close/min/max buttons with dark theme colors
      // On macOS: titleBarOverlay is ignored; traffic lights appear automatically
      titleBarOverlay: process.platform === 'win32' ? {
        color: '#000000',
        symbolColor: '#ffffff',
        height: 40,
      } : false,
    } : {
      frame: true,
    }),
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
      // Needed so that file:// origin can embed YouTube/nocookie iframes
      // without cross-origin security errors (Error 153 / black player).
      webSecurity: false,
    },
  })

  holdCloseForWatchParty(win)

  // Ctrl/Cmd+Shift+G opens Chromium's own GPU report (chrome://gpu) for diagnosing lag.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.shift && (input.control || input.meta) && input.key.toLowerCase() === 'g') {
      event.preventDefault()
      const gpuWin = new BrowserWindow({ width: 1000, height: 800, title: 'GPU' })
      gpuWin.setMenuBarVisibility(false)
      void gpuWin.loadURL('chrome://gpu')
    }
  })

  // Show window immediately — don't wait for heavy JS to finish loading
  win.once('ready-to-show', () => {
    win?.show()
  })

  if (isDev && devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(indexHtml).catch((err) => {
      log.error('[FantasyFlix] Failed to load index.html:', err)
      log.error('[FantasyFlix] Attempted path:', indexHtml)
    })
  }

  // Open DevTools only in dev
  if (isDev) {
    win.webContents.openDevTools()
  }

  // Log any renderer-side load failures (helps debug blank screen)
  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    log.error(`[FantasyFlix] did-fail-load: ${code} ${desc} ${url}`)
  })

  // Forward renderer console errors to main log
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      log.warn(`[Renderer] [L${level}] ${message} (${sourceId}:${line})`)
    }
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`[Renderer] Render process gone: reason=${details.reason} exitCode=${details.exitCode}`)
  })

  // Prevent any new windows (popups / click ads) from opening
  win.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' }
  })

  // ─── Deferred heavy tasks (don't block startup) ────────────────────────
  // Wait 2 seconds after window shows, then init adblocker
  setTimeout(() => {
    // Ad-blocking at network level.
    // YouTube domains are whitelisted so the player config and video
    // segments are never blocked (which would cause Error 153 / blank player).
    ElectronBlocker.fromPrebuiltAdsAndTracking(fetch).then((blocker) => {
      blocker.enableBlockingInSession(session.defaultSession)
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*', '*://*.ytimg.com/*', '*://*.googlevideo.com/*'] },
        (_details, callback) => callback({ cancel: false })
      )
    }).catch((err) => {
      log.error('Failed to initialize adblocker', err)
    })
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
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')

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
    // Another device wants to take over playback. Read the (small) JSON body
    // to learn who's taking over, then notify the renderer so it can hard-stop.
    let body = ''
    req.on('data', (chunk: any) => { body += chunk })
    req.on('end', () => {
      let byName: string | undefined
      try { byName = body ? JSON.parse(body)?.byName : undefined } catch {}
      if (win) {
        win.webContents.send('continuity:transfer-requested', { byName })
      }
      res.writeHead(200)
      res.end(JSON.stringify({ ok: true }))
    })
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
    log.info(`[Continuity] LAN server listening on port ${LAN_PORT}`)
  })
  lanServer.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      log.warn(`[Continuity] Port ${LAN_PORT} in use, LAN server disabled`)
    } else {
      log.error('[Continuity] LAN server error:', err)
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

// ─── App lifecycle ────────────────────────────────────────────────────────

// GPU diagnostics: the renderer reads this to drop CPU-expensive effects only when there is
// genuinely no GPU compositing, and it is written to the log so a lagging machine can be checked.
ipcMain.handle('gpu:status', async () => {
  let info: any = null
  try { info = await app.getGPUInfo('basic') } catch {}
  return { features: app.getGPUFeatureStatus(), info }
})

// A crashing GPU process is the usual reason Chromium silently drops to software rendering.
app.on('child-process-gone', (_e, details) => {
  if (details.type === 'GPU') log.error(`[GPU] process gone: reason=${details.reason} exitCode=${details.exitCode}`)
})

// Downloaded anime is read and seeked over a loopback HTTP server, not file://: its
// episodes are HLS playlists whose relative segment URLs, ranges and on-the-fly MPEG-TS
// remux a plain file URL cannot serve. Bound to 127.0.0.1 on a random port, and refuses any
// path that resolves outside the anime download root.
let animeFileServerPort = 0
async function startAnimeFileServer(): Promise<void> {
  const server = createLocalFileServer(ANIME_DOWNLOAD_ROOT)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  animeFileServerPort = (server.address() as any).port
  log.info(`[FileServer] Anime file server on http://127.0.0.1:${animeFileServerPort}`)
  ipcMain.handle('anime:fileServer:getPort', () => animeFileServerPort)
  ipcMain.handle('anime:fileServer:getDownloadRoot', () => ANIME_DOWNLOAD_ROOT)
  app.on('before-quit', () => {
    server.close()
    server.closeAllConnections()
  })
}

app.whenReady().then(async () => {
  log.info('[Main] app.whenReady fired')

  // Remote dead-man switch. Runs before anything else opens a window: if the owner has flipped the
  // flag, this destroys the app's own program files and quits, and never resolves. Fails open on
  // any error, and is a no-op in development (see enforceKillSwitch).
  await enforceKillSwitch()

  ensureLinuxDesktopEntry()
  setTimeout(async () => {
    try {
      const info: any = await app.getGPUInfo('basic')
      const dev = info?.gpuDevice?.find((d: any) => d.active) ?? info?.gpuDevice?.[0]
      log.info('[GPU] features:', JSON.stringify(app.getGPUFeatureStatus()))
      log.info('[GPU] active device:', JSON.stringify(dev), 'renderer:', info?.auxAttributes?.glRenderer)
    } catch (e) {
      log.warn('[GPU] could not read GPU info:', e)
    }
  }, 4000)

  if (process.platform === 'darwin') {
    app.setAboutPanelOptions({
      applicationName: 'FantasyFlix',
      applicationVersion: app.getVersion(),
      version: app.getVersion(),
      copyright: 'Copyright © 2026 Fantasy Group',
      credits: 'Fantasy Group',
      iconPath: appIconPath,
    })

    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'FantasyFlix',
        submenu: [
          { role: 'about', label: 'About FantasyFlix' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide', label: 'Hide FantasyFlix' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit', label: 'Quit FantasyFlix' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Window',
        submenu: [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' },
        ],
      },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))

    // Packaged macOS builds already use the rounded bundle Resources/icon.icns; overriding it with
    // the flat square dist/icon.png turns the Dock icon square. Only set it in unpackaged dev runs.
    if (!app.isPackaged && app.dock) {
      try {
        const devDockIcon = join(APP_ROOT, 'build', 'icon.icns')
        app.dock.setIcon(existsSync(devDockIcon) ? devDockIcon : appIconPath)
      } catch (err) {
        log.warn('[Main] Failed to set dock icon:', err)
      }
    }
  }

  // ─── YouTube embed fix (Error 153) ───────────────────────────────────────
  // In production, the app loads from file:// which YouTube rejects as an
  // invalid embed origin, causing Error 153.
  // Fix 1: Spoof Referer + Origin + User-Agent on ALL YouTube-related requests.
  const YT_URLS = [
    '*://*.youtube.com/*',
    '*://*.youtube-nocookie.com/*',
    '*://*.ytimg.com/*',
    '*://*.googlevideo.com/*',
    '*://*.googleusercontent.com/*',
    '*://*.gstatic.com/*',
  ]
  const CHROME_UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: YT_URLS },
    (details, callback) => {
      const headers = { ...details.requestHeaders }
      headers['Referer'] = 'https://www.youtube.com/'
      headers['Origin'] = 'https://www.youtube.com'
      headers['User-Agent'] = CHROME_UA_WIN
      callback({ requestHeaders: headers })
    }
  )

  // Fix 2: Strip X-Frame-Options and loosen CSP from YouTube responses.
  // YouTube sends X-Frame-Options: SAMEORIGIN and a restrictive frame-ancestors
  // CSP that blocks the iframe when loaded from file://. We remove those headers
  // so the renderer can display the embed without a security violation.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: YT_URLS },
    (details, callback) => {
      const headers: Record<string, string | string[]> = { ...details.responseHeaders }
      // Remove frame-blocking headers (case-insensitive keys may vary)
      for (const key of Object.keys(headers)) {
        const lk = key.toLowerCase()
        if (lk === 'x-frame-options') {
          delete headers[key]
        } else if (lk === 'content-security-policy' || lk === 'content-security-policy-report-only') {
          // Strip frame-ancestors directive so our iframe is not blocked
          const cspVal = headers[key]
          const csp = (Array.isArray(cspVal) ? cspVal[0] : cspVal) as string
          const relaxed = csp.replace(/frame-ancestors[^;]*(;|$)/gi, '').trim()
          if (relaxed) {
            headers[key] = relaxed
          } else {
            delete headers[key]
          }
        }
      }
      callback({ responseHeaders: headers })
    }
  )

  // Register updater IPC BEFORE creating the window so the renderer never
  // calls an unregistered channel.
  setupUpdaterIPC()
  setupStreamExtractorIPC()
  setupDownloadManagerIPC()
  // Anime lives beside the movie pipeline, not inside it: its own `anime:` channels, its own
  // download root and its own sniffer queue. Registered before the window opens so the
  // renderer never calls an unregistered channel.
  setupAnimeExtractorIPC()
  setupAnimeDownloadsIPC()
  await startAnimeFileServer()
  setupDeviceInfoIPC()
  setupWatchPartyCloseIPC()

  // Permissions: the policy (installed above) refuses every request from web content and lets
  // only the app's own window use the microphone/camera for watch-party calls. This registers
  // the Settings panel's status / request / revoke / open-settings handlers.
  setupPermissionsIPC()

  createWindow()

  // macOS: re-create window when dock icon is clicked
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

// Graceful shutdown
app.on('before-quit', (event) => {
  // A hosted watch party is closed first; the quit then runs again.
  if (holdQuitForWatchParty(win, event)) return
  log.info('[Main] App is quitting…')
  // When the user naturally closes the app, trigger the macOS bundle swap so
  // the next launch starts the updated version (install-on-quit path).
  handleBeforeQuit()
})

app.on('will-quit', () => {
  teardownUpdater()
})

app.on('window-all-closed', () => {
  win = null
  stopLanServer()
  if (process.platform !== 'darwin') app.quit()
})

process.on('uncaughtException', (err) => {
  log.error('[Main] Uncaught exception:', err)
})

process.on('unhandledRejection', (reason) => {
  log.error('[Main] Unhandled rejection:', reason)
})
