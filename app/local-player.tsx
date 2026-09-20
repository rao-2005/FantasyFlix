import React, { useRef, useState, useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, Platform, Text } from 'react-native';
import { VLCPlayer } from 'react-native-vlc-media-player';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../constants/ThemeContext';
import { StatusBar } from 'expo-status-bar';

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
  const { filePath, title } = useLocalSearchParams();
  const router = useRouter();
  const theme = useTheme();

  const vlcRef = useRef<any>(null);
  const [orientationReady, setOrientationReady] = useState(false);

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
