import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { hasInternet } from '../../api/tmdb';
import { useTheme } from '../../constants/ThemeContext';
import { useDownloadStore } from '../../store/downloadStore';
import { useTmdbStatusStore } from '../../store/tmdbStatusStore';

/**
 * Full-screen blocking gate shown when TMDB is down, or the phone has no connection.
 *
 * Covers the entire app (root layout, above all screens) and absorbs all
 * touches — the user can't browse, search, or open anything until the API
 * recovers. A TMDB outage is re-checked ONLY via the "Try Again" button or an
 * app restart. When the phone is offline, the gate looks for a connection every
 * few seconds and clears itself once there is one.
 *
 * Downloads need no network, so their screens are never covered and the gate links to them.
 */
export function TmdbOutageGate() {
  const status = useTmdbStatusStore(s => s.status);
  const isOffline = status === 'offline';
  const isDown = status === 'down' || isOffline;
  const rechecking = useTmdbStatusStore(s => s.rechecking);
  const recheck = useTmdbStatusStore(s => s.recheck);
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const router = useRouter();
  const pathname = usePathname();
  const hasDownloads = useDownloadStore(s => s.downloads.some(d => d.status === 'completed' && !!d.localUri));

  useEffect(() => {
    if (!isOffline) return;
    let busy = false;
    const look = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      if (await hasInternet()) await recheck();
      busy = false;
    };
    const timer = setInterval(look, 5000);
    const sub = AppState.addEventListener('change', look);
    return () => { clearInterval(timer); sub.remove(); };
  }, [isOffline, recheck]);

  if (!isDown || pathname === '/downloads' || pathname === '/local-player') return null;

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.gate, { paddingTop: insets.top + 40, backgroundColor: theme.colors.bg }]}
    >
      <Ionicons name={isOffline ? 'cloud-offline-outline' : 'server-outline'} size={64} color={theme.colors.textMuted} />
      <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
        {isOffline ? 'No internet connection' : 'TMDB is currently down'}
      </Text>
      <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
        {isOffline
          ? `You are offline. Check your Wi-Fi or mobile data.${hasDownloads ? '\nYour downloads still play.' : ''}`
          : "We can't load any movies or shows right now.\nTap Try Again to re-check, or reopen the app later."}
      </Text>
      <TouchableOpacity
        onPress={() => recheck()}
        disabled={rechecking}
        style={[styles.retryBtn, { backgroundColor: theme.colors.accent }]}
      >
        {rechecking ? (
          <>
            <ActivityIndicator size="small" color="#000" />
            <Text style={[styles.retryText, { marginLeft: 10 }]}>Checking…</Text>
          </>
        ) : (
          <Text style={styles.retryText}>Try Again</Text>
        )}
      </TouchableOpacity>
      {hasDownloads && (
        <TouchableOpacity onPress={() => router.push('/downloads' as any)} style={styles.downloadsBtn}>
          <Text style={[styles.downloadsText, { color: theme.colors.textPrimary }]}>Watch your downloads</Text>
        </TouchableOpacity>
      )}
      {rechecking && (
        <Text style={[styles.hint, { color: theme.colors.textMuted }]}>
          Testing the connection… this can take a few seconds
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  gate: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000000,
    elevation: 1000000,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    marginTop: 20,
    textAlign: 'center',
  },
  body: {
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  retryBtn: {
    marginTop: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 13,
    borderRadius: 26,
    minWidth: 190,
    minHeight: 50,
  },
  retryText: {
    color: '#000',
    fontSize: 16,
    fontWeight: '700',
  },
  downloadsBtn: { marginTop: 12, minHeight: 48, paddingHorizontal: 24, justifyContent: 'center' },
  downloadsText: { fontSize: 16, fontWeight: '700' },
  hint: {
    fontSize: 12,
    marginTop: 14,
    textAlign: 'center',
  },
});
