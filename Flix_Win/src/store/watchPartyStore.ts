import { create } from 'zustand';
import { getDocument, setDocument, mergeDocument, deleteDocument } from '../utils/firestoreRest';

interface WatchPartyNotification {
  title: string;
  message: string;
  icon?: string;
  iconColor?: string;
}

interface WatchPartyState {
  roomId: string | null;
  isHost: boolean;
  tmdbId: number | null;
  mediaType: 'movie' | 'tv' | null;
  season: number;
  episode: number;
  server: string | null;
  mirror: number;
  timestamp: number;
  isPlaying: boolean;
  language: string | null;
  lastUpdatedAt: number;
  notification: WatchPartyNotification | null;

  createRoom: (initialState: Partial<WatchPartyState>) => Promise<string>;
  joinRoom: (roomId: string) => Promise<boolean>;
  leaveRoom: () => void;
  updateRoomState: (updates: Partial<WatchPartyState>) => void;
  clearNotification: () => void;
}

const POLL_INTERVAL_MS = 1000;

export const useWatchPartyStore = create<WatchPartyState>((set, get) => {
  let pollInterval: ReturnType<typeof setInterval> | null = null;

  const stopPolling = () => {
    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  };

  const resetState = () => {
    stopPolling();
    set({
      roomId: null,
      isHost: false,
      tmdbId: null,
      mediaType: null,
      season: 1,
      episode: 1,
      server: null,
      mirror: 0,
      timestamp: 0,
      isPlaying: false,
      language: null,
      lastUpdatedAt: 0,
    });
  };

  const startPolling = (roomId: string, isHost: boolean) => {
    stopPolling();
    // Hosts are the broadcasters / source of truth; hosts never poll their own room
    if (isHost) return;

    pollInterval = setInterval(async () => {
      try {
        const docResult = await getDocument('watchParties', roomId);
        if (!docResult.exists) {
          // If it was a network/server failure, do NOT wipe the session
          if (docResult.networkError) {
            return;
          }
          // Genuine 404: Document was deleted entirely
          resetState();
          set({
            notification: {
              title: 'Watch Party Ended',
              message: 'The host has closed the watch party.',
              icon: 'log-out-outline',
              iconColor: '#FF3B30',
            },
          });
          return;
        }

        const data = docResult.data;
        if (!data) return;

        // Host set hostActive to false → they left
        if (data.hostActive === false) {
          resetState();
          set({
            notification: {
              title: 'Watch Party Ended',
              message: 'The host has closed the watch party.',
              icon: 'log-out-outline',
              iconColor: '#FF3B30',
            },
          });
          return;
        }

        set({
          tmdbId: data.tmdbId,
          mediaType: data.mediaType,
          season: data.season ?? 1,
          episode: data.episode ?? 1,
          server: data.server,
          mirror: data.mirror ?? 0,
          timestamp: data.timestamp ?? 0,
          isPlaying: data.isPlaying ?? false,
          language: data.language ?? null,
          lastUpdatedAt: data.lastUpdatedAt ?? Date.now(),
        });
      } catch (e) {
        console.warn('WatchParty poll failed', e);
      }
    }, POLL_INTERVAL_MS);
  };

  return {
    roomId: null,
    isHost: false,
    tmdbId: null,
    mediaType: null,
    season: 1,
    episode: 1,
    server: null,
    mirror: 0,
    timestamp: 0,
    isPlaying: false,
    language: null,
    lastUpdatedAt: 0,
    notification: null,

    clearNotification: () => set({ notification: null }),

    createRoom: async (initialState) => {
      const newRoomId = Math.floor(100000 + Math.random() * 900000).toString();
      
      const payload = {
        tmdbId: initialState.tmdbId ?? null,
        mediaType: initialState.mediaType ?? null,
        season: initialState.season ?? 1,
        episode: initialState.episode ?? 1,
        server: initialState.server ?? null,
        mirror: initialState.mirror ?? 0,
        timestamp: initialState.timestamp ?? 0,
        isPlaying: initialState.isPlaying ?? false,
        language: initialState.language ?? null,
        lastUpdatedAt: Date.now(),
        hostActive: true,
      };

      await setDocument('watchParties', newRoomId, payload);

      set({
        roomId: newRoomId,
        isHost: true,
        ...payload,
        notification: {
          title: 'Watch Party Created',
          message: `Share code: ${newRoomId}\nOther users can join using this code.`,
          icon: 'people-circle',
          iconColor: '#34C759',
        },
      });

      // Note: Host does NOT poll, host broadcasts state updates
      return newRoomId;
    },

    joinRoom: async (roomId) => {
      const docResult = await getDocument('watchParties', roomId);
      if (!docResult.exists || !docResult.data) {
        return false;
      }

      set({
        roomId,
        isHost: false,
        mirror: 0,
        ...docResult.data as any
      });

      startPolling(roomId, false);
      return true;
    },

    leaveRoom: async () => {
      const { roomId, isHost } = get();

      // If host leaves, delete the room immediately
      if (isHost && roomId) {
        try {
          await deleteDocument('watchParties', roomId);
        } catch (e) { console.error(e); }
      }

      resetState();
    },

    updateRoomState: async (updates) => {
      const { roomId, isHost } = get();
      if (!roomId || !isHost) return;

      // Always update local state
      set((current) => ({ ...current, ...updates }));

      // Always write to Firestore — skipping the equality check so rapid
      // pause → resume sequences (and language changes) always reach guests.
      await mergeDocument('watchParties', roomId, {
        ...updates,
        lastUpdatedAt: Date.now()
      }).catch(console.error);
    }
  };
});
