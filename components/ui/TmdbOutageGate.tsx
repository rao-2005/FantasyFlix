import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../constants/ThemeContext';
import { useTmdbStatusStore } from '../../store/tmdbStatusStore';

/**
 * Full-screen blocking gate shown when TMDB is down.
 *
 * Covers the entire app (root layout, above all screens) and absorbs all
 * touches — the user can't browse, search, or open anything until the API
 * recovers. Recovery is checked ONLY via the "Try Again" button or an app
 * restart; there is no background polling.
 */
export function TmdbOutageGate() {
  const isDown = useTmdbStatusStore(s => s.status === 'down');
  const rechecking = useTmdbStatusStore(s => s.rechecking);
  const recheck = useTmdbStatusStore(s => s.recheck);
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  if (!isDown) return null;

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.gate, { paddingTop: insets.top + 40, backgroundColor: theme.colors.bg }]}
      pointerEvents="box-only"
    >
      <Ionicons name="server-outline" size={64} color={theme.colors.textMuted} />
      <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
        TMDB is currently down
      </Text>
      <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
        We can't load any movies or shows right now.{'\n'}
        Tap Try Again to re-check, or reopen the app later.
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
  hint: {
    fontSize: 12,
    marginTop: 14,
    textAlign: 'center',
  },
});
