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
import { AnimatedButton } from '../components/ui/AnimatedButton';
import { useTheme } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';

const ContinueButton = ({ onContinue }: { onContinue: () => void }) => {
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
      <AnimatedButton
        onPress={onContinue}
        accessibilityLabel="Continue to main app"
        style={styles.buttonWrapper}
      >
        <LinearGradient
          colors={hasSelection ? [theme.colors.accent, theme.colors.accent2] : [theme.colors.elevated, theme.colors.surface]}
          style={styles.button}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          <Text style={[styles.buttonText, { fontFamily: theme.typography.fontFamily.bodyBold }, !hasSelection && { color: theme.colors.textSecondary }]}>
            {hasSelection ? 'Continue' : 'Skip & Explore'}
          </Text>
        </LinearGradient>
      </AnimatedButton>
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
          <Ionicons name="close" size={24} color={theme.colors.textPrimary} />
        </TouchableOpacity>
      )}
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Animated.View entering={FadeInDown.delay(100).duration(500)}>
          <Text style={[styles.title, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>Explore</Text>
          <Text style={[styles.subtitle, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>Discover content by genres, languages, and more.</Text>
        </Animated.View>

        <CategorySections />

        <View style={{ height: 160 }} />
      </ScrollView>

      <ContinueButton onContinue={handleContinue} />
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
    fontSize: 36,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    marginBottom: 40,
    lineHeight: 22,
  },
  floatingButtonContainer: {
    position: 'absolute',
    bottom: 30,
    left: 20,
    right: 20,
  },
  buttonWrapper: {
    width: '100%',
    borderRadius: 30,
    elevation: 8,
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
    width: '100%',
  },
  buttonText: {
    color: '#FFF',
    fontSize: 18,
  },
});

