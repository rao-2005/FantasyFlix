import { create } from 'zustand';
import { getDocument, setDocument, mergeDocument, deleteDocument } from '../utils/firestoreRest';
import * as firestore from '../utils/firestoreRest';
import { controlBus } from '../utils/controlBus';

interface WatchPartyNotification {
  title: string;
  message: string;
  icon?: string;
  iconColor?: string;
}

interface WatchPartyState {
  roomId: string | null;
  isHost: boolean;
  /** TMDB numeric id, or an IMDb id string (tt…) for IMDb-sourced titles */
  tmdbId: number | string | null;
  mediaType: 'movie' | 'tv' | null;
  season: number;
  episode: number;
  server: string | null;
  mirror: number;
  timestamp: number;
  isPlaying: boolean;
  language: string | null;
  /** 'auto' or a resolution height (e.g. 1080) — followed by guests */
  quality: string | number | null;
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
  let leaving = false;
  let writing = false;
  let dirty = false;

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
      quality: null,
      lastUpdatedAt: 0,
    });
  };

  const hostEnded = () => {
    resetState();
    set({
      notification: {
        title: 'Watch Party Ended',
        message: 'The host has left the room.',
        icon: 'log-out-outline',
        iconColor: '#FF3B30',
      },
    });
  };

  // Instant control path: messages from the host arrive over WebRTC data channels
  controlBus.subscribe((msg) => {
    const st = get();
    if (!msg || !st.roomId || st.isHost || msg.roomId !== st.roomId) return;
    if (msg.t === 'ended') { hostEnded(); return; }
    if (msg.t === 'state' && msg.updates) {
      set({ ...msg.updates, lastUpdatedAt: msg.at ?? Date.now() });
    }
  });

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
          hostEnded();
          return;
        }

        const data = docResult.data;
        if (!data) return;

        // Host set hostActive to false → they left
        if (data.hostActive === false) {
          hostEnded();
          return;
        }

        // Ignore stale polls that would roll back newer state received over the data channel
        if ((data.lastUpdatedAt ?? 0) < get().lastUpdatedAt) return;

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
          quality: data.quality ?? null,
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
    quality: null,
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
        quality: initialState.quality ?? null,
        lastUpdatedAt: Date.now(),
        hostActive: true,
      };

      // Never enter a room that doesn't exist server-side (guests would get "invalid code")
      let created = await setDocument('watchParties', newRoomId, payload);
      if (!created) created = await setDocument('watchParties', newRoomId, payload);
      if (!created) {
        set({
          notification: {
            title: 'Could not create watch party',
            message: `Server write failed (${firestore.lastWriteError || 'no response'}). Check your connection and try again.`,
            icon: 'alert-circle',
            iconColor: '#FF3B30',
          },
        });
        return '';
      }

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

      // Block any further host writes first, otherwise a pending write can re-create the room doc
      leaving = true;
      try {
        if (isHost && roomId) {
          controlBus.send({ t: 'ended', roomId });
          await mergeDocument('watchParties', roomId, { hostActive: false }).catch(() => {});
          await deleteDocument('watchParties', roomId).catch((e) => console.error(e));
        }
      } finally {
        resetState();
        leaving = false;
      }
    },

    updateRoomState: async (updates) => {
      const { roomId, isHost } = get();
      if (!roomId || !isHost || leaving) return;

      // Always update local state
      set((current) => ({ ...current, ...updates }));

      // Instant path to guests (data channels); Firestore below remains the fallback
      controlBus.send({ t: 'state', roomId, updates, at: Date.now() });

      // The host is the only writer, so write the COMPLETE room state every time (never a partial
      // merge): a partial write could create a doc that is missing tmdbId / mediaType, which leaves
      // guests stuck on "waiting for host". Writes are serialised so an older state can't land last.
      if (writing) { dirty = true; return; }
      writing = true;
      try {
        do {
          dirty = false;
          const st = get();
          if (!st.roomId || !st.isHost || leaving) break;
          await setDocument('watchParties', st.roomId, {
            tmdbId: st.tmdbId ?? null,
            mediaType: st.mediaType ?? null,
            season: st.season ?? 1,
            episode: st.episode ?? 1,
            server: st.server ?? null,
            mirror: st.mirror ?? 0,
            timestamp: st.timestamp ?? 0,
            isPlaying: st.isPlaying ?? false,
            language: st.language ?? null,
            quality: st.quality ?? null,
            lastUpdatedAt: Date.now(),
            hostActive: true,
          });
        } while (dirty);
      } catch (e) {
        console.error(e);
      } finally {
        writing = false;
      }
    }
  };
});
