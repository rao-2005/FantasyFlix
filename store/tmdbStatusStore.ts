import { create } from 'zustand';
import { checkTmdbHealth } from '../api/tmdb';

/**
 * Global TMDB outage state.
 *
 * Detection is event-driven, never polled:
 *  - A probe runs once when a data load fails (home rows / details fetch),
 *    or when the user presses "Try Again".
 *  - App restart = fresh failed load = fresh probe.
 * TMDB itself is never polled. A phone with no connection is a separate state ('offline'); the
 * gate waits for the connection to return and then re-checks by itself.
 */
type TmdbStatus = 'unknown' | 'up' | 'down' | 'offline';

interface TmdbStatusState {
  status: TmdbStatus;
  /** True while a health probe is in-flight (drives the retry spinner) */
  rechecking: boolean;
  lastCheckedAt: number | null;
  /** Single health probe; concurrent calls coalesce into one request. */
  recheck: () => Promise<boolean>;
  /** Registered by the home screen: re-fetch all rows after recovery */
  registerRecovery: (fn: (() => void) | null) => void;
  _onRecovery: (() => void) | null;
}

export const useTmdbStatusStore = create<TmdbStatusState>((set, get) => ({
  status: 'unknown',
  rechecking: false,
  lastCheckedAt: null,
  _onRecovery: null,

  registerRecovery: (fn) => set({ _onRecovery: fn }),

  recheck: async () => {
    // Coalesce: if a probe is already running, wait for its result
    // (poll its completion via the store on next tick).
    if (get().rechecking) {
      await new Promise<void>(resolve => {
        const unsub = useTmdbStatusStore.subscribe(s => {
          if (!s.rechecking) { unsub(); resolve(); }
        });
      });
      return get().status === 'up';
    }

    set({ rechecking: true });
    const status = await checkTmdbHealth();
    const healthy = status === 'up';
    set({
      status,
      rechecking: false,
      lastCheckedAt: Date.now(),
    });
    // API recovered — let the home screen (or whoever registered) refetch
    if (healthy) get()._onRecovery?.();
    return healthy;
  },
}));
