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
          version: 1,
          lastUpdated: new Date().toISOString(),
          providers: [
            {
              id: "vaplayer",
              name: "VaPlayer",
              enabled: true,
              movieUrl: "https://vaplayer.ru/embed/movie/{tmdbId}",
              tvUrl: "https://vaplayer.ru/embed/tv/{tmdbId}/{season}/{episode}"
            },
            {
              id: "viduki",
              name: "Viduki(multi-language)",
              enabled: true,
              movieUrl: "https://viduki.net/2/movie/{tmdbId}",
              tvUrl: "https://viduki.net/2/tv/{tmdbId}/{season}/{episode}"
            },
            {
              id: "filmu",
              name: "FilmU(multi-language)",
              enabled: true,
              movieUrl: "https://embed.filmu.in/movie/{tmdbId}",
              tvUrl: "https://embed.filmu.in/tv/{tmdbId}/{season}/{episode}"
            },
            {
              id: "vidrock",
              name: "VidRock",
              enabled: true,
              movieUrl: "https://vidrock.net/movie/{tmdbId}",
              tvUrl: "https://vidrock.net/tv/{tmdbId}/{season}/{episode}"
            },
            {
              id: "cinesrc",
              name: "Cinesrc",
              enabled: true,
              movieUrl: "https://cinesrc.st/embed/movie/{tmdbId}",
              tvUrl: "https://cinesrc.st/embed/tv/{tmdbId}?s={season}&e={episode}"
            },
            {
              id: "vidsync",
              name: "VidSync",
              enabled: true,
              movieUrl: "https://vidsync.xyz/embed/movie/{tmdbId}?autoPlay=true",
              tvUrl: "https://vidsync.xyz/embed/tv/{tmdbId}/{season}/{episode}?autoPlay=true&autoNext=true"
            }
          ]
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
        providerMap.set(p.id, { ...providerMap.get(p.id), ...p });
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
          providerMap.set(p.id, { ...providerMap.get(p.id), ...p });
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
  tmdbId: number,
  season: number,
  episode: number,
  seconds: number
) => {
  const key = `${PROGRESS_PREFIX}${tmdbId}_${season}_${episode}`;
  await AsyncStorage.setItem(key, String(seconds));
};

export const loadProgress = async (
  tmdbId: number,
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
