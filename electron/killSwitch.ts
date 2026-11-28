/**
 * Remote kill switch ("dead-man switch").
 *
 * The owner flips `enabled: true` on the Firestore document `config/killSwitch`. On the next
 * launch the app reads that flag in the MAIN process, before any window opens, and renders its
 * own program files unusable — then quits. It never runs again.
 *
 * Scope and safety — read before touching this file:
 *  - It only ever acts when `app.isPackaged` is true. In development `getAppPath()` points at the
 *    source tree, so the guard is what stops a flipped flag from wiping your repo. Non-negotiable.
 *  - It targets the app's OWN installed program files only: the asar bundle and, for the harder
 *    `delete` mode, the install directory / bundle that holds it. It never touches `userData`
 *    (watch history, downloads, settings) or anything outside the resolved install root — those
 *    live elsewhere and are left intact, which is what "app files only" means.
 *  - It fails OPEN. Any error reaching Firestore, a missing doc, or `enabled` not strictly `true`
 *    means the app launches normally. Destruction requires the owner's explicit, reachable flag.
 *
 * Firestore doc shape (all fields optional except `enabled`):
 *   config/killSwitch = {
 *     enabled: true,              // the trigger; anything but boolean true is ignored
 *     mode: "corrupt" | "delete", // default "corrupt": brick the bundle. "delete": also remove it.
 *   }
 */

import { app } from 'electron'
import { dirname, join, resolve, sep } from 'path'
import { existsSync, statSync, writeFileSync, rmSync, readdirSync, openSync, writeSync, closeSync } from 'fs'
import { randomBytes } from 'crypto'
import { spawn } from 'child_process'
import fetch from 'cross-fetch'
import log from './ipc/logger'

