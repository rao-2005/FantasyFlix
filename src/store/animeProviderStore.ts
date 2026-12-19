import { create } from 'zustand';
import { FALLBACK_ANIME_PROVIDERS, type AnimeProvider } from '../constants/animeProviders';

/**
 * The anime server list.
 *
 * Loaded from the anime catalogue's remote config so a dead server can be switched off without
 * shipping a build. This store is READ-ONLY by design: it never writes to Firestore. (Flix's
 * movie `providerStore` seeds its config document when one is missing; copying that behaviour
 * here would let a failed read create or overwrite a document in someone else's project.)
 *
 * The built-in list is the floor: a remote entry can change a built-in server's URL or switch it
 * off, and can add new servers, but a failed or empty response never leaves the player with none.
 */

const PROJECT_ID = 'fantasyrealm-c5248';
const PROVIDERS_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/config/providers`;
const FETCH_TIMEOUT_MS = 3500;

interface AnimeProviderState {
  providers: AnimeProvider[];
  loaded: boolean;
  /** Fetch the remote list once; later calls reuse it. Safe to call from several places. */
  init: () => Promise<void>;
}

let inflight: Promise<void> | null = null;

async function fetchRemote(): Promise<AnimeProvider[]> {
  const response = await fetch(PROVIDERS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`providers ${response.status}`);
  const data = await response.json();
  const values: any[] = data.fields?.providers?.arrayValue?.values ?? [];
  return values
    .map((v) => {
      const f = v.mapValue?.fields ?? {};
      return {
        id: f.id?.stringValue || '',
        name: f.name?.stringValue || f.label?.stringValue || '',
        // A missing flag must read as "off": enabling on absence would turn on a half-written entry.
        enabled: f.enabled?.booleanValue === true,
        url: f.url?.stringValue || '',
      } satisfies AnimeProvider;
    })
    .filter((p) => p.id && p.url);
}

function merge(remote: AnimeProvider[]): AnimeProvider[] {
  const byId = new Map(FALLBACK_ANIME_PROVIDERS.map((p) => [p.id, p]));
  for (const p of remote) byId.set(p.id, { ...byId.get(p.id), ...p, name: p.name || byId.get(p.id)?.name || p.id });
  return [...byId.values()].filter((p) => p.enabled);
}

export const useAnimeProviderStore = create<AnimeProviderState>((set, get) => ({
  providers: FALLBACK_ANIME_PROVIDERS.filter((p) => p.enabled),
  loaded: false,

  init: () => {
    if (get().loaded) return Promise.resolve();
    if (inflight) return inflight;
    inflight = fetchRemote()
      .then((remote) => {
        const providers = merge(remote);
        if (providers.length > 0) set({ providers });
      })
      .catch((e) => console.warn('[animeProviders] remote list unavailable, using built-in list:', e))
      .finally(() => {
        set({ loaded: true });
        inflight = null;
      });
    return inflight;
  },
}));
