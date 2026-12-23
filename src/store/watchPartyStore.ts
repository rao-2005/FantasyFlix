import { create } from 'zustand';
import { getDocument, setDocument, mergeDocument, deleteDocument } from '../utils/firestoreRest';
import * as firestore from '../utils/firestoreRest';
import { controlBus } from '../utils/controlBus';
import { reportUsage, pausedMessage } from '../utils/usageBudget';

interface WatchPartyNotification {
  title: string;
  message: string;
  icon?: string;
  iconColor?: string;
}

interface WatchPartyState {
  roomId: string | null;
  /** A room is being created on the server (takes a few seconds); there is no code to show yet. */
  creating: boolean;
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

// Every Firestore read and write is billed, so both sides use the database only as often as needed.
// Play, pause, seek and title changes still reach guests at once; see writeReason().
/** Guest without a direct connection to the host (phones, web, strict networks). */
const POLL_INTERVAL_MS = 1000;
/** Guest hearing from the host over the data channel: Firestore is only the safety net. */
const DIRECT_POLL_INTERVAL_MS = 10_000;
/** The host sends over the data channel about every 2 s; this much silence means it is gone. */
const DIRECT_SILENCE_MS = 6_000;
/** Host: unchanged playback is saved this often (calls arrive every 2 s, hence the slack). */
const HOST_SAVE_MS = 9_500;
/** Host: a position this far from where normal playback would be is a seek. */
const SEEK_THRESHOLD_S = 3;
/** Positions reported further apart than this are not compared (the host was away from the player). */
const SEEK_WINDOW_MS = 5_000;
/** Web guests read an advance over 8 s at twice the clock as a seek, so fast playback saves sooner. */
const FAST_PLAYBACK = { rate: 1.8, saveAfterS: 4 };
/** How often a running party reports its usage and checks the day's budget. */
const BUDGET_CHECK_MS = 2 * 60_000;
/** Long enough for a guest polling every second to read one write before the next. */
const SEEK_CHECKPOINT_MS = 1_200;

/** The part of the store that is saved to watchParties/<room>. */
const roomDocument = (s: WatchPartyState) => ({
  tmdbId: s.tmdbId ?? null,
  mediaType: s.mediaType ?? null,
  season: s.season ?? 1,
  episode: s.episode ?? 1,
  server: s.server ?? null,
  mirror: s.mirror ?? 0,
  timestamp: s.timestamp ?? 0,
  isPlaying: s.isPlaying ?? false,
  language: s.language ?? null,
  quality: s.quality ?? null,
});

type RoomDocument = ReturnType<typeof roomDocument>;
interface SavedRoom { roomId: string; doc: RoomDocument; at: number }

/** Why the room needs saving now, or null when it can wait. */
function writeReason(saved: SavedRoom | null, roomId: string, doc: RoomDocument, now: number, seeked: boolean): 'change' | 'seek' | 'due' | null {
  if (!saved || saved.roomId !== roomId) return 'change';
  const changed = (Object.keys(doc) as Array<keyof RoomDocument>).some(k => k !== 'timestamp' && doc[k] !== saved.doc[k]);
  if (changed) return 'change';
  if (seeked) return 'seek';
  const advanced = doc.timestamp - saved.doc.timestamp;
  const fast = advanced >= FAST_PLAYBACK.saveAfterS && advanced > FAST_PLAYBACK.rate * (now - saved.at) / 1000;
  return fast || now - saved.at >= HOST_SAVE_MS ? 'due' : null;
}


export const useWatchPartyStore = create<WatchPartyState>((set, get) => {
  let pollInterval: ReturnType<typeof setInterval> | null = null;
  let leaving = false;
  let writing = false;
  let saved: SavedRoom | null = null;   // host: what Firestore holds
  let seen: { position: number; at: number } | null = null;   // host: last reported position
  let seekedFrom: number | null = null;   // host: position left by a seek that is not saved yet
  let lastDirectAt = 0;                 // guest: last data channel message from the host
  let lastPollAt = 0;
  let budgetTimer: ReturnType<typeof setInterval> | null = null;

  const stopPolling = () => {
    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  };

  const resetState = () => {
    stopPolling();
    if (budgetTimer) clearInterval(budgetTimer);
    budgetTimer = null;
    saved = null;
    seen = null;
    seekedFrom = null;
    lastDirectAt = 0;
    lastPollAt = 0;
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

  const pausedNotice = () => ({
    title: 'Watch Party Paused',
    message: pausedMessage(),
    icon: 'alert-circle',
    iconColor: '#FF3B30',
  });

  /** False, with a notice shown, when today's budget has no room for another party. */
  const budgetAllowsParty = async () => {
    if ((await reportUsage()) === 'open') return true;
    set({ notification: pausedNotice() });
    return false;
  };

  /** While in a room: keep the day's total current and leave if it runs over. */
  const watchBudget = () => {
    if (budgetTimer) clearInterval(budgetTimer);
    budgetTimer = setInterval(async () => {
      if ((await reportUsage()) !== 'over' || !get().roomId) return;
      await get().leaveRoom();
      set({ notification: pausedNotice() });
    }, BUDGET_CHECK_MS);
  };

  // Instant control path: messages from the host arrive over WebRTC data channels
  controlBus.subscribe((msg) => {
    const st = get();
    if (!msg || !st.roomId || st.isHost || msg.roomId !== st.roomId) return;
    if (msg.t === 'ended') { hostEnded(); return; }
    if (msg.t === 'state' && msg.updates) {
      lastDirectAt = Date.now();
      set({ ...msg.updates, lastUpdatedAt: msg.at ?? Date.now() });
    }
  });

  const startPolling = (roomId: string, isHost: boolean) => {
    stopPolling();
    // Hosts are the broadcasters / source of truth; hosts never poll their own room
    if (isHost) return;

    pollInterval = setInterval(async () => {
      const now = Date.now();
      const direct = now - lastDirectAt < DIRECT_SILENCE_MS;
      if (direct && now - lastPollAt < DIRECT_POLL_INTERVAL_MS) return;
      lastPollAt = now;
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
    creating: false,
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
      if (get().creating) return '';   // a second click while the first is still on its way
      set({ creating: true });
      try {
        if (!(await budgetAllowsParty())) return '';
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

        saved = { roomId: newRoomId, doc: roomDocument(payload as unknown as WatchPartyState), at: payload.lastUpdatedAt };
        watchBudget();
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
      } finally {
        set({ creating: false });
      }
    },

    joinRoom: async (roomId) => {
      if (!(await budgetAllowsParty())) return false;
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
      watchBudget();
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

      if (updates.timestamp !== undefined) {
        const now = Date.now();
        if (seen && now - seen.at < SEEK_WINDOW_MS) {
          const expected = seen.position + (get().isPlaying ? (now - seen.at) / 1000 : 0);
          if (Math.abs(updates.timestamp - expected) > SEEK_THRESHOLD_S) seekedFrom = expected;
        }
        seen = { position: updates.timestamp, at: now };
      }

      // Always update local state
      set((current) => ({ ...current, ...updates }));

      // Instant path to guests (data channels); Firestore below remains the fallback
      controlBus.send({ t: 'state', roomId, updates, at: Date.now() });

      // The host is the only writer, so write the COMPLETE room state every time (never a partial
      // merge): a partial write could create a doc that is missing tmdbId / mediaType, which leaves
      // guests stuck on "waiting for host". Writes are serialised so an older state can't land last;
      // the loop picks up whatever changed while a write was in flight.
      if (writing) return;
      writing = true;
      try {
        for (;;) {
          const st = get();
          if (!st.roomId || !st.isHost || leaving) break;
          const now = Date.now();
          let doc = roomDocument(st);
          const from = seekedFrom;
          const reason = writeReason(saved, st.roomId, doc, now, from !== null);
          if (!reason) break;
          // Phone and web guests spot a seek by comparing two saves. If the last one is old, a short
          // rewind would look like ordinary playback, so save the position left behind first.
          const checkpoint = reason === 'seek' && now - saved!.at > 2 * SEEK_CHECKPOINT_MS;
          if (checkpoint) doc = { ...saved!.doc, timestamp: from! };
          if (!(await setDocument('watchParties', st.roomId, { ...doc, lastUpdatedAt: now, hostActive: true }))) {
            break;   // the next call, about 2 s later, tries again
          }
          saved = { roomId: st.roomId, doc, at: now };
          if (!checkpoint && seekedFrom === from) seekedFrom = null;
          if (checkpoint) await new Promise(resolve => setTimeout(resolve, SEEK_CHECKPOINT_MS));
        }
      } catch (e) {
        console.error(e);
      } finally {
        writing = false;
      }
    }
  };
});
