import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeType = 'light' | 'midnight' | 'emerald' | 'nordic' | 'purple';

export interface ThemeTokens {
  id: ThemeType;
  colors: {
    bg: string;
    surface: string;
    elevated: string;
    accent: string;
    accent2: string;
    textPrimary: string;
    textSecondary: string;
    border: string;
    rimLight: string;
    error: string;
    success: string;
    primary: string; // for backward compatibility/easy mapping
    text: string;    // for backward compatibility
    textMuted: string; // for backward compatibility
    surfaceHighlight: string; // for backward compatibility
  };
  spacing: {
    xs: number;   // 4
    sm: number;   // 8
    md: number;   // 12
    lg: number;   // 16
    xl: number;   // 24
    xxl: number;  // 32
    xxxl: number; // 48
  };
  borderRadius: {
    card: number;   // 16
    sheet: number;  // 24
    pill: number;   // 99
  };
  typography: {
    fontFamily: {
      hero: string;
      body: string;
      bodyMedium: string;
      bodyBold: string;
      bodyHeavy: string;
    };
    sizes: {
      small: number;
      base: number;
      body: number;
      h3: number;
      h2: number;
      h1: number;
      hero: number;
    };
  };
}

const baseTheme = {
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    xxl: 32,
    xxxl: 48,
  },
  borderRadius: {
    card: 16,
    sheet: 24,
    pill: 99,
  },
  typography: {
    fontFamily: {
      hero: 'DMSerifDisplay_400Regular',
      body: 'Inter-Regular',
      bodyMedium: 'Inter-Medium',
      bodyBold: 'Inter-Bold',
      bodyHeavy: 'Inter-Heavy',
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
  },
};

export const GOLD_DARK: ThemeTokens = {
  ...baseTheme,
  id: 'midnight',
  colors: {
    bg: '#07060D',
    surface: '#0F0E1A',
    elevated: '#18172A',
    accent: '#F0C93A',
    accent2: '#9B8BFF',
    textPrimary: '#EEEAF8',
    textSecondary: '#7A7690',
    border: 'rgba(240,201,58,0.1)',
    rimLight: 'rgba(240,201,58,0.06)',
    error: '#FF453A',
    success: '#32D74B',
    primary: '#F0C93A',
    text: '#EEEAF8',
    textMuted: '#7A7690',
    surfaceHighlight: '#18172A',
  },
};

export const GOLD_LIGHT: ThemeTokens = {
  ...baseTheme,
  id: 'light',
  colors: {
    bg: '#FCFAF2',          // rich warm off-white / champagne
    surface: '#FFFFFF',     // clean white
    elevated: '#F5F2E5',    // soft warm cream
    accent: '#D4AF37',      // true gold accent
    accent2: '#C5A02B',     // deep gold
    textPrimary: '#1A1813', // dark slate with hint of warm brown
    textSecondary: '#6E6A5F', // soft warm grey
    border: 'rgba(212,175,55,0.15)', // faint gold tinted border
    rimLight: 'rgba(255,255,255,0.9)',
    error: '#FF3B30',
    success: '#34C759',
    primary: '#D4AF37',     // gold primary
    text: '#1A1813',
    textMuted: '#6E6A5F',
    surfaceHighlight: '#F5F2E5',
  },
};

export const EMERALD_DARK: ThemeTokens = {
  ...baseTheme,
  id: 'emerald',
  colors: {
    bg: '#040806',          // very deep emerald black
    surface: '#0B130E',     // dark forest green slate
    elevated: '#122018',    // elevated green slate
    accent: '#00E676',      // vibrant mint/emerald green
    accent2: '#00B0FF',     // teal-blue highlights
    textPrimary: '#E0F2F1', // fresh light ice-green
    textSecondary: '#78909C', // slate grey
    border: 'rgba(0,230,118,0.08)', // green tinted border
    rimLight: 'rgba(255,255,255,0.06)',
    error: '#FF453A',
    success: '#00E676',
    primary: '#00E676',
    text: '#E0F2F1',
    textMuted: '#78909C',
    surfaceHighlight: '#122018',
  },
};

export const EMERALD_LIGHT: ThemeTokens = {
  ...baseTheme,
  id: 'light',
  colors: {
    bg: '#F0FDF4',          // very light mint off-white
    surface: '#FFFFFF',     // clean white
    elevated: '#DCFCE7',    // soft green cream
    accent: '#00E676',      // emerald green
    accent2: '#00B0FF',     // blue
    textPrimary: '#0F291E', // dark green-slate
    textSecondary: '#607D8B', // slate grey
    border: 'rgba(0,230,118,0.12)', // green tinted border
    rimLight: 'rgba(255,255,255,0.9)',
    error: '#FF3B30',
    success: '#34C759',
    primary: '#00E676',
    text: '#0F291E',
    textMuted: '#607D8B',
    surfaceHighlight: '#DCFCE7',
  },
};

