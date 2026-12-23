import { Ionicons } from '@expo/vector-icons';
import { cancelDownload, pauseDownload, resumeDownload } from '../../store/downloadService';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import {
  Dimensions,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  ActivityIndicator,
  TouchableOpacity,
  View,
  Alert,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { DownloadGlyph } from '../../components/ui/DownloadGlyph';
import Animated, {
  FadeInDown,
  FadeInUp,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BlurView } from 'expo-blur';
import { fetchMovieDetails, fetchSeasonDetails, findTmdbByImdbId, getImageUrl } from '../../api/tmdb';
import { isUnreleased, formatReleaseDate, releaseCountdown } from '../../utils/releaseGate';
import { useTmdbStatusStore } from '../../store/tmdbStatusStore';
import { VideoPlayer, PLAYER_HEIGHT } from '../../components/movies/VideoPlayer';
import { Skeleton } from '../../components/ui/Skeleton';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';
import { useAppStore } from '../../store/appStore';
import { useHistoryStore, historyMatches } from '../../store/historyStore';
import { useDownloadStore, buildDownloadKey, DownloadItem } from '../../store/downloadStore';
import { useProviderStore } from '../../store/providerStore';
import { completedDownload } from '../../store/downloadService';
import { startServerSearch, cancelServerSearches, pickSearchLeader } from '../../api/serverSearch';
import { SearchProgressBar } from '../../components/movies/SearchProgressBar';
import { DownloadSheet, DownloadSheetTarget } from '../../components/movies/DownloadSheet';
import BetaTag from '../../components/ui/BetaTag';

// Portrait width even if this module loads while the phone is landscape (fullscreen playback).
const _win = Dimensions.get('window');
const width = Math.min(_win.width, _win.height);
const AnimatedExpoImage = Animated.createAnimatedComponent(Image);

// ─── Theme-transition overlay (derived state pattern) ──────────────────────

const ThemeTransitionOverlay = ({ isDark }: { isDark: boolean }) => {
  const [currentIsDark, setCurrentIsDark] = useState(isDark);
  const [prevIsDark, setPrevIsDark] = useState<boolean | null>(null);
  const overlayOpacity = useSharedValue(0);

  if (isDark !== currentIsDark) {
    setPrevIsDark(currentIsDark);
    setCurrentIsDark(isDark);
    overlayOpacity.value = 1; // Snap transition overlay to opaque instantly
  }

  useEffect(() => {
    if (prevIsDark !== null) {
      overlayOpacity.value = withTiming(0, { duration: 400 });
    }
  }, [prevIsDark]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  if (prevIsDark === null) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: prevIsDark ? '#1A1B26' : '#F2F2F7',
          zIndex: 99999,
        },
        overlayStyle,
      ]}
    />
  );
};

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function MediaDetailsScreen() {
  const {
    id,
    type,
    initialSeason,
    initialEpisode,
    autoPlay,
    resumeProgress,
    resumeProvider,
    resumeProviderIndex,
    openDownload,
  } = useLocalSearchParams();
  
  const historyList = useHistoryStore(s => s.history);
  const [season, setSeason] = useState(initialSeason ? parseInt(initialSeason as string) : 1);
  const [episode, setEpisode] = useState(initialEpisode ? parseInt(initialEpisode as string) : 1);
  
  const router        = useRouter();
  const insets        = useSafeAreaInsets();

  // Back button has 3 states:
  // 1. Player is open  → collapse player back to description view
  // 2. History exists  → go back to previous screen normally
  // 3. Deep link entry → no history, so go to home screen
  const handleBack = () => {
    if (isPlaying) {
      setIsPlaying(false);
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(main)/' as any);
    }
  };
  const theme         = useTheme();
  const isDark        = theme.id !== 'light';

  const [movie, setMovie]     = useState<any>(null);
  /**
   * The route's `type` is only a hint. A watch-party room or a continuity broadcast passes on
   * whatever the other device held, and that field is nullable — so a series could arrive marked
   * as a film. Once TMDB has answered, its own payload is the truth.
   */
  const mediaType: 'movie' | 'tv' = movie
    ? ((movie.first_air_date || movie.number_of_seasons || movie.seasons) ? 'tv' : 'movie')
    : (type === 'tv' ? 'tv' : 'movie');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(autoPlay === 'true');
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);

  // movie.id once loaded: `id` may be an IMDb string (watch party / continuity), which is not
  // what favourites are keyed by.
  const isFavorite     = useAppStore(state => state.isFavorite(Number(movie?.id ?? id)));
  const toggleFavorite = useAppStore(state => state.toggleFavorite);

  const hasDownload = useDownloadStore(state => state.hasDownload);
  const downloads = useDownloadStore(state => state.downloads);

  // ── Unified watch history (online + offline plays share one entry) ──
  const histItem = useMemo(() => {
    const title = movie?.title || movie?.name;
    // History is keyed by TMDB id; `id` may be an IMDb string from a party or continuity transfer.
    return historyList.find(h => historyMatches(h, String(movie?.id ?? id), title, mediaType));
  }, [historyList, id, movie, mediaType]);

  // Restore last watched season/episode once per title (unless a deep link specified one)
  const restoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!histItem || mediaType !== 'tv' || initialSeason || initialEpisode) return;
    if (restoredRef.current === String(id)) return;
    restoredRef.current = String(id);
    if (histItem.seasonNumber != null && histItem.episodeNumber != null) {
      setSeason(histItem.seasonNumber);
      setEpisode(histItem.episodeNumber);
    }
  }, [histItem, mediaType, id, initialSeason, initialEpisode]);

  const savedNow = useMemo(() => {
    if (!histItem) return null;
    const rec = mediaType === 'tv'
      ? (histItem.episodes?.[`s${season}e${episode}`]
          ?? (histItem.seasonNumber === season && histItem.episodeNumber === episode ? histItem : undefined))
      : histItem;
    return rec && rec.progress > 0 ? rec : null;
  }, [histItem, mediaType, season, episode]);
  const finishedNow = !!savedNow && savedNow.duration > 0 && savedNow.progress / savedNow.duration >= 0.95;
  const canContinue = !!savedNow && savedNow.progress >= 10 && !finishedNow;
  const fmtResume = (sec: number) => {
    const m = Math.floor(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m >= 1 ? `${m} min` : `${Math.floor(sec)}s`;
  };
  const playLabel = canContinue
    ? (mediaType === 'tv' ? `Continue S${season}:E${episode} · ${fmtResume(savedNow!.progress)}` : `Continue from ${fmtResume(savedNow!.progress)}`)
    : finishedNow ? 'Watch Again' : (mediaType === 'tv' ? `Play S${season}:E${episode}` : 'Play');

  /**
   * Release gate — see utils/releaseGate.ts. TMDB lists episodes (and films) long before they
   * land. Playing one started the whole parallel server race, which can only fail and which
   * spends the shared usage budget, ending on a generic "no stream found" that reads as a broken
   * app rather than "come back on the 11th". An unknown date never blocks: TMDB omits the field
   * for plenty of released catalogue items.
   */
  const [unreleasedDate, setUnreleasedDate] = useState<string | null>(null);
  const notYetOut = !!unreleasedDate;
  useEffect(() => {
    if (!movie) { setUnreleasedDate(null); return; }
    let live = true;
    const lookup: Promise<string | undefined> = mediaType === 'tv'
      ? fetchSeasonDetails(movie.id, season).then((d: any) =>
          d?.episodes?.find((e: any) => e.episode_number === episode)?.air_date)
      : Promise.resolve(movie.release_date);
    lookup
      .then(date => { if (live) setUnreleasedDate(isUnreleased(date) ? (date as string) : null); })
      .catch(() => { /* unknown date never blocks playback */ });
    return () => { live = false; };
  }, [movie, mediaType, season, episode]);

  // ── Quiet server search ──
  // Opening a title starts the same server search Play would start (the movie, or the episode
  // shown on the button), silently in hidden pages, with a thin bar under Play. Pressing Play
  // hands the result (or the search still running) to the player, which does not search again.
  // Leaving the screen any other way cancels it at once and the hidden pages go with it.
  const providers = useProviderStore(s => s.providers);
  const lastPlayedServerId = useProviderStore(s => s.selectedProviderId);
  const [screenFocused, setScreenFocused] = useState(true);
  useFocusEffect(useCallback(() => {
    setScreenFocused(true);
    return () => { setScreenFocused(false); cancelServerSearches(); };
  }, []));
  useEffect(() => () => { cancelServerSearches(); }, []);
  const [searchBar, setSearchBar] = useState<{ done: number; total: number } | null>(null);
  // Another screen (a second copy of this title, the player) can cancel the shared search while
  // this one is still wanted; bumping this runs the effect below again.
  const [searchEpoch, setSearchEpoch] = useState(0);
  const focusedRef = useRef(true);
  focusedRef.current = screenFocused;
  const lastPlayedRef = useRef(lastPlayedServerId);
  lastPlayedRef.current = lastPlayedServerId;
  const histRef = useRef(histItem);
  histRef.current = histItem;
  useEffect(() => {
    // While the player is up it owns the search (it adopted this one); nothing to show here.
    if (!movie || isPlaying || notYetOut || !screenFocused || providers.length === 0) { setSearchBar(null); return; }
    if (completedDownload(buildDownloadKey({ tmdbId: movie.id, mediaType, season, episode }))) { setSearchBar(null); return; }
    const key = `${movie.id}:${mediaType}:${season}:${episode}`;
    const leader = pickSearchLeader({
      providers, history: histRef.current, type: mediaType, season, episode, lastPlayedId: lastPlayedRef.current,
    });
    cancelServerSearches(key);   // another episode's search (the season was changed) is dropped
    const session = startServerSearch({
      key,
      target: { tmdbId: movie.id, imdbId: movie.imdb_id || movie.external_ids?.imdb_id, type: mediaType, season, episode },
      providers,
      preferredId: leader.preferredId,
      stickyResume: leader.stickyResume,
      preferredIsExplicit: leader.preferredIsExplicit,
    });
    const sync = (sn: typeof session) => {
      setSearchBar(sn.outcome || sn.cancelled ? null : (sn.progress ?? { done: 0, total: 0 }));
      if (sn.cancelled && !sn.outcome && focusedRef.current) setTimeout(() => { if (focusedRef.current) setSearchEpoch(e => e + 1); }, 0);
    };
    const unsub = session.subscribe(sync);
    sync(session);
    return () => { unsub(); };
  }, [movie?.id, mediaType, season, episode, isPlaying, notYetOut, screenFocused, providers, searchEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track download state for the current media
  const downloadKey = useMemo(() => {
    if (!movie) return '';
    return buildDownloadKey({ tmdbId: movie.id, mediaType, season, episode });
  }, [movie?.id, type, season, episode]);
  const currentDownload: DownloadItem | undefined = downloads.find(d => d.key === downloadKey);
  const dlStatus = currentDownload?.status;
  const dlProgress = currentDownload?.progress ?? 0;

  const heartScale      = useSharedValue(1);
  const heartTranslateX = useSharedValue(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const heartStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: heartScale.value },
      { translateX: heartTranslateX.value },
    ],
  }));

  const load = async () => {
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      let fetchType = mediaType === 'tv' ? 'tv' : 'movie';
      // The id can arrive as an IMDb id ("tt1234567") rather than a TMDB number: a desktop watch
      // party or a continuity transfer passes on whatever id that device holds, and the desktop's
      // IMDb/Cinemeta search path builds entries keyed by IMDb id. `Number('tt…')` is NaN, so this
      // used to 404 and report a network problem. Resolve it first; the /find lookup also tells us
      // the real media type, which the party may have guessed wrong.
      let numericId: number | string = Number(id);
      if (typeof id === 'string' && id.startsWith('tt')) {
        const resolved = await findTmdbByImdbId(id, controller.signal);
        if (controller.signal.aborted) return;
        if (resolved) {
          numericId = resolved.tmdbId;
          fetchType = resolved.type;
        } else {
          // TMDB genuinely does not carry this title — routine for regional releases, and the
          // reason this screen used to blame the network for them. Keep the IMDb id and let
          // fetchMovieDetails describe it from Cinemeta instead. Everything downstream (player,
          // downloads, subtitles) is addressed by both ids, so it plays from here.
          console.warn(`[MediaDetails] ${id} is not on TMDB; loading it from IMDb/Cinemeta`);
          numericId = id;
        }
      }
      let data        = await fetchMovieDetails(numericId, fetchType as 'movie' | 'tv', controller.signal);
      // A watch-party room or a continuity broadcast can carry the wrong media type (or none at
      // all — the field is nullable in the room document), and TMDB simply 404s a series id asked
      // for as a film. Try the other type before blaming the network.
      if (!data && !controller.signal.aborted) {
        const other = fetchType === 'tv' ? 'movie' : 'tv';
        const alt = await fetchMovieDetails(numericId, other, controller.signal);
        if (alt) {
          console.warn(`[MediaDetails] ${numericId} is a ${other}, not a ${fetchType}; using the type TMDB confirms`);
          data = alt;
          fetchType = other;
        }
      }
      if (data) {
        setMovie(data);
      } else {
        if (!controller.signal.aborted) {
          // Probe once on failure — the root-layout outage gate takes over
          // when TMDB is down. No polling; recheck only via Try Again/restart.
          const tmdb = useTmdbStatusStore.getState();
          const healthy = await tmdb.recheck();
          if (!healthy) {
            setError(useTmdbStatusStore.getState().status === 'offline'
              ? 'You are offline. Connect to the internet and try again.'
              : 'TMDB is currently down. Tap Try Again to re-check.');
          } else {
            setError('Unable to load details. Please check your internet connection.');
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      console.error('Failed to load movie details:', err);
      setError('An unexpected error occurred.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (id) {
      setMovie(null); // Clear previous movie to show skeleton
      load();
    }
    return () => {
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, [id, type]);

  // Memoised backdrop source for the atmospheric background blur
  const backdropSource = React.useMemo(() => {
    if (!movie) return null;
    const path = movie.backdrop_path || movie.poster_path;
    // Ultra-low resolution for the blur background to save massive bandwidth
    const url  = getImageUrl(path, 'w500');
    return url ? { uri: url } : null;
  }, [movie?.backdrop_path, movie?.poster_path]);

  const imdbId: string | undefined =
    movie?.imdb_id || movie?.external_ids?.imdb_id || undefined;

  // Anime detection: Animation genre (16) + Japan (JP) origin
  const isAnime = React.useMemo(() => {
    if (!movie) return false;
    const hasAnimationGenre = movie.genres?.some((g: any) => g.id === 16);
    const isFromJapan = movie.origin_country?.includes('JP') || 
                       movie.production_countries?.some((c: any) => c.iso_3166_1 === 'JP');
    return hasAnimationGenre && isFromJapan;
  }, [movie]);

  const handleFavorite = () => {
    if (isFavorite) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      heartTranslateX.value = withSequence(
        withTiming(-1.5, { duration: 60 }),
        withTiming(1.5,  { duration: 60 }),
        withTiming(-1.5, { duration: 60 }),
        withTiming(1.5,  { duration: 60 }),
        withTiming(0,    { duration: 60 })
      );
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      heartScale.value = 0.8;
      heartScale.value = withSequence(
        withTiming(1.3,  { duration: 100 }),
        withSpring(1, { damping: 15, stiffness: 300 })
      );
    }
    if (movie) toggleFavorite(movie);
  };

  const handleDownload = () => {
    if (!movie) return;
    if (notYetOut) {
      Alert.alert(
        mediaType === 'tv' ? 'Not aired yet' : 'Not released yet',
        `${mediaType === 'tv' ? `S${season}:E${episode} airs` : 'This film releases'} on ${formatReleaseDate(unreleasedDate)}.`,
      );
      return;
    }
    const key = buildDownloadKey({ tmdbId: movie.id, mediaType, season, episode });
    // If already downloading or completed, don't start again
    if (dlStatus === 'downloading') {
      Alert.alert('Downloading', 'This is already being downloaded. Check progress on the icon.', [
        { text: 'Close', style: 'cancel' },
        { text: 'Pause', onPress: () => pauseDownload(key) },
        { text: 'Stop', style: 'destructive', onPress: () => { cancelDownload(key); } },
      ]);
      return;
    }
    if (dlStatus === 'paused') {
      Alert.alert('Download paused', 'It continues from where it stopped.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Resume', onPress: () => resumeDownload(key) },
        { text: 'Stop', style: 'destructive', onPress: () => { cancelDownload(key); } },
      ]);
      return;
    }
    if (dlStatus === 'completed' && currentDownload?.localUri) {
      Alert.alert('Already Downloaded', 'This item has been downloaded. Check your downloads page.');
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    // The picker checks every server at once, then starts the download in the background; it
    // keeps running if the user leaves this screen.
    setDownloadSheetOpen(true);
  };

  const [downloadSheetOpen, setDownloadSheetOpen] = useState(false);

  // "Try again" on a failed download lands here with openDownload=1: open the picker once the
  // title has loaded, for the season and episode that failed.
  const openedDownloadRef = useRef(false);
  useEffect(() => {
    if (openDownload !== '1' || openedDownloadRef.current || !movie) return;
    openedDownloadRef.current = true;
    handleDownload();
    // handleDownload reads current state; this only has to run once, when the title is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDownload, movie]);
  // Stable while the sheet is open, so a re-render does not restart the server check.
  const downloadTarget = useMemo<DownloadSheetTarget | null>(() => {
    if (!movie) return null;
    return {
      tmdbId: movie.id,
      mediaType,
      title: movie.title || movie.name,
      posterPath: movie.poster_path,
      imdbId: movie.imdb_id || movie.external_ids?.imdb_id,
      season: mediaType === 'tv' ? season : undefined,
      episode: mediaType === 'tv' ? episode : undefined,
    };
  }, [movie?.id, movie?.title, movie?.name, movie?.poster_path, movie?.imdb_id, movie?.external_ids?.imdb_id, mediaType, season, episode]); // eslint-disable-line react-hooks/exhaustive-deps

  // With no connection the details cannot load, but a download of this title still plays: the
  // episode that was asked for, else the last one watched, else the first one saved.
  const offlineDownload = useMemo(() => {
    if (movie) return undefined;
    const saved = downloads
      .filter(d => String(d.tmdbId) === String(id) && d.status === 'completed' && !!d.localUri && (!type || d.media_type === type))
      .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
    return saved.find(d => d.media_type === 'movie' || (d.season === season && d.episode === episode))
      ?? (initialEpisode ? undefined : saved[0]);
  }, [movie, downloads, id, type, season, episode, initialEpisode]);
  const playOffline = useCallback(() => {
    if (offlineDownload) router.replace({ pathname: '/local-player', params: { key: offlineDownload.key } } as any);
  }, [offlineDownload, router]);
  // Back online after failing to load: try again without being asked.
  const tmdbStatus = useTmdbStatusStore(s => s.status);
  const wasOfflineRef = useRef(false);
  useEffect(() => {
    if (tmdbStatus === 'offline') wasOfflineRef.current = true;
    else if (tmdbStatus === 'up' && wasOfflineRef.current) {
      wasOfflineRef.current = false;
      if (error) load();
    }
  }, [tmdbStatus, error]); // eslint-disable-line react-hooks/exhaustive-deps
  // Asked to play straight away (continue watching): do that rather than show an error.
  useEffect(() => {
    if (error && autoPlay === 'true') playOffline();
  }, [error, autoPlay, playOffline]);

  // ─── Loading skeleton ────────────────────────────────────────────────────
  if (loading || !movie) {
    return (
      <View style={[styles.container, { paddingTop: insets.top, backgroundColor: theme.colors.bg }]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <View style={[StyleSheet.absoluteFillObject, { backgroundColor: theme.colors.bg }]} />
        {/* Nav bar for back button even during loading */}
        <View style={[styles.navBar, { top: insets.top + 8, position: 'absolute', zIndex: 100 }]}>
          <TouchableOpacity style={styles.iconButton} onPress={handleBack}>
            <BlurView intensity={50} tint="dark" style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={24} color="#FFF" />
          </TouchableOpacity>
        </View>

        {error ? (
          <View style={[styles.container, { alignItems: 'center', justifyContent: 'center', padding: 40, backgroundColor: theme.colors.bg }]}>
            <Ionicons name="cloud-offline-outline" size={64} color={theme.colors.textMuted} />
            <Text style={[styles.title, { color: theme.colors.textPrimary, textAlign: 'center', marginTop: 20, fontSize: 20, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              {error}
            </Text>
            <TouchableOpacity 
              onPress={load} 
              style={{ marginTop: 30, backgroundColor: theme.colors.accent, paddingHorizontal: 30, paddingVertical: 12, borderRadius: 25 }}
            >
              <Text style={{ color: '#000', fontFamily: theme.typography.fontFamily.bodyBold }}>Retry</Text>
            </TouchableOpacity>
            {offlineDownload && (
              <TouchableOpacity onPress={playOffline} style={{ marginTop: 12, paddingHorizontal: 30, paddingVertical: 12 }}>
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }}>
                  {offlineDownload.media_type === 'tv'
                    ? `Play downloaded S${offlineDownload.season}:E${offlineDownload.episode}`
                    : 'Play download'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
            {/* Player skeleton */}
            <Skeleton width={width} height={PLAYER_HEIGHT} />
            {/* Controls bar skeleton */}
            <Skeleton width={width} height={54} style={{ marginTop: 0 }} />
            <View style={{ padding: 20, gap: 16 }}>
              <Skeleton width={200} height={36} borderRadius={8} />
              <Skeleton width={width - 40} height={18} borderRadius={6} />
              <Skeleton width={width - 40} height={80} borderRadius={8} />
            </View>
          </>
        )}
        <ThemeTransitionOverlay isDark={isDark} />
      </View>
    );
  }

  // ─── Main render ─────────────────────────────────────────────────────────
  return (
    <View style={[styles.container, { backgroundColor: theme.colors.bg }]}>
      <StatusBar style="light" />

      {/* Atmospheric blurred background */}
      {backdropSource && (
        <>
          <Image
            source={backdropSource}
            style={StyleSheet.absoluteFillObject}
            blurRadius={65}
            contentFit="cover"
            transition={300}
          />
          {/* Overlay for text contrast */}
          <View 
            style={[
              StyleSheet.absoluteFillObject, 
              { backgroundColor: isDark ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.75)' }
            ]} 
          />
        </>
      )}

      {/* ── Floating nav bar ── */}
      {!isPlayerFullscreen && (
        <Animated.View
          entering={FadeInUp.delay(100)}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          paddingTop: insets.top + 8,
          paddingBottom: 12,
          paddingHorizontal: 20,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 100,
        }}
      >
        <BlurView
          intensity={80}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        
        <TouchableOpacity style={styles.iconButton} onPress={handleBack}>
          <BlurView
            intensity={Platform.OS === 'ios' ? 50 : 120}
            tint="dark"
            style={StyleSheet.absoluteFill}
          />
          <Ionicons name="chevron-back" size={24} color="#FFF" />
        </TouchableOpacity>

        <View style={{ flexDirection: 'row', gap: 12 }}>
          {/* The button itself clips to its circle, so the BETA pill rides on this wrapper
              instead, where nothing cuts it off. */}
          <View>
          <TouchableOpacity style={styles.iconButton} onPress={handleDownload}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 50 : 120}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            {/* Progress ring when downloading */}
            {(dlStatus === 'downloading' || dlStatus === 'paused') && (
              <Svg width={40} height={40} style={{ position: 'absolute' }}>
                <Circle
                  cx={20} cy={20} r={16}
                  stroke="rgba(255,255,255,0.2)"
                  strokeWidth={2.5}
                  fill="none"
                />
                <Circle
                  cx={20} cy={20} r={16}
                  stroke={theme.colors.accent}
                  strokeWidth={2.5}
                  fill="none"
                  strokeDasharray={`${2 * Math.PI * 16}`}
                  strokeDashoffset={`${2 * Math.PI * 16 * (1 - dlProgress)}`}
                  strokeLinecap="round"
                  rotation="-90"
                  origin="20,20"
                />
              </Svg>
            )}
            {dlStatus === 'paused' ? (
              <Ionicons name="pause" size={20} color="#FFF" accessibilityLabel={`Download paused at ${Math.floor(dlProgress * 100)} percent`} />
            ) : dlStatus === 'downloading' ? (
              // Live percentage inside the ring; a queued or still-searching download has no
              // percentage yet, so it shows a small spinner instead of "0%".
              currentDownload?.stage === 'downloading' || currentDownload?.stage === 'finalizing' || dlProgress > 0 ? (
                <Text
                  style={styles.dlPercent}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  accessibilityLabel={`Downloading, ${Math.floor(dlProgress * 100)} percent`}
                >
                  {Math.floor(dlProgress * 100)}%
                </Text>
              ) : (
                <ActivityIndicator size="small" color="#FFF" accessibilityLabel="Preparing download" />
              )
            ) : (
              dlStatus === 'completed' || dlStatus === 'error' ? (
                <Ionicons
                  name={dlStatus === 'completed' ? 'checkmark-circle' : 'alert-circle'}
                  size={22}
                  color={dlStatus === 'completed' ? '#34C759' : '#FF3B30'}
                />
              ) : (
                <DownloadGlyph size={22} color="#FFF" />
              )
            )}
          </TouchableOpacity>
            <BetaTag
              compact
              color="#FFFFFF"
              style={{ position: 'absolute', bottom: -4, alignSelf: 'center', backgroundColor: 'rgba(10,8,18,0.85)' }}
            />
          </View>

          <TouchableOpacity style={styles.iconButton} onPress={handleFavorite}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 50 : 120}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            <Animated.View style={heartStyle}>
              <Ionicons
                name={isFavorite ? 'heart' : 'heart-outline'}
                size={24}
                color={isFavorite ? theme.colors.accent : '#FFF'}
              />
            </Animated.View>
          </TouchableOpacity>
        </View>
      </Animated.View>
      )}

      {/* ── Main Media Area (Player outside ScrollView for true fullscreen) ── */}
      {isPlaying && (
        <View
          style={
            isPlayerFullscreen
              ? styles.fullscreenPlayerWrapper
              : [styles.inlinePlayerWrapper, { marginTop: insets.top + 60 }]
          }
        >
          <VideoPlayer 
            tmdbId={movie.id} 
            imdbId={movie.imdb_id || movie.external_ids?.imdb_id}
            mediaType={mediaType}
            isAnime={isAnime}
            seasons={movie.seasons}
            isDark={isDark}
            accentColor={theme.colors.accent}
            title={movie.title || movie.name || 'Untitled'}
            posterPath={movie.poster_path}
            initialSeason={season}
            initialEpisode={episode}
            resumeProgress={resumeProgress ? parseInt(resumeProgress as string) : undefined}
            resumeProvider={resumeProvider as string | undefined}
            resumeProviderIndex={resumeProviderIndex ? parseInt(resumeProviderIndex as string) : undefined}
            isFullscreen={isPlayerFullscreen}
            onFullscreenChange={setIsPlayerFullscreen}
            airDate={unreleasedDate ?? undefined}
          />
        </View>
      )}

      {/* ── Scrollable content ── */}
      <Animated.ScrollView
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        style={isPlayerFullscreen ? { display: 'none' } : { flex: 1 }}
      >
        {/* Spacer so the content starts below nav bar when not playing */}
        {!isPlaying && <View style={{ height: insets.top + 80 }} />}

        {/* ── Poster when NOT playing ── */}
        {!isPlaying && (
          <Animated.View entering={FadeInDown.delay(80)}>
            <View style={{ alignItems: 'center', marginTop: 0, marginBottom: 0, paddingHorizontal: 40 }}>
              <AnimatedExpoImage
                source={{ uri: getImageUrl(movie.poster_path, 'w500') ?? undefined }}
                style={{ width: width * 0.55, height: width * 0.8, borderRadius: 20 }}
                contentFit="cover"
                // @ts-ignore
                sharedTransitionTag={`poster-${id}`}
              />
              <Text style={{ color: theme.colors.textPrimary, fontSize: 28, fontWeight: '900', fontFamily: theme.typography.fontFamily.bodyHeavy || theme.typography.fontFamily.hero, textAlign: 'center', marginTop: 24, letterSpacing: 0.5 }}>
                {movie.title || movie.name}
              </Text>
            </View>
          </Animated.View>
        )}

        {/* ── Info Content ── */}
        <View style={[styles.content, { backgroundColor: 'transparent' }]}>
          <Animated.View entering={FadeInDown.delay(200).springify()}>
            
            {/* Title — shown below providers when player is active */}
            {isPlaying && (
              <Text
                numberOfLines={2}
                style={{
                  color: theme.colors.textPrimary,
                  fontSize: 22,
                  fontFamily: theme.typography.fontFamily.bodyBold,
                  paddingHorizontal: 20,
                  paddingTop: 16,
                  paddingBottom: 4,
                  textAlign: 'center',
                }}
              >
                {movie.title || movie.name}
              </Text>
            )}

            {/* Metadata & Rating Row */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 24, marginTop: isPlaying ? 8 : 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="calendar-outline" size={13} color={theme.colors.textPrimary} />
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium, fontSize: 12 }}>
                  {/* Films carry their full release date — it is the thing you look for on
                      something that is not out yet; series keep the year. */}
                  {(mediaType === 'movie' && formatReleaseDate(movie.release_date))
                    || (movie.release_date || movie.first_air_date)?.split('-')[0]
                    || 'N/A'}
                </Text>
              </View>
              <Text style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.5 }}>|</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="time-outline" size={13} color={theme.colors.textPrimary} />
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium, fontSize: 12 }}>
                  {mediaType === 'tv' ? `${movie.number_of_seasons || 1} Seasons` : `${movie.runtime || '?'} min`}
                </Text>
              </View>
              <Text style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.5 }}>|</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="film-outline" size={13} color={theme.colors.textPrimary} />
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium, fontSize: 12 }}>
                  {movie.genres?.[0]?.name || 'Action'}
                </Text>
              </View>
              <Text style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.5 }}>|</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="star" size={13} color="#FF9500" />
                <Text style={{ color: '#FF9500', fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 12 }}>
                  {movie.vote_average?.toFixed(1) || '0.0'}
                </Text>
              </View>
            </View>

            {/* Action Buttons */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, marginBottom: 36 }}>
              {!isPlaying && (
                <TouchableOpacity 
                  onPress={() => { if (!notYetOut) setIsPlaying(true); }}
                  disabled={notYetOut}
                  style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.accent, paddingHorizontal: 36, paddingVertical: 14, borderRadius: 30, gap: 8, opacity: notYetOut ? 0.45 : 1 }}
                >
                  <Ionicons name={notYetOut ? 'calendar-outline' : 'play'} size={20} color="#FFF" />
                  <Text style={{ color: '#FFF', fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 16 }}>
                    {notYetOut ? 'Not released yet' : playLabel}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {searchBar && !isPlaying && !notYetOut && (
              <View style={{ alignSelf: 'center', width: 150, marginTop: -22, marginBottom: 26 }}>
                <SearchProgressBar done={searchBar.done} total={searchBar.total} color={theme.colors.accent} label="Checking servers" />
              </View>
            )}

            {/* Why Play is dead: it is not out yet. Says exactly when it will be. */}
            {notYetOut && !isPlaying && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: -24, marginBottom: 28 }}>
                <Ionicons name="calendar-outline" size={14} color={theme.colors.accent} />
                <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body, fontSize: 13, textAlign: 'center' }}>
                  {mediaType === 'tv' ? `S${season}:E${episode} airs on ` : 'Releases on '}
                  <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }}>
                    {formatReleaseDate(unreleasedDate)}
                  </Text>
                  {releaseCountdown(unreleasedDate) ? ` · ${releaseCountdown(unreleasedDate)}` : ''}
                </Text>
              </View>
            )}

            {/* Story Line */}
            <View style={{ marginBottom: 28 }}>
              <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 18, marginBottom: 12 }}>
                Story Line
              </Text>
              <Text 
                style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body, fontSize: 14, lineHeight: 22 }}
                numberOfLines={isOverviewExpanded ? undefined : 4}
              >
                {movie.overview}
              </Text>
              {movie.overview && movie.overview.length > 150 && (
                <TouchableOpacity onPress={() => setIsOverviewExpanded(!isOverviewExpanded)} style={{ marginTop: 4 }}>
                  <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 14 }}>
                    {isOverviewExpanded ? 'Less' : 'More'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* ── Cast & Crew ── */}
            {movie.credits?.cast?.length > 0 && (
              <View style={styles.castSection}>
                <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                  Cast &amp; Crew
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.castScroll}
                >
                  {movie.credits.cast.slice(0, 12).map((person: any) => (
                    <View key={person.id} style={styles.castCard}>
                      <View style={styles.castImageContainer}>
                        {person.profile_path ? (
                          <Image
                            source={{ uri: getImageUrl(person.profile_path, 'w500') as string }}
                            style={styles.castImage}
                            contentFit="cover"
                          />
                        ) : (
                          <View
                            style={[
                              styles.castPlaceholder,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(255,255,255,0.05)'
                                  : 'rgba(0,0,0,0.05)',
                              },
                            ]}
                          >
                            <Ionicons name="person" size={24} color={theme.colors.textMuted} />
                          </View>
                        )}
                      </View>
                      <Text
                        style={[styles.castName, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}
                        numberOfLines={1}
                      >
                        {person.name}
                      </Text>
                      <Text
                        style={[styles.castRole, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}
                        numberOfLines={1}
                      >
                        {person.character}
                      </Text>
                    </View>
                  ))}
                </ScrollView>
              </View>
            )}
          </Animated.View>
        </View>
      </Animated.ScrollView>
      <ThemeTransitionOverlay isDark={isDark} />
      <DownloadSheet
        visible={downloadSheetOpen}
        onClose={() => setDownloadSheetOpen(false)}
        target={downloadTarget}
      />
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Theme.colors.background,
  },

  // Nav bar
  navBar: {
    position: 'absolute',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 20,
    right: 20,
    zIndex: 100,
  },
  dlPercent: {
    color: '#FFF',
    fontSize: 11,
    fontFamily: 'Inter-Bold',
    fontVariant: ['tabular-nums'],
    width: 30,
    textAlign: 'center',
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    // Subtle shadow so buttons pop on any background
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 6,
  },

  // Info card
  content: {
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 40,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 20,
    marginBottom: 10,
    gap: 6,
  },
  typeBadgeText: {
    fontSize: 10,
    fontFamily: Theme.typography.fontFamily.bold,
    letterSpacing: 1.4,
  },
  title: {
    fontSize: Theme.typography.sizes.h1,
    fontFamily: Theme.typography.fontFamily.heavy,
    marginBottom: 12,
    lineHeight: 38,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
    flexWrap: 'wrap',
    gap: 8,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    gap: 4,
  },
  ratingText: {
    fontFamily: Theme.typography.fontFamily.bold,
    fontSize: 13,
  },
  metaText: {
    fontSize: Theme.typography.sizes.base,
  },
  genresRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 22,
  },
  genreChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  genreText: {
    fontSize: Theme.typography.sizes.small,
    fontFamily: Theme.typography.fontFamily.medium,
  },
  tagline: {
    fontStyle: 'italic',
    fontSize: Theme.typography.sizes.body,
    marginBottom: 14,
    lineHeight: 24,
  },
  overview: {
    fontSize: Theme.typography.sizes.body,
    lineHeight: 26,
    marginBottom: 32,
    opacity: 0.9,
  },

  // Cast
  castSection: {
    marginTop: 8,
    marginHorizontal: -20,
  },
  sectionTitle: {
    fontSize: Theme.typography.sizes.h3,
    fontFamily: Theme.typography.fontFamily.bold,
    marginBottom: 16,
    marginLeft: 20,
  },
  castScroll: {
    paddingHorizontal: 20,
    gap: 16,
  },
  castCard: {
    width: 82,
    alignItems: 'center',
  },
  castImageContainer: {
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    marginBottom: 8,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  castImage: {
    width: '100%',
    height: '100%',
  },
  castPlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  castName: {
    fontSize: 12,
    fontFamily: Theme.typography.fontFamily.bold,
    textAlign: 'center',
    marginBottom: 2,
  },
  castRole: {
    fontSize: 11,
    fontFamily: Theme.typography.fontFamily.regular,
    textAlign: 'center',
  },
  fullscreenPlayerWrapper: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
    zIndex: 999999,
  },
  inlinePlayerWrapper: {
    width: '100%',
    // No black fill here: the video frame inside paints its own black, and this wrapper also
    // covers the controls bar below it, which should show the screen's blurred backdrop the
    // same way the details section does.
    zIndex: 10,
  },
});
