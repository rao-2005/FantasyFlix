/**
 * Continuity Store — Cross-Device "Continue Watching Here"
 *
 * Enables Spotify Connect-style playback transfer between devices.
 * Devices are linked via a one-time 6-digit pairing code (no accounts).
 *
 * Pairing flow:
 *   1. Device A calls createGroup() → gets a 6-digit code, enters "pending" state
 *   2. Device B enters the code via joinGroup()
 *   3. Device A's peer-wait poll detects B registered → both become "linked"
 *   A device is NEVER considered linked until a second device has actually
 *   joined with the code.
 *
 * Transport priority:
 *   1. LAN (if a desktop device is reachable on the local network) — polls every 2s
 *   2. Firebase Firestore REST (fallback for cross-network) — polls every 15s
 *
 * Firestore collections used:
 *   - deviceGroups/{groupId}  — shared playback state for linked devices
 *   - pairingCodes/{code}     — maps 6-digit code → groupId (for joining)
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import { Platform } from "react-native";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import {
  getDocument,
  setDocument,
  mergeDocument,
  deleteDocument,
} from "../utils/firestoreRest";

// ─── Helpers ────────────────────────────────────────────────────────────────

const generateDeviceId = (): string => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 16; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${Platform.OS}_${id}`;
};

const generateGroupId = (): string => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "dg_";
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
};

const generatePairingCode = (): string => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

const getDeviceName = (): string => {
  // expo-device provides device name on iOS (user-set) and model on Android
  return Device.deviceName || Device.modelName || `${Platform.OS} device`;
};

/** Stale threshold: if updatedAt hasn't changed for this long, the remote device is considered stopped */
const STALE_THRESHOLD_MS = 45_000;

/** Polling intervals */
const LAN_POLL_MS = 1_000;
const FIREBASE_POLL_MS = 3_000;

/** How often the pending device checks whether a peer joined */
const PEER_WAIT_POLL_MS = 2_000;

/** Pairing code lifetime */
const PAIRING_CODE_TTL_MS = 10 * 60_000;

/** Heartbeat interval when broadcasting */
const HEARTBEAT_MS = 3_000;

/** How often a broadcasting device checks whether it was superseded */
const TAKEOVER_WATCH_MS = 2_000;

// ─── Types ──────────────────────────────────────────────────────────────────

export interface PlaybackState {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  thumbnail: string;
  season?: number;
  episode?: number;
  provider: string;
  providerIndex?: number;
  progress: number;
  duration: number;
  isPlaying?: boolean;
}

export interface RemotePlayback extends PlaybackState {
  deviceName: string;
  deviceId: string;
  updatedAt: number;
}

export interface LinkedDevice {
  id: string;
  name: string;
}

interface ContinuityPersistedState {
  deviceId: string;
  deviceGroupId: string | null;
}

interface ContinuityState extends ContinuityPersistedState {
  // Identity
  deviceName: string;
  remoteDeviceName: string | null; // first OTHER linked device's name (legacy display)
  linkedDevices: LinkedDevice[]; // ALL devices in the group, including this one

  // Pairing-in-progress (ephemeral)
  pendingCode: string | null;

  // Remote state (ephemeral — not persisted)
  remotePlaying: RemotePlayback | null;
  isDismissed: boolean; // user dismissed the banner for this session
  isLinked: boolean; // true only once a 2nd device has joined the group
  isBroadcasting: boolean;
  isLanMode: boolean;
  lanServerUrl: string | null;

  // Takeover (ephemeral) — set when another device supersedes our playback
  playbackTakenOver: boolean;
  takenOverByName: string | null;

  // Actions — Pairing
  createGroup: () => Promise<string>; // returns 6-digit pairing code
  /**
   * Issue a fresh pairing code for the group this device is ALREADY in, so a
   * third (or fourth) device can join without breaking the existing link.
   * Falls back to createGroup() when this device is not linked yet.
   */
  inviteDevice: () => Promise<string>;
  joinGroup: (code: string) => Promise<boolean>;
  cancelPairing: () => Promise<void>;
  unlinkDevice: () => Promise<void>;

