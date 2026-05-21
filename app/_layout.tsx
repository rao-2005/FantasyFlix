import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_700Bold,
  Inter_900Black,
  useFonts
} from '@expo-google-fonts/inter';
import { Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import DeviceGuard from '../components/DeviceGuard';
import UpdateModal from '../components/ui/UpdateModal';
import { ScrollProvider } from '../constants/ScrollContext';
import { ThemeProvider } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';
import { useUpdateStore } from '../store/updateStore';

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  console.log('[RootLayout] Initializing...');
  const [fontsLoaded] = useFonts({
    'Inter-Regular': Inter_400Regular,
    'Inter-Medium': Inter_500Medium,
    'Inter-Bold': Inter_700Bold,
    'Inter-Heavy': Inter_900Black,
  });
  const isDarkMode = useAppStore(state => state.isDarkMode);

  useEffect(() => {
    if (fontsLoaded) {
      console.log('[RootLayout] Fonts loaded, hiding splash screen');
      SplashScreen.hideAsync().catch(() => { });
    }
  }, [fontsLoaded]);

  // On macOS and web, don't block render on fonts, just fallback to system fonts if needed
  if (!fontsLoaded && Platform.OS !== 'macos' && Platform.OS !== 'web') {
    return null;
  }

  return (
    <SafeAreaProvider style={{ flex: 1 }}>
      <InnerRootLayout isDarkMode={isDarkMode} />
    </SafeAreaProvider>
  );
}

function InnerRootLayout({ isDarkMode }: { isDarkMode: boolean }) {
  const insets = useSafeAreaInsets();
  const isAndroidButtonNav = Platform.OS === 'android' && insets.bottom > 24;

  useEffect(() => {
    // Defer the update check so the home screen's TMDB API calls get the full
    // HTTP connection pool first. The update check triggers Firebase which opens
    // persistent connections that compete with fetch() on cellular networks.
    // 30s delay ensures the home screen, media pages, and search all have time
    // to load their data before Firebase connections are established.
    const updateTimer = setTimeout(() => {
      useUpdateStore.getState().checkAndDownloadUpdates(false);
    }, 30000);

    // Register the local background notification task for unreleased movies
    import('../tasks/notificationTask').then(module => {
      module.registerBackgroundFetchAsync().catch(console.warn);
    }).catch(console.warn);

    return () => clearTimeout(updateTimer);
  }, []);

  const IS_WEB = Platform.OS === 'web';

  return (
    <View style={{ flex: 1 }}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ThemeProvider>
          <ScrollProvider>
            <DeviceGuard>
              <View style={{ flex: 1, paddingBottom: isAndroidButtonNav ? insets.bottom : 0, backgroundColor: isDarkMode ? '#000' : '#F2F2F7' }}>
                <StatusBar style={isDarkMode ? 'light' : 'dark'} animated />
                <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: isDarkMode ? '#000' : '#F2F2F7' } }}>
                  <Stack.Screen name="index" />
                  <Stack.Screen name="onboarding" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="(main)" options={{ animation: 'fade' }} />
                  <Stack.Screen name="media/[id]" options={{ animation: 'slide_from_right' }} />
                  <Stack.Screen name="provider/[slug]" options={{ animation: 'slide_from_right' }} />
                  <Stack.Screen name="downloads" options={{ animation: 'slide_from_right', headerShown: false }} />
                </Stack>
                <UpdateModal />
              </View>
            </DeviceGuard>
          </ScrollProvider>
        </ThemeProvider>
      </GestureHandlerRootView>
    </View>
  );
}
