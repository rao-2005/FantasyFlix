import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../constants/ThemeContext';

interface CinematicBackgroundProps {
  children?: React.ReactNode;
  style?: any;
}

/**
 * Renders the cinematic background gradient that adapts to the current theme.
 * Theme transition smoothing is handled globally by the overlay in _layout.tsx
 * (cover → change → uncover strategy), so this component simply reflects the
 * current theme without any local transition logic.
 */
export const CinematicBackground: React.FC<CinematicBackgroundProps> = ({ children, style }) => {
  const theme = useTheme();
  const colors: [string, string, string] = [theme.colors.bg, theme.colors.surface, theme.colors.elevated];

  return (
    <View style={[styles.container, style]}>
      <LinearGradient
        colors={colors}
        style={StyleSheet.absoluteFill}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      />
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
