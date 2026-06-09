import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_700Bold,
  Inter_900Black,
  useFonts
} from '@expo-google-fonts/inter';
import { DMSerifDisplay_400Regular } from '@expo-google-fonts/dm-serif-display';
import { Platform, View, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, runOnJS } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import DeviceGuard from '../components/DeviceGuard';
import UpdateModal from '../components/ui/UpdateModal';
import { ScrollProvider } from '../constants/ScrollContext';
import { ThemeProvider, useTheme } from '../constants/ThemeContext';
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
    'DMSerifDisplay_400Regular': DMSerifDisplay_400Regular,
  });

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
      <ThemeProvider>
        <InnerRootLayout />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function InnerRootLayout() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isAndroidButtonNav = Platform.OS === 'android' && insets.bottom > 24;

  // Global flicker-free transition crossfade
  const prevBgRef = useRef(theme.colors.bg);
  const [overlayBg, setOverlayBg] = useState<string | null>(null);
  const overlayOpacity = useSharedValue(0);

  if (theme.colors.bg !== prevBgRef.current) {
    setOverlayBg(prevBgRef.current);
    prevBgRef.current = theme.colors.bg;
    overlayOpacity.value = 1;
  }

  useEffect(() => {
    if (overlayBg !== null) {
      overlayOpacity.value = withTiming(0, { duration: 400 }, (finished) => {
        if (finished) {
          runOnJS(setOverlayBg)(null);
        }
      });
    }
  }, [overlayBg]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
    backgroundColor: overlayBg || 'transparent',
  }));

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

  const isDark = theme.id !== 'light';

  return (
    <View style={{ flex: 1 }}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ScrollProvider>
          <DeviceGuard>
            <View style={{ flex: 1, paddingBottom: isAndroidButtonNav ? insets.bottom : 0, backgroundColor: theme.colors.bg }}>
              <StatusBar style={isDark ? 'light' : 'dark'} animated />
              <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: theme.colors.bg } }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="onboarding" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                <Stack.Screen name="(main)" options={{ animation: 'fade' }} />
                <Stack.Screen name="media/[id]" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="provider/[slug]" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="downloads" options={{ animation: 'slide_from_right', headerShown: false }} />
              </Stack>
              <UpdateModal />

              {/* Global Theme Transition Crossfade Overlay */}
              {overlayBg !== null && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    { zIndex: 999999 },
                    overlayStyle,
                  ]}
                />
              )}
            </View>
          </DeviceGuard>
        </ScrollProvider>
      </GestureHandlerRootView>
    </View>
  );
}


