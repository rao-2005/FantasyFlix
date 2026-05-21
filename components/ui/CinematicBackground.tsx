import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';

interface CinematicBackgroundProps {
  children?: React.ReactNode;
  style?: any;
}

export const CinematicBackground: React.FC<CinematicBackgroundProps> = ({ children, style }) => {
  const theme = useTheme();
  const isDark = theme.colors.isDark;

  // Track current and previous dark mode state for derived transitions
  const [currentIsDark, setCurrentIsDark] = useState(isDark);
  const [prevIsDark, setPrevIsDark] = useState<boolean | null>(null);
  const overlayOpacity = useSharedValue(0);

  // Derived State Pattern: Instantly capture theme toggle during render phase
  if (isDark !== currentIsDark) {
    setPrevIsDark(currentIsDark);
    setCurrentIsDark(isDark);
    overlayOpacity.value = 1; // Snap transition overlay to opaque instantly
  }

  // Smoothly fade out the previous theme overlay once captured
  useEffect(() => {
    if (prevIsDark !== null) {
      overlayOpacity.value = withTiming(0, { duration: 400 });
    }
  }, [prevIsDark]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const darkColors: [string, string, string] = ['#1F2335', '#1A1B26', '#24283B'];
  const lightColors: [string, string, string] = ['#F0F1F5', '#F2F2F7', '#FFFFFF'];

  const activeColors = isDark ? darkColors : lightColors;
  const prevColors = prevIsDark ? darkColors : lightColors;

  return (
    <View style={[styles.container, style]}>
      {/* Active Theme Background Layer */}
      <View style={StyleSheet.absoluteFill}>
        <LinearGradient
          colors={activeColors}
          style={styles.absoluteGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        />
      </View>

      {children}

      {/* Smooth Transition Overlay to eliminate high-contrast flashes and raw visual snaps */}
      {prevIsDark !== null && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { zIndex: 99999 },
            overlayStyle,
          ]}
        >
          <LinearGradient
            colors={prevColors}
            style={styles.absoluteGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          />
        </Animated.View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  absoluteGradient: {
    ...StyleSheet.absoluteFillObject,
  },
});

