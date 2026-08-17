import React, { useRef, useState, useCallback, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Platform, Text } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { VLCPlayer } from 'react-native-vlc-media-player';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../constants/ThemeContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

const isIOS = Platform.OS === 'ios';

export default function LocalPlayerScreen() {
  const { filePath, title } = useLocalSearchParams();
  const router = useRouter();
  const theme = useTheme();
  
  const videoViewRef = useRef<any>(null);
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

  // Use VLC on iOS for MKV and local HLS (.m3u8) playlists
  const isM3U8 = /\.m3u8$/i.test(rawUri);
  const useVLC = isIOS && (/\.mkv$/i.test(rawUri) || isM3U8);
  const [vlcM3u8Uri, setVlcM3u8Uri] = useState<string | null>(null);

  // For .m3u8 on iOS: rewrite relative segment paths to absolute file:// URIs for VLC
  useEffect(() => {
    if (!useVLC || !isM3U8 || typeof filePath !== 'string') return;
    const baseDir = filePath.substring(0, filePath.lastIndexOf('/') + 1);
    
    FileSystem.readAsStringAsync(filePath).then(content => {
      const rewritten = content.split('\n').map(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return line;
        if (trimmed.startsWith('file://') || trimmed.startsWith('/')) return line;
        return baseDir + trimmed; // Make relative paths absolute
      }).join('\n');
      
      const tmpPath = filePath.replace(/\.m3u8$/i, '_vlc_abs.m3u8');
      return FileSystem.writeAsStringAsync(tmpPath, rewritten).then(() => tmpPath);
    }).then(tmpPath => {
      setVlcM3u8Uri(tmpPath);
    }).catch(() => setVlcM3u8Uri(filePath));
  }, [filePath, useVLC, isM3U8]);

  const encodedUri = encodeURI(rawUri).replace(/%2520/g, '%20');
  const vlcSourceUri = (useVLC && isM3U8) ? (vlcM3u8Uri ? encodeURI(vlcM3u8Uri).replace(/%2520/g, '%20') : '') : encodedUri;
  const videoSource = useVLC ? null : (isM3U8 ? rawUri : encodedUri);

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = false;
    p.play();
  });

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
      ) : useVLC ? (
        vlcSourceUri ? (
          <VLCPlayer
            ref={vlcRef}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            source={{ uri: vlcSourceUri }}
            // @ts-ignore
            options={['--avcodec-hw=any', '--avcodec-fast']}
          />
        ) : null
      ) : (
        <VideoView
          ref={videoViewRef}
          player={player}
          style={StyleSheet.absoluteFill}
          nativeControls={true}
          contentFit="contain"
        />
      )}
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
