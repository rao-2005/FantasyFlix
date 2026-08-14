/**
 * Theme System — 5 palettes × dark/light mode
 * Matches the Expo app's theming exactly.
 */

const baseTheme = {
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 },
  borderRadius: { card: 16, sheet: 24, pill: 99 },
  typography: {
    fontFamily: {
      hero: "'DM Serif Display', serif",
      body: "'Inter', sans-serif",
      bodyMedium: "'Inter', sans-serif",
      bodyBold: "'Inter', sans-serif",
      bodyHeavy: "'Inter', sans-serif",
    },
    sizes: { small: 12, base: 14, body: 16, h3: 20, h2: 24, h1: 32, hero: 48 },
    weights: { regular: '400', medium: '500', bold: '700', heavy: '900' },
  },
};

export const GOLD_DARK = {
  ...baseTheme, id: 'midnight',
  colors: {
    bg: '#07060D', surface: '#0F0E1A', elevated: '#18172A',
    accent: '#F0C93A', accent2: '#9B8BFF',
    textPrimary: '#EEEAF8', textSecondary: '#7A7690', border: 'rgba(240,201,58,0.1)',
    rimLight: 'rgba(240,201,58,0.06)', error: '#FF453A', success: '#32D74B',
    primary: '#F0C93A', text: '#EEEAF8', textMuted: '#7A7690', surfaceHighlight: '#18172A',
  },
};

export const GOLD_LIGHT = {
  ...baseTheme, id: 'light',
  colors: {
    bg: '#FCFAF2', surface: '#FFFFFF', elevated: '#F5F2E5',
    accent: '#D4AF37', accent2: '#C5A02B',
    textPrimary: '#1A1813', textSecondary: '#6E6A5F', border: 'rgba(212,175,55,0.15)',
    rimLight: 'rgba(255,255,255,0.9)', error: '#FF3B30', success: '#34C759',
    primary: '#D4AF37', text: '#1A1813', textMuted: '#6E6A5F', surfaceHighlight: '#F5F2E5',
  },
};

export const EMERALD_DARK = {
  ...baseTheme, id: 'emerald',
  colors: {
    bg: '#040806', surface: '#0B130E', elevated: '#122018',
    accent: '#00E676', accent2: '#00B0FF',
    textPrimary: '#E0F2F1', textSecondary: '#78909C', border: 'rgba(0,230,118,0.08)',
    rimLight: 'rgba(255,255,255,0.06)', error: '#FF453A', success: '#00E676',
    primary: '#00E676', text: '#E0F2F1', textMuted: '#78909C', surfaceHighlight: '#122018',
  },
};

export const EMERALD_LIGHT = {
  ...baseTheme, id: 'light',
  colors: {
    bg: '#F0FDF4', surface: '#FFFFFF', elevated: '#DCFCE7',
    accent: '#00E676', accent2: '#00B0FF',
    textPrimary: '#0F291E', textSecondary: '#607D8B', border: 'rgba(0,230,118,0.12)',
    rimLight: 'rgba(255,255,255,0.9)', error: '#FF3B30', success: '#34C759',
    primary: '#00E676', text: '#0F291E', textMuted: '#607D8B', surfaceHighlight: '#DCFCE7',
  },
};

export const NORDIC_DARK = {
  ...baseTheme, id: 'nordic',
  colors: {
    bg: '#050B14', surface: '#0E1726', elevated: '#172436',
    accent: '#38BDF8', accent2: '#6366F1',
    textPrimary: '#F0F9FF', textSecondary: '#94A3B8', border: 'rgba(56,189,248,0.08)',
    rimLight: 'rgba(255,255,255,0.06)', error: '#FF453A', success: '#34C759',
    primary: '#38BDF8', text: '#F0F9FF', textMuted: '#94A3B8', surfaceHighlight: '#172436',
  },
};

export const NORDIC_LIGHT = {
  ...baseTheme, id: 'light',
  colors: {
    bg: '#F0F9FF', surface: '#FFFFFF', elevated: '#E0F2FE',
    accent: '#0284C7', accent2: '#6366F1',
    textPrimary: '#0F2537', textSecondary: '#64748B', border: 'rgba(56,189,248,0.12)',
    rimLight: 'rgba(255,255,255,0.9)', error: '#FF3B30', success: '#34C759',
    primary: '#38BDF8', text: '#0F2537', textMuted: '#64748B', surfaceHighlight: '#E0F2FE',
  },
};

export const CYBERPURPLE_DARK = {
  ...baseTheme, id: 'purple',
  colors: {
    bg: '#07050F', surface: '#100D20', elevated: '#1A1632',
    accent: '#A855F7', accent2: '#EC4899',
    textPrimary: '#F3E8FF', textSecondary: '#8A8899', border: 'rgba(168,85,247,0.08)',
    rimLight: 'rgba(168,85,247,0.06)', error: '#FF453A', success: '#34C759',
    primary: '#A855F7', text: '#F3E8FF', textMuted: '#8A8899', surfaceHighlight: '#1A1632',
  },
};

export const CYBERPURPLE_LIGHT = {
  ...baseTheme, id: 'light',
  colors: {
    bg: '#F9F5FF', surface: '#FFFFFF', elevated: '#F3E8FF',
    accent: '#A855F7', accent2: '#EC4899',
    textPrimary: '#1E1625', textSecondary: '#7C708A', border: 'rgba(168,85,247,0.12)',
    rimLight: 'rgba(255,255,255,0.9)', error: '#FF3B30', success: '#34C759',
    primary: '#A855F7', text: '#1E1625', textMuted: '#7C708A', surfaceHighlight: '#F3E8FF',
  },
};

export const THEME_NAMES = {
  midnight: 'Midnight Gold',
  emerald: 'Midnight Emerald',
  nordic: 'Nordic Blue',
  purple: 'Cyber Purple',
  light: 'Immersive Light',
};

export const THEME_ICONS = {
  midnight: '⚡', emerald: '🌿', nordic: '🧭', purple: '🔮', light: '☀️',
};

export function getThemeTokens(type, isDark) {
  if (!isDark) {
    if (type === 'purple') return CYBERPURPLE_LIGHT;
    if (type === 'emerald') return EMERALD_LIGHT;
    if (type === 'nordic') return NORDIC_LIGHT;
    return GOLD_LIGHT;
  }
  if (type === 'purple') return CYBERPURPLE_DARK;
  if (type === 'emerald') return EMERALD_DARK;
  if (type === 'nordic') return NORDIC_DARK;
  if (type === 'light') return GOLD_DARK;
  return GOLD_DARK;
}
