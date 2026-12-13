import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { VLCPlayer } from 'react-native-vlc-media-player';
import { CustomPhonePlayer } from '../components/movies/CustomPhonePlayer';
import { useTheme } from '../constants/ThemeContext';
import type { SubtitleTrack } from '../api/streamExtraction';
import { useDownloadStore } from '../store/downloadStore';
import { nextDownloadedEpisode, offlineSource } from '../store/downloadService';
import { useHistoryStore } from '../store/historyStore';
import { saveProgress } from '../store/providerStore';
import { titleSettingsKey } from '../store/titleSettingsStore';
import { toFileUri } from '../utils/hlsDownload';

/** Containers the player page cannot open; VLC plays these. */
const VLC_ONLY = /\.(mkv|ts|avi)$/i;

interface Source { uri: string; subtitles: SubtitleTrack[]; resumeAt: number }

/**
 * Plays a download full screen in the app's own player, with no network needed.
 *
 * `key` names a download. `filePath` opens a bare file instead (the old downloads folder view),
 * which has no title to keep history or settings for.
 */
export default function LocalPlayerScreen() {
  const { key: initialKey, filePath, title: fileTitle } = useLocalSearchParams<{ key?: string; filePath?: string; title?: string }>();
  const router = useRouter();
  const theme = useTheme();
  // Changes when the viewer moves on to the next downloaded episode.
  const [key, setKey] = useState(initialKey);
  const item = useDownloadStore((s) => s.downloads.find((d) => d.key === key));
  const next = useMemo(() => (item ? nextDownloadedEpisode(item) : undefined), [item]);

  const [source, setSource] = useState<Source | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [useVlc, setUseVlc] = useState(false);

  const progressRef = useRef({ t: 0, d: 0 });

  useEffect(() => {
    let live = true;
    setSource(null);
    setProblem(null);
    setUseVlc(false);
    progressRef.current = { t: 0, d: 0 };
    (async () => {
      const row = useDownloadStore.getState().downloads.find((d) => d.key === key);
      const found = row
        ? await offlineSource(row)
        : filePath ? { uri: toFileUri(filePath), subtitles: [] as SubtitleTrack[] } : null;
      if (!live) return;
      if (!found) {
        setProblem('The downloaded file is gone from this phone. Remove it from your downloads and download it again.');
        return;
      }
      let resumeAt = 0;
      if (row) {
        const h = useHistoryStore.getState().getHistoryItem(row.tmdbId, row.title);
        const rec = row.media_type === 'tv'
          ? (h?.episodes?.[`s${row.season}e${row.episode}`]
              ?? (h?.seasonNumber === row.season && h?.episodeNumber === row.episode ? h : undefined))
          : h;
        // A finished title starts over.
        if (rec && rec.progress > 5 && !(rec.duration > 0 && rec.progress / rec.duration >= 0.95)) resumeAt = rec.progress;
      }
      setUseVlc(VLC_ONLY.test(found.uri));
      setSource({ ...found, resumeAt });
    })().catch((e) => {
      console.warn('[LocalPlayer] Could not open the download:', e?.message ?? e);
      if (live) setProblem('This download could not be opened.');
    });
    return () => { live = false; };
  }, [key, filePath]);

  // ── History: the same entry streamed playback uses, so either one resumes the other ──
  const save = useCallback(() => {
    const { t, d } = progressRef.current;
    if (!item || t < 1) return;
    saveProgress(item.tmdbId, item.season ?? 1, item.episode ?? 1, t);
    useHistoryStore.getState().addToHistory({
      id: String(item.tmdbId),
      type: item.media_type,
      title: item.title,
      thumbnail: item.poster_path,
      progress: Math.floor(t),
      duration: Math.floor(d),
      seasonNumber: item.media_type === 'tv' ? item.season : undefined,
      episodeNumber: item.media_type === 'tv' ? item.episode : undefined,
    });
  }, [item]);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const timer = setInterval(() => saveRef.current(), 2000);
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'active') saveRef.current(); });
    return () => { clearInterval(timer); sub.remove(); saveRef.current(); };
  }, []);

  // The entry goes in the moment the file opens, not at the first interval tick: a download that
  // was opened and then left (or killed from the app switcher) before the first save left nothing
  // in Continue Watching at all, and the next open started from zero.
  useEffect(() => {
    if (!item || !source) return;
    useHistoryStore.getState().addToHistory({
      id: String(item.tmdbId),
      type: item.media_type,
      title: item.title,
      thumbnail: item.poster_path,
      progress: Math.max(Math.floor(source.resumeAt), 1),
      duration: Math.floor(item.durationSeconds ?? 0),
      seasonNumber: item.media_type === 'tv' ? item.season : undefined,
      episodeNumber: item.media_type === 'tv' ? item.episode : undefined,
    });
  }, [item, source]);

  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/downloads' as any);
  }, [router]);

  const title = item?.title ?? fileTitle ?? '';

  return (
    <View style={styles.container}>
      <StatusBar style="light" hidden />
      {problem ? (
        <View style={styles.center}>
          <Text style={[styles.problem, { fontFamily: theme.typography.fontFamily.body }]}>{problem}</Text>
        </View>
      ) : !source ? (
        <View style={styles.center}><ActivityIndicator size="large" color={theme.colors.accent} /></View>
      ) : useVlc ? (
        <VLCPlayer
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          source={{ uri: source.uri }}
          onProgress={(e: any) => { progressRef.current = { t: (e?.currentTime ?? 0) / 1000, d: (e?.duration ?? 0) / 1000 }; }}
        />
      ) : (
        <CustomPhonePlayer
          key={source.uri}
          offline
          streamUrls={[source.uri]}
          title={title}
          posterPath={item?.poster_path}
          initialTime={source.resumeAt}
          subtitles={source.subtitles}
          selectedLanguage={item?.language}
          settingsKey={item ? titleSettingsKey(item.media_type, item.tmdbId) : undefined}
          mediaType={item?.media_type}
          season={item?.season}
          episode={item?.episode}
          accentColor={theme.colors.accent}
          initialFullscreen
          onFullscreenChange={(fs) => { if (!fs) close(); }}
          onClose={close}
          hasNextEpisode={!!next}
          onNextEpisode={() => { if (next) { save(); setKey(next.key); } }}
          onTimeUpdate={(t, d) => { progressRef.current = { t, d: d > 0 ? d : progressRef.current.d }; }}
          onPause={save}
          onSeek={(t) => { progressRef.current.t = t; }}
          // iPhones before iOS 17.1 cannot play HLS files inside a web page.
          onAllMirrorsFailed={() => setUseVlc(true)}
        />
      )}
      {(problem || !source || useVlc) && (
        <TouchableOpacity style={styles.close} onPress={close} hitSlop={20} accessibilityLabel="Close player">
          <Ionicons name="chevron-back" size={26} color="#FFF" />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48 },
  problem: { color: '#FFF', fontSize: 16, lineHeight: 23, textAlign: 'center' },
  close: {
    position: 'absolute', top: 16, left: 20, width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)',
  },
});
