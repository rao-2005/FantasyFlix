import { MaterialIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStore } from '../store/appStore';
import { useHistoryStore } from '../store/historyStore';
import { useProviderStore } from '../store/providerStore';
import { debugLog as log } from '../utils/debugLog';
import { getDocument, mergeDocument, queryDocuments, setDocument } from '../utils/firestoreRest';
import { restoreLocalBackup, saveLocalBackup } from '../utils/localBackup';

/**
 * DeviceGuard — Authentication gate using Firestore REST API.
 *
 * ZERO Firebase SDK. Every Firestore call is a plain stateless HTTPS fetch.
 * No WebSocket, no gRPC, no persistent connections, no connection pool starvation.
 */
// Firestore document id of this device's registration. Devices registered before
// name-based ids existed have no value here and use their device id (see docKey).
const STORAGE_DOC_ID = 'auth_device_doc_id';

/**
 * Firestore document id for a NEW device registration: just the entered name, so the
 * request is recognisable in the Firebase console. (If a different device already uses
 * the exact same name, handleSubmitName appends " 2", " 3"... so nothing is overwritten.)
 */
function cleanDeviceName(name: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/[\/\\?#%\u0000-\u001f\u007f]/g, '-')   // path / URL-hostile characters
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return clean && clean !== '.' && clean !== '..' ? clean : 'device';
}

/**
 * Approval state. Devices registered before boolean statuses store the strings
 * 'allowed' / 'blocked'; new devices store a boolean (false = pending/blocked,
 * true = allowed). Both are understood; unknown/missing falls back to `fallback`.
 */
function normalizeStatus(raw: unknown, fallback: 'allowed' | 'blocked'): 'allowed' | 'blocked' {
  if (raw === true || raw === 'allowed') return 'allowed';
  if (raw === false || raw === 'blocked') return 'blocked';
  return fallback;
}

export default function DeviceGuard({ children }: { children: React.ReactNode }) {
  const [deviceData, setDeviceData] = useState<any>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [inputName, setInputName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isDarkMode = useAppStore(state => state.isDarkMode);

  useEffect(() => {
    let mounted = true;

    const initDevice = async () => {
      try {
        // ── Step 1: Read cached status and unblock the UI immediately ──
        log('Step1: reading cache...');
        const cachedStatus = await AsyncStorage.getItem('auth_device_status');
        if (!mounted) return;
        log(`Step1: cache=${cachedStatus}`);

        if (cachedStatus === 'allowed') {
          setDeviceData({ status: 'allowed' });
        }
        setIsReady(true);
        log('Step1: UI unblocked, isReady=true');

        // ── Step 2: Get device ID ──
        let dId = await AsyncStorage.getItem('auth_device_id');
        let isReinstall = false;

        if (!dId) {
          isReinstall = true;
          log('Step2: no cached ID, generating...');
          if (Platform.OS === 'android') {
            dId = Application.getAndroidId();
          } else if (Platform.OS === 'ios') {
            dId = await Application.getIosIdForVendorAsync();
          } else if (Platform.OS === 'macos') {
            dId = `mac_${Date.now()}`;
          }
          if (!dId) {
            const randomId = Math.random().toString(36).substring(2, 15);
            dId = `dev_${Date.now()}_${randomId}`;
          }
          await AsyncStorage.setItem('auth_device_id', dId);
        }
        log(`Step2: deviceId=${dId?.slice(0, 12)}...`);
        if (!mounted) return;
        setDeviceId(dId);

        // Firestore doc id: name-based for new registrations, device id for legacy ones.
        const docKey = (await AsyncStorage.getItem(STORAGE_DOC_ID)) || dId;
        if (!mounted) return;
        setDocId(docKey);

        // ── Step 3: Check device status via REST (stateless HTTPS) ──
        log('Step3: REST getDoc(device)...');
        const docResult = await getDocument('devices', docKey);
        if (!mounted) return;
        log(`Step3: exists=${docResult.exists}, status=${docResult.data?.status}, networkError=${docResult.networkError}`);

        // ── Network error guard ───────────────────────────────────────────────
        // If Firestore was unreachable (timeout, 5xx, no network), we CANNOT
        // know whether the doc exists. Bail out and trust the AsyncStorage cache
        // instead of risking overwriting an existing 'allowed' doc with 'blocked'.
        if (docResult.networkError) {
          log('Step3: network error — trusting cache, skipping Firestore write');
          const safeStatus = cachedStatus || 'blocked';
          setDeviceData((prev: any) => prev ?? { status: safeStatus });
          // isReady was already set to true after Step 1, nothing more to do.
          return;
        }

        // Gather current device info once — used for fingerprint matching, doc creation,
        // and metadata updates. Version fields are always kept up-to-date in Firestore
        // via mergeDocument so admin can see current versions without it affecting approval.
        const currentBrand = Device.brand || 'Unknown';
        const currentModel = Device.modelName || 'Unknown';
        const currentOS = Platform.OS;
        const currentOSVersion = Device.osVersion || 'Unknown';
        const currentAppVersion = Application.nativeApplicationVersion || '0.0.0';

        // ── Reinstall / ID-change fingerprint matching ──
        // Runs when no cached device ID was found (reinstall) and no Firestore doc matches
        // the new ID. Queries by hardware fingerprint WITHOUT a status filter so we relink
        // ANY existing device document — whether 'allowed', 'blocked', or pending — instead
        // of creating a brand-new 'blocked' doc. This prevents re-approval after reinstall
        // even if the device was still awaiting approval when it was reinstalled.
        if (!docResult.exists && isReinstall) {
          log('Step3: reinstall, fingerprint lookup...');

          const matches = await queryDocuments('devices', [
            { field: 'brand', op: 'EQUAL', value: currentBrand },
            { field: 'model', op: 'EQUAL', value: currentModel },
            { field: 'os', op: 'EQUAL', value: currentOS },
          ]);
          if (!mounted) return;

          if (matches.length > 0) {
            const match = matches[0];
            log(`Step3: relinked to ${match.id.slice(0, 12)}`);
            const relinkedDevice = (match.data?.id as string) || match.id;  // device id
            dId = relinkedDevice;
            await AsyncStorage.setItem('auth_device_id', relinkedDevice);
            await AsyncStorage.setItem(STORAGE_DOC_ID, match.id);          // Firestore doc id
            const relinkedStatus = normalizeStatus(match.data?.status, 'blocked');
            await AsyncStorage.setItem('auth_device_status', relinkedStatus);
            setDeviceId(relinkedDevice);
            setDocId(match.id);
            setDeviceData({ ...match.data, status: relinkedStatus });

            // Update last-seen metadata without touching status or name
            await mergeDocument('devices', match.id, {
              lastActive: new Date().toISOString(),
              osVersion: currentOSVersion,
              appVersion: currentAppVersion,
            });
            return;
          }
        }

        if (!mounted) return;

        // ── Update the device doc, or - for a brand-new device - wait for the user to enter
        // a name. The request document is created on name submit (handleSubmitName) with the
        // name in its document id, so no nameless/ID-only documents are written. ──
        if (!docResult.exists) {
          log('Step3: new device — waiting for name before registering');
          setDeviceData({ status: 'blocked', name: '' });
          await AsyncStorage.setItem('auth_device_status', 'blocked');
        } else {
          // Update last-seen metadata via mergeDocument — never overwrite status or name.
          // This means app version updates and OS upgrades never affect the approval state.
          log('Step3: updating lastActive + versions...');
          await mergeDocument('devices', docKey, {
            lastActive: new Date().toISOString(),
            osVersion: currentOSVersion,
            appVersion: currentAppVersion,
          });
          if (!mounted) return;
          const status = normalizeStatus(docResult.data?.status, 'allowed');
          setDeviceData({ ...docResult.data, status });
          await AsyncStorage.setItem('auth_device_status', status);
          await AsyncStorage.setItem('show_downloads_folder', String(!!docResult.data?.showDownloadsFolder));
          log(`Step3: status=${status} ✔`);
        }
      } catch (error) {
        log(`ERROR: ${error}`);
        console.error('[DeviceGuard] Verification failed:', error);
        if (mounted) {
          setIsReady(true);
          setDeviceData((prev: any) => prev ?? { status: 'allowed' });
        }
      }
    };

    initDevice();

    return () => { mounted = false; };
  }, []);

  // ─── Local backup sync ──────────────────────────────────────────────────────
  const favoriteMovies = useAppStore(state => state.favoriteMovies);
  const watchHistory = useHistoryStore(state => state.history);

  useEffect(() => {
    if (deviceId) {
      restoreLocalBackup(deviceId);
    }
  }, [deviceId]);

  useEffect(() => {
    if (!deviceId) return;
    const timeoutId = setTimeout(() => saveLocalBackup(deviceId), 1000);
    return () => clearTimeout(timeoutId);
  }, [favoriteMovies, watchHistory, deviceId]);

  // ─── Name submission (also REST) ────────────────────────────────────────────
  const handleSubmitName = async () => {
    const trimmed = inputName.trim();
    if (!trimmed || !deviceId) return;
    setIsSubmitting(true);
    try {
      const current = docId ?? deviceId;
      const existing = await getDocument('devices', current);
      if (existing.networkError) throw new Error('Could not reach the server');

      // Only a brand-new entry is auto-approved. An older entry keeps whatever status the admin
      // gave it (the app cannot change its own status), so a still-pending one stays pending.
      let created = false;
      if (existing.exists) {
        // Registered before name-based ids (doc id == device id): keep that document.
        await mergeDocument('devices', current, { name: trimmed });
      } else {
        // Document id = the entered name. Only if a DIFFERENT device already has that exact
        // name do we add a number, so one device can never overwrite another's request.
        const baseId = cleanDeviceName(trimmed);
        let newDocId = baseId;
        for (let n = 2; ; n++) {
          const clash = await getDocument('devices', newDocId);
          if (clash.networkError) throw new Error('Could not reach the server');
          if (!clash.exists) {
          const now = new Date().toISOString();
            const ok = await setDocument('devices', newDocId, {
            id: deviceId,
            status: true,    // auto-approved on name entry; admin can still block later via poll
            name: trimmed,
            os: Platform.OS,
            osVersion: Device.osVersion || 'Unknown',
            brand: Device.brand || 'Unknown',
            model: Device.modelName || 'Unknown',
            appVersion: Application.nativeApplicationVersion || '0.0.0',
            firstSeen: now,
            lastActive: now,
            });
            if (!ok) throw new Error('Could not send the request');
            created = true;
            break;
          }
          if (clash.data?.id === deviceId) {
            // Already registered by this device: keep its status, just refresh the name.
            await mergeDocument('devices', newDocId, { name: trimmed });
            break;
          }
          if (n > 50) throw new Error('Too many devices with this name');
          newDocId = `${baseId} ${n}`;
        }
        await AsyncStorage.setItem(STORAGE_DOC_ID, newDocId);
        setDocId(newDocId);
      }
if (created) {
        await AsyncStorage.setItem('auth_device_status', 'allowed');
        setDeviceData((prev: any) => ({ ...prev, name: trimmed, status: 'allowed' }));
      } else {
        setDeviceData((prev: any) => ({ ...prev, name: trimmed }));
      }
    } catch (error) {
      console.error("Failed to update name:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  // ─── Background Polling (Every 30 seconds) ──────────────────────────────────
  useEffect(() => {
    if (!deviceId || !isReady) return;

    let intervalId: ReturnType<typeof setInterval> | null = null;
    let isPollingAllowed = AppState.currentState === 'active';

    const performPoll = async () => {
      try {
        // 1. Poll device status
        const docResult = await getDocument('devices', docId ?? deviceId);
        if (docResult.networkError) {
          // Network unreachable — skip silently, keep current in-memory status.
          return;
        }
        if (docResult.exists && docResult.data) {
          const newStatus = normalizeStatus(docResult.data.status, 'allowed');
          setDeviceData((prev: any) => {
            if (prev?.status !== newStatus) {
              AsyncStorage.setItem('auth_device_status', newStatus).catch(() => { });
              AsyncStorage.setItem('show_downloads_folder', String(!!docResult.data?.showDownloadsFolder)).catch(() => { });
              return { ...prev, ...docResult.data, status: newStatus };
            }
            return prev;
          });
        }

        // 2. Poll providers silently
        await useProviderStore.getState().syncProviders();
      } catch (error) {
        // silently retry next cycle
      }
    };

    const startPolling = () => {
      if (!intervalId) {
        intervalId = setInterval(performPoll, 30000);
      }
    };

    const stopPolling = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    if (isPollingAllowed) startPolling();

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        isPollingAllowed = true;
        startPolling();
      } else {
        isPollingAllowed = false;
        stopPolling();
      }
    });

    return () => {
      stopPolling();
      subscription.remove();
    };
  }, [deviceId, docId, isReady]);

  // ─── Render ─────────────────────────────────────────────────────────────────

  // Haven't even checked cache yet → show spinner
  if (!isReady && !deviceData) {
    return (
      <View style={[styles.container, { backgroundColor: isDarkMode ? '#000' : '#F2F2F7' }]}>
        <ActivityIndicator size="large" color="#FF3B30" />
        <Text style={[styles.loadingText, { color: isDarkMode ? '#FFF' : '#000' }]}>Verifying device...</Text>
      </View>
    );
  }

  // Ready but no data yet (first-time device, no cache)
  if (!deviceData) {
    return (
      <View style={[styles.container, { backgroundColor: isDarkMode ? '#000' : '#F2F2F7' }]}>
        <ActivityIndicator size="large" color="#FF3B30" />
        <Text style={[styles.loadingText, { color: isDarkMode ? '#FFF' : '#000' }]}>Verifying device...</Text>
      </View>
    );
  }

  if (deviceData.status === 'blocked') {
    if (!deviceData.name) {
      return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.container, { backgroundColor: isDarkMode ? '#000' : '#F2F2F7' }]}>
          <MaterialIcons name="person-add" size={80} color="#FF3B30" />
          <Text style={[styles.title, { color: isDarkMode ? "#FFF" : "#000" }]}>Welcome to FantasyFlix</Text>
          <Text style={[styles.subtitle, { color: isDarkMode ? '#EBEBF5' : '#3C3C43', marginBottom: 32 }]}>
            Enter your name to get started.
          </Text>
          <View style={styles.inputContainer}>
            <TextInput
              style={[styles.input, {
                backgroundColor: isDarkMode ? '#1C1C1E' : '#FFF',
                color: isDarkMode ? '#FFF' : '#000',
                borderColor: isDarkMode ? '#2C2C2E' : '#E5E5EA'
              }]}
              placeholder="Enter your name..."
              placeholderTextColor={isDarkMode ? '#8E8E93' : '#C7C7CC'}
              value={inputName}
              onChangeText={setInputName}
              maxLength={50}
              autoFocus
            />
            <TouchableOpacity
              style={[styles.button, (!inputName.trim() || isSubmitting) && styles.buttonDisabled]}
              onPress={handleSubmitName}
              disabled={!inputName.trim() || isSubmitting}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#FFF" size="small" />
              ) : (
                <Text style={styles.buttonText}>Continue</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      );
    }

    return (
      <View style={[styles.container, { backgroundColor: isDarkMode ? '#000' : '#F2F2F7' }]}>
        <MaterialIcons name="hourglass-empty" size={100} color="#FF9500" />
        <Text style={[styles.title, { color: isDarkMode ? '#FFF' : '#000' }]}>Pending Approval</Text>
        <Text style={[styles.subtitle, { color: isDarkMode ? '#EBEBF5' : '#3C3C43' }]}>
          Hi {deviceData.name}! Your request has been sent to the admin.
        </Text>
      </View>
    );
  }

  return <>{children}</>;
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    fontFamily: 'Inter-Medium',
  },
  title: {
    marginTop: 24,
    fontSize: 28,
    fontFamily: 'Inter-Bold',
    marginBottom: 12,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    fontFamily: 'Inter-Regular',
    textAlign: 'center',
    opacity: 0.7,
    lineHeight: 24,
  },
  inputContainer: {
    width: '100%',
    maxWidth: 400,
  },
  input: {
    height: 56,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    fontSize: 16,
    fontFamily: 'Inter-Medium',
    marginBottom: 16,
  },
  button: {
    height: 56,
    backgroundColor: '#FF3B30',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: 'Inter-Bold',
  }
});
