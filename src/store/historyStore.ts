
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { hasEpisodes, type MediaKind } from '../types/media';

export interface HistoryItem {
  id: string;              // primary movie/series ID (TMDB numeric or IMDb tt…)
  /** Every other ID (TMDB / IMDb) this title has been opened under. Keeps online + offline history unified. */
  aliases?: string[];
  type: MediaKind;
  title: string;
  thumbnail: string;
  backdrop?: string;       // landscape backdrop / thumbnail
  progress: number;        // seconds watched
  duration: number;        // total duration in seconds
  lastWatchedAt: number;   // Date.now() — update this EVERY time

  // for series only:
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  episodes?: Record<string, { progress: number; duration: number; lastWatchedAt: number }>;

  // player state:
  selectedProvider?: string;      // e.g. "Cinesrc", "VaPlayer" etc — exact provider name
  selectedProviderId?: string;    // e.g. "cinesrc", "vaplayer" — exact provider ID
  selectedProviderIndex?: number; // index in provider list as backup
  selectedMirror?: number;        // 0-indexed mirror number
  selectedLanguage?: string;      // e.g. "Hindi", "English" etc — last selected audio language
  /** Anime only: the Sub/Dub choice last used for this title. */
  selectedAudioMode?: 'sub' | 'dub';
}

