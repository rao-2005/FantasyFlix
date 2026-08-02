import React, { createContext, useContext } from 'react';
import { useThemeStore, getThemeTokens, ThemeTokens } from '../themes';

const ThemeContext = createContext<ThemeTokens>(getThemeTokens('purple'));

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const themeType = useThemeStore(state => state.theme);
  const isDark = useThemeStore(state => state.isDark);
  const theme = getThemeTokens(themeType, isDark);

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
