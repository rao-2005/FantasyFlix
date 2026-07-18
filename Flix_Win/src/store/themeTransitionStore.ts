import { create } from 'zustand';

/**
 * Coordinates a flicker-free theme transition using a "cover → change → uncover" sequence:
 *  1. Caller invokes startTransition(action, overlayColor)
 *  2. _layout.tsx detects pendingAction, fades the overlay IN to full opacity
 *  3. While hidden, calls pendingAction() (the actual theme toggle)
 *  4. Calls clearTransition(), then fades the overlay OUT
 *
 * This guarantees the user never sees the intermediate state where the background
 * has new colors but UI elements (text, buttons) are still updating.
 */
interface ThemeTransitionStore {
  /** The action to run while the overlay is opaque (e.g. toggleDark) */
  pendingAction: (() => void) | null;
  /** Background color to show in the full-screen overlay (should match current bg) */
  overlayColor: string;
  /** Call this BEFORE toggling the theme — captures current bg so the cover is seamless */
  startTransition: (action: () => void, overlayColor: string) => void;
  /** Called by _layout.tsx after executing the action, before fading out */
  clearTransition: () => void;
}

export const useThemeTransitionStore = create<ThemeTransitionStore>((set) => ({
  pendingAction: null,
  overlayColor: '#000000',

  startTransition: (action, overlayColor) =>
    set({ pendingAction: action, overlayColor }),

  clearTransition: () =>
    set({ pendingAction: null }),
}));
