import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useAppStore } from '../store/appStore';
import { AppTheme, getAppTheme } from './theme';

const ThemeContext = createContext<AppTheme>(getAppTheme(true, 'default'));

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isDarkMode = useAppStore(state => state.isDarkMode);
  const themeId = useAppStore(state => state.themeId);

  const theme = useMemo(() => getAppTheme(isDarkMode, themeId), [isDarkMode, themeId]);

  const overlayOpacity = useSharedValue(0);
  const isFirstRender = useRef(true);

  // States to track the current and previous background colors for smooth crossfades
  const [currentBg, setCurrentBg] = useState(theme.colors.background);
  const [prevBg, setPrevBg] = useState<string | null>(null);

  // Derived State Pattern: instantly intercept theme changes during the render phase
  if (theme.colors.background !== currentBg) {
    if (isFirstRender.current) {
      isFirstRender.current = false;
    } else {
      setPrevBg(currentBg);
      overlayOpacity.value = 1; // Snaps overlay to opaque instantly before frame paint
    }
    setCurrentBg(theme.colors.background);
  }

  // Smoothly fade out the previous theme overlay once it's captured in state
  useEffect(() => {
    if (prevBg !== null) {
      overlayOpacity.value = withTiming(0, { duration: 400 });
    }
  }, [prevBg]);

  // Clean up initial load flag after mount
  useEffect(() => {
    isFirstRender.current = false;
  }, []);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  // Render the overlay using the previous background color during active transitions to eliminate any screen flash
  const activeOverlayBg = theme.colors.background !== currentBg ? currentBg : (prevBg || theme.colors.background);

  return (
    <ThemeContext.Provider value={theme}>
      <View style={styles.flex}>
        {children}
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: activeOverlayBg, zIndex: 9999 },
            overlayStyle,
          ]}
        />
      </View>
    </ThemeContext.Provider>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
});

export const useTheme = (): AppTheme => useContext(ThemeContext);
