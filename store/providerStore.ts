import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { DEFAULT_PROVIDERS, ProviderConfig } from '../constants/providers';
import { getDocument, setDocument } from '../utils/firestoreRest';
import { debugLog } from '../utils/debugLog';

interface ProviderState {
  /** Active (enabled) provider list shown to the user */
  providers: ProviderConfig[];
  /** Currently selected provider ID */
  selectedProviderId: string;
  isLoading: boolean;

  /** Initialize — one-time REST fetch, no persistent connection */
  init: () => void;
  /** Silent background fetch to update providers */
  syncProviders: () => Promise<void>;
  selectProvider: (id: string) => void;
}

let hasInitialized = false;

export const useProviderStore = create<ProviderState>((set, get) => ({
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
        // Seed default providers via REST
        debugLog('[ProviderStore] No config found, seeding defaults...');
        const seedData = {
          version: 7,
          lastUpdated: new Date().toISOString(),
          providers: DEFAULT_PROVIDERS
        };
        await setDocument('config', 'providers', seedData);
        set({ isLoading: false });
        return;
      }

      const data = result.data;
      const remoteProviders: ProviderConfig[] = (data.providers || []).filter(
        (p: ProviderConfig) => p.enabled
      );

      const providerMap = new Map<string, ProviderConfig>();
      for (const p of DEFAULT_PROVIDERS.filter(p => p.enabled)) {
        providerMap.set(p.id, p);
      }
      for (const p of remoteProviders) {
        if (providerMap.has(p.id)) {
          providerMap.set(p.id, { ...providerMap.get(p.id), ...p });
        }
      }
      const providers = Array.from(providerMap.values());

      debugLog(`[ProviderStore] REST returned ${providers.length} enabled providers`);

      if (providers.length > 0) {
        set((state) => ({
          providers,
          selectedProviderId: providers.some(p => p.id === state.selectedProviderId)
            ? state.selectedProviderId
            : providers[0]?.id,
          isLoading: false
        }));
      } else {
        set({ isLoading: false });
      }
    } catch (error) {
      debugLog(`[ProviderStore] REST failed: ${error}`);
      console.error("[ProviderStore] Failed to sync from Firestore REST:", error);
      set({ isLoading: false });
    }
  },

  syncProviders: async () => {
    try {
      const result = await getDocument('config', 'providers');
      if (result.exists && result.data) {
        const data = result.data;
        const remoteProviders: ProviderConfig[] = (data.providers || []).filter(
          (p: ProviderConfig) => p.enabled
        );

        const providerMap = new Map<string, ProviderConfig>();
        for (const p of DEFAULT_PROVIDERS.filter(p => p.enabled)) {
          providerMap.set(p.id, p);
        }
        for (const p of remoteProviders) {
          if (providerMap.has(p.id)) {
            providerMap.set(p.id, { ...providerMap.get(p.id), ...p });
          }
        }
        const providers = Array.from(providerMap.values());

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
      // Silently retry next cycle
      debugLog(`[ProviderStore] Background sync failed: ${error}`);
    }
  },
}));

// ─── Playback Progress Store ────────────────────────────────────────────────

const PROGRESS_PREFIX = 'VIDEO_PROGRESS_';

export const saveProgress = async (
  tmdbId: number | string,
  season: number,
  episode: number,
  seconds: number
) => {
  const key = `${PROGRESS_PREFIX}${tmdbId}_${season}_${episode}`;
  await AsyncStorage.setItem(key, String(seconds));
};

export const loadProgress = async (
  tmdbId: number | string,
  season: number,
  episode: number
): Promise<number> => {
  try {
    const key = `${PROGRESS_PREFIX}${tmdbId}_${season}_${episode}`;
    const val = await AsyncStorage.getItem(key);
    return val ? parseFloat(val) : 0;
  } catch {
    return 0;
  }
};
