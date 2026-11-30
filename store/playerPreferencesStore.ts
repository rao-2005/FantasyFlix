import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface PlayerPreferencesState {
  playbackSpeed: number;
  /** 'auto' or target resolution height (e.g. 1080, 720, 816, 544, 480) */
  preferredQuality: number | 'auto';
  /** Subtitle font size percentage (50% to 200%, default 100) */
  subtitleSize: number;
  /** App-only brightness multiplier (0.2 to 1.5, default 1.0) */
  appBrightness: number;
  /** Skip intro / credits: 'off' hides the button, 'button' shows it, 'auto' skips by itself */
  skipMode: 'off' | 'button' | 'auto';
  setSkipMode: (m: 'off' | 'button' | 'auto') => void;
  /**
   * Providers whose audio labels are swapped relative to the actual audio. Some sources tag a
   * Hindi dub "English" (and the stream's own ISO-639 tag repeats the mistake), so nothing can
   * detect it automatically — the viewer tells us once and we remember it for that provider.
   */
  swappedAudioProviders: Record<string, boolean>;
  toggleSwappedAudio: (providerId: string) => void;
  setPlaybackSpeed: (speed: number) => void;
  setPreferredQuality: (quality: number | 'auto') => void;
  setSubtitleSize: (size: number) => void;
  setAppBrightness: (brightness: number) => void;
}

export const usePlayerPreferencesStore = create<PlayerPreferencesState>()(
  persist(
    (set) => ({
      playbackSpeed: 1,
      preferredQuality: 'auto',
      subtitleSize: 100,
      appBrightness: 1,
      skipMode: 'button',
      swappedAudioProviders: {},
      toggleSwappedAudio: (providerId: string) =>
        set((st) => ({
          swappedAudioProviders: { ...st.swappedAudioProviders, [providerId]: !st.swappedAudioProviders[providerId] },
        })),
      setSkipMode: (m) => set({ skipMode: m }),
      setPlaybackSpeed: (speed: number) => set({ playbackSpeed: speed }),
      setPreferredQuality: (quality: number | 'auto') => set({ preferredQuality: quality }),
      setSubtitleSize: (size: number) => set({ subtitleSize: Math.max(50, Math.min(200, Math.round(size))) }),
      setAppBrightness: (brightness: number) =>
        set({ appBrightness: Math.max(0.2, Math.min(1.5, Math.round(brightness * 100) / 100)) }),
    }),
    {
      name: 'fantasyflix_player_preferences',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
