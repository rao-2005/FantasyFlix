import { Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { gsap } from 'gsap';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Platform,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getImageUrl } from '../api/tmdb';
import { useTheme } from '../constants/ThemeContext';
import type { ThemeTokens } from '../themes';
import { DownloadItem, formatBytes, formatDuration, useDownloadStore } from '../store/downloadStore';
import { cancelDownload, deleteDownloadFiles, pauseAllDownloads, pauseDownload, resolvePlayableUri, resumeAllDownloads, resumeDownload } from '../store/downloadService';
import BetaTag from '../components/ui/BetaTag';
import AsyncStorage from '@react-native-async-storage/async-storage';

type SectionKey = 'active' | 'ready' | 'failed';
interface Section { key: SectionKey; title: string; data: DownloadItem[] }

/** Rows that mount within this long of the screen opening take part in the entrance. */
const ENTRANCE_WINDOW_MS = 700;

export default function DownloadsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const downloads = useDownloadStore((s) => s.downloads);
  const removeDownload = useDownloadStore((s) => s.removeDownload);
  const clearDownloads = useDownloadStore((s) => s.clearDownloads);
  const openedAt = useRef(Date.now()).current;
  const [showFolder, setShowFolder] = useState(false);
  useEffect(() => { AsyncStorage.getItem('show_downloads_folder').then(v => setShowFolder(v === 'true')).catch(() => {}); }, []);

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

  const sizeOf = useCallback(
    (item: DownloadItem) => item.sizeBytes || backfilledSizes[item.key] || 0,
    [backfilledSizes],
  );

  // What matters most comes first: what is still downloading, then what can be watched,
  // then what needs another try. Newest first inside each group.
  const sections = useMemo<Section[]>(() => {
    const byNewest = (a: DownloadItem, b: DownloadItem) => b.addedAt - a.addedAt;
    const unfinished = (d: DownloadItem) => d.status === 'downloading' || d.status === 'paused';
    const active = downloads.filter(unfinished).sort(byNewest);
    const failed = downloads.filter(d => d.status === 'error').sort(byNewest);
    const ready = downloads.filter(d => !unfinished(d) && d.status !== 'error').sort(byNewest);
    return ([
      { key: 'active', title: 'In progress', data: active },
      { key: 'ready', title: 'Ready to watch', data: ready },
      { key: 'failed', title: 'Could not finish', data: failed },
    ] as Section[]).filter(s => s.data.length > 0);
  }, [downloads]);

  const summary = useMemo(() => {
    const active = downloads.filter(d => d.status === 'downloading').length;
    const paused = downloads.filter(d => d.status === 'paused').length;
    const ready = downloads.filter(d => d.status === 'completed' && d.localUri);
    const used = ready.reduce((sum, d) => sum + sizeOf(d), 0);
    const parts: string[] = [];
    if (active) parts.push(`${active} downloading`);
    if (paused) parts.push(`${paused} paused`);
    if (ready.length) parts.push(`${ready.length} ready to watch`);
    if (used > 0) parts.push(`${formatBytes(used)} on this phone`);
    return parts.join(', ');
  }, [downloads, sizeOf]);

  const runningCount = downloads.filter(d => d.status === 'downloading').length;
  const pausedCount = downloads.filter(d => d.status === 'paused').length;

  const openTitle = useCallback((item: DownloadItem, retry = false) => {
    router.push({
      pathname: `/media/${item.tmdbId}` as any,
      params: {
        type: item.media_type,
        ...(retry && { openDownload: '1' }),
        ...(item.media_type === 'tv' && {
          initialSeason: item.season,
          initialEpisode: item.episode,
        }),
      },
    });
  }, [router]);

  const handleOpen = useCallback(async (item: DownloadItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (item.status === 'completed' && item.localUri) {
      // Finds the file even if iOS moved the app container since it was downloaded.
      if (!(await resolvePlayableUri(item))) {
        Alert.alert('File missing', 'This download is no longer on your phone. Remove it and download it again.', [
          { text: 'Keep', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => removeDownload(item.key) },
        ]);
        return;
      }
      router.push({ pathname: '/local-player', params: { key: item.key } } as any);
    } else if (item.status === 'downloading') {
      Alert.alert('Still downloading', 'You can watch this once it finishes.', [
        { text: 'Keep downloading', style: 'cancel' },
        { text: 'Pause', onPress: () => pauseDownload(item.key) },
        { text: 'Stop download', style: 'destructive', onPress: () => { cancelDownload(item.key); } },
      ]);
    } else if (item.status === 'paused') {
      Alert.alert('Paused', 'It continues from where it stopped.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Resume', onPress: () => resumeDownload(item.key) },
        { text: 'Stop download', style: 'destructive', onPress: () => { cancelDownload(item.key); } },
      ]);
    } else if (item.status === 'error') {
      // Straight back to the download picker for this title and episode.
      openTitle(item, true);
    } else {
      openTitle(item);
    }
  }, [router, openTitle, removeDownload]);

  const handleDelete = useCallback((item: DownloadItem) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    const running = item.status === 'downloading' || item.status === 'paused';
    Alert.alert(
      running ? 'Stop download' : 'Remove download',
      running ? 'Stop this download and delete what has been saved so far?' : 'Delete this file from your phone?',
      [
        { text: running ? 'Keep it' : 'Cancel', style: 'cancel' },
        { text: running ? 'Stop' : 'Remove', style: 'destructive', onPress: async () => {
          // Cancels a running download, then deletes the HLS folder or the single file.
          // Only paths inside the app's Downloads folder are ever deleted.
          try { await deleteDownloadFiles(item); } catch { /* ignore cleanup errors */ }
          removeDownload(item.key);
        }},
      ],
    );
  }, [removeDownload]);

  const handleClearAll = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    Alert.alert('Remove all downloads', 'Stop running downloads and delete every downloaded file from your phone?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove all', style: 'destructive', onPress: async () => {
        for (const item of downloads) {
          try { await deleteDownloadFiles(item); } catch { /* ignore cleanup errors */ }
        }
        clearDownloads();
      }},
    ]);
  }, [clearDownloads, downloads]);

  // Position of each row across all sections, for the one staggered entrance.
  const orderOf = useMemo(() => {
    const map: Record<string, number> = {};
    let i = 0;
    for (const s of sections) for (const d of s.data) map[d.key] = i++;
    return map;
  }, [sections]);

  const renderItem = useCallback(({ item }: { item: DownloadItem }) => (
    <DownloadRow
      item={item}
      theme={theme}
      sizeBytes={sizeOf(item)}
      enterDelay={!reduceMotion && Date.now() - openedAt < ENTRANCE_WINDOW_MS ? Math.min(orderOf[item.key] ?? 0, 8) * 0.045 : null}
      reduceMotion={reduceMotion}
      onOpen={handleOpen}
      onDelete={handleDelete}
    />
  ), [theme, sizeOf, reduceMotion, openedAt, orderOf, handleOpen, handleDelete]);

  // Pause all / Resume all appear once two or more downloads are unfinished.
  const bulk = runningCount + pausedCount >= 2
    ? (runningCount > 0
        ? { label: 'Pause all', icon: 'pause' as const, run: pauseAllDownloads }
        : { label: 'Resume all', icon: 'play' as const, run: resumeAllDownloads })
    : null;

  const fonts = theme.typography.fontFamily;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.bg }]} edges={['top']}>
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => router.back()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'} size={24} color={theme.colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.topActions}>
          {bulk && (
            <TouchableOpacity
              onPress={() => { Haptics.selectionAsync().catch(() => {}); bulk.run(); }}
              style={styles.topAction}
              accessibilityRole="button"
              accessibilityLabel={bulk.label}
            >
              <Ionicons name={bulk.icon} size={14} color={theme.colors.accent} />
              <Text style={[styles.clearText, { color: theme.colors.accent, fontFamily: fonts.bodyMedium }]}>{bulk.label}</Text>
            </TouchableOpacity>
          )}
          {downloads.length > 0 && (
            <TouchableOpacity onPress={handleClearAll} style={styles.topAction} accessibilityRole="button">
              <Text style={[styles.clearText, { color: theme.colors.textSecondary, fontFamily: fonts.bodyMedium }]}>Remove all</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <View style={styles.heading}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: theme.colors.textPrimary, fontFamily: fonts.hero }]} accessibilityRole="header">
            Downloads
          </Text>
          <BetaTag color={theme.colors.accent} />
        </View>
        {showFolder ? (
          <TouchableOpacity onPress={() => router.push('/downloads-folder')} accessibilityRole="button" style={{ marginTop: 10, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="folder-open-outline" size={16} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.accent, fontFamily: fonts.bodyMedium, fontSize: 14 }}>Show downloads folder</Text>
          </TouchableOpacity>
        ) : null}
        {summary ? (
          <Text style={[styles.summary, { color: theme.colors.textSecondary, fontFamily: fonts.body }]}>{summary}</Text>
        ) : null}
      </View>

      {downloads.length === 0 ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: theme.colors.textPrimary, fontFamily: fonts.bodyBold }]}>Nothing downloaded yet</Text>
          <Text style={[styles.emptyBody, { color: theme.colors.textSecondary, fontFamily: fonts.body }]}>
            Open a movie or show and tap the download icon at the top. It will be saved here to watch without a connection.
          </Text>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => sections.length < 2 ? null : (
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, fontFamily: fonts.bodyMedium, backgroundColor: theme.colors.bg }]}>
              {section.title}
            </Text>
          )}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          stickySectionHeadersEnabled={false}
        />
      )}
    </SafeAreaView>
  );
}

