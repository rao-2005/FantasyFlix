import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface PlayerPreferencesState {
  playbackSpeed: number;
  /** 'auto' or target resolution height (e.g. 1080, 720, 816, 544, 480) */
  preferredQuality: number | 'auto';
  setPlaybackSpeed: (speed: number) => void;
  setPreferredQuality: (quality: number | 'auto') => void;
}

export const usePlayerPreferencesStore = create<PlayerPreferencesState>()(
  persist(
    (set) => ({
      playbackSpeed: 1,
      preferredQuality: 'auto',
      setPlaybackSpeed: (speed: number) => set({ playbackSpeed: speed }),
      setPreferredQuality: (quality: number | 'auto') => set({ preferredQuality: quality }),
    }),
    {
      name: 'fantasyflix_player_preferences',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
