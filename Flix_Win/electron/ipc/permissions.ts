/**
 * Permissions.
 *
 * Two jobs, kept together so the policy lives in one place:
 *
 * 1. LOCKDOWN. Web pages we load (streaming embeds, the hidden extraction windows) must never
 *    be able to prompt the user for anything: microphone, camera, location, notifications,
 *    Bluetooth, USB, clipboard, MIDI, and so on. Before this, the default session answered
 *    "yes" to every request and the extraction sessions had no handler, so a misbehaving embed
 *    could surface a microphone prompt in the middle of a film.
 *
 *    The one exception is the app's OWN window (watch-party voice and video calls). It is
 *    allowed the microphone and camera, and only from its own main frame. An iframe, a popup,
 *    or any extraction window is refused, however it asks.
 *
 * 2. THE PERMISSIONS PANEL (Settings). Status, request, revoke and "open the system settings
 *    page" for the things the app genuinely uses. What each platform lets an app do here is
 *    uneven, and the functions below say so rather than pretending.
 */
import { app, ipcMain, session, shell, systemPreferences, BrowserWindow, Session, WebContents } from 'electron';
import { execFile } from 'child_process';
import dgram from 'dgram';
import net from 'net';
import log from './logger';
import { isDev } from '../devUserData';

export type PermissionKind = 'microphone' | 'camera' | 'localNetwork';
export type PermissionState = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';

// ─── Lockdown ────────────────────────────────────────────────────────────────

/**
 * Permissions the app's own window may ask for. Everything else is refused for everyone.
 * Voice/video watch-party calls are dev-build only, so media access is only ever granted in
 * a dev run; a packaged (production) build never prompts for the microphone or camera.
 */
const APP_MAY_ASK = isDev ? new Set(['media', 'audioCapture', 'videoCapture']) : new Set<string>();

/**
 * Permissions that can never produce a prompt or touch the user's hardware or data, and that
 * players depend on: fullscreen, key access for encrypted video, pointer lock, and writing
 * (never reading) the clipboard. Refusing these would break embedded players for no benefit,
 * so they are allowed silently for any page.
 */
const SILENT_OK = new Set(['fullscreen', 'mediaKeySystem', 'pointerLock', 'clipboard-sanitized-write']);

let getMainWindow: () => BrowserWindow | null = () => null;
let appOrigin: string | null = null;

/** Tell the policy which window is "the app" and what its origin is. Call once at startup. */
export function configurePermissionPolicy(opts: { mainWindow: () => BrowserWindow | null; devUrl?: string }): void {
  getMainWindow = opts.mainWindow;
  try { appOrigin = opts.devUrl ? new URL(opts.devUrl).origin : null; } catch { appOrigin = null; }
}

function isAppUrl(url: string): boolean {
  if (url.startsWith('file://')) return true;
  return !!appOrigin && url.startsWith(appOrigin);
}

function isAppMainFrame(wc: WebContents | null, url: string, isMainFrame: boolean): boolean {
  const win = getMainWindow();
  if (!wc || !win || win.isDestroyed()) return false;
  return wc.id === win.webContents.id && isMainFrame && isAppUrl(url);
}

function decide(wc: WebContents | null, permission: string, url: string, isMainFrame: boolean): boolean {
  if (SILENT_OK.has(permission)) return true;
  if (!APP_MAY_ASK.has(permission)) return false;
  return isAppMainFrame(wc, url, isMainFrame);
}

const locked = new WeakSet<Session>();

/** Apply the policy to one session. Safe to call more than once. */
export function lockDownSession(s: Session): void {
  if (locked.has(s)) return;
  locked.add(s);

  // "May this page do X right now?" — asked on every use, not just the first.
  s.setPermissionCheckHandler((wc, permission, requestingOrigin, details: any) =>
    decide(wc, permission, details?.requestingUrl || requestingOrigin || '', details?.isMainFrame !== false));

  // "Please let this page do X." — the prompt path. Refusing here means no prompt is ever shown.
  s.setPermissionRequestHandler((wc, permission, callback, details: any) => {
    const ok = decide(wc, permission, details?.requestingUrl || '', !!details?.isMainFrame);
    if (!ok) log.info(`[Permissions] Blocked "${permission}" requested by ${details?.requestingUrl || 'unknown page'}`);
    callback(ok);
  });

  // Bluetooth / USB / HID / serial pickers: never.
  s.setDevicePermissionHandler(() => false);
}

/**
 * Lock the default session now, and every session created later (each extraction window runs
 * in its own partition, created on demand, so a one-time pass over today's sessions is not
 * enough). Register this before any window exists.
 */
export function installPermissionLockdown(): void {
  app.on('session-created', (s) => lockDownSession(s));
  if (app.isReady()) lockDownSession(session.defaultSession);
  else app.whenReady().then(() => lockDownSession(session.defaultSession));
}

