
const baseTheme = {
  typography: {
    fontFamily: {
      regular: 'Inter-Regular',
      medium: 'Inter-Medium',
      bold: 'Inter-Bold',
      heavy: 'Inter-Heavy',
    },
    sizes: {
      small: 12,
      base: 14,
      body: 16,
      h3: 20,
      h2: 24,
      h1: 32,
      hero: 48,
    },
    weights: {
      regular: '400' as const,
      medium: '500' as const,
      bold: '700' as const,
      heavy: '900' as const,
    }
  },
  animation: {
    spring: {
      damping: 15,
      stiffness: 150,
      mass: 0.5,
    },
    fade: {
      duration: 300,
    },
  },
};


export type ThemeID = 'default' | 'midnight' | 'forest' | 'sunset' | 'cyber' | 'classic';

export const THEME_CONFIGS: Record<ThemeID, { name: string; primary: string; accent: string }> = {
  default: {
    name: 'Violet',
    primary: '#8B5CF6',
    accent: '#7C3AED',
  },
  midnight: {
    name: 'Midnight',
    primary: '#3B82F6',
    accent: '#2563EB',
  },
  forest: {
    name: 'Forest',
    primary: '#10B981',
    accent: '#059669',
  },
  sunset: {
    name: 'Sunset',
    primary: '#F59E0B',
    accent: '#D97706',
  },
  cyber: {
    name: 'Cyberpunk',
    primary: '#FF007F',
    accent: '#9D00FF',
  },
  classic: {
    name: 'Classic',
    primary: '#6B7280',
    accent: '#4B5563',
  },
};

const getColors = (isDark: boolean, themeId: ThemeID = 'default') => {
  const config = THEME_CONFIGS[themeId] || THEME_CONFIGS.default;
  
  if (isDark) {
    return {
      background: '#1A1B26',
      surface: '#24283B',
      surfaceHighlight: '#292E42',
      primary: config.primary,
      accent: config.accent,
      text: '#FFFFFF',
      textSecondary: '#A9B1D6',
      textMuted: '#565F89',
      border: '#3B4261',
      error: '#FF453A',
      success: '#32D74B',
      isDark: true,
    };
  }
  
  return {
    background: '#F2F2F7',
    surface: '#FFFFFF',
    surfaceHighlight: '#E5E5EA',
    primary: config.primary,
    accent: config.accent,
    text: '#0A0A0F',
    textSecondary: '#5A5A62',
    textMuted: '#9A9AA0',
    border: '#C8C8D0',
    error: '#FF3B30',
    success: '#34C759',
    isDark: false,
  };
};

export const getAppTheme = (isDark: boolean, themeId: ThemeID): AppTheme => {
  return {
    ...baseTheme,
    colors: getColors(isDark, themeId),
  };
};

// Default exports for initial states
export const DarkTheme = getAppTheme(true, 'default');
export const LightTheme = getAppTheme(false, 'default');

export const Theme = DarkTheme;
export type AppTheme = {
  typography: typeof baseTheme.typography;
  animation: typeof baseTheme.animation;
  colors: ReturnType<typeof getColors>;
};

