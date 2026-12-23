import React, { createContext, useContext, useEffect } from 'react';
import { Appearance, Platform } from 'react-native';
import { useThemeStore, getThemeTokens, ThemeTokens } from '../themes';

const ThemeContext = createContext<ThemeTokens>(getThemeTokens('purple'));

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const themeType = useThemeStore(state => state.theme);
  const isDark = useThemeStore(state => state.isDark);
  const theme = getThemeTokens(themeType, isDark);

  /**
   * Hand the in-app light/dark choice to the platform.
   *
   * Everything drawn by the OS rather than by us — the iOS tab bar's glass and its labels, the
   * keyboard, share sheets, text selection — reads the window's trait, not our tokens. Without
   * this the app could be in light mode while the tab bar stayed dark (and the other way round),
   * because the trait still said whatever the phone's own setting said.
   *
   * Not on Android: there it changes the activity's night mode, and phones that answer that with an
   * activity restart threw the user out of the app and reloaded Home on every toggle. Nothing we
   * draw on Android depends on it.
   */
  useEffect(() => {
    if (Platform.OS !== 'android') Appearance.setColorScheme(isDark ? 'dark' : 'light');
  }, [isDark]);

  // Back to the phone's own setting when the app goes, not between two toggles.
  useEffect(() => () => {
    if (Platform.OS !== 'android') Appearance.setColorScheme(null);
  }, []);

  return (
    <ThemeContext.Provider value={theme}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeTokens => {
  const context = useContext(ThemeContext);
  return context;
};
