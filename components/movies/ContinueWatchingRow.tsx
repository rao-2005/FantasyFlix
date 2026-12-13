/**
 * Continue Watching — the row that picks a title back up where it was left.
 *
 * The phone has kept watch history (and resume positions) all along, but nothing on the home
 * screen surfaced it: the only way back into a half-watched episode was to search for it again.
 * Desktop has had this row for a while; this is the phone's version of it, and it resumes the same
 * way: same episode, same server, same audio language, at the same second.
 *
 * Finished titles drop out at 95% watched, so the row does not fill up with things already seen.
 */
import React, { useCallback, useMemo } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';

import { getImageUrl } from '../../api/tmdb';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';
import { HistoryItem, useHistoryStore } from '../../store/historyStore';

const { width: SCREEN_W } = Dimensions.get('window');
const CARD_W = Math.min(260, SCREEN_W * 0.62);
const CARD_H = Math.round((CARD_W * 9) / 16);
const CARD_GAP = 12;

/** Watched this far through, the title counts as finished and leaves the row. */
const FINISHED_RATIO = 0.95;

/** Seconds left, or how far in, in words. */
function timeLeftLabel(item: HistoryItem): string {
  const fmt = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${Math.max(m, 1)}m`;
  };
  if (item.duration > 0 && item.progress > 0) {
    const remaining = Math.max(0, item.duration - item.progress);
    return remaining < 60 ? 'Less than 1m left' : `${fmt(remaining)} left`;
  }
  if (item.progress > 0) return `${fmt(item.progress)} watched`;
  return 'Started';
}

function ContinueWatchingCard({
  item,
  onResume,
  onRemove,
}: {
  item: HistoryItem;
  onResume: (item: HistoryItem) => void;
  onRemove: (item: HistoryItem) => void;
}) {
  const theme = useTheme();

  // Cinemeta and IMDb hand back whole URLs; TMDB hands back "/abc.jpg". getImageUrl takes both.
  const imageUri = useMemo(() => {
    const path = item.backdrop || item.thumbnail;
    return path ? getImageUrl(path, 'w780') : null;
  }, [item.backdrop, item.thumbnail]);

  const pct = item.duration > 0
    ? Math.min(Math.max((item.progress / item.duration) * 100, 2), 100)
    : item.progress > 0 ? 15 : 0;

  const heading = item.type === 'tv'
    ? `S${item.seasonNumber || 1}:E${item.episodeNumber || 1} · ${item.title}`
    : item.title;

  return (
    <Pressable
      onPress={() => onResume(item)}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: theme.colors.surfaceHighlight, opacity: pressed ? 0.85 : 1 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Resume ${heading}, ${timeLeftLabel(item)}`}
    >
      <View style={styles.thumbWrap}>
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.thumb} contentFit="cover" transition={150} />
        ) : (
          <View style={[styles.thumb, styles.thumbFallback, { backgroundColor: theme.colors.surface }]}>
            <Ionicons name="film-outline" size={28} color={theme.colors.textMuted} />
          </View>
        )}

        <View style={styles.playBadge}>
          <Ionicons name="play" size={18} color="#fff" />
        </View>

        <Pressable
          onPress={(e) => { e.stopPropagation(); onRemove(item); }}
          hitSlop={10}
          style={styles.removeBadge}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${item.title} from Continue Watching`}
        >
          <Ionicons name="close" size={14} color="#fff" />
        </Pressable>

        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: theme.colors.accent }]} />
        </View>
      </View>

      <View style={styles.meta}>
        <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
          {heading}
        </Text>
        <Text numberOfLines={1} style={[styles.cardSub, { color: theme.colors.textSecondary }]}>
          {timeLeftLabel(item)}
        </Text>
      </View>
    </Pressable>
  );
}

export function ContinueWatchingRow() {
  const theme = useTheme();
  const router = useRouter();
  const history = useHistoryStore((s) => s.history);
  const removeFromHistory = useHistoryStore((s) => s.removeFromHistory);

  const items = useMemo(
    () =>
      history
        .filter((item) => {
          if (item.duration > 0 && item.progress / item.duration >= FINISHED_RATIO) return false;
          return item.progress > 0;
        })
        .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt)
        .slice(0, 20),
    [history],
  );

  const resume = useCallback(
    (item: HistoryItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      // The id may be a TMDB number or an IMDb "tt…" id — the details screen takes either.
      router.push({
        pathname: '/media/[id]',
        params: {
          id: String(item.id),
          type: item.type,
          autoPlay: 'true',
          initialSeason: String(item.seasonNumber || 1),
          initialEpisode: String(item.episodeNumber || 1),
          resumeProgress: String(Math.floor(item.progress)),
          // Resume on the server that was playing, as desktop does, so the race is skipped.
          ...(item.selectedProvider ? { resumeProvider: item.selectedProvider } : {}),
          ...(item.selectedProviderIndex !== undefined
            ? { resumeProviderIndex: String(item.selectedProviderIndex) }
            : {}),
        },
      } as any);
    },
    [router],
  );

  const remove = useCallback(
    (item: HistoryItem) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      removeFromHistory(item.id);
    },
    [removeFromHistory],
  );

  if (items.length === 0) return null;

  return (
    <View style={styles.container}>
      <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>Continue Watching</Text>
      <FlatList
        data={items}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        keyExtractor={(item) => `${item.id}-${item.seasonNumber ?? 0}-${item.episodeNumber ?? 0}`}
        renderItem={({ item }) => (
          <ContinueWatchingCard item={item} onResume={resume} onRemove={remove} />
        )}
        initialNumToRender={4}
        removeClippedSubviews
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 24 },
  sectionTitle: {
    fontSize: 22,
    fontFamily: Theme.typography.fontFamily.bold,
    marginBottom: 14,
    marginHorizontal: 20,
  },
  listContent: { paddingHorizontal: 20 },
  card: {
    width: CARD_W,
    marginRight: CARD_GAP,
    borderRadius: 16,
    overflow: 'hidden',
  },
  thumbWrap: { width: '100%', height: CARD_H, justifyContent: 'flex-end' },
  thumb: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  playBadge: {
    position: 'absolute',
    left: 10,
    bottom: 12,
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  removeBadge: {
    position: 'absolute',
    right: 8,
    top: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  progressTrack: {
    height: 3,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  progressFill: { height: 3 },
  meta: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10 },
  cardTitle: { fontSize: 14, fontFamily: Theme.typography.fontFamily.bold },
  cardSub: { fontSize: 12, fontFamily: Theme.typography.fontFamily.medium, marginTop: 2 },
});
