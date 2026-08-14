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
      checkForUpdatesCustom()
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

const GITHUB_TOKEN = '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'
const REPO_OWNER = 'rao-2005'
const REPO_NAME = 'fantasyflix'

function compareVersions(a: string, b: string) {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pb[i] || 0) > (pa[i] || 0)) return -1;
  }
  return 0;
}

async function checkForUpdatesCustom() {
  sendUpdaterStatus({ state: 'checking' })
  try {
    const https = require('https')
    
    const data: any = await new Promise((resolve, reject) => {
      const options = {
        hostname: 'api.github.com',
        path: `/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`,
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${GITHUB_TOKEN}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'FantasyFlix-Updater'
        }
      }
      
      const req = https.request(options, (res: any) => {
        let body = ''
        res.on('data', (chunk: any) => { body += chunk })
        res.on('end', () => {
          if (res.statusCode === 404) return reject(new Error('No releases found.'))
          if (res.statusCode !== 200) return reject(new Error(`GitHub API returned ${res.statusCode}: ${body}`))
          try {
            resolve(JSON.parse(body))
          } catch (e) {
            reject(new Error('Failed to parse GitHub API response'))
          }
        })
      })
      
      req.on('error', (err: any) => reject(new Error(`Network error: ${err.message}`)))
      req.setTimeout(15000, () => {
        req.destroy()
        reject(new Error('Update check timed out after 15 seconds'))
      })
      req.end()
    })
    
    const latestVersion = data.tag_name
    const currentVersion = app.getVersion()
    
    if (compareVersions(latestVersion, currentVersion) <= 0) {
      sendUpdaterStatus({ state: 'not-available', version: currentVersion })
      return
    }
    
    sendUpdaterStatus({
      state: 'available',
      version: latestVersion,
      releaseNotes: data.body
    })
    
    // Auto download
    downloadUpdate(data.assets, latestVersion).catch(err => {
      sendUpdaterStatus({ state: 'error', message: sanitizeErrorMessage(err?.message) })
      log.error('[Updater] Download failed:', err)
    })
    
  } catch (err: any) {
    sendUpdaterStatus({ state: 'error', message: sanitizeErrorMessage(err?.message) })
    log.error('[Updater] Custom check failed:', err)
  }
}

async function downloadUpdate(assets: any[], version: string) {
  const currentExe = process.execPath
  const fs = require('fs')
  const path = require('path')
  const https = require('https')
  
  const isPortable = process.platform === 'win32' && (process.env.PORTABLE_EXECUTABLE_DIR || !fs.existsSync(path.join(path.dirname(currentExe), 'Uninstall FantasyFlix.exe')))
  
  let targetAsset = null
  if (process.platform === 'darwin') {
    targetAsset = assets.find(a => a.name.endsWith('-mac.zip') || a.name.endsWith('.zip'))
  } else if (isPortable) {
    targetAsset = assets.find(a => a.name.endsWith('Portable.exe'))
  } else {
    // NSIS installer
    targetAsset = assets.find(a => a.name.includes('Setup') && a.name.endsWith('.exe'))
  }
  
  if (!targetAsset) {
    throw new Error('Could not find suitable update binary in latest release.')
  }
  
  const tempDir = app.getPath('temp')
  const destPath = path.join(tempDir, targetAsset.name)
  
  const downloadAsset = (url: string, dest: string, totalBytes: number) => {
    return new Promise<void>((resolve, reject) => {
      const file = fs.createWriteStream(dest)
      let transferred = 0
      let lastTime = Date.now()
      let lastTransferred = 0
      
      const request = https.get(url, {
        headers: {
          'Authorization': `Bearer ${GITHUB_TOKEN}`,
          'Accept': 'application/octet-stream',
          'User-Agent': 'FantasyFlix-Updater'
        }
      }, (response: IncomingMessage) => {
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          https.get(response.headers.location, (redirectRes: IncomingMessage) => {
             pipeResponse(redirectRes)
          }).on('error', reject)
          return
        }
        pipeResponse(response)
      }).on('error', (err: any) => {
        fs.unlink(dest, () => {})
        reject(err)
      })
      
      function pipeResponse(res: IncomingMessage) {
        if (res.statusCode !== 200) {
           reject(new Error(`Download failed: ${res.statusCode}`))
           return
        }
        res.pipe(file)
        res.on('data', (chunk: Buffer) => {
          transferred += chunk.length
          const now = Date.now()
          if (now - lastTime >= 500) {
            const bytesPerSecond = ((transferred - lastTransferred) / (now - lastTime)) * 1000
            sendUpdaterStatus({
              state: 'downloading',
              percent: Math.round((transferred / totalBytes) * 100) || 0,
              bytesPerSecond,
              transferred,
              total: totalBytes
            })
            lastTime = now
            lastTransferred = transferred
          }
        })
        file.on('finish', () => {
          file.close(() => resolve())
        })
      }
    })
  }
  
  await downloadAsset(targetAsset.url, destPath, targetAsset.size)
  updateDownloadedFilePath = destPath
  sendUpdaterStatus({ state: 'downloaded', version })
  log.info(`[Updater] Update downloaded: v${version}`)
}