interface RowProps {
  item: DownloadItem;
  theme: ThemeTokens;
  sizeBytes: number;
  /** Seconds to wait before the entrance, or null to appear at once. */
  enterDelay: number | null;
  reduceMotion: boolean;
  onOpen: (item: DownloadItem) => void;
  onDelete: (item: DownloadItem) => void;
}

/** A GSAP tween on a plain number, mirrored into a shared value every frame. */
function tweenShared(sv: SharedValue<number>, proxy: { v: number }, to: number, vars: gsap.TweenVars) {
  gsap.killTweensOf(proxy);
  proxy.v = sv.value;
  gsap.to(proxy, { v: to, ...vars, onUpdate: () => { sv.value = proxy.v; } });
}

const DownloadRow = React.memo(function DownloadRow({ item, theme, sizeBytes, enterDelay, reduceMotion, onOpen, onDelete }: RowProps) {
  const c = theme.colors;
  const fonts = theme.typography.fontFamily;
  const running = item.status === 'downloading';
  const paused = item.status === 'paused';
  const unfinished = running || paused;
  const failed = item.status === 'error';
  const playable = item.status === 'completed' && !!item.localUri;
  const progress = Math.max(0, Math.min(1, item.progress || 0));

  // Entrance: a short rise and fade, once, staggered down the list.
  const enter = useSharedValue(enterDelay === null ? 1 : 0);
  const enterProxy = useRef({ v: enterDelay === null ? 1 : 0 }).current;
  useEffect(() => {
    if (enterDelay === null) return;
    tweenShared(enter, enterProxy, 1, { duration: 0.42, delay: enterDelay, ease: 'power2.out' });
    return () => { gsap.killTweensOf(enterProxy); };
    // Runs once per row: the delay is fixed at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 10 }],
  }));

  // Progress arrives in steps of a second or so; GSAP eases the bar between them.
  const bar = useSharedValue(progress);
  const barProxy = useRef({ v: progress }).current;
  useEffect(() => {
    if (!unfinished) return;
    if (reduceMotion) { gsap.killTweensOf(barProxy); bar.value = progress; barProxy.v = progress; return; }
    tweenShared(bar, barProxy, progress, { duration: 0.9, ease: 'power1.out' });
  }, [progress, unfinished, reduceMotion, bar, barProxy]);
  useEffect(() => () => { gsap.killTweensOf(barProxy); }, [barProxy]);
  const barStyle = useAnimatedStyle(() => ({ width: `${bar.value * 100}%` }));

  const episode = item.media_type === 'tv' && item.season != null
    ? `Season ${item.season}, Episode ${item.episode ?? 1}`
    : null;

  let status: string;
  let statusColor = c.textSecondary;
  if (running) status = runningLabel(item);
  else if (paused) status = pausedLabel(item);
  else if (failed) {
    status = item.error === 'Interrupted when the app closed'
      ? 'Stopped when the app closed. Tap to try again.'
      : `${item.error || 'Download failed'}. Tap to try again.`.replace('..', '.');
    statusColor = c.error;
  } else if (playable) {
    status = [
      item.quality,
      item.durationSeconds ? formatDuration(item.durationSeconds) : '',
      sizeBytes > 0 ? formatBytes(sizeBytes) : '',
      (item.subtitles?.length ?? 0) > 1 ? `${item.subtitles!.length} subtitles` : item.subtitles?.length || item.subtitleUri ? 'Subtitles' : '',
    ].filter(Boolean).join(', ') || 'Ready';
  } else status = 'Streams online';

  const percent = Math.floor(progress * 100);
  const preparing = running && (item.stage === 'waiting' || item.stage === 'finding') && progress === 0;
  const a11y = [item.title, episode, unfinished ? `${percent} percent` : '', status].filter(Boolean).join(', ');

  return (
    <Animated.View style={enterStyle}>
      <Pressable
        onPress={() => onOpen(item)}
        onLongPress={() => onDelete(item)}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityHint={playable ? 'Plays the download' : undefined}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
      >
        <Image
          source={{ uri: getImageUrl(item.poster_path, 'w185') || '' }}
          style={[styles.poster, { backgroundColor: c.surface }]}
          resizeMode="cover"
        />

        <View style={styles.body}>
          <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: fonts.bodyBold }]} numberOfLines={2}>
            {item.title}
          </Text>
          {episode && (
            <Text style={[styles.episode, { color: c.textPrimary, fontFamily: fonts.body }]} numberOfLines={1}>
              {episode}
            </Text>
          )}
          <Text style={[styles.status, { color: statusColor, fontFamily: fonts.body }]} numberOfLines={2}>
            {status}
          </Text>
        </View>

        <View style={styles.trailing}>
          {unfinished ? (
            <Text style={[styles.percent, { color: paused ? c.textSecondary : c.accent, fontFamily: fonts.hero }]}>
              {preparing ? '' : `${percent}%`}
            </Text>
          ) : playable ? (
            <View style={[styles.play, { backgroundColor: c.accent }]}>
              <Ionicons name="play" size={16} color="#FFF" style={{ marginLeft: 2 }} />
            </View>
          ) : null}
          {unfinished && (
            <TouchableOpacity
              onPress={() => { Haptics.selectionAsync().catch(() => {}); if (paused) resumeDownload(item.key); else pauseDownload(item.key); }}
              disabled={item.stage === 'finalizing'}
              style={[styles.iconBtn, item.stage === 'finalizing' && { opacity: 0.35 }]}
              accessibilityRole="button"
              accessibilityLabel={paused ? `Resume ${item.title}` : `Pause ${item.title}`}
            >
              <Ionicons name={paused ? 'play' : 'pause'} size={20} color={c.textPrimary} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => onDelete(item)}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel={unfinished ? `Cancel downloading ${item.title}` : `Remove ${item.title}`}
          >
            <Feather name={unfinished ? 'x' : 'trash-2'} size={18} color={c.textMuted} />
          </TouchableOpacity>
        </View>
      </Pressable>

      {unfinished && (
        <View style={[styles.track, { backgroundColor: c.border }]}>
          <Animated.View style={[styles.fill, { backgroundColor: paused ? c.textMuted : c.accent }, barStyle]} />
        </View>
      )}
    </Animated.View>
  );
});

