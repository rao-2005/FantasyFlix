/**
 * Continuity Store — Cross-Device "Continue Watching Here" (Electron/Desktop)
 *
 * Mirror of the React Native continuity store, adapted for Electron:
 *   - Uses localStorage instead of AsyncStorage
 *   - Communicates with the Electron main process LAN server via IPC
 *   - Registers this device as a LAN server (desktop devices host the LAN endpoint)
 *
 * Pairing flow:
 *   1. Device A calls createGroup() → gets a 6-digit code, enters "pending" state
 *   2. Device B enters the code via joinGroup()
 *   3. Device A's peer-wait poll detects B registered → both become "linked"
 *   A device is NEVER considered linked until a second device has actually
 *   joined with the code.
 *
 * Transport priority:
 *   1. LAN (if a peer device is reachable on the local network) — polls every 2s
 *   2. Firebase Firestore REST (fallback for cross-network) — polls every 15s
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { getDocument, setDocument, mergeDocument, deleteDocument } from '../utils/firestoreRest';
import { LINK_DEVICES_ENABLED } from '../constants/features';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * The Android TV app runs this same renderer, so "desktop" here can actually be
 * a TV. The id prefix is what the UI uses to pick a device icon, so it has to
 * say which one this is. Existing installs keep the id they already persisted.
 */
const isTvDevice = (): boolean =>
  typeof window !== 'undefined' &&
  !!((window as any).electronAPI?.isTV || (window as any).electronAPI?.platform === 'android-tv');

const generateDeviceId = (): string => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 16; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${isTvDevice() ? 'tv' : 'desktop'}_${id}`;
};

const generateGroupId = (): string => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'dg_';
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
};

const generatePairingCode = (): string => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

const getDeviceName = (): string => {
  const fallback = isTvDevice() ? 'Android TV' : 'Desktop';
  try {
    // In Electron with nodeIntegration we can read os.hostname. On Android TV the
    // shim in web-shim/tv-bridge.js serves the same module, backed by the native
    // device name.
    const os = window.require('os');
    return os.hostname() || fallback;
  } catch {
    return fallback;
  }
};

/** Get local IP address for LAN server advertisement */
const getLocalIp = (): string | null => {
  try {
    const os = window.require('os');
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        // Skip internal and non-IPv4
        if (iface.internal || iface.family !== 'IPv4') continue;
        return iface.address;
      }
    }
  } catch {}
  return null;
};

const STALE_THRESHOLD_MS = 45_000;
const LAN_POLL_MS = 1_000;
const FIREBASE_POLL_MS = 3_000;
const PEER_WAIT_POLL_MS = 2_000;
const PAIRING_CODE_TTL_MS = 10 * 60_000;
const HEARTBEAT_MS = 3_000;
const TAKEOVER_WATCH_MS = 2_000;
const LAN_PORT = 47847;

// ─── Types ──────────────────────────────────────────────────────────────────

export interface PlaybackState {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  thumbnail: string;
  season?: number;
  episode?: number;
  provider: string;
  providerIndex?: number;
  progress: number;
  duration: number;
  isPlaying?: boolean;
  language?: string;
  mirror?: number;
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

interface ContinuityState {
  // Identity (persisted)
  deviceId: string;
  deviceGroupId: string | null;

  // Ephemeral
  deviceName: string;
  remoteDeviceName: string | null;
  linkedDevices: LinkedDevice[];
  pendingCode: string | null;
  remotePlaying: RemotePlayback | null;
  isDismissed: boolean;
  isLinked: boolean;
  isBroadcasting: boolean;
  isLanMode: boolean;
  lanServerUrl: string | null;

  // Takeover (ephemeral) — set when another device supersedes our playback
  playbackTakenOver: boolean;
  takenOverByName: string | null;

  // Actions — Pairing
  createGroup: () => Promise<string>;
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

// ─── Interval refs ──────────────────────────────────────────────────────────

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
  if (_heartbeatInterval) { clearInterval(_heartbeatInterval); _heartbeatInterval = null; }
};

const stopTakeoverWatch = () => {
  if (_takeoverWatchInterval) { clearInterval(_takeoverWatchInterval); _takeoverWatchInterval = null; }
};

const stopPoll = () => {
  if (_pollInterval) { clearInterval(_pollInterval); _pollInterval = null; }
  if (_lanCheckInterval) { clearInterval(_lanCheckInterval); _lanCheckInterval = null; }
};

const stopPeerWait = () => {
  if (_peerWaitInterval) { clearInterval(_peerWaitInterval); _peerWaitInterval = null; }
};

/** Extract all registered devices from a group doc's devices_<id> keys */
const parseDevices = (data: Record<string, any>): LinkedDevice[] => {
  return Object.keys(data)
    .filter(k => k.startsWith('devices_') && data[k])
    .map(k => ({ id: k.slice('devices_'.length), name: String(data[k]) }));
};

const firstOtherDeviceName = (devices: LinkedDevice[], myId: string): string | null => {
  const other = devices.find(d => d.id !== myId);
  return other ? other.name : null;
};

/** Skip store writes when nothing the UI shows has changed — the LAN poll
 *  runs every 2s and a fresh object identity each time would re-render the
 *  banner continuously. */
const sameRemote = (a: RemotePlayback | null, b: RemotePlayback): boolean => {
  if (!a) return false;
  return (
    a.deviceId === b.deviceId &&
    a.tmdbId === b.tmdbId &&
    a.season === b.season &&
    a.episode === b.episode &&
    a.updatedAt === b.updatedAt
  );
};

// ─── LAN helpers ────────────────────────────────────────────────────────────

/**
 * Check if a LAN server is reachable at the given IP AND belongs to another
 * device (never connect to our own server via a stale lanDeviceId).
 */
const checkLanServer = async (ip: string, myDeviceId: string): Promise<string | null> => {
  if (!ip) return null;
  const url = `http://${ip}:${LAN_PORT}`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${url}/continuity/ping`, { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) {
      const ping = await res.json().catch(() => null);
      if (ping?.deviceId && ping.deviceId === myDeviceId) return null; // it's us
      return url;
    }
  } catch {}
  return null;
};

