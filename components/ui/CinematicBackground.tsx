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
  const activeColors: [string, string, string] = [theme.colors.bg, theme.colors.surface, theme.colors.elevated];

  // Track current and previous theme colors for transitions
  const [currentColors, setCurrentColors] = useState<[string, string, string]>(activeColors);
  const [prevColors, setPrevColors] = useState<[string, string, string] | null>(null);
  const overlayOpacity = useSharedValue(0);

  if (activeColors[0] !== currentColors[0] || activeColors[1] !== currentColors[1]) {
    setPrevColors(currentColors);
    setCurrentColors(activeColors);
    overlayOpacity.value = 1; // Snap transition overlay to opaque instantly
  }

  useEffect(() => {
    if (prevColors !== null) {
      overlayOpacity.value = withTiming(0, { duration: 400 });
    }
  }, [prevColors]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  return (
    <View style={[styles.container, style]}>
      {/* Active Theme Background Layer */}
      <View style={StyleSheet.absoluteFill}>
        <LinearGradient
          colors={currentColors}
          style={styles.absoluteGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        />
      </View>

      {children}

      {/* Smooth Transition Overlay to eliminate high-contrast flashes */}
      {prevColors !== null && (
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


