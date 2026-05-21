import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CategorySections } from '../components/onboarding/CategorySections';
import { CinematicBackground } from '../components/ui/CinematicBackground';
import { Theme } from '../constants/theme';
import { useTheme } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';


const ContinueButton = ({ onContinue, hasOnboarded }: { onContinue: () => void, hasOnboarded: boolean }) => {
  const theme = useTheme();
  const hasSelection = useAppStore(state =>
    state.selectedGenreIds.length > 0 ||
    state.selectedLanguageIds.length > 0
  );

  return (
    <Animated.View
      entering={FadeInDown.duration(400)}
      style={styles.floatingButtonContainer}
    >
      <TouchableOpacity onPress={onContinue} activeOpacity={0.8} style={[styles.buttonWrapper, { shadowColor: theme.colors.primary }]}>
        <LinearGradient
          colors={hasSelection ? [theme.colors.primary, theme.colors.accent] : ['#2A2A35', '#1E1E28']}
          style={styles.button}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          <Text style={[styles.buttonText, !hasSelection && { color: theme.colors.textSecondary }]}>
            {hasSelection ? 'Continue' : 'Skip & Explore'}
          </Text>
        </LinearGradient>
      </TouchableOpacity>
    </Animated.View>
  );
};

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  const hasOnboarded = useAppStore(state => state.hasOnboarded);
  const setHasOnboarded = useAppStore(state => state.setHasOnboarded);

  useEffect(() => {
    if (Platform.OS === 'web') {
      handleContinue();
    }
  }, []);

  const handleContinue = () => {
    setHasOnboarded(true);
    if (Platform.OS !== 'web' && hasOnboarded && router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(main)');
    }
  };

  if (Platform.OS === 'web') return null;

  return (
    <CinematicBackground>
      {hasOnboarded && router.canGoBack() && (
        <TouchableOpacity
          style={[styles.closeButton, { top: insets.top || 20 }]}
          onPress={() => router.back()}
        >
          <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
          <Ionicons name="close" size={24} color="#FFF" />
        </TouchableOpacity>
      )}
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Animated.View entering={FadeInDown.delay(100).duration(500)}>
          <Text style={[styles.title, { color: theme.colors.text }]}>Explore</Text>
          <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>Discover content by genres, languages, and more.</Text>
        </Animated.View>

        <CategorySections />

        <View style={{ height: 160 }} />
      </ScrollView>

      <ContinueButton onContinue={handleContinue} hasOnboarded={hasOnboarded} />
    </CinematicBackground>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingTop: 100,
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  title: {
    fontSize: Theme.typography.sizes.h1,
    fontFamily: Theme.typography.fontFamily.heavy,
    color: '#FFF',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: Theme.typography.sizes.body,
    color: Theme.colors.textSecondary,
    marginBottom: 40,
    fontFamily: Theme.typography.fontFamily.regular,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
    maxWidth: 1200,
    alignSelf: 'center',
  },
  floatingButtonContainer: {
    position: 'absolute',
    bottom: 30, // Adjusted for safe area
    left: 20,
    right: 20,
  },
  buttonWrapper: {
    shadowColor: Theme.colors.primary,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  closeButton: {
    position: 'absolute',
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    overflow: 'hidden',
  },
  button: {
    paddingVertical: 18,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    color: '#FFF',
    fontSize: Theme.typography.sizes.h3,
    fontFamily: Theme.typography.fontFamily.bold,
  },
});
