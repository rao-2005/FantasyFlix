import { Stack } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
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
import { DMSerifDisplay_400Regular } from '@expo-google-fonts/dm-serif-display';
import { AppState, Platform, View, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, runOnJS } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import DeviceGuard from '../components/DeviceGuard';
import AppAccessGate from '../components/AppAccessGate';
import UpdateModal from '../components/ui/UpdateModal';
import { ScrollProvider } from '../constants/ScrollContext';
import { ThemeProvider, useTheme } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';
import { useUpdateStore } from '../store/updateStore';
import { useThemeTransitionStore } from '../store/themeTransitionStore';
import { ContinuityBanner } from '../components/ui/ContinuityBanner';
import { TmdbOutageGate } from '../components/ui/TmdbOutageGate';
import { useTmdbStatusStore } from '../store/tmdbStatusStore';
import StreamSnifferRoot from '../components/StreamSnifferRoot';
import { hydrateUsageBudget } from '../utils/usageBudget';
import { sweepInterruptedLeftovers } from '../store/downloadService';
import { startDownloadLiveActivityBridge } from '../store/downloadLiveActivity';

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

  // Load the shared daily database budget before anything can report to it, so the operation
  // counts left over from the previous run are added back rather than lost, and a device that
  // already hit today's limit knows it without waiting for a round trip.
  useEffect(() => {
    hydrateUsageBudget().catch(() => { });
  }, []);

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

  // ── Smooth theme transition overlay ──────────────────────────────────────
  // Strategy: "cover → change → uncover"
  //  1. When ThemeToggleButton is pressed it calls startTransition(action, currentBg)
  //  2. We detect pendingAction here, fade the overlay IN (opacity 0→1, ~120ms)
  //  3. While fully opaque (user sees nothing), we execute the theme toggle
  //  4. We call clearTransition() and fade the overlay OUT (opacity 1→0, ~280ms)
  // This guarantees that no intermediate state (old bg + new text colors) is ever visible.
  const pendingAction   = useThemeTransitionStore(s => s.pendingAction);
  const overlayColor    = useThemeTransitionStore(s => s.overlayColor);
  const clearTransition = useThemeTransitionStore(s => s.clearTransition);
  const overlayOpacity  = useSharedValue(0);

  useEffect(() => {
    if (!pendingAction) return;
    // Phase 1: Fade overlay IN
    overlayOpacity.value = withTiming(1, { duration: 120 }, (finished) => {
      if (!finished) return;
      // Phase 2: Execute theme change while hidden
      runOnJS(pendingAction)();
      runOnJS(clearTransition)();
      // Phase 3: Fade overlay OUT
      overlayOpacity.value = withTiming(0, { duration: 280 });
    });
  }, [pendingAction]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
    backgroundColor: overlayColor,
  }));

  useEffect(() => {
    // Lock the whole app to portrait at runtime. app.json now allows all
    // orientations (so the video player can force landscape in fullscreen),
    // so we pin portrait here regardless of the device's auto-rotate setting.
    // The player switches to landscape on fullscreen and back to portrait on exit.
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  useEffect(() => {
    // Temporary folders and .part.mp4 files left by a download the app was killed in.
    sweepInterruptedLeftovers().catch(() => {});
  }, []);

  useEffect(() => {
    // iOS only: shows a running download in the Dynamic Island.
    return startDownloadLiveActivityBridge();
  }, []);

  useEffect(() => {
    // Android updates are full APKs from GitHub Releases; iOS still uses the
    // Expo OTA path. Both are driven from here.
    //
    // On Android the app checks on every open and every close, and an update
    // that was downloaded but deferred ("Later") goes straight to the system
    // installer on the next open — so the app always comes back on the newest
    // version. iOS keeps its 30s delay, because its check talks to Firebase and
    // those persistent connections compete with fetch() on cellular networks.
    const isAndroid = Platform.OS === 'android';
    const launchDelay = isAndroid ? 6000 : 30000;
    let updateTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const store = useUpdateStore.getState();

    // A pending install must not wait on the launch delay.
    store.applyPendingInstallIfAny()
      .then(installing => {
        if (cancelled || installing) return;
        updateTimer = setTimeout(() => store.checkAndDownloadUpdates(false), launchDelay);
      })
      .catch(() => {
        if (!cancelled) {
          updateTimer = setTimeout(() => store.checkAndDownloadUpdates(false), launchDelay);
        }
      });

    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        // Returning to the app: install what is already waiting, otherwise look
        // for something new (the store throttles automatic checks).
        store.applyPendingInstallIfAny().then(installing => {
          if (!installing) store.checkAndDownloadUpdates(false, true);
        }).catch(() => {});
      } else if (nextState === 'background') {
        // Leaving the app: fetch quietly so the next open has it ready.
        store.checkAndDownloadUpdates(false, true);
      }
    });

    // Register the local background notification task for unreleased movies
    import('../tasks/notificationTask').then(module => {
      module.registerBackgroundFetchAsync().catch(console.warn);
    }).catch(console.warn);

    return () => {
      cancelled = true;
      if (updateTimer) clearTimeout(updateTimer);
      appStateSub.remove();
    };
  }, []);

  useEffect(() => {
    // One TMDB health probe on every app launch (restart = re-check). Runs in
    // parallel with screen loads — never on a timer. If the API is down the
    // gate covers the app as soon as this returns (≤6s).
    useTmdbStatusStore.getState().recheck();
  }, []);

  const isDark = theme.id !== 'light';

  return (
    <View style={{ flex: 1 }}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ScrollProvider>
          <AppAccessGate>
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
              <ContinuityBanner />
              <StreamSnifferRoot />
              {/* Full-screen blocking gate while TMDB is down (above everything) */}
              <TmdbOutageGate />

              {/* Global Smooth Theme Transition Overlay */}
              <Animated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { zIndex: 999999 },
                  overlayStyle,
                ]}
              />
            </View>
          </DeviceGuard>
          </AppAccessGate>
        </ScrollProvider>
      </GestureHandlerRootView>
    </View>
  );
}