/** "Paused, 87 of 422 MB", plus why when it could not go on. */
function pausedLabel(item: DownloadItem): string {
  const done = item.downloadedBytes;
  const total = item.totalBytes;
  const size = done ? (total && total >= done ? `${bytesOf(done, total)} of ${formatBytes(total)}` : formatBytes(done)) : '';
  const head = ['Paused', size].filter(Boolean).join(', ');
  // The restart note already says "Paused": do not repeat it.
  return item.note ? (/^Paused/.test(item.note) ? [item.note, size].filter(Boolean).join(', ') : `${head}. ${item.note}`) : head;
}

/** "25 min left, 87 of 422 MB, 226 KB/s", or what the download is waiting on. */
function runningLabel(item: DownloadItem): string {
  if (item.note && item.stage !== 'downloading') return item.note;
  if (item.waitingForNetwork) return 'Waiting for a connection';
  if (item.stage === 'waiting') return 'Queued';
  if (item.stage === 'finding') return 'Finding a stream';
  if (item.stage === 'finalizing') return 'Finishing up';
  const parts: string[] = [];
  const { speed, downloadedBytes: done, totalBytes: total } = item;
  if (speed && speed > 0 && total && done != null && total > done) parts.push(timeLeft((total - done) / speed));
  if (done) parts.push(total && total >= done ? `${bytesOf(done, total)} of ${formatBytes(total)}` : formatBytes(done));
  if (speed && speed > 0) parts.push(`${formatBytes(speed)}/s`);
  return parts.join(', ') || 'Starting';
}

