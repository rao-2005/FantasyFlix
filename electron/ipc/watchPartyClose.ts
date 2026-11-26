/**
 * A host who closes the app without pressing "Leave room" would leave the room code behind. While
 * this window hosts a party, closing it (or quitting) is held back until the renderer has left the
 * room. Crashes and power cuts are covered by the renderer's cleanup of idle parties.
 */
import { app, BrowserWindow, ipcMain } from 'electron';

/** Never keep the app open longer than this, e.g. with no connection. */
const LEAVE_TIMEOUT_MS = 4000;

let hosting = false;
let leaving: Promise<void> | null = null;

export function setupWatchPartyCloseIPC() {
  ipcMain.on('watchparty:hosting', (_event, value: boolean) => { hosting = !!value; });
}

function leaveRoom(win: BrowserWindow): Promise<void> {
  leaving ??= new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      ipcMain.removeListener('watchparty:left', done);
      hosting = false;
      leaving = null;
      resolve();
    };
    const timer = setTimeout(done, LEAVE_TIMEOUT_MS);
    ipcMain.on('watchparty:left', done);
    win.webContents.send('watchparty:leave');
  });
  return leaving;
}

const mustWait = (win: BrowserWindow | null): win is BrowserWindow =>
  hosting && !!win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed();

/** Covers the window's close button. */
export function holdCloseForWatchParty(win: BrowserWindow) {
  win.on('close', (event) => {
    if (!mustWait(win)) return;
    event.preventDefault();
    void leaveRoom(win).then(() => { if (!win.isDestroyed()) win.close(); });
  });
  win.on('closed', () => { hosting = false; });
}

/** Covers quitting (menu, Cmd+Q, update restart). True when the quit has to wait; it resumes itself. */
export function holdQuitForWatchParty(win: BrowserWindow | null, event: { preventDefault: () => void }): boolean {
  if (!mustWait(win)) return false;
  event.preventDefault();
  void leaveRoom(win).then(() => app.quit());
  return true;
}
