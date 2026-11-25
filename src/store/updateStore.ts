import { create } from 'zustand';
import type { UpdateState, UpdateInstallResult, ElectronUpdatesAPI } from '../types/electron';

/**
 * Mirrors the main process's update state.
 *
 * The main process is the single source of truth — it owns the timers, the
 * download and the persistence. This store caches the latest snapshot so
 * React components can render it.
 */

interface UpdateStore {
  state: UpdateState | null;

  /** True only while a user-triggered check is in flight, so "Check" can spin. */
  checking: boolean;
  manualCheckCount: number;

  setState: (state: UpdateState) => void;

  refresh: () => Promise<void>;
  check: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<UpdateInstallResult>;
  postpone: () => Promise<void>;
  setAutoCheck: (enabled: boolean) => Promise<void>;
}

function getUpdatesAPI(): ElectronUpdatesAPI | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.electronAPI?.updates || (window as any).updaterBridge;
}

export const useUpdateStore = create<UpdateStore>((set) => ({
  state: null,
  checking: false,
  manualCheckCount: 0,

  setState: (state) => set({ state }),

  refresh: async () => {
    const api = getUpdatesAPI();
    if (!api) return;
    try {
      set({ state: await api.getState() });
    } catch {
      /* bridge unavailable outside Electron */
    }
  },

  check: async () => {
    const api = getUpdatesAPI();
    if (!api) return;
    set({ checking: true });
    try {
      set((s) => ({ state: s.state, manualCheckCount: s.manualCheckCount + 1 }));
      const checkFn = api.check || api.checkForUpdates;
      if (checkFn) {
        set({ state: await checkFn() });
      }
    } finally {
      set({ checking: false });
    }
  },

  download: async () => {
    const api = getUpdatesAPI();
    if (!api) return;
    set({ state: await api.download() });
  },

  install: async () => {
    const api = getUpdatesAPI();
    if (!api) return { ok: false, error: 'Updates are unavailable' };
    try {
      const installFn = api.install || api.installNow;
      return installFn ? await installFn() : { ok: false, error: 'Install function missing' };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? 'Could not start the update' };
    }
  },

  postpone: async () => {
    const api = getUpdatesAPI();
    if (!api) return;
    set({ state: await api.postpone() });
  },

  setAutoCheck: async (enabled) => {
    const api = getUpdatesAPI();
    if (!api) return;
    set({ state: await api.setAutoCheck(enabled) });
  },
}));

// Subscribe once at module load. The main process broadcasts the full state on
// every change, so we simply replace our snapshot.
if (typeof window !== 'undefined') {
  const api = getUpdatesAPI();
  if (api?.onState) {
    api.onState((state) => {
      useUpdateStore.getState().setState(state);
    });
  }
}
