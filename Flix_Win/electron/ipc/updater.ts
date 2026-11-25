/**
 * updater.ts — cross-platform auto-update orchestration (main process).
 *
 * Two very different mechanisms sit behind one state machine, because the
 * platforms have genuinely different constraints:
 *
 *   Windows — electron-updater (NSIS). Battle-tested: differential downloads via
 *             .blockmap (an update moves ~15 MB instead of 100 MB) and the silent
 *             installer. It verifies sha512 from latest.yml itself.
 *
 *   macOS   — a custom updater (updaterMac.ts). Squirrel.Mac refuses to update a
 *             fully unsigned app and electron-updater exposes no opt-out, so we
 *             download the release .zip and swap the bundle ourselves.
 *             See the header of updaterMac.ts for the full explanation.
 *
 * Both publish the same `UpdateState` to the renderer over the `update:state`
 * channel, so the UI is platform-agnostic.
 */

import { app, ipcMain, BrowserWindow } from 'electron';
import { requireFromMain } from '../lazyRequire';
import fs from 'fs';
import path from 'path';
import log from './logger';
import * as mac from './updaterMac';

// ─── Release feed ────────────────────────────────────────────────────────────
// Points at the PUBLIC releases repo so the app can read releases without
// shipping a GitHub token inside the bundle.
const OWNER = 'rao-2005';
const REPO = 'FantasyFlix-Releases';

// ─── Timing ──────────────────────────────────────────────────────────────────
/** Long enough that the update check never competes with startup network work. */
const FIRST_CHECK_DELAY_MS = 12_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

// ─── Types ───────────────────────────────────────────────────────────────────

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
  /** 'auto' = we install it; 'manual' = we can only open the download page. */
  installMode: 'auto' | 'manual';
  /** Human-readable explanation for installMode === 'manual'. */
  manualReason: string | null;
  platform: string;
  /** True when running unpackaged (dev), where updates are inert. */
  isDev: boolean;
}

/** Only the parts worth surviving a restart. */
interface PersistedUpdateState {
  autoCheck: boolean;
  lastCheckedAt: number | null;
}

const DEFAULT_PERSISTED: PersistedUpdateState = {
  autoCheck: true,
  lastCheckedAt: null,
};

// ─── Module state ────────────────────────────────────────────────────────────

let persisted: PersistedUpdateState = { ...DEFAULT_PERSISTED };
let state: UpdateState = buildInitialState();
let checkTimer: ReturnType<typeof setInterval> | null = null;
let firstCheckTimer: ReturnType<typeof setTimeout> | null = null;
let checkInFlight = false;

/**
 * Set to true when the user clicks "Later" on any prompt.
 * Background checks still run, but will NOT push available/ready state to the
 * renderer — the user has explicitly said "not now" for this session.
 * Reset to false only when the user manually clicks "Check for Updates".
 */
let sessionPostponed = false;

// Windows path
let euUpdater: any = null;
let euReady = false;

// macOS path
let macDownloadHandle: mac.DownloadHandle | null = null;
let stagedApp: string | null = null;
let availableMacRelease: mac.MacRelease | null = null;

/**
 * Version of the update currently downloaded (Windows) or extracted (macOS) and
 * waiting to be installed, on either platform.
 */
let stagedVersion: string | null = null;

function buildInitialState(): UpdateState {
  return {
    status: 'idle',
    currentVersion: app.getVersion(),
    latestVersion: null,
    releaseNotes: null,
    releaseUrl: null,
    progress: null,
    error: null,
    lastCheckedAt: persisted.lastCheckedAt,
    autoCheck: true,
    installMode: 'auto',
    manualReason: null,
    platform: process.platform,
    isDev: !app.isPackaged,
  };
}

function stateFilePath(): string {
  return path.join(app.getPath('userData'), 'update-state.json');
}

function loadPersisted(): PersistedUpdateState {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFilePath(), 'utf8'));
    return {
      autoCheck: typeof parsed?.autoCheck === 'boolean' ? parsed.autoCheck : DEFAULT_PERSISTED.autoCheck,
      lastCheckedAt: typeof parsed?.lastCheckedAt === 'number' ? parsed.lastCheckedAt : null,
    };
  } catch {
    // Missing or corrupt file — defaults are correct on first run.
    return { ...DEFAULT_PERSISTED };
  }
}

