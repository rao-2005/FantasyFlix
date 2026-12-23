/**
 * AppAccessGate — two remote controls, checked once at launch and then on a slow timer.
 *
 *  1. Kill switch (config/killSwitch.enabled === true): the app refuses to run and shows a locked
 *     screen. Phones/tablets are sandboxed, so unlike desktop nothing is deleted — the block is
 *     the enforcement. The last value seen is cached, so going offline cannot lift it.
 *  2. Minimum version (config/appConfig.minAndroidVersion / minIosVersion): a build older than the
 *     floor is sent to the update flow and cannot continue until it is updated.
 *
 * Both fail OPEN: any error reaching Firestore, or a missing/!==true flag, launches the app
 * normally. Blocking requires the owner's explicit, reachable flag.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getDocument } from '../utils/firestoreRest';
import { isNewerVersion } from '../utils/githubUpdates';
import { useUpdateStore } from '../store/updateStore';

const KILL_KEY = 'app_kill_switch';
const MINVER_KEY = 'app_min_version';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

const cached = async (k: string) => { try { return (await AsyncStorage.getItem(k)) ?? ''; } catch { return ''; } };

export default function AppAccessGate({ children }: { children: React.ReactNode }) {
  const [killed, setKilled] = useState<boolean | null>(null);
  const [minVersion, setMinVersion] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      // Seed from cache so an offline launch keeps whatever was last enforced.
      const [k, m] = await Promise.all([cached(KILL_KEY), cached(MINVER_KEY)]);
      if (!mounted) return;
      setKilled(k === 'true');
      setMinVersion(m || '');
    })();

    const check = async () => {
      const kill = await getDocument('config', 'killSwitch');
      if (!kill.networkError) {
        const on = kill.data?.enabled === true;
        try { await AsyncStorage.setItem(KILL_KEY, String(on)); } catch {}
        if (mounted) setKilled(on);
      }
      const cfg = await getDocument('config', 'appConfig');
      if (!cfg.networkError && cfg.exists) {
        const floor = String((Platform.OS === 'ios' ? cfg.data?.minIosVersion : cfg.data?.minAndroidVersion) ?? '');
        try { await AsyncStorage.setItem(MINVER_KEY, floor); } catch {}
        if (mounted) setMinVersion(floor);
      }
    };
    void check();
    const t = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => { mounted = false; clearInterval(t); };
  }, []);

  if (killed === null || minVersion === null) return <Blank />;
  if (killed) return <Locked />;

  const current = Application.nativeApplicationVersion || '0.0.0';
  if (minVersion && isNewerVersion(minVersion, current)) return <UpdateRequired minimum={minVersion} current={current} />;

  return <>{children}</>;
}

function Blank() {
  return <View style={styles.screen}><ActivityIndicator size="large" color="#FF3B30" /></View>;
}

function Locked() {
  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Unavailable</Text>
      <Text style={styles.body}>FantasyFlix is not available on this device.</Text>
    </View>
  );
}

function UpdateRequired({ minimum, current }: { minimum: string; current: string }) {
  const checking = useUpdateStore((s) => s.isChecking);
  const check = useUpdateStore((s) => s.checkAndDownloadUpdates);
  useEffect(() => { void check(true); }, [check]);
  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Update required</Text>
      <Text style={styles.body}>
        This version ({current}) is no longer supported. Install version {minimum} or newer to continue.
      </Text>
      <TouchableOpacity style={styles.btn} onPress={() => void check(true)} disabled={checking}>
        {checking ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={styles.btnText}>Check for update</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32, backgroundColor: '#07060C' },
  title: { fontSize: 26, fontWeight: '700', color: '#F3F1FA', marginBottom: 12, textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, color: '#8D88A3', textAlign: 'center', maxWidth: 340 },
  btn: { marginTop: 24, backgroundColor: '#FF3B30', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 14, minWidth: 180, alignItems: 'center' },
  btnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
