import { create } from 'zustand';
// expo-file-system v19's root export is the new File/Directory API and throws
// on createDownloadResumable; the download/content-URI helpers we need live in
// the legacy module.
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Alert, Linking } from 'react-native';
import { getDocument } from '../utils/firestoreRest';
import { fetchLatestAndroidRelease, isNewerVersion } from '../utils/githubUpdates';

/**
 * Update strategy per platform:
 *
 *  Android — GitHub Releases only. The native expo-updates module is disabled
 *    at build time (see plugins/withAndroidGithubUpdates.js), so there is no
 *    OTA path at all: every update is a full APK that replaces the whole app.
 *    Downloads are kept on disk and remembered, so "Later" still installs on
 *    the next launch.
 *
 *  iOS — unchanged: expo-updates OTA for JS, plus a Firestore-backed check
 *    that points at TestFlight/the App Store for native versions.
 */

const PENDING_URI_KEY = 'android_update_pending_uri';
const PENDING_VERSION_KEY = 'android_update_pending_version';
const LAST_CHECK_KEY = 'android_update_last_check';

/** Automatic checks (launch, foreground, background) are throttled to this. */
const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000;

type UpdateType = 'ota' | 'apk' | 'store';

interface UpdateState {
  isChecking: boolean;
  isDownloading: boolean;
  /** 0..1 */
  downloadProgress: number;
  downloadedBytes: number;
  totalBytes: number;
  updateReadyToInstall: boolean;
  message: string;
  localApkUri: string | null;
  availableVersion: string | null;
  releaseNotes: string | null;
  showUpdatePrompt: boolean;
  updateType: UpdateType;

  setShowUpdatePrompt: (show: boolean) => void;
  /**
   * @param manual   user tapped "Check for Updates" — surface up-to-date and
   *                 failure messages, and ignore the auto-check throttle.
   * @param silent   don't raise the modal (used when the app is backgrounded).
   */
  checkAndDownloadUpdates: (manual?: boolean, silent?: boolean) => Promise<void>;
  promptInstall: () => Promise<void>;
  /** "Later": keep the downloaded APK, close the prompt. */
  deferInstall: () => void;
  /**
   * Called on every app open. If an APK was downloaded earlier and not yet
   * installed, hand it straight to the system installer. Resolves true when an
   * install was triggered.
   */
  applyPendingInstallIfAny: () => Promise<boolean>;
}

const currentVersion = () => Application.nativeApplicationVersion || '0.0.0';

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

async function clearPending(deleteFile = false) {
  try {
    if (deleteFile) {
      const uri = await AsyncStorage.getItem(PENDING_URI_KEY);
      if (uri) await FileSystem.deleteAsync(uri, { idempotent: true });
    }
  } catch {
    // a leftover file is harmless
  }
  await AsyncStorage.multiRemove([PENDING_URI_KEY, PENDING_VERSION_KEY]);
}

/** Removes APKs from older versions so downloads don't pile up in storage. */
async function pruneOldApks(keepUri: string | null) {
  try {
    const dir = FileSystem.documentDirectory;
    if (!dir) return;
    const entries = await FileSystem.readDirectoryAsync(dir);
    await Promise.all(
      entries
        .filter((name) => name.startsWith('FantasyFlix-') && name.endsWith('.apk'))
        .map((name) => `${dir}${name}`)
        .filter((uri) => uri !== keepUri)
        .map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }))
    );
  } catch {
    // best effort
  }
}

let autoInstallAttempted = false;
let installFailureShown = false;