function savePersisted(): void {
  try {
    fs.mkdirSync(path.dirname(stateFilePath()), { recursive: true });
    fs.writeFileSync(stateFilePath(), JSON.stringify(persisted, null, 2), 'utf8');
  } catch (err: any) {
    log.warn('[Updater] Could not persist update state:', err?.message ?? err);
  }
}

function getMainWindow(): BrowserWindow | null {
  const windows = BrowserWindow.getAllWindows();
  return windows.length > 0 ? windows[0] : null;
}

function broadcast(force = false): void {
  const win = getMainWindow();
  if (!win || win.isDestroyed()) return;
  // Don't push available/ready noise to the renderer after the user said Later.
  // Terminal/progress states (downloading, extracting, error, up-to-date) always go through.
  if (!force && sessionPostponed) {
    const blockedStatuses: UpdateState['status'][] = ['available', 'ready'];
    if (blockedStatuses.includes(state.status)) return;
  }
  win.webContents.send('update:state', state);
}

function patch(next: Partial<UpdateState>, force = false): void {
  state = { ...state, ...next };
  broadcast(force);
}

export function getState(): UpdateState {
  return state;
}

// ─── Support check ───────────────────────────────────────────────────────────

function isSupported(): boolean {
  // A dev build has no app-update.yml and Squirrel/NSIS would both refuse it.
  // FF_FORCE_UPDATE_TEST=1 lets the check flow be exercised from `npm run dev`.
  if (!app.isPackaged && process.env.FF_FORCE_UPDATE_TEST !== '1') return false;
  return process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux';
}

function computeInstallMode(): { mode: 'auto' | 'manual'; reason: string | null } {
  // The portable .exe unpacks itself into %TEMP% on every launch. Running the NSIS
  // setup from it installs a SECOND, separate copy: the installed one gets updated
  // while the portable file the user actually launches stays on the old version and
  // offers the same update forever. Never self-install from a portable build.
  if (process.platform === 'win32' && process.env.PORTABLE_EXECUTABLE_FILE) {
    return {
      mode: 'manual',
      reason: 'This is the portable build. Download the new portable .exe and replace this file.',
    };
  }

  if (process.platform === 'darwin') {
    const { ok, reason } = mac.canSelfUpdate();
    return ok ? { mode: 'auto', reason: null } : { mode: 'manual', reason };
  }
  if (process.platform === 'linux') {
    const isAppImage = !!process.env.APPIMAGE;
    if (!isAppImage) {
      return {
        mode: 'manual',
        reason: 'Auto-update is supported on AppImage. For deb/tar packages, please download the latest release.',
      };
    }
    return { mode: 'auto', reason: null };
  }
  return { mode: 'auto', reason: null };
}

// ─── Windows: electron-updater ───────────────────────────────────────────────

