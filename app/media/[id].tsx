import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState, useRef, useMemo } from 'react';
import {
  Dimensions,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Alert,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';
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
import { fetchMovieDetails, getImageUrl } from '../../api/tmdb';
import { useTmdbStatusStore } from '../../store/tmdbStatusStore';
import { VideoPlayer, PLAYER_HEIGHT } from '../../components/movies/VideoPlayer';
import { Skeleton } from '../../components/ui/Skeleton';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';
import { useAppStore } from '../../store/appStore';
import { useHistoryStore, historyMatches } from '../../store/historyStore';
import { useDownloadStore, buildDownloadKey, DownloadItem } from '../../store/downloadStore';
import { startDownload } from '../../store/downloadService';

const { width } = Dimensions.get('window');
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(autoPlay === 'true');
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);

  const isFavorite     = useAppStore(state => state.isFavorite(Number(id)));
  const toggleFavorite = useAppStore(state => state.toggleFavorite);

  const hasDownload = useDownloadStore(state => state.hasDownload);
  const downloads = useDownloadStore(state => state.downloads);

  // ── Unified watch history (online + offline plays share one entry) ──
  const histItem = useMemo(() => {
    const mt = type === 'tv' ? 'tv' : 'movie';
    const title = movie?.title || movie?.name;
    return historyList.find(h => historyMatches(h, String(id), title, mt));
  }, [historyList, id, movie, type]);

  // Restore last watched season/episode once per title (unless a deep link specified one)
  const restoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!histItem || type !== 'tv' || initialSeason || initialEpisode) return;
    if (restoredRef.current === String(id)) return;
    restoredRef.current = String(id);
    if (histItem.seasonNumber != null && histItem.episodeNumber != null) {
      setSeason(histItem.seasonNumber);
      setEpisode(histItem.episodeNumber);
    }
  }, [histItem, type, id, initialSeason, initialEpisode]);

  const savedNow = useMemo(() => {
    if (!histItem) return null;
    const rec = type === 'tv'
      ? (histItem.episodes?.[`s${season}e${episode}`]
          ?? (histItem.seasonNumber === season && histItem.episodeNumber === episode ? histItem : undefined))
      : histItem;
    return rec && rec.progress > 0 ? rec : null;
  }, [histItem, type, season, episode]);
  const finishedNow = !!savedNow && savedNow.duration > 0 && savedNow.progress / savedNow.duration >= 0.95;
  const canContinue = !!savedNow && savedNow.progress >= 10 && !finishedNow;
  const fmtResume = (sec: number) => {
    const m = Math.floor(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m >= 1 ? `${m} min` : `${Math.floor(sec)}s`;
  };
  const playLabel = canContinue
    ? (type === 'tv' ? `Continue S${season}:E${episode} · ${fmtResume(savedNow!.progress)}` : `Continue from ${fmtResume(savedNow!.progress)}`)
    : finishedNow ? 'Watch Again' : (type === 'tv' ? `Play S${season}:E${episode}` : 'Play');

  // Track download state for the current media
  const downloadKey = useMemo(() => {
    if (!movie) return '';
    return buildDownloadKey({ tmdbId: movie.id, mediaType: type as 'movie' | 'tv', season, episode });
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
      const mediaType = type === 'tv' ? 'tv' : 'movie';
      const data      = await fetchMovieDetails(Number(id), mediaType, controller.signal);
      if (data) {
        setMovie(data);
      } else {
        if (!controller.signal.aborted) {
          // Probe once on failure — the root-layout outage gate takes over
          // when TMDB is down. No polling; recheck only via Try Again/restart.
          const tmdb = useTmdbStatusStore.getState();
          const healthy = await tmdb.recheck();
          if (!healthy) {
            setError('TMDB is currently down. Tap Try Again to re-check.');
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
    const key = buildDownloadKey({ tmdbId: movie.id, mediaType: type as 'movie' | 'tv', season, episode });
    // If already downloading or completed, don't start again
    if (dlStatus === 'downloading') {
      Alert.alert('Downloading', 'This is already being downloaded. Check progress on the icon.');
      return;
    }
    if (dlStatus === 'completed' && currentDownload?.localUri) {
      Alert.alert('Already Downloaded', 'This item has been downloaded. Check your downloads page.');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // Fire-and-forget — the download runs in the background even if the user
    // navigates away from this screen. Errors are silently handled by the store.
    startDownload({
      tmdbId: movie.id,
      mediaType: type as 'movie' | 'tv',
      title: movie.title || movie.name,
      posterPath: movie.poster_path,
      season: type === 'tv' ? season : undefined,
      episode: type === 'tv' ? episode : undefined,
      imdbId: movie.imdb_id || movie.external_ids?.imdb_id,
    }).catch(() => {
      // Error is already written to the store; no alert needed since user
      // may have navigated away by now.
    });
  };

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
          <TouchableOpacity style={styles.iconButton} onPress={handleDownload}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 50 : 120}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
            {/* Progress ring when downloading */}
            {dlStatus === 'downloading' && (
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
            <Ionicons
              name={dlStatus === 'completed' ? 'checkmark-circle' : dlStatus === 'error' ? 'alert-circle' : 'cloud-download-outline'}
              size={22}
              color={dlStatus === 'completed' ? '#34C759' : dlStatus === 'error' ? '#FF3B30' : '#FFF'}
            />
          </TouchableOpacity>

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
            mediaType={type as 'movie' | 'tv'}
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
                  {(movie.release_date || movie.first_air_date)?.split('-')[0] || 'N/A'}
                </Text>
              </View>
              <Text style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.5 }}>|</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="time-outline" size={13} color={theme.colors.textPrimary} />
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium, fontSize: 12 }}>
                  {type === 'tv' ? `${movie.number_of_seasons || 1} Seasons` : `${movie.runtime || '?'} min`}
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
                  onPress={() => setIsPlaying(true)}
                  style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.accent, paddingHorizontal: 36, paddingVertical: 14, borderRadius: 30, gap: 8 }}
                >
                  <Ionicons name="play" size={20} color="#FFF" />
                  <Text style={{ color: '#FFF', fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 16 }}>{playLabel}</Text>
                </TouchableOpacity>
              )}
            </View>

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
    backgroundColor: '#000',
    zIndex: 10,
  },
});
