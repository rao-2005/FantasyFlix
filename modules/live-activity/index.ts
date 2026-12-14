import { NativeModule, requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

declare class LiveActivityModule extends NativeModule {
  isSupported(): Promise<boolean>;
  start(title: string, subtitle: string, progress: number): string | null;
  update(id: string, progress: number, subtitle: string): Promise<void>;
  finish(id: string, failed: boolean, subtitle: string): Promise<void>;
  cancel(id: string): Promise<void>;
  endAll(): Promise<void>;
  startKeepAlive(): void;
  stopKeepAlive(): void;
  showDownloadNotification(title: string, subtitle: string, percent: number): void;
  hideDownloadNotification(): void;
}

/**
 * iOS Live Activity for an in-flight download (plus the Android foreground-service notification at the bottom). Absent in Expo Go, so every
 * call here is a no-op there rather than a crash.
 */
const nativeModule = requireOptionalNativeModule<LiveActivityModule>('LiveActivity');
const native = Platform.OS === 'ios' ? nativeModule : null;

let supported: boolean | null = null;

/** True only on a Dynamic Island phone with Live Activities switched on. Cached after the first ask. */
export async function isSupported(): Promise<boolean> {
  if (!native) return false;
  if (supported === null) {
    try {
      supported = await native.isSupported();
    } catch {
      supported = false;
    }
  }
  return supported;
}

export async function start(title: string, subtitle: string, progress = 0): Promise<string | null> {
  if (!(await isSupported()) || !native) return null;
  try {
    return native.start(title, subtitle, progress) ?? null;
  } catch {
    return null;
  }
}

export async function update(id: string, progress: number, subtitle: string): Promise<void> {
  if (!native) return;
  try {
    await native.update(id, progress, subtitle);
  } catch {
    // An activity the system already dismissed; nothing to do.
  }
}

export async function finish(id: string, failed: boolean, subtitle: string): Promise<void> {
  if (!native) return;
  try {
    await native.finish(id, failed, subtitle);
  } catch {
    // ignored
  }
}

export async function cancel(id: string): Promise<void> {
  if (!native) return;
  try {
    await native.cancel(id);
  } catch {
    // ignored
  }
}

/** Clears activities left behind by a previous launch. */
export async function endAll(): Promise<void> {
  if (!native) return;
  try {
    await native.endAll();
  } catch {
    // ignored
  }
}

/**
 * Keeps the app running in the background while a download is in flight (silent audio session).
 * iOS suspends a backgrounded app after ~30 s; without this the downloader stalls and shows
 * "Waiting for the network" until the app is opened again.
 */
export function startKeepAlive(): void {
  try { native?.startKeepAlive(); } catch { /* ignored */ }
}

export function stopKeepAlive(): void {
  try { native?.stopKeepAlive(); } catch { /* ignored */ }
}

/** Android 13+ needs the notification permission asked at runtime; the service runs without it, silently. */
let askedNotificationPermission = false;
async function ensureAndroidNotificationPermission(): Promise<void> {
  if (askedNotificationPermission || Platform.OS !== 'android' || Platform.Version < 33) return;
  askedNotificationPermission = true;
  try { await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any); } catch { /* ignored */ }
}

/**
 * Android: foreground service + ongoing notification (app logo, title, progress bar, percent).
 * The foreground service is what keeps the downloader running with the app in the background.
 * Pass `percent` < 0 for an indeterminate bar.
 */
export function showAndroidDownload(title: string, subtitle: string, percent: number): void {
  if (Platform.OS !== 'android' || !nativeModule) return;
  void ensureAndroidNotificationPermission();
  try { nativeModule.showDownloadNotification(title, subtitle, Math.round(percent)); } catch { /* ignored */ }
}

export function hideAndroidDownload(): void {
  if (Platform.OS !== 'android' || !nativeModule) return;
  try { nativeModule.hideDownloadNotification(); } catch { /* ignored */ }
}