// Track whether an update has been downloaded and where the file is
let updateDownloadedFilePath: string | null = null

/**
 * For portable apps: copy the downloaded exe over the currently-running exe
 * so the NEXT launch starts the updated version instead of the old one.
 * For NSIS-installed apps, quitAndInstall handles everything.
 */
function applyPortableUpdate(isQuitting = false) {
  if (!updateDownloadedFilePath) return

  try {
    const fs = require('fs')
    const path = require('path')
    const { spawn } = require('child_process')

    // For portable electron-builder apps, PORTABLE_EXECUTABLE_FILE is the
    // REAL exe path the user double-clicks. process.execPath points to a temp
    // extraction folder, which is why overwriting it doesn't persist.
    const portableExePath = process.env.PORTABLE_EXECUTABLE_FILE
    if (!portableExePath) {
      log.error('[Updater] PORTABLE_EXECUTABLE_FILE not set — cannot determine real exe path')
      return
    }

    if (fs.existsSync(updateDownloadedFilePath)) {
      const source = updateDownloadedFilePath.replace(/\//g, '\\')
      const dest = portableExePath.replace(/\//g, '\\')
      
      const psPath = path.join(path.dirname(updateDownloadedFilePath), 'update-portable.ps1')
      const psContent = `
# Wait for the app to fully exit
while (Get-Process -Name "FantasyFlix" -ErrorAction SilentlyContinue) {
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 1

# Replace the portable exe
Copy-Item -Path "${source}" -Destination "${dest}" -Force

# Relaunch the updated app
Start-Process -FilePath "${dest}"

# Cleanup
Remove-Item -Path "${source}" -Force -ErrorAction SilentlyContinue
Remove-Item -Path $MyInvocation.MyCommand.Path -Force
`
      fs.writeFileSync(psPath, psContent)
      spawn('powershell.exe', [
        '-WindowStyle', 'Hidden',
        '-ExecutionPolicy', 'Bypass',
        '-File', psPath
      ], {
        detached: true,
        stdio: 'ignore'
      }).unref()
      
      log.info(`[Updater] Triggered PowerShell script to update portable exe: ${dest}`)
      updateDownloadedFilePath = null
      if (!isQuitting) app.quit()
    }
  } catch (err) {
    log.error('[Updater] Failed to swap portable exe:', err)
  }
}

/**
 * For macOS: Unzips the downloaded .zip file into the current .app's folder,
 * effectively replacing the application gracefully using a background script.
 */
function applyMacUpdate(isQuitting = false) {
  if (!updateDownloadedFilePath) return
  if (process.platform !== 'darwin') return

  try {
    const fs = require('fs')
    const path = require('path')
    const { spawn } = require('child_process')
    const { dialog } = require('electron')

    // On macOS, process.execPath is .../FantasyFlix.app/Contents/MacOS/FantasyFlix
    const appBundlePath = path.resolve(process.execPath, '../../..')
    
    // We check if it actually ends with .app to be safe
    if (!appBundlePath.endsWith('.app')) {
      log.error('[Updater] Mac update failed: Not running from a .app bundle')
      return
    }

    if (fs.existsSync(updateDownloadedFilePath)) {
      const scriptPath = path.join(path.dirname(updateDownloadedFilePath), 'update-mac.sh')
      const appName = path.basename(appBundlePath)
      
      const shContent = `#!/bin/bash
# Wait for the app to fully exit
sleep 3

cd "$(dirname "${updateDownloadedFilePath}")"

# Delete any old extracted app
rm -rf "${appName}"

# Unzip the new version
unzip -q "${updateDownloadedFilePath}"

# Replace the current app bundle
rm -rf "${appBundlePath}"
cp -R "${appName}" "${appBundlePath}"

# Cleanup temp files
rm -rf "${appName}"
rm "${updateDownloadedFilePath}"
rm "$0"

# Relaunch the app
open "${appBundlePath}"
`

      fs.writeFileSync(scriptPath, shContent)
      fs.chmodSync(scriptPath, '755')
      
      const { response } = dialog.showMessageBoxSync({
        type: 'info',
        buttons: ['Update Now', 'Cancel'],
        defaultId: 0,
        title: 'Update Ready',
        message: 'A new version of FantasyFlix is ready to install.',
        detail: 'To complete the update, FantasyFlix will replace the current app folder in your Applications directory. It only modifies its own FantasyFlix.app folder.'
      })
      
      if (response !== 0) {
        log.info('[Updater] User cancelled the Mac update prompt.')
        updateDownloadedFilePath = null
        return
      }
      
      spawn('bash', [scriptPath], {
        detached: true,
        stdio: 'ignore'
      }).unref()
      
      log.info(`[Updater] Triggered detached bash script to update Mac app: ${appBundlePath}`)
      updateDownloadedFilePath = null
      if (!isQuitting) app.quit()
    }
  } catch (err) {
    log.error('[Updater] Failed to apply Mac update:', err)
  }
}

/**
 * Strip sensitive information (URLs, GitHub paths, cookies, headers) from
 * updater error messages so nothing leaks to the renderer UI.
 */
function sanitizeErrorMessage(raw?: string): string {
  if (!raw) return 'An unknown error occurred.'
  const msg = raw.toLowerCase()
  if (msg.includes('404') || msg.includes('not found'))
    return 'No releases found. The developer hasn\'t published an update yet.'
  if (msg.includes('net::') || msg.includes('enotfound') || msg.includes('etimedout') || msg.includes('getaddrinfo'))
    return 'Could not reach the update server. Check your internet connection and try again.'
  if (msg.includes('sha512') || msg.includes('checksum'))
    return 'Update file is corrupted. Please try again later.'
  if (msg.includes('enospc') || msg.includes('disk'))
    return 'Not enough disk space to download the update.'
  // Fallback: strip anything that looks like a URL or header dump
  return 'Update check failed. Please try again later.'
}

// Renderer can trigger a manual check from the Settings page
ipcMain.on('updater:check', () => {
  if (!isDev) {
    checkForUpdatesCustom()
  } else {
    // In dev, simulate the "up to date" response so the UI can be tested
    setTimeout(() => sendUpdaterStatus({ state: 'not-available', version: app.getVersion() }), 1200)
  }
})

// Renderer can trigger immediate install (restarts app now instead of on next quit).
ipcMain.on('updater:install', () => {
  const fs = require('fs')
  const path = require('path')
  const isPortable = process.env.PORTABLE_EXECUTABLE_DIR || !fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall FantasyFlix.exe'))

  if (process.platform === 'darwin') {
    applyMacUpdate(false)
  } else if (isPortable) {
    applyPortableUpdate(false)
  } else {
    // For NSIS installs, use PowerShell to:
    // 1. Wait silently (no visible window) for app to fully exit
    // 2. Run the installer silently
    if (updateDownloadedFilePath) {
      const psPath = path.join(path.dirname(updateDownloadedFilePath), 'install-update.ps1')
      const logPath = path.join(path.dirname(updateDownloadedFilePath), 'install-update.log')
      const installerPath = updateDownloadedFilePath.replace(/\//g, '\\')

      const psContent = `
try {
  "Starting update at $(Get-Date)" | Out-File "${logPath}"

  # Wait for FantasyFlix to fully exit
  while (Get-Process -Name "FantasyFlix" -ErrorAction SilentlyContinue) {
    Start-Sleep -Milliseconds 500
  }
  Start-Sleep -Seconds 1

  "App exited, running installer: ${installerPath}" | Out-File "${logPath}" -Append

  # Run installer silently (per-user install does not need elevation)
  $p = Start-Process -FilePath "${installerPath}" -ArgumentList "/S","--force-run" -PassThru -Wait
  "Installer exited with code: $($p.ExitCode)" | Out-File "${logPath}" -Append

  # Cleanup
  Remove-Item -Path $MyInvocation.MyCommand.Path -Force
} catch {
  "ERROR: $_" | Out-File "${logPath}" -Append
}
`

      fs.writeFileSync(psPath, psContent)

      const { spawn } = require('child_process')
      spawn('powershell.exe', [
        '-WindowStyle', 'Hidden',
        '-ExecutionPolicy', 'Bypass',
        '-File', psPath
      ], {
        detached: true,
        stdio: 'ignore'
      }).unref()

      app.quit()
    }
  }
})


// Renderer can ask for current app version
ipcMain.handle('updater:get-version', () => app.getVersion())

// ─── App lifecycle ────────────────────────────────────────────────────────

app.whenReady().then(createWindow)

app.on('before-quit', () => {
  // When the user naturally closes the app, silently swap the portable exe
  // so the next launch starts the updated version.
  const fs = require('fs')
  const path = require('path')
  const isPortable = process.platform === 'win32' && (process.env.PORTABLE_EXECUTABLE_DIR || !fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall FantasyFlix.exe')))
  if (process.platform === 'darwin') {
    applyMacUpdate(true)
  } else if (isPortable) {
    applyPortableUpdate(true)
  }
})

app.on('window-all-closed', () => {
  win = null
  stopLanServer()
  if (process.platform !== 'darwin') app.quit()
})