  // Actions — Playback broadcasting
  startBroadcasting: (playback: PlaybackState) => void;
  updateBroadcast: (updates: Partial<PlaybackState>, immediate?: boolean) => void;
  stopBroadcasting: () => void;

  // Actions — Polling
  startPolling: () => void;
  stopPolling: () => void;

  // Actions — Transfer
  takeOverPlayback: () => RemotePlayback | null;
  dismissRemote: () => void;

  // Actions — Takeover (this device superseded by another)
  markTakenOver: (byName?: string) => void;
  clearTakenOver: () => void;
}

// ─── Interval refs (outside store to avoid stale closures) ──────────────────

let _heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let _pollInterval: ReturnType<typeof setInterval> | null = null;
let _lanCheckInterval: ReturnType<typeof setInterval> | null = null;
let _peerWaitInterval: ReturnType<typeof setInterval> | null = null;
let _currentPlayback: PlaybackState | null = null;
let _lastFirebaseWriteTime = 0;

/** Watches the group doc while broadcasting, to detect another device taking over */
let _takeoverWatchInterval: ReturnType<typeof setInterval> | null = null;
/** Latched true once we've seen our OWN claim land in activeDeviceId (avoids false takeover on a stale pre-write value) */
let _confirmedOwnership = false;

/** Group created locally but not yet joined by a peer (NOT persisted / linked) */
let _pendingGroupId: string | null = null;

/**
 * Clock-skew-safe freshness tracking. Instead of comparing the remote
 * device's updatedAt against OUR clock (breaks when device clocks differ),
 * we track when WE last observed updatedAt change.
 */
let _lastSeenUpdatedAt = 0;
let _lastSeenAtLocal = 0;

const isFresh = (updatedAt: number): boolean => {
  const now = Date.now();
  if (updatedAt !== _lastSeenUpdatedAt) {
    _lastSeenUpdatedAt = updatedAt;
    _lastSeenAtLocal = now;
  }
  return now - _lastSeenAtLocal < STALE_THRESHOLD_MS;
};

const stopHeartbeat = () => {
  if (_heartbeatInterval) {
    clearInterval(_heartbeatInterval);
    _heartbeatInterval = null;
  }
};

const stopTakeoverWatch = () => {
  if (_takeoverWatchInterval) {
    clearInterval(_takeoverWatchInterval);
    _takeoverWatchInterval = null;
  }
};

const stopPoll = () => {
  if (_pollInterval) {
    clearInterval(_pollInterval);
    _pollInterval = null;
  }
  if (_lanCheckInterval) {
    clearInterval(_lanCheckInterval);
    _lanCheckInterval = null;
  }
};

const stopPeerWait = () => {
  if (_peerWaitInterval) {
    clearInterval(_peerWaitInterval);
    _peerWaitInterval = null;
  }
};

/** Extract all registered devices from a group doc's devices_<id> keys */
const parseDevices = (data: Record<string, any>): LinkedDevice[] => {
  return Object.keys(data)
    .filter((k) => k.startsWith("devices_") && data[k])
    .map((k) => ({ id: k.slice("devices_".length), name: String(data[k]) }));
};

const firstOtherDeviceName = (
  devices: LinkedDevice[],
  myId: string,
): string | null => {
  const other = devices.find((d) => d.id !== myId);
  return other ? other.name : null;
};

// ─── LAN helpers ────────────────────────────────────────────────────────────

const LAN_PORT = 47847;

/**
 * Check if a LAN server is reachable at the given IP AND belongs to another
 * device. Returns the server URL if usable, null otherwise. The deviceId
 * check prevents a device from ever connecting to its own LAN server
 * (possible after storage resets leave a stale lanDeviceId in Firestore).
 */
