import * as TaskManager from 'expo-task-manager';
import Constants from 'expo-constants';
import { useAppStore } from '../store/appStore';

const isExpoGo = Constants.appOwnership === 'expo';

let BackgroundFetch: any;
let Notifications: any;

if (!isExpoGo) {
  try {
    BackgroundFetch = require('expo-background-fetch');
    Notifications = require('expo-notifications');
    
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      }),
    });
  } catch (error) {
    console.warn('Failed to load notification or background fetch modules', error);
  }
}

const BACKGROUND_FETCH_TASK = 'check-movie-releases';

export async function checkAndNotifyReleases(forceFirstFavorite: boolean = false) {
  if (isExpoGo || !Notifications || !BackgroundFetch) {
    console.log('[NotificationTask] Skipped in Expo Go environment.');
    return BackgroundFetch?.BackgroundFetchResult?.NoData || 2;
  }

  try {
    console.log(`[NotificationTask] Starting release check (force=${forceFirstFavorite})`);
    
    // Get favorites from the store directly (more reliable than manual AsyncStorage read)
    const favoriteMovies = useAppStore.getState().favoriteMovies || [];
    
    console.log(`[NotificationTask] Found ${favoriteMovies.length} favorites`);

    if (favoriteMovies.length === 0) {
      console.log('[NotificationTask] No favorites found, skipping.');
      return BackgroundFetch.BackgroundFetchResult.NoData;
    }

    // Get today's date in YYYY-MM-DD
    const today = new Date().toISOString().split('T')[0];
    let newReleases = 0;

    for (const movie of favoriteMovies) {
      const releaseDate = movie.release_date || movie.first_air_date;
      
      // If forceFirstFavorite is true, we treat the very first movie as a match for testing
      const isMatch = forceFirstFavorite && newReleases === 0 ? true : (releaseDate === today);

      if (isMatch) {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: '🎉 Out Today!',
            body: `${movie.title || movie.name} is officially released today. Time to watch!`,
            data: { movieId: movie.id, type: movie.first_air_date ? 'tv' : 'movie' },
          },
          trigger: null, 
        });
        newReleases++;
        if (forceFirstFavorite) break; 
      }
    }

    return newReleases > 0 
      ? BackgroundFetch.BackgroundFetchResult.NewData 
      : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch (error) {
    console.error('Manual release check failed:', error);
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
}

TaskManager.defineTask(BACKGROUND_FETCH_TASK, () => checkAndNotifyReleases(false));

export async function registerBackgroundFetchAsync() {
  if (isExpoGo || !Notifications || !BackgroundFetch) {
    console.log('[NotificationTask] Background fetch registration skipped in Expo Go.');
    return;
  }

  // First request permission for notifications
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    return;
  }

  // Register the background fetch task
  return BackgroundFetch.registerTaskAsync(BACKGROUND_FETCH_TASK, {
    minimumInterval: 60 * 60 * 12, // 12 hours (runs in background)
    stopOnTerminate: false, // android only
    startOnBoot: true,      // android only
  });
}
