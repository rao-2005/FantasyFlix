import * as FileSystem from 'expo-file-system/legacy';
import { useAppStore } from '../store/appStore';
import { useHistoryStore } from '../store/historyStore';

// We use the device ID to create a unique backup file name.
const getBackupUri = (deviceId: string) => `${FileSystem.documentDirectory}fantasyflix_backup_${deviceId}.json`;

export const saveLocalBackup = async (deviceId: string) => {
  if (!deviceId) return;
  try {
    const favorites = useAppStore.getState().favoriteMovies;
    const history = useHistoryStore.getState().history;
    const data = JSON.stringify({ favorites, history });
    await FileSystem.writeAsStringAsync(getBackupUri(deviceId), data, { encoding: FileSystem.EncodingType.UTF8 });
  } catch (error) {
    console.warn('Failed to save local backup:', error);
  }
};

export const restoreLocalBackup = async (deviceId: string) => {
  if (!deviceId) return;
  try {
    const uri = getBackupUri(deviceId);
    const fileInfo = await FileSystem.getInfoAsync(uri);
    if (fileInfo.exists) {
      const data = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
      const parsed = JSON.parse(data);
      
      if (parsed.favorites && useAppStore.getState().favoriteMovies.length === 0) {
        useAppStore.setState({ favoriteMovies: parsed.favorites });
      }
      if (parsed.history && useHistoryStore.getState().history.length === 0) {
        useHistoryStore.setState({ history: parsed.history });
      }
      console.log('Successfully restored backup from local storage.');
    } else {
      // If it doesn't exist, we might have just generated a new ID or it was wiped.
      // We will create the initial backup file now.
      saveLocalBackup(deviceId);
    }
  } catch (error) {
    console.error('Local backup restore failed:', error);
  }
};
