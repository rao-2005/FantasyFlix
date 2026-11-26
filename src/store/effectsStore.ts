/**
 * App Animations & Effects (Settings). On by default: the app looks as designed.
 *
 * Off is for low-end machines with weak or no graphics: no page, pop-up or player animations,
 * no backdrop blur, and solid black player menus. Three layers have to be switched together:
 *   - CSS (animations, transitions, blur) keys off html[data-fx="off"], see index.css;
 *   - framer-motion is told to jump straight to the final state;
 *   - GSAP and scripted scrolling ask effectsOn() before moving anything.
 */
import { create } from 'zustand';
import { MotionGlobalConfig } from 'framer-motion';

const STORAGE_KEY = 'ff_effects';

const readStored = (): boolean => {
  try { return localStorage.getItem(STORAGE_KEY) !== 'off'; } catch { return true; }
};

function apply(enabled: boolean) {
  document.documentElement.dataset.fx = enabled ? 'on' : 'off';
  MotionGlobalConfig.skipAnimations = !enabled;
}

interface EffectsState {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

export const useEffectsStore = create<EffectsState>((set) => ({
  enabled: readStored(),
  setEnabled: (enabled) => {
    try { localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off'); } catch { /* session only */ }
    apply(enabled);
    set({ enabled });
  },
}));

// Applied at import time, so the very first frame already respects the saved choice.
apply(useEffectsStore.getState().enabled);

export const effectsOn = (): boolean => useEffectsStore.getState().enabled;

/** framer-motion still waits out `delay` when animations are skipped, so staggers need this. */
export const fxDelay = (seconds: number): number => (effectsOn() ? seconds : 0);

export const scrollBehavior = (): ScrollBehavior => (effectsOn() ? 'smooth' : 'auto');