async function getUpdater(): Promise<any> {
  if (euReady) return euUpdater;

  // Required, not imported — `await import()` cannot resolve inside app.asar and
  // the updater would never load in a packaged Windows build. See lazyRequire.ts.
  const mod: any = requireFromMain('electron-updater');
  const updater = mod?.autoUpdater ?? mod?.default?.autoUpdater;
  if (!updater) throw new Error('electron-updater did not export autoUpdater');

  // Always point the updater at the release feed explicitly. electron-builder only writes
  // resources/app-update.yml for installer targets, so a portable build has none and the
  // check died with "ENOENT ... resources\\app-update.yml".
  updater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO });

  updater.logger = log;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true; // "Later" + quit → next launch is the new version
  updater.allowPrerelease = false;
  updater.on('checking-for-update', () => patch({ status: 'checking', error: null }));

  updater.on('update-available', (info: any) => {
    const version = String(info?.version ?? '');
    stagedVersion = null;
    const { mode, reason } = computeInstallMode();
    patch({
      status: 'available',
      latestVersion: version,
      releaseNotes: typeof info?.releaseNotes === 'string' ? info.releaseNotes : null,
      releaseUrl: `https://github.com/${OWNER}/${REPO}/releases/tag/v${version}`,
      installMode: mode,
      manualReason: reason,
      error: null,
      progress: null,
    });
  });

  updater.on('update-not-available', () => {
    patch({ status: 'up-to-date', latestVersion: null, progress: null, error: null });
  });

  updater.on('download-progress', (p: any) => {
    const percent = Number(p?.percent ?? 0);
    const total = Number(p?.total ?? 0);
    let transferred = Number(p?.transferred ?? 0);
    if ((!transferred || transferred <= 0) && percent > 0 && total > 0) {
      transferred = Math.round((percent / 100) * total);
    }
    const bytesPerSecond = Number(p?.bytesPerSecond ?? 0);

    patch({
      status: 'downloading',
      progress: {
        percent,
        transferred,
        total,
        bytesPerSecond,
      },
    });
  });

  updater.on('update-downloaded', (info: any) => {
    const version = String(info?.version ?? state.latestVersion ?? '');
    stagedVersion = version || null;

    updater.autoInstallOnAppQuit = true;

    patch({
      status: 'ready',
      progress: null,
      latestVersion: version,
      error: null,
    });
  });

  updater.on('error', (err: any) => {
    patch({ status: 'error', error: err?.message ?? String(err), progress: null });
  });

  euUpdater = updater;
  euReady = true;
  return euUpdater;
}

// ─── macOS: custom updater ───────────────────────────────────────────────────

async function checkMac(): Promise<void> {
  const result = await mac.checkForUpdate(OWNER, REPO, app.getVersion());
  availableMacRelease = null;

  if (result.kind === 'current') {
    patch({ status: 'up-to-date', latestVersion: null, progress: null, error: null });
    return;
  }

  if (result.kind === 'no-asset') {
    // A newer release exists but has no build for this machine — an Intel Mac, or
    // an asset that was renamed or failed to upload.
    log.info(`[Updater/mac] v${result.version} has no build for ${process.arch} — manual download only`);

    patch({
      status: 'available',
      latestVersion: result.version,
      releaseNotes: null,
      releaseUrl: `https://github.com/${OWNER}/${REPO}/releases/latest`,
      installMode: 'manual',
      manualReason: `v${result.version} is available. Click below to download the update.`,
      error: null,
    });
    return;
  }

  const release = result.release;
  availableMacRelease = release;
  const { mode, reason } = computeInstallMode();

  patch({
    status: 'available',
    latestVersion: release.version,
    releaseNotes: release.releaseNotes,
    releaseUrl: release.releaseUrl,
    installMode: mode,
    manualReason: reason,
    error: null,
  });

  if (mode === 'manual') {
    log.info(`[Updater/mac] Manual install only: ${reason}`);
    return;
  }
}

async function downloadMacRelease(release: mac.MacRelease): Promise<void> {
  const handle: mac.DownloadHandle = { aborted: false };
  macDownloadHandle = handle;

  const zipPath = path.join(mac.stagingRoot(), mac.safeVersionDir(release.version), release.assetName);

  patch({
    status: 'downloading',
    progress: { percent: 0, transferred: 0, total: release.assetSize, bytesPerSecond: 0 },
  });

  // Retry up to 3 times on transient network failures.
  const MAX_RETRIES = 3;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    if (handle.aborted) return;
    try {
      if (attempt > 1) {
        log.info(`[Updater/mac] Download retry ${attempt}/${MAX_RETRIES}…`);
        patch({
          status: 'downloading',
          progress: { percent: 0, transferred: 0, total: release.assetSize, bytesPerSecond: 0 },
          error: null,
        });
      }
      await mac.downloadRelease(release, zipPath, handle, (progress) => {
        const total = progress.total || release.assetSize || 0;
        let transferred = progress.transferred;
        if ((!transferred || transferred <= 0) && progress.percent > 0 && total > 0) {
          transferred = Math.round((progress.percent / 100) * total);
        }
        patch({ progress: { ...progress, total, transferred } });
      });
      lastError = null;
      break; // success — exit retry loop
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const msg = lastError.message;
      const isTransient =
        msg.includes('stalled') ||
        msg.includes('TIMED_OUT') ||
        msg.includes('ERR_NETWORK') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ECONNABORTED');
      log.warn(`[Updater/mac] Download attempt ${attempt} failed: ${msg}`);
      if (!isTransient || attempt === MAX_RETRIES) break;
      await new Promise((r) => setTimeout(r, 5_000));
    }
  }
  if (lastError) throw lastError;

  patch({ status: 'extracting', progress: null });

  stagedApp = await mac.extractRelease(zipPath, release.version);
  stagedVersion = release.version;

  // Best-effort: the zip has served its purpose once extracted.
  try {
    fs.rmSync(zipPath, { force: true });
  } catch {
    /* staging dir is cleaned by the swap helper anyway */
  }

  patch({ status: 'ready', progress: null, error: null });
  log.info(`[Updater/mac] v${release.version} staged and ready to install`);
}

