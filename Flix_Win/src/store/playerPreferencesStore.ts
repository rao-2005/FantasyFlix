import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface PlayerPreferencesState {
  playbackSpeed: number;
  /** 'auto' or target resolution height (e.g. 1080, 720, 816, 544, 480) */
  preferredQuality: number | 'auto';
  /** Subtitle font size percentage (50% to 200%, default 100) */
  subtitleSize: number;
  setPlaybackSpeed: (speed: number) => void;
  setPreferredQuality: (quality: number | 'auto') => void;
  setSubtitleSize: (size: number) => void;
}

export const usePlayerPreferencesStore = create<PlayerPreferencesState>()(
  persist(
    (set) => ({
      playbackSpeed: 1,
      preferredQuality: 'auto',
      subtitleSize: 100,
      setPlaybackSpeed: (speed: number) => set({ playbackSpeed: speed }),
      setPreferredQuality: (quality: number | 'auto') => set({ preferredQuality: quality }),
      setSubtitleSize: (size: number) => set({ subtitleSize: Math.max(50, Math.min(200, Math.round(size))) }),
    }),
    {
      name: 'fantasyflix_player_preferences',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
