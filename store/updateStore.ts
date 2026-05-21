import { create } from 'zustand';
import * as FileSystem from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { Platform, Alert, Linking } from 'react-native';
import { getDocument } from '../utils/firestoreRest';

interface UpdateState {
  isChecking: boolean;
  isDownloading: boolean;
  downloadProgress: number;
  updateReadyToInstall: boolean;
  message: string;
  localApkUri: string | null;
  showUpdatePrompt: boolean;
  updateType: 'ota' | 'apk' | 'store';
  setShowUpdatePrompt: (show: boolean) => void;
  checkAndDownloadUpdates: (manual?: boolean) => Promise<void>;
  promptInstall: () => void;
}

const isNewerVersion = (latest: string, current: string) => {
  if (!latest || !current) return false;
  const lParts = latest.split('.').map(Number);
  const cParts = current.split('.').map(Number);
  for (let i = 0; i < Math.max(lParts.length, cParts.length); i++) {
    const l = lParts[i] || 0;
    const c = cParts[i] || 0;
    if (l > c) return true;
    if (l < c) return false;
  }
  return false;
};

export const useUpdateStore = create<UpdateState>((set, get) => ({
  isChecking: false,
  isDownloading: false,
  downloadProgress: 0,
  updateReadyToInstall: false,
  localApkUri: null,
  message: '',
  showUpdatePrompt: false,
  updateType: 'ota',
  setShowUpdatePrompt: (show) => set({ showUpdatePrompt: show }),

  promptInstall: async () => {
    const type = get().updateType;
    if (type === 'store') {
      Linking.openURL('https://apps.apple.com/app/fantasy-flix/id6479234857');
      return;
    }

    const uri = get().localApkUri;
    if (type === 'apk' && uri) {
      if (Platform.OS === 'android') {
         try {
           const contentUri = await FileSystem.getContentUriAsync(uri);
           await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
             data: contentUri,
             flags: 1,
             type: 'application/vnd.android.package-archive',
           });
         } catch (err) {
           console.error('Failed to launch installer', err);
           Alert.alert("Error", "Could not launch the Android package installer.");
         }
      }
    } else if (type === 'ota') {
       await Updates.reloadAsync();
    }
  },

  checkAndDownloadUpdates: async (manual = false) => {
    if (get().isChecking || get().isDownloading) return;
    set({ isChecking: true, message: manual ? 'Syncing with update server...' : '' });

    try {
      // 1. Check for OTA Updates (Universal for iOS/Android)
      try {
        console.log('[UpdateStore] Checking OTA manifest...');
        const skipOta = __DEV__ && Platform.OS === 'ios';
        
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
               showUpdatePrompt: true
             });
             return;
          }
        } else {
          console.log('[UpdateStore] Skipping OTA fetch in iOS DEV mode to avoid bundle conflict');
        }
      } catch (e: any) {
        console.log('[UpdateStore] OTA Check skip/fail (Expected in Dev):', e?.message || e);
      }

      // 2. Check for Native Major Updates via Firestore REST (no SDK!)
      try {
        const result = await getDocument('config', 'appConfig');
        
        if (result.exists && result.data) {
          const data = result.data;
          const currentVersion = Application.nativeApplicationVersion || '1.0.0';
          
          // Android APK handling
          if (Platform.OS === 'android') {
            const { latestApkVersion, apkUrl } = data;
            if (latestApkVersion && apkUrl && isNewerVersion(latestApkVersion, currentVersion)) {
              set({ message: `Downloading core v${latestApkVersion}...`, isDownloading: true, downloadProgress: 0 });
              
              const fileUri = `${(FileSystem as any).documentDirectory || ''}update_v${latestApkVersion}.apk`;
              const fileInfo = await FileSystem.getInfoAsync(fileUri);
              
              if (fileInfo.exists) {
                 set({ isDownloading: false, localApkUri: fileUri, message: 'Update ready to install.', updateReadyToInstall: true, updateType: 'apk' });
                 if (manual) get().promptInstall();
                 return;
              }

              const downloadResumable = FileSystem.createDownloadResumable(apkUrl, fileUri, {}, (p) => {
                set({ downloadProgress: p.totalBytesWritten / p.totalBytesExpectedToWrite });
              });

              const downloadResult = await downloadResumable.downloadAsync();
              if (downloadResult?.uri) {
                set({ isDownloading: false, localApkUri: downloadResult.uri, message: 'Update ready to install.', updateReadyToInstall: true, updateType: 'apk', showUpdatePrompt: true });
              }
              return;
            }
          } 
          
          // iOS Store check
          if (Platform.OS === 'ios') {
            const { latestIosVersion } = data;
            if (latestIosVersion && isNewerVersion(latestIosVersion, currentVersion)) {
              set({ 
                message: `New version v${latestIosVersion} is available in TestFlight/App Store.`,
                updateType: 'store',
                updateReadyToInstall: true,
                showUpdatePrompt: true
              });
              return;
            }
          }
        }
      } catch (firebaseErr) {
        // REST errors are non-fatal — the app works fine without updates
        console.warn('[UpdateStore] Config check failed:', firebaseErr);
      }

      if (manual) {
        set({ message: 'App is up to date!' });
      } else {
        set({ message: '' });
      }
      
    } catch (error: any) {
      console.error('[UpdateStore] Sync error:', error);
      if (manual) set({ message: 'Could not reach update server.' });
    } finally {
      set({ isChecking: false });
    }
  }
}));
