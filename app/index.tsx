import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { CinematicBackground } from '../components/ui/CinematicBackground';
import { Theme } from '../constants/theme';
import { useAppStore } from '../store/appStore';

export default function SplashScreen() {
  const router = useRouter();
  const hasOnboarded = useAppStore(state => state.hasOnboarded);

  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.8);

  const navigateToNextScreen = () => {
    if (hasOnboarded) {
      router.replace('/(main)');
    } else {
      router.replace('/onboarding');
    }
  };

  useEffect(() => {
    // Snappier logo reveals
    opacity.value = withTiming(1, { duration: 800, easing: Easing.out(Easing.quad) });
    scale.value = withTiming(1, { duration: 1200, easing: Easing.out(Easing.back(1.5)) });

    // Quick fade out and fly to next screen
    opacity.value = withDelay(
      1000,
      withTiming(0, { duration: 500 }, (finished) => {
        if (finished) {
          runOnJS(navigateToNextScreen)();
        }
      })
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return (
    <CinematicBackground style={styles.container}>
      <Animated.View style={[styles.content, animatedStyle]}>
        <Text style={styles.logoText}>CINE</Text>
        <Text style={styles.logoAccent}>FLIX</Text>
      </Animated.View>
    </CinematicBackground>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    flexDirection: 'row',
  },
  logoText: {
    fontSize: 48,
    color: '#FFFFFF',
    fontFamily: Theme.typography.fontFamily.heavy,
    letterSpacing: 4,
  },
  logoAccent: {
    fontSize: 48,
    color: Theme.colors.primary,
    fontFamily: Theme.typography.fontFamily.heavy,
    letterSpacing: 4,
  },
});