// ─── Public operations ───────────────────────────────────────────────────────

export async function checkForUpdates(): Promise<UpdateState> {
  if (!isSupported()) return state;

  // Never disturb an in-flight download or a staged, ready-to-install update.
  if (checkInFlight || state.status === 'downloading' || state.status === 'extracting' || state.status === 'ready') {
    return state;
  }

  checkInFlight = true;
  patch({ status: 'checking', error: null });

  try {
    if (process.platform === 'win32' || process.platform === 'linux') {
      const updater = await getUpdater();
      await updater.checkForUpdates();
      if (state.status === 'checking') {
        patch({ status: 'up-to-date', latestVersion: null });
      }
    } else {
      await checkMac();
    }

    persisted.lastCheckedAt = Date.now();
    savePersisted();
    patch({ lastCheckedAt: persisted.lastCheckedAt });
  } catch (err: any) {
    const message = err?.message ?? String(err);
    log.error('[Updater] Check failed:', message);
    patch({ status: 'error', error: message, progress: null });
  } finally {
    checkInFlight = false;
  }

  // Updates are mandatory: download without asking, then prompt only for restart now/later.
  // An undownloaded "Later" would leave users on builds with features since removed.
  if (state.status === 'available' && state.installMode === 'auto') {
    void downloadAvailableUpdate();
  }

  return state;
}

export async function downloadAvailableUpdate(): Promise<UpdateState> {
  if (!isSupported()) return state;
  if (state.status === 'downloading' || state.status === 'extracting' || state.status === 'ready') {
    return state;
  }
  if (state.status !== 'available') {
    return state;
  }
  if (state.installMode === 'manual') {
    patch({
      status: 'error',
      error: state.manualReason ?? 'This update cannot be installed automatically.',
      progress: null,
    });
    return state;
  }

  try {
    if (process.platform === 'win32' || process.platform === 'linux') {
      const updater = await getUpdater();
      await updater.downloadUpdate();
    } else if (process.platform === 'darwin') {
      if (!availableMacRelease) {
        throw new Error('No update release is available to download');
      }
      await downloadMacRelease(availableMacRelease);
    }
  } catch (err: any) {
    const message = err?.message ?? String(err);
    log.error('[Updater] Download failed:', message);
    patch({ status: 'error', error: message, progress: null });
  }

  return state;
}

/**
 * Installs a downloaded update. On macOS quits so the swap helper can take over.
 * Only reached from "Restart now" — the install-on-quit path has its own handler,
 * because that one must not call app.quit() from inside before-quit.
 */
function installUpdate(relaunch: boolean): boolean {
  if (process.platform === 'win32' || process.platform === 'linux') {
    if (!euUpdater) return false;
    if (process.platform === 'win32' && !euUpdater.installerPath) {
      log.warn('[Updater] No downloaded installer available — cannot install');
      return false;
    }
    // Inherited by the installer/AppImage and so by the relaunched app (see main.ts lock wait).
    if (relaunch) process.env.FF_UPDATE_RELAUNCH = '1';
    // (isSilent, isForceRunAfter)
    euUpdater.quitAndInstall(true, relaunch);
    return true;
  }

  if (process.platform === 'darwin') {
    if (!stagedApp) return false;
    mac.launchSwap(stagedApp, relaunch);
    app.quit();
    return true;
  }

  return false;
}