const normTitle = (t?: string) => (t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** True when `h` is the same title as the given id / title (id, alias, or same type + normalized title). */
export function historyMatches(
  h: Pick<HistoryItem, 'id' | 'aliases' | 'title' | 'type'>,
  id: string | number,
  title?: string,
  type?: MediaKind
): boolean {
  const sid = String(id);
  if (String(h.id) === sid || h.aliases?.includes(sid)) return true;
  if (title && h.title && (!type || h.type === type)) {
    const a = normTitle(title);
    return a.length > 0 && a === normTitle(h.title);
  }
  return false;
}

function mergeEpisodes(a: HistoryItem['episodes'], b: HistoryItem['episodes']) {
  const out: NonNullable<HistoryItem['episodes']> = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) {
    if (!out[k] || v.lastWatchedAt > out[k].lastWatchedAt) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Collapse entries that refer to the same title into one (newest wins, episodes merged). */
function dedupeHistory(list: HistoryItem[]): HistoryItem[] {
  const result: HistoryItem[] = [];
  for (const item of [...list].sort((x, y) => y.lastWatchedAt - x.lastWatchedAt)) {
    const dup = result.find(r => r.type === item.type && historyMatches(r, item.id, item.title, item.type));
    if (!dup) { result.push({ ...item }); continue; }
    const ids = new Set([...(dup.aliases || []), ...(item.aliases || []), String(item.id)]);
    ids.delete(String(dup.id));
    dup.aliases = [...ids];
    dup.episodes = mergeEpisodes(dup.episodes, item.episodes);
    dup.backdrop = dup.backdrop || item.backdrop;
    dup.thumbnail = dup.thumbnail || item.thumbnail;
  }
  return result;
}

interface HistoryState {
  history: HistoryItem[];
  addToHistory: (item: Partial<HistoryItem> & { id: string | number, type: MediaKind }) => void;
  updateItem: (id: string | number, updates: Partial<HistoryItem>) => void;
  removeFromHistory: (id: string | number) => void;
  getHistoryItem: (id: string | number, title?: string) => HistoryItem | undefined;
  clearHistory: () => void;
}

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set, get) => ({
      history: [],

      addToHistory: (item) => {
        const now = Date.now();

        set((state) => {
          const stringId = String(item.id);
          const existing = state.history.find(h => historyMatches(h, stringId, item.title, item.type));
          const aliasSet = new Set([...(existing?.aliases || [])]);
          if (existing && String(existing.id) !== stringId) aliasSet.add(stringId);
          const primaryId = existing ? String(existing.id) : stringId;

          const episodesMap: Record<string, { progress: number; duration: number; lastWatchedAt: number }> = {
            ...(existing?.episodes || {}),
          };
          if (existing?.seasonNumber != null && existing?.episodeNumber != null && existing.duration > 0) {
            const prevKey = `s${existing.seasonNumber}e${existing.episodeNumber}`;
            if (!episodesMap[prevKey]) {
              episodesMap[prevKey] = {
                progress: existing.progress || 0,
                duration: existing.duration,
                lastWatchedAt: existing.lastWatchedAt || now,
              };
            }
          }
          const currentSeason = item.seasonNumber ?? existing?.seasonNumber;
          const currentEpisode = item.episodeNumber ?? existing?.episodeNumber;
          const currentProgress = item.progress ?? existing?.progress ?? 0;
          const currentDuration = item.duration ?? existing?.duration ?? 0;
          if ((hasEpisodes(item.type) || (existing && hasEpisodes(existing.type))) && currentSeason != null && currentEpisode != null && currentDuration > 0) {
            const curKey = `s${currentSeason}e${currentEpisode}`;
            episodesMap[curKey] = {
              progress: currentProgress,
              duration: currentDuration,
              lastWatchedAt: now,
            };
          }

          const updatedItem: HistoryItem = {
            id: primaryId,
            aliases: aliasSet.size ? [...aliasSet] : undefined,
            type: existing?.type || item.type,
            title: item.title ?? existing?.title ?? '',
            thumbnail: item.thumbnail ?? existing?.thumbnail ?? '',
            backdrop: item.backdrop ?? existing?.backdrop,
            progress: currentProgress,
            duration: currentDuration,
            lastWatchedAt: now,

            seasonNumber: currentSeason,
            episodeNumber: currentEpisode,
            episodeTitle: item.episodeTitle ?? existing?.episodeTitle,
            episodes: Object.keys(episodesMap).length > 0 ? episodesMap : undefined,

            selectedProvider: item.selectedProvider ?? existing?.selectedProvider,
            selectedProviderId: item.selectedProviderId ?? existing?.selectedProviderId,
            selectedProviderIndex: item.selectedProviderIndex ?? existing?.selectedProviderIndex,
            selectedMirror: item.selectedMirror ?? existing?.selectedMirror ?? 0,
            selectedLanguage: item.selectedLanguage ?? existing?.selectedLanguage,
            selectedAudioMode: item.selectedAudioMode ?? existing?.selectedAudioMode,
          };

          const filtered = state.history.filter((h) => h !== existing && !historyMatches(h, primaryId, updatedItem.title, updatedItem.type));
          return { history: [updatedItem, ...filtered].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt) };
        });
      },

      updateItem: (id, updates) => {
        set((state) => {
          const stringId = String(id);
          const index = state.history.findIndex(h => historyMatches(h, stringId));
          if (index === -1) return state;
          const updated = [...state.history];
          const curr = updated[index];
          let updatedEpisodes = curr.episodes;
          if (hasEpisodes(curr.type) && (updates.progress !== undefined || updates.duration !== undefined)) {
            const s = updates.seasonNumber ?? curr.seasonNumber;
            const e = updates.episodeNumber ?? curr.episodeNumber;
            if (s != null && e != null) {
              const epKey = `s${s}e${e}`;
              updatedEpisodes = {
                ...(curr.episodes || {}),
                [epKey]: {
                  progress: updates.progress ?? curr.progress,
                  duration: updates.duration ?? curr.duration,
                  lastWatchedAt: Date.now(),
                },
              };
            }
          }
          updated[index] = { ...curr, ...updates, episodes: updatedEpisodes };
          return { history: updated };
        });
      },

      removeFromHistory: (id) => {
        set((state) => ({
          history: state.history.filter((h) => !historyMatches(h, id))
        }));
      },

      getHistoryItem: (id, title) => {
        return (get().history || []).find(h => historyMatches(h, id, title));
      },

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'watch-history-storage',
      storage: createJSONStorage(() => localStorage),
      // Merge pre-existing duplicate entries (online id vs offline id) on load
      onRehydrateStorage: () => (state) => {
        if (state?.history) state.history = dedupeHistory(state.history);
      },
    }
  )
);
