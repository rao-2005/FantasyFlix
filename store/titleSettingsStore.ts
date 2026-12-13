import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Player settings remembered for one movie or series. Only what the viewer changed themselves is
 * here; a missing field means "use the normal default". A series keeps one set for all episodes.
 * Streamed and downloaded playback share it.
 */
export interface TitleSettings {
  /** Picked video height, or 'auto'. A height, not a level index: indexes differ per stream. */
  quality?: number | 'auto';
  /** Picked subtitle track, or 'off'. `nth` separates tracks that share a label. */
  subtitle?: { label: string; lang?: string; nth: number } | 'off';
  /** Picked audio language. */
  language?: string;
  speed?: number;
  /** Picked mirror, and the server it belongs to. */
  mirror?: { providerId: string; index: number };
}

interface TitleSettingsState {
  settings: Record<string, TitleSettings>;
  remember: (key: string, patch: TitleSettings) => void;
}

export const titleSettingsKey = (mediaType: 'movie' | 'tv', tmdbId: number | string) => `${mediaType}:${tmdbId}`;

export const useTitleSettingsStore = create<TitleSettingsState>()(
  persist(
    (set) => ({
      settings: {},
      remember: (key, patch) =>
        set((s) => ({ settings: { ...s.settings, [key]: { ...s.settings[key], ...patch } } })),
    }),
    { name: 'title-player-settings', storage: createJSONStorage(() => AsyncStorage) }
  )
);

export const getTitleSettings = (key?: string): TitleSettings =>
  (key && useTitleSettingsStore.getState().settings[key]) || {};

interface Track { label: string; lang: string }

/** What to store for the track at `index`, so `findSubtitle` finds the same one next time. */
export function describeSubtitle(tracks: Track[], index: number): NonNullable<TitleSettings['subtitle']> {
  const t = tracks[index];
  if (!t) return 'off';
  return { label: t.label, lang: t.lang, nth: tracks.slice(0, index).filter((x) => x.label === t.label).length };
}

/**
 * The track to show: the remembered one, else another in the same language, else English.
 * -1 means no subtitles. `canon` reduces a label or code to a language name.
 */
export function findSubtitle(tracks: Track[], saved: TitleSettings['subtitle'], canon: (v?: string) => string): number {
  if (saved === 'off') return -1;
  if (saved) {
    const same = tracks.map((t, i) => ({ t, i })).filter((x) => x.t.label === saved.label);
    if (same.length) return (same[saved.nth] ?? same[0]).i;
    const want = canon(saved.label) || canon(saved.lang);
    const byLang = tracks.findIndex((t) => canon(t.label) === want || canon(t.lang) === want);
    if (byLang >= 0) return byLang;
  }
  return tracks.findIndex((t) => canon(t.label) === 'english' || canon(t.lang) === 'english');
}

/** The level for a remembered height: the same height, else the tallest below it, else the lowest. */
export function levelForHeight(levels: { height: number; level: number }[], height: number): number | null {
  const sorted = [...levels].sort((a, b) => b.height - a.height);
  return (sorted.find((l) => l.height <= height) ?? sorted[sorted.length - 1])?.level ?? null;
}