// ─── Panel: status / request / revoke / open settings ───────────────────────

const BUNDLE_ID = () => (app.isPackaged ? 'com.flix.win' : 'com.github.Electron');

function mediaStatus(kind: 'microphone' | 'camera'): PermissionState {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return 'unknown';
  try { return systemPreferences.getMediaAccessStatus(kind) as PermissionState; } catch { return 'unknown'; }
}

export function getStatus() {
  return {
    platform: process.platform,
    // In a dev build the OS attributes access to whatever launched it (usually Terminal), so the
    // states below describe that, not FantasyFlix.app. The panel says so.
    isPackaged: app.isPackaged,
    // Voice/video chat (the only use of mic/camera) is dev-build only.
    isDev,
    microphone: mediaStatus('microphone'),
    camera: mediaStatus('camera'),
    // No platform lets an app read this. macOS shows it only in System Settings.
    localNetwork: 'unknown' as PermissionState,
  };
}

/**
 * macOS asks for Local Network access the first time an app touches a local address. There is
 * no "ask now" call, so we make the smallest possible attempts: one multicast datagram (what
 * Bonjour does) and one connection to a private address.
 */
function pokeLocalNetwork(): void {
  try {
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => { try { sock.close(); } catch { /* ignore */ } });
    sock.send(Buffer.from('fantasyflix'), 5353, '224.0.0.251', () => { try { sock.close(); } catch { /* ignore */ } });
  } catch { /* nothing to do */ }
  try {
    const c = net.connect({ host: '192.168.0.1', port: 80, timeout: 1500 });
    c.on('error', () => c.destroy());
    c.on('timeout', () => c.destroy());
    c.on('connect', () => c.destroy());
  } catch { /* nothing to do */ }
}

const SETTINGS_URL: Record<string, Partial<Record<PermissionKind, string>>> = {
  darwin: {
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
    localNetwork: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork',
  },
  win32: {
    microphone: 'ms-settings:privacy-microphone',
    camera: 'ms-settings:privacy-webcam',
  },
};

async function openSettings(kind: PermissionKind): Promise<{ ok: boolean; reason?: string }> {
  const url = SETTINGS_URL[process.platform]?.[kind];
  if (!url) return { ok: false, reason: 'This system has no settings page for it.' };
  try {
    await shell.openExternal(url);
    return { ok: true };
  } catch (err: any) {
    // Older macOS has no Local Network pane; land on Privacy & Security instead.
    if (process.platform === 'darwin') {
      try { await shell.openExternal('x-apple.systempreferences:com.apple.preference.security'); return { ok: true }; } catch { /* fall through */ }
    }
    return { ok: false, reason: err?.message ?? 'Could not open settings.' };
  }
}

async function request(kind: PermissionKind): Promise<{ ok: boolean; state: PermissionState; reason?: string }> {
  if ((kind === 'microphone' || kind === 'camera') && !isDev) {
    return { ok: false, state: mediaStatus(kind), reason: 'Voice/video chat is only available in a dev build.' };
  }
  if (kind === 'localNetwork') {
    if (process.platform !== 'darwin') return { ok: true, state: 'unknown', reason: 'Nothing to grant on this system.' };
    pokeLocalNetwork();
    return { ok: true, state: 'unknown' };
  }
  if (process.platform === 'darwin') {
    try { await systemPreferences.askForMediaAccess(kind); } catch { /* status below tells the truth */ }
    return { ok: true, state: mediaStatus(kind) };
  }
  // Windows and Linux have no app-triggered prompt; the settings page is the way.
  return { ok: false, state: mediaStatus(kind), reason: 'Use the system settings page to change this.' };
}

/** macOS can reset the app's own microphone/camera choice, which makes it ask again next time. */
function revoke(kind: PermissionKind): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin' || kind === 'localNetwork') {
      resolve({ ok: false, reason: 'This one can only be switched off in the system settings.' });
      return;
    }
    const service = kind === 'microphone' ? 'Microphone' : 'Camera';
    execFile('tccutil', ['reset', service, BUNDLE_ID()], (err) => {
      if (err) { log.warn('[Permissions] tccutil reset failed:', err.message); resolve({ ok: false, reason: 'Could not reset it. Switch it off in System Settings.' }); }
      else resolve({ ok: true });
    });
  });
}

export function setupPermissionsIPC(): void {
  ipcMain.handle('permissions:status', () => getStatus());
  ipcMain.handle('permissions:request', (_e, kind: PermissionKind) => request(kind));
  ipcMain.handle('permissions:openSettings', (_e, kind: PermissionKind) => openSettings(kind));
  ipcMain.handle('permissions:revoke', (_e, kind: PermissionKind) => revoke(kind));
}
