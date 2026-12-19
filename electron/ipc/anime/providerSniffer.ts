import { randomUUID } from 'node:crypto';
import { BrowserView } from 'electron';
import log from '../logger';

export function createProviderSniffer(): Electron.WebContents {
  const webPreferences: Electron.WebPreferences & { show: boolean } = {
    // Electron 27 reads show as the renderer's initial visibility.
    // Players can run animation frames while the view stays unattached.
    show: true,
    partition: `sniffer-${randomUUID()}`,
    autoplayPolicy: 'no-user-gesture-required',
    backgroundThrottling: false,
    disableDialogs: true,
    webSecurity: false,
  };

  // Keep the view unattached so provider checks never create native windows.
  const view = new BrowserView({ webPreferences });
  view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });

  const contents = view.webContents;
  contents.setAudioMuted(true);
  const session = contents.session;
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    log.info(`[StreamSniffer] Blocked popup from sniffer: ${url}`);
    return { action: 'deny' };
  });
  return contents;
}