const fetchLanStatus = async (serverUrl: string): Promise<any | null> => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${serverUrl}/continuity/status`, { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) return res.json();
  } catch {}
  return null;
};

/** Tell the Electron main process to update the LAN server's playback state */
const updateLanServerState = (state: any) => {
  try {
    const { ipcRenderer } = window.require('electron');
    ipcRenderer.send('continuity:update-state', state);
  } catch {}
};

/** Tell the Electron main process to start/stop the LAN server */
const setLanServerActive = (active: boolean, deviceId?: string, deviceName?: string) => {
  try {
    const { ipcRenderer } = window.require('electron');
    ipcRenderer.send('continuity:set-active', { active, deviceId, deviceName });
  } catch {}
};

/** Register the LAN server's IP in the Firestore group doc */
const advertiseLanServer = async (groupId: string, deviceId: string) => {
  const ip = getLocalIp();
  if (!ip) return;
  await mergeDocument('deviceGroups', groupId, {
    lanIp: ip,
    lanPort: LAN_PORT,
    lanDeviceId: deviceId,
  }).catch(() => {});
};

// ─── Store ──────────────────────────────────────────────────────────────────

export const useContinuityStore = create<ContinuityState>()(
  persist(
    (set, get) => ({
      deviceId: generateDeviceId(),
      deviceGroupId: null,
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

      // ── PAIRING ───────────────────────────────────────────────────────

      createGroup: async () => {
        // Clear any previous link AND any pairing already in flight
        await get().cancelPairing();
        const prevGroup = get().deviceGroupId;
        if (prevGroup) {
          stopHeartbeat();
          stopPoll();
          stopTakeoverWatch();
          _currentPlayback = null;
          setLanServerActive(false);
          set({ deviceGroupId: null, isLinked: false, remoteDeviceName: null, linkedDevices: [], remotePlaying: null, isDismissed: false, isBroadcasting: false, isLanMode: false, lanServerUrl: null, playbackTakenOver: false, takenOverByName: null });
        }

        const code = generatePairingCode();
        const groupId = generateGroupId();
        const { deviceId, deviceName } = get();

        await setDocument('deviceGroups', groupId, {
          pairingCode: code,
          createdAt: Date.now(),
          activeDeviceId: null,
          activeDeviceName: null,
          isPlaying: false,
          updatedAt: Date.now(),
          deleted: false,
          // Register this device in the devices map
          [`devices_${deviceId}`]: deviceName,
          lanIp: null,
          lanPort: null,
          lanDeviceId: null,
        });

        await setDocument('pairingCodes', code, {
          groupId,
          createdAt: Date.now(),
        });

        // NOT linked yet — waiting for the other device to enter the code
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
          const doc = await getDocument('deviceGroups', groupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const devices = parseDevices(doc.data);
          const others = devices.filter(d => d.id !== state.deviceId);
          if (others.length > 0) {
            // A peer joined — NOW we're linked
            stopPeerWait();
            _pendingGroupId = null;
            deleteDocument('pairingCodes', code).catch(() => {});
            set({
              deviceGroupId: groupId,
              isLinked: true,
              pendingCode: null,
              linkedDevices: devices,
              remoteDeviceName: others[0].name,
            });
            // Desktop: start + advertise LAN server now that we're linked
            setLanServerActive(true, state.deviceId, state.deviceName);
            advertiseLanServer(groupId, state.deviceId);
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
        if (previousCode) deleteDocument('pairingCodes', previousCode).catch(() => {});

        const code = generatePairingCode();
        await setDocument('pairingCodes', code, {
          groupId: deviceGroupId,
          createdAt: Date.now(),
        });
        set({ pendingCode: code });

        // Watch for the invited device to register, then refresh the roster.
        const knownIds = new Set(get().linkedDevices.map(d => d.id));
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
            deleteDocument('pairingCodes', code).catch(() => {});
            return;
          }
          const doc = await getDocument('deviceGroups', deviceGroupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const devices = parseDevices(doc.data);
          if (devices.some(d => !knownIds.has(d.id))) {
            stopPeerWait();
            deleteDocument('pairingCodes', code).catch(() => {});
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
          setLanServerActive(false);
          set({ deviceGroupId: null, isLinked: false, remoteDeviceName: null, linkedDevices: [], remotePlaying: null, isDismissed: false, isBroadcasting: false, isLanMode: false, lanServerUrl: null, playbackTakenOver: false, takenOverByName: null });
        }

        const codeDoc = await getDocument('pairingCodes', code);
        if (!codeDoc.exists || !codeDoc.data?.groupId) return false;

        const groupId = codeDoc.data.groupId as string;
        const groupDoc = await getDocument('deviceGroups', groupId);
        if (!groupDoc.exists || groupDoc.data?.deleted) return false;

        const { deviceId, deviceName } = get();

        // Reject joining a group we ourselves created (own code)
        const existing = parseDevices(groupDoc.data || {});
        if (existing.length > 0 && existing.every(d => d.id === deviceId)) {
          return false;
        }

        // Register this device in the group doc
        await mergeDocument('deviceGroups', groupId, {
          [`devices_${deviceId}`]: deviceName,
        });

        const devices = [
          ...existing.filter(d => d.id !== deviceId),
          { id: deviceId, name: deviceName },
        ];

        set({
          deviceGroupId: groupId,
          isLinked: true,
          pendingCode: null,
          linkedDevices: devices,
          remoteDeviceName: firstOtherDeviceName(devices, deviceId),
        });

        // Delete pairing code after use
        deleteDocument('pairingCodes', code).catch(() => {});

        // Desktop: start + advertise LAN server
        setLanServerActive(true, deviceId, deviceName);
        advertiseLanServer(groupId, deviceId);

        return true;
      },

      cancelPairing: async () => {
        stopPeerWait();
        const { pendingCode, isLinked } = get();
        const gid = _pendingGroupId;
        _pendingGroupId = null;
        if (pendingCode) {
          set({ pendingCode: null });
          deleteDocument('pairingCodes', pendingCode).catch(() => {});
        }
        // Only delete the group if pairing never completed
        if (gid && !isLinked) {
          deleteDocument('deviceGroups', gid).catch(() => {});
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
        setLanServerActive(false);

        // Mark the group as deleted in Firestore so all linked devices detect it
        const { deviceGroupId } = get();
        if (deviceGroupId) {
          mergeDocument('deviceGroups', deviceGroupId, {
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

      // ── BROADCASTING ──────────────────────────────────────────────────

      startBroadcasting: (playback: PlaybackState) => {
        if (!LINK_DEVICES_ENABLED) return;
        const { deviceGroupId, deviceId, deviceName } = get();
        if (!deviceGroupId) return;

        _currentPlayback = { ...playback, isPlaying: true };
        _confirmedOwnership = false;
        _lastFirebaseWriteTime = Date.now();
        set({ isBroadcasting: true, remotePlaying: null, isDismissed: false, playbackTakenOver: false, takenOverByName: null });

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

        // Write to Firebase
        mergeDocument('deviceGroups', deviceGroupId, payload).catch(console.warn);

        // Update LAN server state instantly via IPC
        updateLanServerState(payload);

        stopHeartbeat();
        _heartbeatInterval = setInterval(() => {
          const state = get();
          if (!state.deviceGroupId || !_currentPlayback) { stopHeartbeat(); return; }

          const now = Date.now();
          // Write to Firestore during regular playback every 3s
          if (now - _lastFirebaseWriteTime >= 2800) {
            _lastFirebaseWriteTime = now;
            const update = {
              progress: _currentPlayback.progress,
              duration: _currentPlayback.duration,
              season: _currentPlayback.season ?? null,
              episode: _currentPlayback.episode ?? null,
              provider: _currentPlayback.provider,
              providerIndex: _currentPlayback.providerIndex ?? null,
              isPlaying: _currentPlayback.isPlaying ?? true,
              updatedAt: now,
            };

            mergeDocument('deviceGroups', state.deviceGroupId, update).catch(console.warn);
            updateLanServerState(update);
          }
        }, HEARTBEAT_MS);

        // ── Takeover watcher (Bug A) ──
        // While broadcasting, doPoll is inert, so nothing here notices another
        // device claiming activeDeviceId. Poll the group doc directly and
        // hard-stop the moment we're superseded. (The LAN IPC transfer path
        // handles the desktop-broadcaster case near-instantly; this watcher
        // covers the rest — e.g. a phone taking over, which has no LAN server
        // to POST to.)
        stopTakeoverWatch();
        _takeoverWatchInterval = setInterval(async () => {
          const s = get();
          if (!s.deviceGroupId || !_currentPlayback) {
            stopTakeoverWatch();
            return;
          }
          const doc = await getDocument('deviceGroups', s.deviceGroupId);
          if (!doc.exists || !doc.data || doc.networkError) return;
          const data = doc.data;
          if (data.deleted) {
            // Peer unlinked while we were broadcasting — tear down like doPoll.
            stopHeartbeat();
            stopPoll();
            stopTakeoverWatch();
            _currentPlayback = null;
            setLanServerActive(false);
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

        // Instant LAN server state update via IPC (<1ms)
        updateLanServerState({
          ..._currentPlayback,
          isPlaying,
          updatedAt: now,
        });

        // Fast Firebase flush (immediate on seek/pause/play or throttled to every 3s)
        const { deviceGroupId } = get();
        if (deviceGroupId && (immediate || now - _lastFirebaseWriteTime >= 3000)) {
          _lastFirebaseWriteTime = now;
          mergeDocument('deviceGroups', deviceGroupId, {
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
        if (!LINK_DEVICES_ENABLED) return;
        stopHeartbeat();
        stopTakeoverWatch();

        // Superseded by another device: it owns the active slot now. Do NOT
        // write isPlaying:false to Firestore (would clobber the new owner).
        // Only reflect not-playing on our own local LAN server + clean up.
        if (get().playbackTakenOver) {
          _currentPlayback = null;
          set({ isBroadcasting: false });
          updateLanServerState({ isPlaying: false, updatedAt: Date.now() });
          return;
        }

        const { deviceGroupId } = get();
        const lastProgress = _currentPlayback?.progress;
        const lastDuration = _currentPlayback?.duration;
        _currentPlayback = null;
        set({ isBroadcasting: false });

        // Keep final progress so a takeover right after close still resumes
        const update = {
          isPlaying: false,
          ...(lastProgress !== undefined ? { progress: lastProgress } : {}),
          ...(lastDuration !== undefined ? { duration: lastDuration } : {}),
          updatedAt: Date.now(),
        };
        if (deviceGroupId) {
          mergeDocument('deviceGroups', deviceGroupId, update).catch(console.warn);
        }
        updateLanServerState(update);
      },

      // ── POLLING ───────────────────────────────────────────────────────

      startPolling: () => {
        if (!LINK_DEVICES_ENABLED) return;
        const { deviceGroupId } = get();
        console.log('[Continuity] startPolling called, groupId:', deviceGroupId);
        if (!deviceGroupId) return;

        stopPoll();

        const setPollInterval = (ms: number) => {
          if (_pollInterval) clearInterval(_pollInterval);
          _pollInterval = setInterval(doPoll, ms);
        };

        const doPoll = async () => {
          const state = get();
          if (!state.deviceGroupId || state.isBroadcasting) return;

          // Try LAN first
          if (state.lanServerUrl) {
            const lanData = await fetchLanStatus(state.lanServerUrl);
            if (lanData && lanData.isPlaying && lanData.activeDeviceId && lanData.activeDeviceId !== state.deviceId) {
              if (isFresh(lanData.updatedAt || 0)) {
                const next: RemotePlayback = {
                  deviceName: lanData.activeDeviceName || 'Device',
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
                };
                if (!sameRemote(state.remotePlaying, next)) {
                  set({ remotePlaying: next, isLanMode: true });
                }
                return;
              }
            }
            if (!lanData) {
              // LAN peer went away — fall back to Firebase-only mode
              set({ lanServerUrl: null, isLanMode: false });
              setPollInterval(FIREBASE_POLL_MS);
            }
            // NOTE: when the LAN peer reports "not playing" we still fall
            // through to Firebase — a phone (which has no LAN server) may
            // be the one playing, and its state only lives in Firestore.
          }

          // Firebase fallback
          try {
            const doc = await getDocument('deviceGroups', state.deviceGroupId!);
            if (!doc.exists || !doc.data) return;
            const data = doc.data;

            // Check if group was deleted (other device unlinked)
            if (data.deleted) {
              stopHeartbeat();
              stopPoll();
              stopTakeoverWatch();
              _currentPlayback = null;
              setLanServerActive(false);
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
              const currentIds = state.linkedDevices.map(d => d.id).join(',');
              const newIds = devices.map(d => d.id).join(',');
              if (currentIds !== newIds) {
                set({
                  linkedDevices: devices,
                  remoteDeviceName: firstOtherDeviceName(devices, state.deviceId),
                });
              } else if (!state.remoteDeviceName) {
                set({ remoteDeviceName: firstOtherDeviceName(devices, state.deviceId) });
              }
            }

            // Check for LAN server from other device (NOT our own)
            if (!state.lanServerUrl && data.lanIp && data.lanDeviceId && data.lanDeviceId !== state.deviceId) {
              const lanUrl = await checkLanServer(data.lanIp as string, state.deviceId);
              if (lanUrl) {
                set({ lanServerUrl: lanUrl, isLanMode: true });
                setPollInterval(LAN_POLL_MS);
              }
            }

            if (data.isPlaying && data.activeDeviceId && data.activeDeviceId !== state.deviceId) {
              if (isFresh(data.updatedAt as number || 0)) {
                const next: RemotePlayback = {
                  deviceName: data.activeDeviceName as string || 'Unknown device',
                  deviceId: data.activeDeviceId as string,
                  tmdbId: data.tmdbId as number,
                  mediaType: data.mediaType as 'movie' | 'tv',
                  title: data.title as string || '',
                  thumbnail: data.thumbnail as string || '',
                  season: data.season as number | undefined,
                  episode: data.episode as number | undefined,
                  provider: data.provider as string || '',
                  providerIndex: data.providerIndex as number | undefined,
                  progress: data.progress as number || 0,
                  duration: data.duration as number || 0,
                  updatedAt: data.updatedAt as number,
                };
                if (!sameRemote(state.remotePlaying, next)) {
                  set({ remotePlaying: next });
                }
              } else {
                if (state.remotePlaying) set({ remotePlaying: null });
              }
            } else {
              if (state.remotePlaying) set({ remotePlaying: null });
            }
          } catch (err) {
            console.warn('Continuity poll error:', err);
          }
        };

        doPoll();
        _pollInterval = setInterval(doPoll, FIREBASE_POLL_MS);

        // Periodically verify LAN availability (upgrade/downgrade cadence)
        _lanCheckInterval = setInterval(async () => {
          const state = get();
          if (!state.deviceGroupId || state.isBroadcasting) return;
          try {
            if (state.lanServerUrl) {
              const stillUp = await fetchLanStatus(state.lanServerUrl);
              if (!stillUp) {
                set({ lanServerUrl: null, isLanMode: false });
                setPollInterval(FIREBASE_POLL_MS);
              }
              return;
            }
            const doc = await getDocument('deviceGroups', state.deviceGroupId);
            if (!doc.exists || !doc.data) return;
            const data = doc.data;

            if (data.lanIp && data.lanDeviceId && data.lanDeviceId !== state.deviceId) {
              const lanUrl = await checkLanServer(data.lanIp as string, state.deviceId);
              if (lanUrl) {
                set({ lanServerUrl: lanUrl, isLanMode: true });
                setPollInterval(LAN_POLL_MS);
              }
            }
          } catch {}
        }, 30_000);
      },

      stopPolling: () => { stopPoll(); },

      // ── TRANSFER ──────────────────────────────────────────────────────

      takeOverPlayback: () => {
        const { remotePlaying, deviceGroupId, deviceId, deviceName, lanServerUrl } = get();
        if (!remotePlaying || !deviceGroupId) return null;

        mergeDocument('deviceGroups', deviceGroupId, {
          activeDeviceId: deviceId,
          activeDeviceName: deviceName,
          updatedAt: Date.now(),
        }).catch(console.warn);

        // Tell the LAN peer to stop its playback broadcast
        if (lanServerUrl) {
          fetch(`${lanServerUrl}/continuity/transfer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ byName: deviceName }),
          }).catch(() => {});
        }

        const playback = { ...remotePlaying };
        set({ remotePlaying: null, isDismissed: false });
        return playback;
      },

      dismissRemote: () => { set({ isDismissed: true }); },

      markTakenOver: (byName?: string) => {
        // Another device took over. Tear down our broadcast WITHOUT writing
        // isPlaying:false to Firestore — the new owner already claimed the
        // slot. Reflect not-playing on our own LAN server only.
        stopHeartbeat();
        stopTakeoverWatch();
        _currentPlayback = null;
        updateLanServerState({ isPlaying: false, updatedAt: Date.now() });
        set({
          isBroadcasting: false,
          playbackTakenOver: true,
          takenOverByName: byName ?? 'another device',
          remotePlaying: null,
        });
      },

      clearTakenOver: () => {
        set({ playbackTakenOver: false, takenOverByName: null });
      },
    }),
    {
      name: 'continuity-storage',
      storage: createJSONStorage(() => localStorage),
      partialize: (state: ContinuityState) => ({
        deviceId: state.deviceId,
        deviceGroupId: state.deviceGroupId,
      }),
      onRehydrateStorage: () => (state: ContinuityState | undefined) => {
        // Released builds treat a saved pairing as inactive: no polling, LAN server or database.
        if (state && LINK_DEVICES_ENABLED) {
          const groupId = state.deviceGroupId;
          console.log('[Continuity] Rehydrated — deviceGroupId:', groupId, 'deviceId:', state.deviceId);

          // Use setState so Zustand subscribers get notified
          useContinuityStore.setState({
            isLinked: groupId !== null,
            deviceName: getDeviceName(),
          });

          // Desktop: re-start LAN server if previously linked
          if (groupId) {
            setLanServerActive(true, state.deviceId, getDeviceName());
            advertiseLanServer(groupId, state.deviceId);

            // Validate the group still exists in Firestore (async)
            getDocument('deviceGroups', groupId).then(doc => {
              if (doc.networkError) return; // offline — keep local link state
              if (!doc.exists || doc.data?.deleted) {
                console.log('[Continuity] Group no longer exists or was deleted, auto-unlinking');
                setLanServerActive(false);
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
                console.log('[Continuity] Group validated OK, polling will start from banner');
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
    } as any
  )
);

// ─── Listen for transfer requests from LAN (other device clicked "Continue here") ──

try {
  const { ipcRenderer } = window.require('electron');
  ipcRenderer.on('continuity:transfer-requested', (_event: any, payload: any) => {
    const store = useContinuityStore.getState();
    if (store.isBroadcasting) {
      store.markTakenOver(payload?.byName);
    }
  });
} catch {}