export const useUpdateStore = create<UpdateState>((set, get) => ({
  isChecking: false,
  isDownloading: false,
  downloadProgress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  updateReadyToInstall: false,
  localApkUri: null,
  availableVersion: null,
  releaseNotes: null,
  message: '',
  showUpdatePrompt: false,
  updateType: Platform.OS === 'android' ? 'apk' : 'ota',

  setShowUpdatePrompt: (show) => set({ showUpdatePrompt: show }),

  deferInstall: () => set({ showUpdatePrompt: false }),

  promptInstall: async () => {
    const type = get().updateType;

    if (type === 'store') {
      Linking.openURL('https://apps.apple.com/app/fantasy-flix/id6479234857');
      return;
    }

    if (type === 'ota') {
      await Updates.reloadAsync();
      return;
    }

    const uri = get().localApkUri;
    if (Platform.OS !== 'android' || !uri) return;

    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {
        // The file was cleaned up under us — reset and let the next check redo it.
        await clearPending();
        set({
          updateReadyToInstall: false,
          localApkUri: null,
          showUpdatePrompt: false,
          message: 'Download expired. Check for updates again.',
        });
        return;
      }

      const contentUri = await FileSystem.getContentUriAsync(uri);
      set({ showUpdatePrompt: false, message: 'Opening installer...' });
      // INSTALL_PACKAGE targets the system package installer directly (VIEW
      // shows an "Open with" chooser listing unrelated apps on many devices).
      await IntentLauncher.startActivityAsync('android.intent.action.INSTALL_PACKAGE', {
        data: contentUri,
        // FLAG_GRANT_READ_URI_PERMISSION — the installer runs in another process.
        flags: 1,
        type: 'application/vnd.android.package-archive',
        extra: { 'android.intent.extra.RETURN_RESULT': false },
      });
      // The pending record is intentionally left in place: if the user backs
      // out of the system installer, the next app open offers it again. It is
      // cleared once the installed version matches.
    } catch (err) {
      console.error('[UpdateStore] Failed to launch installer', err);
      // Don't re-trigger the installer on every foreground until next cold start.
      autoInstallAttempted = true;
      if (!installFailureShown) {
        installFailureShown = true;
        Alert.alert(
          'Install failed',
          'Could not open the Android package installer. Allow installs from FantasyFlix in Android settings, then try again.',
          [
            { text: 'Not now', style: 'cancel', onPress: () => { installFailureShown = false; } },
            {
              text: 'Open settings',
              onPress: () => {
                installFailureShown = false;
                IntentLauncher.startActivityAsync(
                  'android.settings.MANAGE_UNKNOWN_APP_SOURCES',
                  { data: 'package:' + (Application.applicationId ?? '') }
                ).catch(() => Linking.openSettings());
              },
            },
          ],
          { onDismiss: () => { installFailureShown = false; } }
        );
      }
    }
  },

  applyPendingInstallIfAny: async () => {
    if (Platform.OS !== 'android') return false;
    // One automatic attempt per process; the manual update prompt still works.
    if (autoInstallAttempted) return false;
    autoInstallAttempted = true;

    try {
      const [[, uri], [, version]] = await AsyncStorage.multiGet([
        PENDING_URI_KEY,
        PENDING_VERSION_KEY,
      ]);
      if (!uri || !version) return false;

      // Already installed (this launch is the new version) — clean up.
      if (!isNewerVersion(version, currentVersion())) {
        await clearPending(true);
        return false;
      }

      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {
        await clearPending();
        return false;
      }

      set({
        localApkUri: uri,
        availableVersion: version,
        updateType: 'apk',
        updateReadyToInstall: true,
        message: `Installing v${version}...`,
      });
      await get().promptInstall();
      return true;
    } catch (err) {
      console.warn('[UpdateStore] Pending install check failed:', err);
      return false;
    }
  },

  checkAndDownloadUpdates: async (manual = false, silent = false) => {
    if (get().isChecking || get().isDownloading) return;

    if (!manual) {
      try {
        const last = await AsyncStorage.getItem(LAST_CHECK_KEY);
        if (last && Date.now() - Number(last) < AUTO_CHECK_INTERVAL_MS) return;
      } catch {
        // fall through and check anyway
      }
    }

    set({ isChecking: true, message: manual ? 'Checking for updates...' : '' });

    try {
      await AsyncStorage.setItem(LAST_CHECK_KEY, String(Date.now()));

      // ── Android: GitHub Releases, full-APK replacement ──
      if (Platform.OS === 'android') {
        const release = await fetchLatestAndroidRelease();

        if (!release) {
          if (manual) set({ message: 'Could not reach the update server.' });
          return;
        }

        const installed = currentVersion();
        if (!isNewerVersion(release.version, installed)) {
          await clearPending(true);
          set({
            message: manual ? `FantasyFlix v${installed} is up to date!` : '',
            updateReadyToInstall: false,
            localApkUri: null,
          });
          return;
        }

        const dir = FileSystem.documentDirectory;
        if (!dir) {
          if (manual) set({ message: 'No storage available for the download.' });
          return;
        }

        const fileUri = `${dir}FantasyFlix-${release.version}.apk`;
        let existing = await FileSystem.getInfoAsync(fileUri);
        // A killed/interrupted download leaves a truncated file that Android
        // rejects with "There was a problem parsing the package". Reuse only
        // a file whose size matches the published size.
        if (
          existing.exists &&
          release.sizeBytes &&
          (existing as any).size !== release.sizeBytes
        ) {
          await FileSystem.deleteAsync(fileUri, { idempotent: true });
          existing = await FileSystem.getInfoAsync(fileUri);
        }

        if (!existing.exists) {
          set({
            isDownloading: true,
            downloadProgress: 0,
            downloadedBytes: 0,
            totalBytes: release.sizeBytes || 0,
            availableVersion: release.version,
            releaseNotes: release.notes || null,
            message: `Downloading v${release.version}...`,
          });

          const task = FileSystem.createDownloadResumable(
            release.apkUrl,
            fileUri,
            {},
            ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
              const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : 0;
              set({
                downloadedBytes: totalBytesWritten,
                totalBytes: total,
                downloadProgress: total > 0 ? totalBytesWritten / total : 0,
                message: total > 0
                  ? `Downloading v${release.version} — ${formatMb(totalBytesWritten)} of ${formatMb(total)}`
                  : `Downloading v${release.version}...`,
              });
            }
          );

          let result: Awaited<ReturnType<typeof task.downloadAsync>> | undefined;
          try {
            result = await task.downloadAsync();
          } catch {
            result = undefined;
          }
          let valid = !!result?.uri && result.status === 200;
          if (valid && release.sizeBytes) {
            const done = await FileSystem.getInfoAsync(fileUri);
            valid = done.exists && (done as any).size === release.sizeBytes;
          }
          if (!valid) {
            await FileSystem.deleteAsync(fileUri, { idempotent: true });
            set({
              isDownloading: false,
              downloadProgress: 0,
              message: manual ? 'Download failed. Try again.' : '',
            });
            return;
          }
        }

        await AsyncStorage.multiSet([
          [PENDING_URI_KEY, fileUri],
          [PENDING_VERSION_KEY, release.version],
        ]);
        await pruneOldApks(fileUri);

        set({
          isDownloading: false,
          downloadProgress: 1,
          localApkUri: fileUri,
          availableVersion: release.version,
          releaseNotes: release.notes || null,
          updateType: 'apk',
          updateReadyToInstall: true,
          message: `FantasyFlix v${release.version} is ready to install.`,
          showUpdatePrompt: !silent,
        });
        return;
      }

      // ── iOS: expo-updates OTA, then a store/TestFlight pointer ──
      try {
        const skipOta = __DEV__;
        if (!skipOta) {
          const update = await Updates.checkForUpdateAsync();
          if (update.isAvailable) {
            set({ message: 'Downloading interface patch...', isDownloading: true });
            await Updates.fetchUpdateAsync();
            set({
              message: 'Patch ready! Restart to apply changes.',
              isDownloading: false,
              updateReadyToInstall: true,
              updateType: 'ota',
              showUpdatePrompt: !silent,
            });
            return;
          }
        } else {
          console.log('[UpdateStore] Skipping OTA fetch in dev to avoid bundle conflict');
        }
      } catch (e: any) {
        console.log('[UpdateStore] OTA check skip/fail (expected in dev):', e?.message || e);
      }

      try {
        const result = await getDocument('config', 'appConfig');
        if (result.exists && result.data) {
          const { latestIosVersion } = result.data;
          if (latestIosVersion && isNewerVersion(latestIosVersion, currentVersion())) {
            set({
              message: `New version v${latestIosVersion} is available in TestFlight/App Store.`,
              availableVersion: latestIosVersion,
              updateType: 'store',
              updateReadyToInstall: true,
              showUpdatePrompt: !silent,
            });
            return;
          }
        }
      } catch (configErr) {
        // Non-fatal: the app works fine without the version pointer.
        console.warn('[UpdateStore] Config check failed:', configErr);
      }

      set({ message: manual ? 'App is up to date!' : '' });
    } catch (error: any) {
      console.error('[UpdateStore] Sync error:', error);
      if (manual) set({ message: 'Could not reach the update server.' });
    } finally {
      set({ isChecking: false, isDownloading: false });
    }
  },
}));
