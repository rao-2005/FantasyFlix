import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';

export default function SplashScreen() {
  const router = useRouter();
  const theme = useTheme();
  const hasOnboarded = useAppStore(state => state.hasOnboarded);

  const navigateToNextScreen = () => {
    if (hasOnboarded) {
      router.replace('/(main)');
    } else {
      router.replace('/onboarding');
    }
  };

  useEffect(() => {
    navigateToNextScreen();
  }, []);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.bg }]} />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});


