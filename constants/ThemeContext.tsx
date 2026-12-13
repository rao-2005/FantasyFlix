import React, { createContext, useContext, useEffect } from 'react';
import { Appearance } from 'react-native';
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
   */
  useEffect(() => {
    Appearance.setColorScheme(isDark ? 'dark' : 'light');
    return () => Appearance.setColorScheme(null);   // back to the phone's own setting
  }, [isDark]);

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
