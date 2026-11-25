/**
 * Theme Context — provides theme tokens from Zustand store.
 */
import { createContext, useContext, useMemo } from 'react';
import { useAppStore } from '../stores/appStore';
import { getThemeTokens } from '../constants/themes';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const themeId = useAppStore(s => s.themeId);
  const isDark = useAppStore(s => s.isDarkMode);

  const theme = useMemo(() => getThemeTokens(themeId, isDark), [themeId, isDark]);

  return (
    <ThemeContext.Provider value={theme}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
