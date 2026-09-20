/**
 * ContinuityBanner — "Continue watching here" floating banner
 *
 * Appears at the bottom of the screen when a linked device is actively
 * playing content. Tapping it transfers playback to this device.
 *
 * Design: glassmorphic card with thumbnail, title, device name,
 * and a prominent "Continue here" action. Slides in with spring animation.
 */

import React, { useCallback, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Platform,
} from 'react-native';
import { Image } from 'expo-image';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../constants/ThemeContext';
import { useContinuityStore, RemotePlayback } from '../../store/continuityStore';
import { getImageUrl } from '../../api/tmdb';

const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);

export function ContinuityBanner() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isDark = theme.id !== 'light';

  const remotePlaying = useContinuityStore(s => s.remotePlaying);
  const isDismissed = useContinuityStore(s => s.isDismissed);
  const isLinked = useContinuityStore(s => s.isLinked);
  const isBroadcasting = useContinuityStore(s => s.isBroadcasting);
  const takeOverPlayback = useContinuityStore(s => s.takeOverPlayback);
  const dismissRemote = useContinuityStore(s => s.dismissRemote);

  // IMPORTANT: don't subscribe to startPolling/stopPolling — Zustand returns
  // new function references each render, causing this effect to endlessly
  // restart (stop → start → stop → …). Call imperatively via getState().
  useEffect(() => {
    if (isLinked && !isBroadcasting) {
      useContinuityStore.getState().startPolling();
    }
    return () => useContinuityStore.getState().stopPolling();
  }, [isLinked, isBroadcasting]);

  const handleContinueHere = useCallback(() => {
    const playback = takeOverPlayback();
    if (!playback) return;

    // Navigate to the media details page with auto-play and progress
    router.push({
      pathname: '/media/[id]',
      params: {
        id: playback.tmdbId,
        type: playback.mediaType,
        initialSeason: playback.season || 1,
        initialEpisode: playback.episode || 1,
        autoPlay: 'true',
        resumeProgress: playback.progress > 0 ? String(Math.floor(playback.progress)) : undefined,
        // Resume on the SAME server the primary device was using (Bug B)
        resumeProvider: playback.provider || undefined,
        resumeProviderIndex: playback.providerIndex !== undefined ? String(playback.providerIndex) : undefined,
      },
    });
  }, [takeOverPlayback, router]);

  // Don't show if not linked, dismissed, broadcasting, or no remote playback
  if (!isLinked || isDismissed || isBroadcasting || !remotePlaying) return null;

  const thumbnailUrl = remotePlaying.thumbnail
    ? getImageUrl(remotePlaying.thumbnail, 'w185')
    : null;

  const subtitle = remotePlaying.mediaType === 'tv' && remotePlaying.season && remotePlaying.episode
    ? `S${remotePlaying.season}:E${remotePlaying.episode}`
    : '';

  const progressPercent = remotePlaying.duration > 0
    ? Math.round((remotePlaying.progress / remotePlaying.duration) * 100)
    : 0;

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <Animated.View
      entering={SlideInDown.duration(280)}
      exiting={SlideOutDown.duration(220)}
      style={[
        styles.container,
        { bottom: insets.bottom + 76 }, // just above the floating tab bar
      ]}
    >
      <View style={[
        styles.card,
        { borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' },
      ]}>
        {/* Blur background */}
        <BlurView
          intensity={isDark ? 80 : 60}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />

        {/* Dark overlay for contrast */}
        <View style={[
          StyleSheet.absoluteFill,
          { backgroundColor: isDark ? 'rgba(10,10,20,0.7)' : 'rgba(255,255,255,0.75)' },
        ]} />

        {/* Content */}
        <View style={styles.content}>
          {/* Thumbnail */}
          {thumbnailUrl && (
            <Image
              source={{ uri: thumbnailUrl }}
              style={styles.thumbnail}
              contentFit="cover"
              transition={200}
            />
          )}

          {/* Info */}
          <View style={styles.info}>
            <View style={styles.deviceRow}>
              <Ionicons
                name={Platform.OS === 'ios' ? 'laptop-outline' : 'phone-portrait-outline'}
                size={12}
                color={theme.colors.primary}
              />
              <Text
                style={[styles.deviceName, { color: theme.colors.primary, fontFamily: theme.typography.fontFamily.bodyMedium }]}
                numberOfLines={1}
              >
                Playing on {remotePlaying.deviceName}
              </Text>
            </View>
            <Text
              style={[styles.title, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}
              numberOfLines={1}
            >
              {remotePlaying.title} {subtitle ? `· ${subtitle}` : ''}
            </Text>
            {remotePlaying.progress > 0 && (
              <Text style={[styles.progress, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
                {formatTime(remotePlaying.progress)} · {progressPercent}%
              </Text>
            )}
          </View>

          {/* Actions */}
          <View style={styles.actions}>
            <TouchableOpacity
              onPress={handleContinueHere}
              style={[styles.continueBtn, { backgroundColor: theme.colors.primary }]}
              activeOpacity={0.8}
            >
              <Ionicons name="play" size={14} color="#FFF" />
              <Text style={styles.continueBtnText}>Here</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={dismissRemote}
              style={styles.dismissBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={18} color={theme.colors.textMuted} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Progress bar */}
        {remotePlaying.duration > 0 && (
          <View style={[styles.progressBar, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.min(progressPercent, 100)}%`,
                  backgroundColor: theme.colors.primary,
                },
              ]}
            />
          </View>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 999,
  },
  card: {
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 12,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 10,
  },
  thumbnail: {
    width: 46,
    height: 64,
    borderRadius: 8,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  deviceName: {
    fontSize: 11,
    letterSpacing: 0.3,
  },
  title: {
    fontSize: 14,
    lineHeight: 18,
  },
  progress: {
    fontSize: 11,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  continueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  continueBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  dismissBtn: {
    padding: 4,
  },
  progressBar: {
    height: 3,
    width: '100%',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
});