/**
 * Called from main.ts's `before-quit`. On macOS nothing installs updates for us,
 * so quit is our last chance to swap a staged bundle — this is what makes
 * "close the app, open it again, get the new version" work.
 */
export function handleBeforeQuit(): void {
  if (process.platform !== 'darwin') return;
  if (!stagedApp || mac.hasStagedSwap()) return;

  if (state.status !== 'ready') {
    log.info(`[Updater/mac] Leaving the staged update alone (status=${state.status})`);
    return;
  }

  try {
    log.info('[Updater/mac] Installing staged update on quit');
    mac.launchSwap(stagedApp, false);
  } catch (err: any) {
    log.error('[Updater/mac] Could not install on quit:', err?.message ?? err);
  }
}

// ─── IPC ─────────────────────────────────────────────────────────────────────

export function setupUpdaterIPC(): void {
  persisted = loadPersisted();
  state = buildInitialState();

  const { mode, reason } = computeInstallMode();
  state.installMode = mode;
  state.manualReason = reason;

  if (!isSupported()) {
    state.status = 'unsupported';
  }

  ipcMain.handle('update:getState', () => getState());

  /**
   * Manual check — always resets the session-postpone flag so the user can
   * see the prompt again even after clicking "Later" earlier.
   */
  ipcMain.handle('update:check', async () => {
    sessionPostponed = false; // manual check always overrides Later
    if (!isSupported()) return getState();
    if (!state.autoCheck) {
      log.info('[Updater] Manual check requested (automatic checks are off)');
    }
    const result = await checkForUpdates();
    broadcast(true); // force-push even if state didn't change shape
    return result;
  });

  ipcMain.handle('update:install', () => {
    if (state.status !== 'ready') {
      return { ok: false, error: 'No update is ready to install' };
    }
    try {
      // Relaunch on every platform so the new version comes straight back up.
      const started = installUpdate(true);
      return started ? { ok: true } : { ok: false, error: 'Could not start the installer' };
    } catch (err: any) {
      const message = err?.message ?? String(err);
      log.error('[Updater] Could not start the installer:', message);
      patch({ status: 'error', error: message });
      return { ok: false, error: message };
    }
  });

  ipcMain.handle('update:download', () => downloadAvailableUpdate());

  /**
   * "Later" — keep whatever is downloaded, but suppress available/ready broadcasts
   * until the user manually checks again.
   */
  ipcMain.handle('update:postpone', () => {
    sessionPostponed = true;
    log.info('[Updater] Update postponed for this session — background checks will run silently');
    return getState();
  });

  // Automatic checks can no longer be switched off; kept so older renderers don't throw.
  ipcMain.handle('update:setAutoCheck', () => getState());

  scheduleChecks();

  log.info(
    `[Updater] Ready — platform=${process.platform} packaged=${app.isPackaged} ` +
      `mode=${state.installMode}${state.manualReason ? ` (${state.manualReason})` : ''}`
  );
}

function scheduleChecks(): void {
  if (firstCheckTimer) {
    clearTimeout(firstCheckTimer);
    firstCheckTimer = null;
  }
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }

  if (!isSupported()) return;

  firstCheckTimer = setTimeout(() => {
    void checkForUpdates();
  }, FIRST_CHECK_DELAY_MS);

  checkTimer = setInterval(() => {
    void checkForUpdates();
  }, CHECK_INTERVAL_MS);
}

/** Stops the periodic timers so they cannot hold the process open during quit. */
export function teardownUpdater(): void {
  if (firstCheckTimer) clearTimeout(firstCheckTimer);
  if (checkTimer) clearInterval(checkTimer);
  firstCheckTimer = null;
  checkTimer = null;

  if (macDownloadHandle) macDownloadHandle.aborted = true;
}