export const NORDIC_DARK: ThemeTokens = {
  ...baseTheme,
  id: 'nordic',
  colors: {
    bg: '#050B14',          // very deep arctic blue-black
    surface: '#0E1726',     // dark slate-blue
    elevated: '#172436',    // elevated slate-blue
    accent: '#38BDF8',      // sky blue accent
    accent2: '#6366F1',     // indigo highlight
    textPrimary: '#F0F9FF', // ice-blue white
    textSecondary: '#94A3B8', // cold slate grey
    border: 'rgba(56,189,248,0.08)', // blue tinted border
    rimLight: 'rgba(255,255,255,0.06)',
    error: '#FF453A',
    success: '#34C759',
    primary: '#38BDF8',
    text: '#F0F9FF',
    textMuted: '#94A3B8',
    surfaceHighlight: '#172436',
  },
};

export const NORDIC_LIGHT: ThemeTokens = {
  ...baseTheme,
  id: 'light',
  colors: {
    bg: '#F0F9FF',          // very light sky-blue off-white
    surface: '#FFFFFF',     // clean white
    elevated: '#E0F2FE',    // soft sky cream
    accent: '#0284C7',      // sky blue
    accent2: '#6366F1',     // indigo
    textPrimary: '#0F2537', // dark blue-slate
    textSecondary: '#64748B', // slate grey
    border: 'rgba(56,189,248,0.12)', // blue tinted border
    rimLight: 'rgba(255,255,255,0.9)',
    error: '#FF3B30',
    success: '#34C759',
    primary: '#38BDF8',
    text: '#0F2537',
    textMuted: '#64748B',
    surfaceHighlight: '#E0F2FE',
  },
};

export const CYBERPURPLE_DARK: ThemeTokens = {
  ...baseTheme,
  id: 'purple',
  colors: {
    bg: '#07050F',          // very deep indigo-purple black
    surface: '#100D20',     // dark purple slate
    elevated: '#1A1632',    // elevated purple slate
    accent: '#A855F7',      // vibrant neon purple / amethyst
    accent2: '#EC4899',     // vibrant hot pink highlight
    textPrimary: '#F3E8FF', // fresh ice-purple white
    textSecondary: '#8A8899', // neutral slate gray
    border: 'rgba(168,85,247,0.08)', // purple tinted border
    rimLight: 'rgba(168,85,247,0.06)',
    error: '#FF453A',
    success: '#34C759',
    primary: '#A855F7',
    text: '#F3E8FF',
    textMuted: '#8A8899',
    surfaceHighlight: '#1A1632',
  },
};

export const CYBERPURPLE_LIGHT: ThemeTokens = {
  ...baseTheme,
  id: 'light',
  colors: {
    bg: '#F9F5FF',          // very light lavender-tinted off-white
    surface: '#FFFFFF',     // clean white
    elevated: '#F3E8FF',    // soft purple cream
    accent: '#A855F7',      // purple accent
    accent2: '#EC4899',     // hot pink
    textPrimary: '#1E1625', // dark slate purple
    textSecondary: '#7C708A', // slate purple grey
    border: 'rgba(168,85,247,0.12)', // purple tinted border
    rimLight: 'rgba(255,255,255,0.9)',
    error: '#FF3B30',
    success: '#34C759',
    primary: '#A855F7',
    text: '#1E1625',
    textMuted: '#7C708A',
    surfaceHighlight: '#F3E8FF',
  },
};

export const themes: Record<ThemeType, ThemeTokens> = {
  light: GOLD_LIGHT,
  midnight: GOLD_DARK,
  emerald: EMERALD_DARK,
  nordic: NORDIC_DARK,
  purple: CYBERPURPLE_DARK,
};

interface ThemeState {
  theme: ThemeType;
  isDark: boolean;
  setTheme: (theme: ThemeType) => void;
  toggleDark: () => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: 'purple',
      isDark: true,
      setTheme: (theme) => set(() => {
        const isDark = theme !== 'light';
        return { theme, isDark };
      }),
      toggleDark: () => set((state) => ({ isDark: !state.isDark })),
    }),
    {
      name: 'cinematic-theme-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

export const getThemeTokens = (type: ThemeType, isDark?: boolean): ThemeTokens => {
  const activeDark = isDark !== undefined ? isDark : useThemeStore.getState().isDark;
  
  if (!activeDark) {
    if (type === 'purple') return CYBERPURPLE_LIGHT;
    if (type === 'emerald') return EMERALD_LIGHT;
    if (type === 'nordic') return NORDIC_LIGHT;
    return GOLD_LIGHT;
  } else {
    if (type === 'purple') return CYBERPURPLE_DARK;
    if (type === 'emerald') return EMERALD_DARK;
    if (type === 'nordic') return NORDIC_DARK;
    if (type === 'light') return GOLD_DARK;
    return GOLD_DARK;
  }
};
