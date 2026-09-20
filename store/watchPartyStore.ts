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
  mirror?: number;
  timestamp: number;
  isPlaying: boolean;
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
      lastUpdatedAt: 0,
    });
  };

  const startPolling = (roomId: string, isHost: boolean) => {
    stopPolling();
    pollInterval = setInterval(async () => {
      try {
        const docResult = await getDocument('watchParties', roomId);
        if (!docResult.exists) {
          // Document was deleted entirely
          resetState();
          if (!isHost) {
            set({
              notification: {
                title: 'Watch Party Ended',
                message: 'The host has closed the watch party.',
                icon: 'log-out-outline',
                iconColor: '#FF3B30',
              },
            });
          }
          return;
        }

        const data = docResult.data;
        if (!data) return;

        // Host set hostActive to false → they left
        if (!isHost && data.hostActive === false) {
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

        if (!isHost) {
          set({
            tmdbId: data.tmdbId,
            mediaType: data.mediaType,
            season: data.season,
            episode: data.episode,
            server: data.server,
            mirror: typeof data.mirror === 'number' ? data.mirror : 0,
            timestamp: data.timestamp,
            isPlaying: data.isPlaying,
            lastUpdatedAt: data.lastUpdatedAt,
          });
        }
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

      startPolling(newRoomId, true);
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
        mirror: typeof docResult.data.mirror === 'number' ? docResult.data.mirror : 0,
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

      set({ ...updates });

      await mergeDocument('watchParties', roomId, {
        ...updates,
        lastUpdatedAt: Date.now()
      }).catch(console.error);
    }
  };
});
