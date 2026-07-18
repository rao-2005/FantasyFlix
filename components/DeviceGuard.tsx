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
export default function DeviceGuard({ children }: { children: React.ReactNode }) {
  const [deviceData, setDeviceData] = useState<any>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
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

        // ── 5G Diagnostic Tests ──
        log('--- DIAGNOSTIC TESTS START ---');
        const runTest = async (name: string, url: string) => {
          const t0 = Date.now();
          try {
            log(`TEST: ${name} ...`);
            const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
            const ms = Date.now() - t0;
            const text = await res.text();
            log(`TEST: ${name} OK ${res.status} ${ms}ms size=${text.length}`);
          } catch (e: any) {
            log(`TEST: ${name} FAIL ${Date.now() - t0}ms: ${e.message}`);
          }
        };

        const KEY = '3bd196029e8addf396cb35cbe1692c7c';
        await runTest('bare_discover', `https://api.themoviedb.org/3/discover/movie?api_key=${KEY}`);
        await runTest('discover_p1', `https://api.themoviedb.org/3/discover/movie?api_key=${KEY}&page=1`);
        await runTest('discover_full', `https://api.themoviedb.org/3/discover/movie?api_key=${KEY}&page=1&sort_by=popularity.desc&include_adult=false&include_video=false`);
        await runTest('bare_trending', `https://api.themoviedb.org/3/trending/all/day?api_key=${KEY}`);
        log('--- DIAGNOSTIC TESTS END ---');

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

        // ── Step 3: Check device status via REST (stateless HTTPS) ──
        log('Step3: REST getDoc(device)...');
        const docResult = await getDocument('devices', dId);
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
            dId = match.id;
            await AsyncStorage.setItem('auth_device_id', match.id);
            const relinkedStatus = match.data?.status || 'blocked';
            await AsyncStorage.setItem('auth_device_status', relinkedStatus);
            setDeviceId(match.id);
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

        // ── Create or update device ──
        if (!docResult.exists) {
          log('Step3: creating new device doc...');
          await setDocument('devices', dId, {
            id: dId,
            status: 'blocked',
            name: '',
            os: currentOS,
            osVersion: currentOSVersion,
            brand: currentBrand,
            model: currentModel,
            appVersion: currentAppVersion,
            firstSeen: new Date().toISOString(),
            lastActive: new Date().toISOString(),
          });
          if (!mounted) return;
          log('Step3: device created (blocked)');
          setDeviceData({ status: 'blocked', name: '' });
          await AsyncStorage.setItem('auth_device_status', 'blocked');
        } else {
          // Update last-seen metadata via mergeDocument — never overwrite status or name.
          // This means app version updates and OS upgrades never affect the approval state.
          log('Step3: updating lastActive + versions...');
          await mergeDocument('devices', dId, {
            lastActive: new Date().toISOString(),
            osVersion: currentOSVersion,
            appVersion: currentAppVersion,
          });
          if (!mounted) return;
          const status = docResult.data?.status || 'allowed';
          setDeviceData(docResult.data);
          await AsyncStorage.setItem('auth_device_status', status);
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
    if (!inputName.trim() || !deviceId) return;
    setIsSubmitting(true);
    try {
      await mergeDocument('devices', deviceId, { name: inputName.trim() });
      setDeviceData((prev: any) => ({ ...prev, name: inputName.trim() }));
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
        const docResult = await getDocument('devices', deviceId);
        if (docResult.networkError) {
          // Network unreachable — skip silently, keep current in-memory status.
          return;
        }
        if (docResult.exists && docResult.data) {
          const newStatus = docResult.data.status || 'allowed';
          setDeviceData((prev: any) => {
            if (prev?.status !== newStatus) {
              AsyncStorage.setItem('auth_device_status', newStatus).catch(() => { });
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
  }, [deviceId, isReady]);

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
          <Text style={[styles.title, { color: isDarkMode ? '#FFF' : '#000' }]}>Who are you?</Text>
          <Text style={[styles.subtitle, { color: isDarkMode ? '#EBEBF5' : '#3C3C43', marginBottom: 32 }]}>
            This app requires admin approval. Please enter your name to request access.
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
                <Text style={styles.buttonText}>Request Access</Text>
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