/** The downloaded amount, without its unit when it matches the total's ("87 of 422 MB"). */
function bytesOf(done: number, total: number): string {
  const a = formatBytes(done);
  const unit = formatBytes(total).split(' ').pop();
  return a.endsWith(` ${unit}`) ? a.slice(0, -unit!.length - 1) : a;
}

function timeLeft(seconds: number): string {
  if (!isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return 'under a minute left';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min left` : `${h} h left`;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    height: 44,
  },
  clearText: { fontSize: 14 },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  topAction: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heading: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 34, lineHeight: 40 },
  summary: { fontSize: 14, lineHeight: 20, marginTop: 4 },
  list: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 120 },
  empty: { paddingHorizontal: 20, paddingTop: 48, maxWidth: 420 },
  emptyTitle: { fontSize: 18, lineHeight: 24 },
  emptyBody: { fontSize: 15, lineHeight: 22, marginTop: 8 },
  sectionTitle: { fontSize: 13, lineHeight: 18, paddingTop: 24, paddingBottom: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 10,
  },
  poster: { width: 52, height: 78, borderRadius: 6 },
  body: { flex: 1, gap: 3 },
  rowTitle: { fontSize: 16, lineHeight: 21 },
  episode: { fontSize: 14, lineHeight: 19 },
  status: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  percent: { fontSize: 22, lineHeight: 28, minWidth: 50, textAlign: 'right', fontVariant: ['tabular-nums'] },
  play: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  track: { height: 2, borderRadius: 1, overflow: 'hidden', marginLeft: 66, marginBottom: 6 },
  fill: { height: '100%' },
});