const checkLanServer = async (
  ip: string,
  myDeviceId: string,
): Promise<string | null> => {
  if (!ip) return null;
  const url = `http://${ip}:${LAN_PORT}`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${url}/continuity/ping`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const ping = await res.json().catch(() => null);
      if (ping?.deviceId && ping.deviceId === myDeviceId) return null; // it's us
      return url;
    }
  } catch {
    // Not reachable
  }
  return null;
};

/**
 * Poll the LAN server for playback status.
 */
const fetchLanStatus = async (serverUrl: string): Promise<any | null> => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${serverUrl}/continuity/status`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) return res.json();
  } catch {
    // LAN server went away
  }
  return null;
};

// ─── Store ──────────────────────────────────────────────────────────────────

export const useContinuityStore = create<ContinuityState>()(
  persist(
    (set, get) => ({
      // ── Persisted state ──
      deviceId: generateDeviceId(),
      deviceGroupId: null,

      // ── Ephemeral state ──
      deviceName: getDeviceName(),
      remoteDeviceName: null,
      linkedDevices: [],
      pendingCode: null,
      remotePlaying: null,
      isDismissed: false,
      isLinked: false,
      isBroadcasting: false,
      isLanMode: false,
      lanServerUrl: null,
      playbackTakenOver: false,
      takenOverByName: null,

      // ──────────────────────────────────────────────────────────────────────
      // PAIRING
      // ──────────────────────────────────────────────────────────────────────

      createGroup: async () => {
        // Clear any previous link AND any pairing already in flight
        await get().cancelPairing();
        const prevGroup = get().deviceGroupId;
        if (prevGroup) {
          stopHeartbeat();
          stopPoll();
          stopTakeoverWatch();
          _currentPlayback = null;
          set({ deviceGroupId: null, isLinked: false, remoteDeviceName: null, linkedDevices: [], remotePlaying: null, isDismissed: false, isBroadcasting: false, isLanMode: false, lanServerUrl: null, playbackTakenOver: false, takenOverByName: null });
        }

        const code = generatePairingCode();
        const groupId = generateGroupId();
        const { deviceId, deviceName } = get();

        // Write the group document with this device registered
        await setDocument("deviceGroups", groupId, {
          pairingCode: code,
          createdAt: Date.now(),
          activeDeviceId: null,
          activeDeviceName: null,
          isPlaying: false,
          updatedAt: Date.now(),
          deleted: false,
          // Register this device in the devices map
          [`devices_${deviceId}`]: deviceName,
          // LAN info — mobile devices don't run a server, so no lanIp
          lanIp: null,
          lanPort: null,
          lanDeviceId: null,
        });

        // Write the pairing code lookup
        await setDocument("pairingCodes", code, {
          groupId,
          createdAt: Date.now(),
        });

        // NOT linked yet — we're waiting for the other device to enter the code
        _pendingGroupId = groupId;
        set({
          pendingCode: code,
          isLinked: false,
          linkedDevices: [{ id: deviceId, name: deviceName }],
        });

        // Poll until a peer joins (or the code expires)
        const startedAt = Date.now();
        stopPeerWait();
        _peerWaitInterval = setInterval(async () => {
          const state = get();
          if (state.pendingCode !== code || _pendingGroupId !== groupId) {
            stopPeerWait();
            return;
          }
          if (Date.now() - startedAt > PAIRING_CODE_TTL_MS) {
            get().cancelPairing();
            return;
          }
          const doc = await getDocument("deviceGroups", groupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const devices = parseDevices(doc.data);
          const others = devices.filter((d) => d.id !== state.deviceId);
          if (others.length > 0) {
            // A peer joined — NOW we're linked
            stopPeerWait();
            _pendingGroupId = null;
            deleteDocument("pairingCodes", code).catch(() => {});
            set({
              deviceGroupId: groupId,
              isLinked: true,
              pendingCode: null,
              linkedDevices: devices,
              remoteDeviceName: others[0].name,
            });
          }
        }, PEER_WAIT_POLL_MS);

        return code;
      },

      inviteDevice: async () => {
        const { deviceGroupId, isLinked, deviceId } = get();

        // Not linked to anything yet — an invite is just a normal pairing.
        if (!deviceGroupId || !isLinked) return get().createGroup();

        // Replace any invite already in flight. The group itself is untouched:
        // _pendingGroupId stays null, so cancelPairing() can never delete it.
        stopPeerWait();
        const previousCode = get().pendingCode;
        if (previousCode) deleteDocument("pairingCodes", previousCode).catch(() => {});

        const code = generatePairingCode();
        await setDocument("pairingCodes", code, {
          groupId: deviceGroupId,
          createdAt: Date.now(),
        });
        set({ pendingCode: code });

        // Watch for the invited device to register, then refresh the roster.
        const knownIds = new Set(get().linkedDevices.map((d) => d.id));
        knownIds.add(deviceId);
        const startedAt = Date.now();
        _peerWaitInterval = setInterval(async () => {
          const state = get();
          if (state.pendingCode !== code || state.deviceGroupId !== deviceGroupId) {
            stopPeerWait();
            return;
          }
          if (Date.now() - startedAt > PAIRING_CODE_TTL_MS) {
            stopPeerWait();
            set({ pendingCode: null });
            deleteDocument("pairingCodes", code).catch(() => {});
            return;
          }
          const doc = await getDocument("deviceGroups", deviceGroupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const devices = parseDevices(doc.data);
          if (devices.some((d) => !knownIds.has(d.id))) {
            stopPeerWait();
            deleteDocument("pairingCodes", code).catch(() => {});
            set({
              pendingCode: null,
              linkedDevices: devices,
              remoteDeviceName: firstOtherDeviceName(devices, state.deviceId),
            });
          }
        }, PEER_WAIT_POLL_MS);

        return code;
      },

      joinGroup: async (code: string) => {
        // Clear any previous link AND any pairing already in flight
        await get().cancelPairing();
        const prevGroup = get().deviceGroupId;
        if (prevGroup) {
          stopHeartbeat();
          stopPoll();
          stopTakeoverWatch();
          _currentPlayback = null;
          set({ deviceGroupId: null, isLinked: false, remoteDeviceName: null, linkedDevices: [], remotePlaying: null, isDismissed: false, isBroadcasting: false, isLanMode: false, lanServerUrl: null, playbackTakenOver: false, takenOverByName: null });
        }

        // Look up the pairing code
        const codeDoc = await getDocument("pairingCodes", code);
        if (!codeDoc.exists || !codeDoc.data?.groupId) return false;

        const groupId = codeDoc.data.groupId as string;

        // Verify the group exists and isn't deleted
        const groupDoc = await getDocument("deviceGroups", groupId);
        if (!groupDoc.exists || groupDoc.data?.deleted) return false;

        const { deviceId, deviceName } = get();

        // Reject joining a group we ourselves created (own code)
        const existing = parseDevices(groupDoc.data || {});
        if (existing.length > 0 && existing.every((d) => d.id === deviceId)) {
          return false;
        }

        // Register this device in the group doc
        await mergeDocument("deviceGroups", groupId, {
          [`devices_${deviceId}`]: deviceName,
        });

        const devices = [
          ...existing.filter((d) => d.id !== deviceId),
          { id: deviceId, name: deviceName },
        ];

        set({
          deviceGroupId: groupId,
          isLinked: true,
          pendingCode: null,
          linkedDevices: devices,
          remoteDeviceName: firstOtherDeviceName(devices, deviceId),
        });

        // Clean up the pairing code (one-time use)
        deleteDocument("pairingCodes", code).catch(() => {});

        return true;
      },

      cancelPairing: async () => {
        stopPeerWait();
        const { pendingCode, isLinked } = get();
        const gid = _pendingGroupId;
        _pendingGroupId = null;
        if (pendingCode) {
          set({ pendingCode: null });
          deleteDocument("pairingCodes", pendingCode).catch(() => {});
        }
        // Only delete the group if pairing never completed
        if (gid && !isLinked) {
          deleteDocument("deviceGroups", gid).catch(() => {});
          set({ linkedDevices: [] });
        }
      },

      unlinkDevice: async () => {
        stopHeartbeat();
        stopPoll();
        stopPeerWait();
        stopTakeoverWatch();
        _currentPlayback = null;
        _pendingGroupId = null;

        // Mark the group as deleted in Firestore so all linked devices detect it
        const { deviceGroupId } = get();
        if (deviceGroupId) {
          mergeDocument("deviceGroups", deviceGroupId, {
            deleted: true,
            isPlaying: false,
            updatedAt: Date.now(),
          }).catch(() => {});
        }

        set({
          deviceGroupId: null,
          isLinked: false,
          pendingCode: null,
          remoteDeviceName: null,
          linkedDevices: [],
          remotePlaying: null,
          isDismissed: false,
          isBroadcasting: false,
          isLanMode: false,
          lanServerUrl: null,
          playbackTakenOver: false,
          takenOverByName: null,
        });
      },

      // ──────────────────────────────────────────────────────────────────────
      // BROADCASTING (active player sends heartbeats)
      // ──────────────────────────────────────────────────────────────────────

      startBroadcasting: (playback: PlaybackState) => {
        const { deviceGroupId, deviceId, deviceName } = get();
        if (!deviceGroupId) return;

        _currentPlayback = { ...playback, isPlaying: true };
        _confirmedOwnership = false;
        _lastFirebaseWriteTime = Date.now();
        set({ isBroadcasting: true, remotePlaying: null, isDismissed: false, playbackTakenOver: false, takenOverByName: null });

        // Immediately write the first heartbeat
        const payload = {
          activeDeviceId: deviceId,
          activeDeviceName: deviceName,
          tmdbId: playback.tmdbId,
          mediaType: playback.mediaType,
          title: playback.title,
          thumbnail: playback.thumbnail,
          season: playback.season ?? null,
          episode: playback.episode ?? null,
          provider: playback.provider,
          providerIndex: playback.providerIndex ?? null,
          progress: playback.progress,
          duration: playback.duration,
          isPlaying: true,
          updatedAt: Date.now(),
        };
        mergeDocument("deviceGroups", deviceGroupId, payload).catch(
          console.warn,
        );

        // Start heartbeat interval
        stopHeartbeat();
        _heartbeatInterval = setInterval(() => {
          const state = get();
          if (!state.deviceGroupId || !_currentPlayback) {
            stopHeartbeat();
            return;
          }
          const now = Date.now();
          if (now - _lastFirebaseWriteTime >= 2800) {
            _lastFirebaseWriteTime = now;
            mergeDocument("deviceGroups", state.deviceGroupId, {
              progress: _currentPlayback.progress,
              duration: _currentPlayback.duration,
              season: _currentPlayback.season ?? null,
              episode: _currentPlayback.episode ?? null,
              provider: _currentPlayback.provider,
              providerIndex: _currentPlayback.providerIndex ?? null,
              isPlaying: _currentPlayback.isPlaying ?? true,
              updatedAt: now,
            }).catch(console.warn);
          }
        }, HEARTBEAT_MS);

        // ── Takeover watcher (Bug A) ──
        // While broadcasting, doPoll is inert and the banner isn't polling, so
        // nothing here would notice another device claiming activeDeviceId.
        // Poll the group doc directly and hard-stop the moment we're superseded.
        stopTakeoverWatch();
        _takeoverWatchInterval = setInterval(async () => {
          const s = get();
          if (!s.deviceGroupId || !_currentPlayback) {
            stopTakeoverWatch();
            return;
          }
          const doc = await getDocument("deviceGroups", s.deviceGroupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const data = doc.data;
          if (data.deleted) {
            // Peer unlinked while we were broadcasting — tear down like doPoll.
            stopHeartbeat();
            stopPoll();
            stopTakeoverWatch();
            _currentPlayback = null;
            set({
              deviceGroupId: null,
              isLinked: false,
              remoteDeviceName: null,
              linkedDevices: [],
              remotePlaying: null,
              isDismissed: false,
              isBroadcasting: false,
              isLanMode: false,
              lanServerUrl: null,
              playbackTakenOver: false,
              takenOverByName: null,
            });
            return;
          }
          const aid = data.activeDeviceId as string | null;
          if (aid === s.deviceId) {
            // Our own claim has landed — a later change away is now a real takeover.
            _confirmedOwnership = true;
            return;
          }
          if (_confirmedOwnership && aid && aid !== s.deviceId) {
            get().markTakenOver((data.activeDeviceName as string) || undefined);
          }
        }, TAKEOVER_WATCH_MS);
      },

      updateBroadcast: (updates: Partial<PlaybackState>, immediate: boolean = false) => {
        if (!_currentPlayback) return;
        _currentPlayback = { ..._currentPlayback, ...updates };
        const now = Date.now();
        const isPlaying = updates.isPlaying !== undefined ? updates.isPlaying : (_currentPlayback.isPlaying ?? true);

        const { deviceGroupId } = get();
        if (deviceGroupId && (immediate || now - _lastFirebaseWriteTime >= 3000)) {
          _lastFirebaseWriteTime = now;
          mergeDocument("deviceGroups", deviceGroupId, {
            progress: _currentPlayback.progress,
            duration: _currentPlayback.duration,
            season: _currentPlayback.season ?? null,
            episode: _currentPlayback.episode ?? null,
            provider: _currentPlayback.provider,
            providerIndex: _currentPlayback.providerIndex ?? null,
            isPlaying,
            updatedAt: now,
          }).catch(console.warn);
        }
      },

      stopBroadcasting: () => {
        stopHeartbeat();
        stopTakeoverWatch();

        // If another device already took over, it owns the active slot now.
        // Writing isPlaying:false here would flip the group back to not-playing
        // and clobber the new owner — so just clean up locally and bail. The
        // overlay/flag stays until the screen unmounts and calls clearTakenOver.
        if (get().playbackTakenOver) {
          _currentPlayback = null;
          set({ isBroadcasting: false });
          return;
        }

        const { deviceGroupId } = get();
        const lastProgress = _currentPlayback?.progress;
        const lastDuration = _currentPlayback?.duration;
        _currentPlayback = null;
        set({ isBroadcasting: false });

        // Mark as no longer playing in Firestore (keep final progress so a
        // takeover right after close still resumes correctly)
        if (deviceGroupId) {
          mergeDocument("deviceGroups", deviceGroupId, {
            isPlaying: false,
            ...(lastProgress !== undefined ? { progress: lastProgress } : {}),
            ...(lastDuration !== undefined ? { duration: lastDuration } : {}),
            updatedAt: Date.now(),
          }).catch(console.warn);
        }
      },

      // ──────────────────────────────────────────────────────────────────────
      // POLLING (idle device checks for remote playback)
      // ──────────────────────────────────────────────────────────────────────

      startPolling: () => {
        const { deviceGroupId } = get();
        if (!deviceGroupId) return;

        stopPoll();

        const setPollInterval = (ms: number) => {
          if (_pollInterval) clearInterval(_pollInterval);
          _pollInterval = setInterval(doPoll, ms);
        };

        const doPoll = async () => {
          const state = get();
          if (!state.deviceGroupId || state.isBroadcasting) return;

          // ── Try LAN first ──
          if (state.lanServerUrl) {
            const lanData = await fetchLanStatus(state.lanServerUrl);
            if (
              lanData &&
              lanData.isPlaying &&
              lanData.activeDeviceId &&
              lanData.activeDeviceId !== state.deviceId
            ) {
              if (isFresh(lanData.updatedAt || 0)) {
                set({
                  remotePlaying: {
                    deviceName: lanData.activeDeviceName || "Desktop",
                    deviceId: lanData.activeDeviceId,
                    tmdbId: lanData.tmdbId,
                    mediaType: lanData.mediaType,
                    title: lanData.title,
                    thumbnail: lanData.thumbnail,
                    season: lanData.season,
                    episode: lanData.episode,
                    provider: lanData.provider,
                    providerIndex: lanData.providerIndex,
                    progress: lanData.progress,
                    duration: lanData.duration,
                    updatedAt: lanData.updatedAt,
                  },
                  isLanMode: true,
                });
                return; // LAN succeeded, skip Firebase
              }
            }
            if (!lanData) {
              // LAN server went away — drop to Firebase-only mode
              set({ lanServerUrl: null, isLanMode: false });
              setPollInterval(FIREBASE_POLL_MS);
            }
            // NOTE: when the LAN host reports "not playing" we still fall
            // through to Firebase — another (non-LAN) device may be playing.
          }

          // ── Firebase fallback ──
          try {
            const doc = await getDocument("deviceGroups", state.deviceGroupId!);
            if (!doc.exists || !doc.data) return;

            const data = doc.data;

            // Check if group was deleted (other device unlinked)
            if (data.deleted) {
              stopHeartbeat();
              stopPoll();
              stopTakeoverWatch();
              _currentPlayback = null;
              set({
                deviceGroupId: null,
                isLinked: false,
                remoteDeviceName: null,
                linkedDevices: [],
                remotePlaying: null,
                isDismissed: false,
                isBroadcasting: false,
                isLanMode: false,
                lanServerUrl: null,
                playbackTakenOver: false,
                takenOverByName: null,
              });
              return;
            }

            // Keep the linked-devices list in sync with the group doc
            const devices = parseDevices(data);
            if (devices.length > 0) {
              const currentIds = state.linkedDevices.map((d) => d.id).join(",");
              const newIds = devices.map((d) => d.id).join(",");
              if (currentIds !== newIds) {
                set({
                  linkedDevices: devices,
                  remoteDeviceName: firstOtherDeviceName(devices, state.deviceId),
                });
              } else if (!state.remoteDeviceName) {
                set({ remoteDeviceName: firstOtherDeviceName(devices, state.deviceId) });
              }
            }

            // Check for LAN server info from the REMOTE device (skip our own)
            if (
              !state.lanServerUrl &&
              data.lanIp &&
              data.lanDeviceId &&
              data.lanDeviceId !== state.deviceId
            ) {
              const lanUrl = await checkLanServer(data.lanIp as string, state.deviceId);
              if (lanUrl) {
                set({ lanServerUrl: lanUrl, isLanMode: true });
                // Upgrade to LAN polling cadence
                setPollInterval(LAN_POLL_MS);
              }
            }

            if (
              data.isPlaying &&
              data.activeDeviceId &&
              data.activeDeviceId !== state.deviceId
            ) {
              if (isFresh((data.updatedAt as number) || 0)) {
                set({
                  remotePlaying: {
                    deviceName:
                      (data.activeDeviceName as string) || "Unknown device",
                    deviceId: data.activeDeviceId as string,
                    tmdbId: data.tmdbId as number,
                    mediaType: data.mediaType as "movie" | "tv",
                    title: (data.title as string) || "",
                    thumbnail: (data.thumbnail as string) || "",
                    season: data.season as number | undefined,
                    episode: data.episode as number | undefined,
                    provider: (data.provider as string) || "",
                    providerIndex: data.providerIndex as number | undefined,
                    progress: (data.progress as number) || 0,
                    duration: (data.duration as number) || 0,
                    updatedAt: data.updatedAt as number,
                  },
                });
              } else {
                // Stale — remote device stopped
                if (state.remotePlaying) set({ remotePlaying: null });
              }
            } else {
              // Not playing or it's us
              if (state.remotePlaying) set({ remotePlaying: null });
            }
          } catch (err) {
            console.warn("Continuity poll error:", err);
          }
        };

        // Initial poll immediately
        doPoll();
        _pollInterval = setInterval(doPoll, FIREBASE_POLL_MS);

        // Periodically verify LAN availability (upgrade/downgrade cadence)
        _lanCheckInterval = setInterval(async () => {
          const state = get();
          if (!state.deviceGroupId || state.isBroadcasting) return;
          try {
            if (state.lanServerUrl) {
              // Verify existing LAN server is still reachable
              const stillUp = await fetchLanStatus(state.lanServerUrl);
              if (!stillUp) {
                set({ lanServerUrl: null, isLanMode: false });
                setPollInterval(FIREBASE_POLL_MS);
              }
              return;
            }
            const doc = await getDocument("deviceGroups", state.deviceGroupId);
            if (!doc.exists || !doc.data) return;
            const data = doc.data;
            if (
              data.lanIp &&
              data.lanDeviceId &&
              data.lanDeviceId !== state.deviceId
            ) {
              const lanUrl = await checkLanServer(data.lanIp as string, state.deviceId);
              if (lanUrl) {
                set({ lanServerUrl: lanUrl, isLanMode: true });
                setPollInterval(LAN_POLL_MS);
              }
            }
          } catch {}
        }, 30_000);
      },

      stopPolling: () => {
        stopPoll();
      },

      // ──────────────────────────────────────────────────────────────────────
      // TRANSFER — "Continue watching here"
      // ──────────────────────────────────────────────────────────────────────

      takeOverPlayback: () => {
        const { remotePlaying, deviceGroupId, deviceId, deviceName, lanServerUrl } = get();
        if (!remotePlaying || !deviceGroupId) return null;

        // Claim the active device slot
        mergeDocument("deviceGroups", deviceGroupId, {
          activeDeviceId: deviceId,
          activeDeviceName: deviceName,
          updatedAt: Date.now(),
        }).catch(console.warn);

        // Tell the LAN host (desktop) to stop its playback broadcast
        if (lanServerUrl) {
          fetch(`${lanServerUrl}/continuity/transfer`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ byName: deviceName }),
          }).catch(() => {});
        }

        const playback = { ...remotePlaying };
        set({ remotePlaying: null, isDismissed: false });
        return playback;
      },

      dismissRemote: () => {
        set({ isDismissed: true });
      },

      markTakenOver: (byName?: string) => {
        // Another device took over playback. Tear down our broadcast WITHOUT
        // writing isPlaying:false — the new owner already claimed the slot.
        stopHeartbeat();
        stopTakeoverWatch();
        _currentPlayback = null;
        set({
          isBroadcasting: false,
          playbackTakenOver: true,
          takenOverByName: byName ?? "another device",
          remotePlaying: null,
        });
      },

      clearTakenOver: () => {
        set({ playbackTakenOver: false, takenOverByName: null });
      },
    }),
    {
      name: "continuity-storage",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state: ContinuityState) => ({
        deviceId: state.deviceId,
        deviceGroupId: state.deviceGroupId,
      }),
      onRehydrateStorage: () => (state: any, error: any) => {
        if (state) {
          const groupId = state.deviceGroupId;
          console.log('[Continuity] Rehydrated — groupId:', groupId, 'deviceId:', state.deviceId);

          // Use the store's setState so Zustand subscribers get notified
          useContinuityStore.setState({
            isLinked: groupId !== null,
            deviceName: getDeviceName(),
          });

          // Validate the group still exists in Firestore (async)
          if (groupId) {
            getDocument("deviceGroups", groupId).then(doc => {
              if (doc.networkError) return; // offline — keep local link state
              if (!doc.exists || doc.data?.deleted) {
                console.log('[Continuity] Group no longer exists or was deleted, auto-unlinking');
                useContinuityStore.setState({
                  deviceGroupId: null,
                  isLinked: false,
                  remoteDeviceName: null,
                  linkedDevices: [],
                  remotePlaying: null,
                  isDismissed: false,
                  isBroadcasting: false,
                  isLanMode: false,
                  lanServerUrl: null,
                });
              } else {
                // Populate device list + remote name
                const data = doc.data || {};
                const devices = parseDevices(data);
                useContinuityStore.setState({
                  linkedDevices: devices,
                  remoteDeviceName: firstOtherDeviceName(devices, state.deviceId),
                });
              }
            }).catch(() => {});
          }
        }
      },
    },
  ),
);
