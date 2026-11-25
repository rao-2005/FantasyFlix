/**
 * Provider Store — Streaming provider config from Firestore.
 */
import { create } from 'zustand';
import { DEFAULT_PROVIDERS } from '../constants/providers';
import { getDocument, setDocument } from '../api/firestoreRest';

const PROGRESS_PREFIX = 'FLIX_PWA_PROGRESS_';

let hasInitialized = false;

export const useProviderStore = create((set, get) => ({
  providers: DEFAULT_PROVIDERS.filter(p => p.enabled),
  selectedProviderId: DEFAULT_PROVIDERS.filter(p => p.enabled)[0]?.id ?? '',
  isLoading: false,

  selectProvider: (id) => set({ selectedProviderId: id }),

  init: async () => {
    if (hasInitialized) return;
    hasInitialized = true;
    set({ isLoading: true });

    try {
      const result = await getDocument('config', 'providers');
      if (!result.exists || !result.data) {
        set({ isLoading: false });
        return;
      }

      const data = result.data;
      const providers = (data.providers || []).filter(p => p.enabled);

      if (providers.length > 0) {
        set((state) => ({
          providers,
          selectedProviderId: providers.some(p => p.id === state.selectedProviderId)
            ? state.selectedProviderId
            : providers[0]?.id,
          isLoading: false,
        }));
      } else {
        set({ isLoading: false });
      }
    } catch (error) {
      console.error('[ProviderStore] Failed to sync:', error);
      set({ isLoading: false });
    }
  },

  syncProviders: async () => {
    try {
      const result = await getDocument('config', 'providers');
      if (result.exists && result.data) {
        const providers = (result.data.providers || []).filter(p => p.enabled);
        if (providers.length > 0) {
          set((state) => ({
            providers,
            selectedProviderId: providers.some(p => p.id === state.selectedProviderId)
              ? state.selectedProviderId
              : providers[0]?.id,
          }));
        }
      }
    } catch (error) {
      console.warn('[ProviderStore] Background sync failed:', error);
    }
  },
}));

export const saveProgress = (tmdbId, season, episode, seconds) => {
  const key = `${PROGRESS_PREFIX}${tmdbId}_${season}_${episode}`;
  localStorage.setItem(key, String(seconds));
};

export const loadProgress = (tmdbId, season, episode) => {
  try {
    const key = `${PROGRESS_PREFIX}${tmdbId}_${season}_${episode}`;
    const val = localStorage.getItem(key);
    return val ? parseFloat(val) : 0;
  } catch { return 0; }
};