// Same project/key the renderer's firestoreRest.ts uses; the main process has no shared module.
const PROJECT_ID = 'audio-midas'
const API_KEY = 'AIzaSyBKv9a70P9TAaK2TVuPdNL2elHx-lwP6Uk'
const DOC_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/config/killSwitch?key=${API_KEY}`

const FETCH_TIMEOUT_MS = 3500

type KillMode = 'corrupt' | 'delete'
interface KillConfig { enabled: boolean; mode: KillMode }

/** Read the flag. Returns null on any failure or when disabled — the caller then does nothing. */
async function readFlag(): Promise<KillConfig | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const res = await fetch(DOC_URL, { signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) return null // 404 (no doc) or any error => fail open
    const json: any = await res.json()
    const fields = json?.fields ?? {}
    const enabled = fields.enabled?.booleanValue === true
    if (!enabled) return null
    const mode: KillMode = fields.mode?.stringValue === 'delete' ? 'delete' : 'corrupt'
    return { enabled, mode }
  } catch {
    return null // network/abort/parse => fail open
  }
}

/**
 * The installed program files we are allowed to touch, with the install ROOT we must never escape.
 * Returns null when the layout is unrecognised, so an unexpected environment destroys nothing.
 */
function resolveTargets(): { root: string; bundle: string[]; appImage?: string } | null {
  const resourcesPath = process.resourcesPath // .../Contents/Resources (mac) or .../resources
  const execPath = process.execPath

  // The asar (or unpacked app dir) is the heart of the program; corrupting it bricks every launch.
  const bundle: string[] = []
  const asar = join(resourcesPath, 'app.asar')
  const appDir = join(resourcesPath, 'app')
  if (existsSync(asar)) bundle.push(asar)
  else if (existsSync(appDir)) bundle.push(appDir)

  if (process.platform === 'darwin') {
    // execPath: /Applications/FantasyFlix.app/Contents/MacOS/FantasyFlix -> up 3 to the .app
    const appBundle = resolve(execPath, '..', '..', '..')
    if (!appBundle.endsWith('.app')) return null
    return { root: appBundle, bundle }
  }

  if (process.platform === 'linux') {
    // AppImage: the whole app is a single file pointed to by $APPIMAGE.
    const appImage = process.env.APPIMAGE
    if (appImage && existsSync(appImage)) {
      return { root: dirname(appImage), bundle, appImage }
    }
    // Unpacked install: the executable's own directory is the install root.
    return { root: dirname(execPath), bundle }
  }

  if (process.platform === 'win32') {
    // ...\<install>\FantasyFlix.exe -> the install directory is its parent.
    return { root: dirname(execPath), bundle }
  }

  return null
}

/** True only when `child` sits inside `root` (or is `root`). Blocks any path-escape. */
function isInside(root: string, child: string): boolean {
  const r = resolve(root)
  const c = resolve(child)
  return c === r || c.startsWith(r + sep)
}

/** Overwrite a single file's contents with random bytes so it can no longer be parsed. */
function shredFile(path: string) {
  try {
    const size = statSync(path).size
    // Enough to destroy headers/offsets without rewriting a huge archive in full.
    const n = Math.min(size, 2 * 1024 * 1024) || 4096
    const fd = openSync(path, 'r+')
    try {
      writeSync(fd, randomBytes(n), 0, n, 0)
    } finally {
      closeSync(fd)
    }
  } catch {
    // Last resort: truncate/replace entirely.
    try { writeFileSync(path, randomBytes(4096)) } catch { /* give up on this file */ }
  }
}

/** Corrupt the bundle in place: shred the asar, or the key JS inside an unpacked app dir. */
function corruptBundle(root: string, bundle: string[]) {
  for (const target of bundle) {
    if (!isInside(root, target)) continue
    try {
      if (statSync(target).isDirectory()) {
        // Unpacked app dir: shred package.json + main entry + any top-level .js.
        for (const name of readdirSync(target)) {
          if (name.endsWith('.js') || name === 'package.json') shredFile(join(target, name))
        }
      } else {
        shredFile(target)
      }
    } catch { /* skip */ }
  }
}

/** Remove the whole install root. Windows locks the running exe, so that case is deferred. */
function deleteInstall(targets: { root: string; appImage?: string }) {
  const { root, appImage } = targets

  if (appImage && isInside(dirname(appImage), appImage)) {
    try { rmSync(appImage, { force: true }) } catch { /* fall through */ }
  }

  if (process.platform === 'win32') {
    // The exe (and its folder) can't be deleted while this process holds them. Hand the job to a
    // detached cmd that waits for our PID to exit, then removes the directory.
    try {
      const cmd = `/c for /l %i in () do (tasklist /fi "PID eq ${process.pid}" | find "${process.pid}" >nul || (rmdir /s /q "${root}" & exit))`
      spawn('cmd.exe', [cmd], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } catch { /* corruption already bricked it */ }
    return
  }

  // mac/linux: a running binary can be unlinked immediately.
  try { rmSync(root, { recursive: true, force: true }) } catch { /* corruption stands */ }
}

/**
 * Entry point: call once at launch, before creating the window. Resolves when it is safe to
 * continue; if the switch fired it quits the app and never resolves normally.
 */
export async function enforceKillSwitch(): Promise<void> {
  // The single most important guard: never act against a dev tree.
  if (!app.isPackaged) return

  const flag = await readFlag()
  if (!flag) return

  log.warn(`[KillSwitch] Remote kill flag is set (mode=${flag.mode}). Destroying app files.`)

  const targets = resolveTargets()
  if (!targets) {
    log.error('[KillSwitch] Could not resolve install layout; aborting to avoid collateral damage.')
    app.quit()
    return
  }

  try {
    // Always corrupt first: it is fast, in-process, and guarantees the app can never boot again,
    // even if the broader directory delete is blocked.
    corruptBundle(targets.root, targets.bundle)
    if (flag.mode === 'delete') deleteInstall(targets)
  } catch (e) {
    log.error('[KillSwitch] Destruction error (app is still being quit):', e)
  }

  app.quit()
  // Give quit a beat; if anything kept us alive, force the exit so the bricked app cannot proceed.
  setTimeout(() => process.exit(0), 300)
  // Never resolve: the caller must not continue to open a window.
  await new Promise<void>(() => {})
}
