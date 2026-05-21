import { Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';


import { getImageUrl } from '../api/tmdb';
import { useAppStore } from '../store/appStore';
import { DownloadItem, useDownloadStore } from '../store/downloadStore';


export default function DownloadsScreen() {
  const router = useRouter();
  const isDark = useAppStore((s) => s.isDarkMode);
  const downloads = useDownloadStore((s) => s.downloads);
  const removeDownload = useDownloadStore((s) => s.removeDownload);
  const clearDownloads = useDownloadStore((s) => s.clearDownloads);



  const colors = {
    bg: isDark ? '#000' : '#F2F2F7',
    surface: isDark ? '#1C1C1E' : '#FFF',
    text: isDark ? '#FFF' : '#000',
    subtext: isDark ? '#8E8E93' : '#6C6C70',
    border: isDark ? '#2C2C2E' : '#E5E5EA',
    primary: '#8B5CF6',
  };

  const handleOpen = useCallback((item: DownloadItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (item.status === 'completed' && item.localUri) {
      router.push({
        pathname: '/offlinePlayer',
        params: { uri: item.localUri, title: item.title }
      } as any);
    } else if (item.status === 'downloading') {
      Alert.alert('Downloading', 'Please wait for the download to finish.');
    } else {
      // Fallback to online player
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
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert('Remove Download', 'Remove this item from your downloads list?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removeDownload(key) },
    ]);
  }, [removeDownload]);

  const handleClearAll = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert('Clear All Downloads', 'Remove all items from your downloads list?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear All', style: 'destructive', onPress: clearDownloads },
    ]);
  }, [clearDownloads]);

  const renderItem = useCallback(({ item }: { item: DownloadItem }) => (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
      onPress={() => handleOpen(item)}
      onLongPress={() => handleDelete(item.key)}
      delayLongPress={400}
      activeOpacity={0.75}
    >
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
        <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={2}>{item.title}</Text>
        {item.media_type === 'tv' && (
          <Text style={[styles.episode, { color: colors.primary }]}>
            Season {item.season} · Episode {item.episode}
          </Text>
        )}
        <Text style={[styles.meta, { color: colors.subtext }]}>
          {item.media_type === 'movie' ? '🎬 Movie' : '📺 TV Series'} · {new Date(item.addedAt).toLocaleDateString()}
        </Text>
        
        {item.status === 'downloading' && (
          <View style={{ marginTop: 6 }}>
            <View style={{ height: 4, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 2, overflow: 'hidden' }}>
              <View style={{ width: `${(item.progress || 0) * 100}%`, height: '100%', backgroundColor: colors.primary }} />
            </View>
            <Text style={{ fontSize: 11, color: colors.primary, marginTop: 4 }}>
              Downloading... {Math.round((item.progress || 0) * 100)}%
            </Text>
          </View>
        )}
        {item.status === 'error' && (
          <Text style={{ fontSize: 11, color: '#FF3B30', marginTop: 4 }}>Download Failed</Text>
        )}
      </View>
      <View style={styles.actions}>
        <TouchableOpacity
          onPress={() => handleOpen(item)}
          style={[styles.openBtn, { backgroundColor: item.status === 'downloading' ? colors.subtext : colors.primary }]}
        >
          <Text style={styles.openBtnText}>{item.status === 'downloading' ? 'Wait' : (item.localUri ? 'Play' : 'Online')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => handleDelete(item.key)} style={styles.deleteBtn}>
          <Feather name="trash-2" size={18} color={colors.subtext} />
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  ), [colors, handleOpen, handleDelete]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]} edges={['top']}>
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
            color={colors.text}
          />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>My Downloads</Text>
        {downloads.length > 0 ? (
          <TouchableOpacity onPress={handleClearAll} style={styles.clearAllBtn}>
            <Text style={[styles.clearAllText, { color: colors.primary }]}>Clear</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.clearAllBtn} />
        )}
      </View>

      {downloads.length === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons name="cloud-download-outline" size={64} color={colors.subtext} style={{ opacity: 0.4 }} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>No Downloads Yet</Text>
          <Text style={[styles.emptyDesc, { color: colors.subtext }]}>
            Tap the Download button in the video player to save items here.
          </Text>
        </View>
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
  headerTitle: { fontSize: 20, fontFamily: 'Inter-Bold', flex: 1, textAlign: 'center' },
  clearAllBtn: { width: 50, alignItems: 'flex-end' },
  clearAllText: { fontSize: 14, fontFamily: 'Inter-Bold' },
  list: { paddingHorizontal: 16, paddingBottom: 100, paddingTop: 4 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
  },
  posterWrap: {
    width: 70,
    height: 100,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
  },
  poster: { width: '100%', height: '100%' },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.38)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  info: { flex: 1, gap: 4 },
  cardTitle: { fontSize: 15, fontFamily: 'Inter-Bold', lineHeight: 20 },
  episode: { fontSize: 12, fontFamily: 'Inter-Bold' },
  meta: { fontSize: 11, fontFamily: 'Inter-Regular' },
  actions: { alignItems: 'center', gap: 10 },
  openBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 7 },
  openBtnText: { fontSize: 13, fontFamily: 'Inter-Bold', color: '#FFF' },
  deleteBtn: { padding: 6 },
  emptyState: {
    flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14, paddingHorizontal: 40,
  },
  emptyTitle: { fontSize: 20, fontFamily: 'Inter-Bold' },
  emptyDesc: { fontSize: 14, fontFamily: 'Inter-Regular', textAlign: 'center', lineHeight: 22, opacity: 0.7 },
});
