import React, { useRef, useState, useCallback, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Platform, Text } from 'react-native';
import { VLCPlayer } from 'react-native-vlc-media-player';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../constants/ThemeContext';
import { StatusBar } from 'expo-status-bar';
import { useHistoryStore } from '../store/historyStore';

const isIOS = Platform.OS === 'ios';

/**
 * Local offline playback — every container goes through VLC:
 *   - .m3u8  — generated offline-HLS playlists (Layout B: folder of raw
 *     segments + index.m3u8 with EXTINF + absolute file:// segment URIs).
 *     VLC's HLS demux reads the EXTINF durations, so duration + seeking are
 *     correct, unlike AVPlayer/ExoPlayer on a concatenated single file.
 *   - .mp4 / .mkv / .ts — VLC decodes all of these reliably on both OS.
 */
export default function LocalPlayerScreen() {
  const { filePath, title, tmdbId, mediaType, season, episode, poster } = useLocalSearchParams<{
    filePath?: string; title?: string; tmdbId?: string; mediaType?: string;
    season?: string; episode?: string; poster?: string;
  }>();
  const router = useRouter();
  const theme = useTheme();

  const vlcRef = useRef<any>(null);
  const [orientationReady, setOrientationReady] = useState(false);

  // ── Unified watch history: offline plays read/write the same entry as online ──
  const addToHistory = useHistoryStore(s => s.addToHistory);
  const getHistoryItem = useHistoryStore(s => s.getHistoryItem);
  const type: 'movie' | 'tv' = mediaType === 'tv' ? 'tv' : 'movie';
  const sNum = season ? parseInt(season, 10) : undefined;
  const eNum = episode ? parseInt(episode, 10) : undefined;
  const trackable = !!tmdbId;
  const lastSavedRef = useRef(0);
  const progressRef = useRef({ t: 0, d: 0 });
  const seekedRef = useRef(false);
  const [seekFraction, setSeekFraction] = useState<number | undefined>(undefined);

  const saveHistory = useCallback(() => {
    if (!trackable) return;
    const { t, d } = progressRef.current;
    if (t < 1) return;
    addToHistory({
      id: String(tmdbId), type,
      title: String(title || ''),
      thumbnail: String(poster || ''),
      progress: Math.floor(t), duration: Math.floor(d),
      seasonNumber: type === 'tv' ? sNum : undefined,
      episodeNumber: type === 'tv' ? eNum : undefined,
    });
  }, [trackable, tmdbId, type, title, poster, sNum, eNum, addToHistory]);

  const handleProgress = useCallback((e: any) => {
    const cur = (e?.currentTime ?? 0) / 1000;
    const dur = (e?.duration ?? 0) / 1000;
    if (dur > 0) progressRef.current.d = dur;
    // Resume from saved position once duration is known
    if (!seekedRef.current && dur > 0) {
      seekedRef.current = true;
      const h = trackable ? getHistoryItem(String(tmdbId), String(title || '')) : undefined;
      const rec = type === 'tv'
        ? (h?.episodes?.[`s${sNum}e${eNum}`] ?? (h?.seasonNumber === sNum && h?.episodeNumber === eNum ? h : undefined))
        : h;
      if (rec && rec.progress > 5 && rec.progress < dur * 0.95) setSeekFraction(rec.progress / dur);
      return;
    }
    if (!seekedRef.current) return;
    progressRef.current.t = cur;
    if (Date.now() - lastSavedRef.current > 5000) {
      lastSavedRef.current = Date.now();
      saveHistory();
    }
  }, [trackable, tmdbId, title, type, sNum, eNum, getHistoryItem, saveHistory]);

  // Final save on leave
  useEffect(() => () => { saveHistory(); }, [saveHistory]);

  // Lock orientation to landscape on mount, restore on unmount
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE)
        .then(() => { if (!cancelled) setOrientationReady(true); });

      return () => {
        cancelled = true;
        setOrientationReady(false);
        setTimeout(() => {
          ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        }, isIOS ? 350 : 0);
      };
    }, [])
  );

  const rawUri = typeof filePath === 'string'
    ? (filePath.startsWith('file://') ? filePath : `file://${filePath}`)
    : '';
  // Percent-encode once. VLC resolves file:// URIs with spaces/hash safety.
  const sourceUri = encodeURI(rawUri).replace(/%2520/g, '%20');

  return (
    <View style={[styles.container, { backgroundColor: '#000' }]}>
      <StatusBar style="light" hidden={orientationReady} />

      {/* Absolute Back Button */}
      {orientationReady && (
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          hitSlop={{top:20, bottom:20, left:20, right:20}}
        >
          <View style={styles.backBtnInner}>
            <Ionicons name="close" size={28} color="#FFF" />
          </View>
        </TouchableOpacity>
      )}

      {!orientationReady ? (
        <View style={styles.loadingContainer}>
          <Text style={{ color: '#FFF', fontFamily: theme.typography.fontFamily.body }}>Preparing player...</Text>
        </View>
      ) : sourceUri ? (
        <VLCPlayer
          ref={vlcRef}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          source={{ uri: sourceUri }}
          seek={seekFraction}
          onProgress={handleProgress}
          // @ts-ignore
          options={['--avcodec-hw=any', '--avcodec-fast']}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButton: {
    position: 'absolute',
    top: 20,
    left: 20,
    zIndex: 100,
  },
  backBtnInner: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  }
});
