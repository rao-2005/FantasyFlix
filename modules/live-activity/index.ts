import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

declare class LiveActivityModule extends NativeModule {
  isSupported(): Promise<boolean>;
  start(title: string, subtitle: string, progress: number): string | null;
  update(id: string, progress: number, subtitle: string): Promise<void>;
  finish(id: string, failed: boolean, subtitle: string): Promise<void>;
  cancel(id: string): Promise<void>;
  endAll(): Promise<void>;
  startKeepAlive(): void;
  stopKeepAlive(): void;
}

/**
 * iOS-only Live Activity for an in-flight download. Absent on Android and in Expo Go, so every
 * call here is a no-op there rather than a crash.
 */
const native = Platform.OS === 'ios'
  ? requireOptionalNativeModule<LiveActivityModule>('LiveActivity')
  : null;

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
