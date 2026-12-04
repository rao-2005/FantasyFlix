import { Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getImageUrl } from '../api/tmdb';
import { useTheme } from '../constants/ThemeContext';
import { useAppStore } from '../store/appStore';
import { DownloadItem, formatBytes, formatDuration, useDownloadStore } from '../store/downloadStore';
import { EmptyState } from '../components/ui/EmptyState';
import BetaTag from '../components/ui/BetaTag';
import { AnimatedButton } from '../components/ui/AnimatedButton';
import { AnimatedCard } from '../components/ui/AnimatedCard';

export default function DownloadsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const downloads = useDownloadStore((s) => s.downloads);
  const removeDownload = useDownloadStore((s) => s.removeDownload);
  const clearDownloads = useDownloadStore((s) => s.clearDownloads);

  // Downloads started before sizeBytes existed (older builds) have no stored
  // size. Best-effort backfill: stat the local file once and remember it.
  const [backfilledSizes, setBackfilledSizes] = useState<Record<string, number>>({});
  useEffect(() => {
    let active = true;
    const missing = downloads.filter(d => d.status === 'completed' && d.localUri && !d.sizeBytes);
    if (missing.length === 0) return;
    const FileSystem = require('expo-file-system/legacy');
    (async () => {
      const next: Record<string, number> = {};
      for (const d of missing) {
        try {
          const info = await FileSystem.getInfoAsync(d.localUri);
          if (info.exists && 'size' in info) next[d.key] = (info as any).size;
        } catch { /* skip unreadable file */ }
      }
      if (active) setBackfilledSizes(next);
    })();
    return () => { active = false; };
  }, [downloads]);

  const fileSizeFor = (item: DownloadItem) =>
    item.sizeBytes || backfilledSizes[item.key];

  const handleOpen = useCallback((item: DownloadItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (item.status === 'completed' && item.localUri) {
      router.push({
        pathname: '/local-player',
        params: {
          filePath: item.localUri, title: item.title,
          tmdbId: String(item.tmdbId), mediaType: item.media_type, poster: item.poster_path,
          ...(item.media_type === 'tv' && { season: String(item.season ?? 1), episode: String(item.episode ?? 1) }),
        }
      } as any);
    } else if (item.status === 'downloading') {
      Alert.alert('Downloading', 'Please wait for the download to finish.');
    } else if (item.status === 'error') {
      Alert.alert('Download Failed', 'This download failed. You can remove it and try again.');
    } else {
      router.push({
        pathname: `/media/${item.tmdbId}` as any,
        params: {
          type: item.media_type,
          ...(item.media_type === 'tv' && {
            initialSeason: item.season,
            initialEpisode: item.episode,
          }),
        },
      });
    }
  }, [router]);

  const handleDelete = useCallback((key: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    Alert.alert('Remove Download', 'Remove this item and delete the file from your device?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        // Delete local file(s). HLS downloads live in a whole folder
        // (index.m3u8 + segments) — remove the folder; single files remove direct.
        const item = downloads.find(d => d.key === key);
        try {
          const FileSystem = require('expo-file-system/legacy');
          if (item?.folderUri) {
            const info = await FileSystem.getInfoAsync(item.folderUri);
            if (info.exists) await FileSystem.deleteAsync(item.folderUri, { idempotent: true });
          } else if (item?.localUri) {
            const info = await FileSystem.getInfoAsync(item.localUri);
            if (info.exists) await FileSystem.deleteAsync(item.localUri, { idempotent: true });
          }
        } catch (e) { /* ignore cleanup errors */ }
        removeDownload(key);
      }},
    ]);
  }, [removeDownload, downloads]);

  const handleClearAll = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    Alert.alert('Clear All Downloads', 'Remove all items from your downloads list?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear All', style: 'destructive', onPress: clearDownloads },
    ]);
  }, [clearDownloads]);

  const renderItem = useCallback(({ item, index }: { item: DownloadItem, index: number }) => {
    const sizeB = fileSizeFor(item);
    const durLabel = item.durationSeconds ? formatDuration(item.durationSeconds) : '';
    return (    <AnimatedButton
      style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
      onPress={() => handleOpen(item)}
      onLongPress={() => handleDelete(item.key)}
      accessibilityLabel={`Open download ${item.title}`}
    >
      {/* 1px Inner-Light Rim */}
      <View style={[styles.rimLightBorder, { borderColor: theme.colors.rimLight }]} pointerEvents="none" />

      <View style={styles.posterWrap}>
        <Image
          source={{ uri: getImageUrl(item.poster_path, 'w500') || '' }}
          style={styles.poster}
          resizeMode="cover"
        />
        <View style={styles.playOverlay}>
          <Ionicons name="cloud-download" size={22} color="#FFF" />
        </View>
      </View>
      
      <View style={styles.info}>
        <Text style={[styles.cardTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]} numberOfLines={2}>
          {item.title}
        </Text>
        {item.media_type === 'tv' && (
          <Text style={[styles.episode, { color: theme.colors.accent, fontFamily: theme.typography.fontFamily.bodyBold }]}>
            Season {item.season} · Episode {item.episode}
          </Text>
        )}
        <Text style={[styles.meta, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
          {item.media_type === 'movie' ? '🎬 Movie' : '📺 TV Series'} · {new Date(item.addedAt).toLocaleDateString()}
        </Text>
        
        {item.status === 'downloading' && (
          <View style={{ marginTop: 6 }}>
            <View style={{ height: 4, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 2, overflow: 'hidden' }}>
              <View style={{ width: `${(item.progress || 0) * 100}%`, height: '100%', backgroundColor: theme.colors.accent }} />
            </View>
            <Text style={{ fontSize: 11, color: theme.colors.accent, marginTop: 4, fontFamily: theme.typography.fontFamily.bodyMedium }}>
              Downloading... {Math.round((item.progress || 0) * 100)}%
            </Text>
          </View>
        )}
        {item.status === 'error' && (
          <Text style={{ fontSize: 11, color: theme.colors.error, marginTop: 4, fontFamily: theme.typography.fontFamily.bodyMedium }}>
            Download Failed
          </Text>
        )}
        {item.status === 'completed' && (sizeB > 0 || durLabel) && (
          <Text style={{ fontSize: 11, color: theme.colors.textMuted, marginTop: 4, fontFamily: theme.typography.fontFamily.bodyMedium }}>
            {durLabel}{durLabel && sizeB > 0 ? ' · ' : ''}{sizeB > 0 ? formatBytes(sizeB) : ''}
          </Text>
        )}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          onPress={() => handleOpen(item)}
          style={[styles.openBtn, { backgroundColor: item.status === 'downloading' ? theme.colors.textSecondary : theme.colors.accent }]}
        >
          <Text style={[styles.openBtnText, { color: item.status === 'downloading' ? '#FFF' : '#000', fontFamily: theme.typography.fontFamily.bodyBold }]}>
            {item.status === 'downloading' ? 'Wait' : (item.localUri ? 'Play' : 'Online')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => handleDelete(item.key)} style={styles.deleteBtn}>
          <Feather name="trash-2" size={18} color={theme.colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </AnimatedButton>
    );
  }, [theme, handleOpen, handleDelete, fileSizeFor]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.bg }]} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.backBtn}
        >
          <Ionicons
            name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
            size={24}
            color={theme.colors.textPrimary}
          />
        </TouchableOpacity>
        {/* The title kept flex:1 to centre itself between the back and Clear buttons; that job
            moves to this row so the pill rides beside it instead of being pushed off. */}
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Text style={[styles.headerTitle, { flex: 0, color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
            My Downloads
          </Text>
          <BetaTag color={theme.colors.accent} />
        </View>
        {downloads.length > 0 ? (
          <TouchableOpacity onPress={handleClearAll} style={styles.clearAllBtn}>
            <Text style={[styles.clearAllText, { color: theme.colors.accent, fontFamily: theme.typography.fontFamily.bodyBold }]}>Clear</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.clearAllBtn} />
        )}
      </View>

      {downloads.length === 0 ? (
        <EmptyState
          title="No Downloads Yet"
          description="Tap the Download button inside any movie or series video player controls to save it here for offline viewing."
        />
      ) : (
        <FlatList
          data={downloads}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          removeClippedSubviews
          maxToRenderPerBatch={8}
          windowSize={5}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  backBtn: { padding: 4, width: 50 },
  headerTitle: { fontSize: 22, flex: 1, textAlign: 'center' },
  clearAllBtn: { width: 50, alignItems: 'flex-end' },
  clearAllText: { fontSize: 14 },
  list: { paddingHorizontal: 16, paddingBottom: 100, paddingTop: 4 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  rimLightBorder: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 1,
    borderRadius: 17,
    zIndex: 4,
  },
  posterWrap: {
    width: 70,
    height: 100,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
    zIndex: 2,
  },
  poster: { width: '100%', height: '100%' },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.38)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  info: { flex: 1, gap: 4, zIndex: 2 },
  cardTitle: { fontSize: 15, lineHeight: 20 },
  episode: { fontSize: 12 },
  meta: { fontSize: 11 },
  actions: { alignItems: 'center', gap: 10, zIndex: 2 },
  openBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 7 },
  openBtnText: { fontSize: 13 },
  deleteBtn: { padding: 6 },
});
