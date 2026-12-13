import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  FadeInDown,
  FadeInUp,
  FadeOutUp,
  interpolate,
  interpolateColor,
  runOnJS,
  SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScrollContext } from '../../constants/ScrollContext';
import { useTheme } from '../../constants/ThemeContext';

import { discoverMovies, fetchGenres, fetchTrendingMovies, Genre, Movie } from '../../api/tmdb';
import { useTmdbStatusStore } from '../../store/tmdbStatusStore';
import { LanguageSubPage } from '../../components/movies/LanguageSubPage';
import { MovieCard } from '../../components/movies/MovieCard';
import { PlatformSubPage } from '../../components/movies/PlatformSubPage';
import { CinematicBackground } from '../../components/ui/CinematicBackground';
import { Skeleton } from '../../components/ui/Skeleton';
import { WatchPartyModal } from '../../components/WatchPartyModal';
import { Theme } from '../../constants/theme';
import { useThemeStore } from '../../themes';
import { useAppStore } from '../../store/appStore';
import { useThemeTransitionStore } from '../../store/themeTransitionStore';
import { PROVIDERS } from '../provider/[slug]';
import { HeroCarousel } from '../../components/ui/HeroCarousel';
import { ContinueWatchingRow } from '../../components/movies/ContinueWatchingRow';
import { LinkDevicesSheet } from '../../components/ui/LinkDevicesSheet';



const { width: SCREEN_WIDTH } = Dimensions.get('window');
const HOME_CACHE_KEY = 'HOME_BASE_ROWS_V1';
const HOME_ROW_TIMEOUT_MS = 8000;

type LoadDataOptions = {
  skipGenreRows?: boolean;
  forceGenreRows?: boolean;
};

const HorizontalScrollItem = React.memo(({
  movie, index, scrollX, itemWidth, itemHeight
}: {
  movie: Movie, index: number, scrollX: SharedValue<number>, itemWidth: number, itemHeight: number
}) => {
  const ITEM_MARGIN = 16;
  const FULL_ITEM_WIDTH = itemWidth + ITEM_MARGIN;

  const animatedStyle = useAnimatedStyle(() => {
    const SCALING_WIDTH = Platform.OS === 'web' ? Math.min(SCREEN_WIDTH, 1200) : SCREEN_WIDTH;
    const position = (index * FULL_ITEM_WIDTH) - scrollX.value;
    const distanceFromCenter = Math.abs(position - (SCALING_WIDTH / 2) + (itemWidth / 2));

    const scale = interpolate(
      distanceFromCenter,
      [0, FULL_ITEM_WIDTH * 2],
      [1, 0.95],
      Extrapolation.CLAMP
    );

    return {
      transform: [{ scale }],
    };
  });

  return (
    <Animated.View style={animatedStyle}>
      <MovieCard movie={movie} width={itemWidth} height={itemHeight} index={index} />
    </Animated.View>
  );
});

const HorizontalAnimatedList = React.memo(({
  title, movies, loading = false, itemWidth = 176, itemHeight = 264, autoScroll = false
}: {
  title: string, movies: Movie[], loading?: boolean, itemWidth?: number, itemHeight?: number, autoScroll?: boolean
}) => {
  const scrollX = useSharedValue(0);
  const theme = useTheme();
  const ITEM_MARGIN = 16;
  const FULL_ITEM_WIDTH = itemWidth + ITEM_MARGIN;
  const flatListRef = useRef<any>(null);
  const isInteracting = useRef(false);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollX.value = event.contentOffset.x;
  });

  const isRowLoading = loading && (!movies || movies.length === 0);
  const autoScrollTimerRef = useRef<any>(null);

  const scheduleNextScroll = useCallback((delay = 3000) => {
    if (!autoScroll || isRowLoading || !movies || movies.length === 0) return;

    if (autoScrollTimerRef.current) {
      clearTimeout(autoScrollTimerRef.current);
    }

    autoScrollTimerRef.current = setTimeout(() => {
      if (isInteracting.current) return;

      let currentIdx = Math.round(scrollX.value / FULL_ITEM_WIDTH);
      currentIdx += 1;
      const maxIdx = movies.length - 1;
      if (currentIdx > maxIdx) currentIdx = 0;

      flatListRef.current?.scrollToOffset({
        offset: currentIdx * FULL_ITEM_WIDTH,
        animated: true,
      });

      scheduleNextScroll(3000);
    }, delay);
  }, [autoScroll, isRowLoading, movies, FULL_ITEM_WIDTH, scrollX]);

  const handleInteractionStart = () => {
    isInteracting.current = true;
    if (autoScrollTimerRef.current) {
      clearTimeout(autoScrollTimerRef.current);
    }
  };

  const handleInteractionEnd = () => {
    isInteracting.current = false;
    scheduleNextScroll(3000);
  };

  useEffect(() => {
    scheduleNextScroll(3000);
    return () => {
      if (autoScrollTimerRef.current) clearTimeout(autoScrollTimerRef.current);
    };
  }, [scheduleNextScroll]);

  // Do not render empty rows if we are no longer loading
  if (!isRowLoading && (!movies || movies.length === 0)) {
    return (
      <View style={styles.listContainer}>
        <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>{title}</Text>
        <View style={{ height: itemHeight, justifyContent: 'center', alignItems: 'center', marginHorizontal: 20, backgroundColor: theme.colors.surfaceHighlight, borderRadius: 16 }}>
          <Ionicons name="cloud-offline-outline" size={32} color={theme.colors.textMuted} />
          <Text style={{ color: theme.colors.textSecondary, marginTop: 8, fontFamily: Theme.typography.fontFamily.medium }}>
            Failed to load
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.listContainer}>
      <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>{title}</Text>
      <Animated.FlatList
        ref={flatListRef}
        onTouchStart={handleInteractionStart}
        onTouchEnd={handleInteractionEnd}
        onScrollBeginDrag={handleInteractionStart}
        onScrollEndDrag={handleInteractionEnd}
        onMomentumScrollBegin={handleInteractionStart}
        onMomentumScrollEnd={handleInteractionEnd}
        data={isRowLoading ? Array.from({ length: 6 }) : (movies as any[])}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        onScroll={onScroll}
        scrollEventThrottle={16}
        snapToInterval={FULL_ITEM_WIDTH}
        decelerationRate="fast"
        keyExtractor={(item: any, index: number) => item?.id ? `${item.id}-${index}` : `skeleton-${index}`}
        renderItem={({ item, index }: { item: any, index: number }) =>
          isRowLoading ? (
            <Skeleton width={itemWidth} height={itemHeight} borderRadius={16} style={{ marginRight: ITEM_MARGIN }} />
          ) : (
            <HorizontalScrollItem
              movie={item as Movie}
              index={index}
              scrollX={scrollX}
              itemWidth={itemWidth}
              itemHeight={itemHeight}
            />
          )
        }
        removeClippedSubviews={Platform.OS === 'android'}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={3}
      />
    </View>
  );
});

const ProvidersRow = React.memo(() => {
  const router = useRouter();
  const theme = useTheme();
  const isDarkMode = useAppStore(state => state.isDarkMode);

  return (
    <View style={styles.listContainer}>
      <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>Browse By Platform</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.providersScroll}
      >
        {PROVIDERS.map((provider, idx) => (
          <Animated.View key={provider.slug} entering={FadeInDown.delay(idx * 60).duration(350)}>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                useAppStore.getState().setActivePlatform(provider.slug);
              }}
              style={styles.providerTile}
            >
              {provider.logoUrl ? (
                <View style={[styles.providerLogoContainer, { backgroundColor: provider.logoBgColor || provider.accentColor }]}>
                  <Image
                    source={{ uri: provider.logoUrl }}
                    style={styles.providerLogo}
                    contentFit="contain"
                    transition={200}
                  />
                </View>
              ) : (
                <View style={styles.providerFallback}>
                  <Text style={styles.providerEmoji}>{provider.emoji}</Text>
                  <Text style={[styles.providerLabel, { color: isDarkMode ? '#FFF' : '#333' }]} numberOfLines={1}>
                    {provider.label}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </Animated.View>
        ))}
      </ScrollView>
    </View>
  );
});

const RefreshingIndicator = () => {
  const rotation = useSharedValue(0);
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  const filmOffset = useSharedValue(0);

  useEffect(() => {
    rotation.value = withRepeat(
      withTiming(360, { duration: 1500, easing: Easing.bezier(0.4, 0, 0.2, 1) }),
      -1,
      false
    );
    filmOffset.value = withRepeat(
      withTiming(-14, { duration: 800, easing: Easing.linear }),
      -1,
      false
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { rotate: `${rotation.value}deg` }
      ]
    };
  });

  const filmAnimationStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: filmOffset.value }]
  }));

  return (
    <Animated.View
      entering={FadeInUp.duration(300)}
      exiting={FadeOutUp.duration(300)}
      style={[
        styles.refreshingBanner,
        {
          top: insets.top + 20,
          backgroundColor: isDark ? 'rgba(30, 30, 40, 0.92)' : 'rgba(255, 255, 255, 0.95)',
          borderColor: isDark ? 'rgba(139, 92, 246, 0.3)' : 'rgba(139, 92, 246, 0.15)',
        }
      ]}
    >
      <View style={styles.reelContainer}>
        <Animated.View style={animatedStyle}>
          <MaterialCommunityIcons name="movie-roll" size={24} color={theme.colors.primary} />
        </Animated.View>
        <View style={{ width: 26, overflow: 'hidden', marginLeft: 8 }}>
          <Animated.View style={[{ flexDirection: 'row', gap: 4 }, filmAnimationStyle]}>
            {[1, 2, 3, 4, 5, 6, 7].map(i => (
              <View key={i} style={[styles.miniHole, { backgroundColor: theme.colors.primary + '33' }]} />
            ))}
          </Animated.View>
        </View>
      </View>
    </Animated.View>
  );
};

const ThemeToggleButton = ({ isDark, toggle }: { isDark: boolean, toggle: () => void }) => {
  const theme = useTheme();
  const startTransition = useThemeTransitionStore(s => s.startTransition);
  const transition = useSharedValue(isDark ? 1 : 0);

  useEffect(() => {
    transition.value = withSpring(isDark ? 1 : 0, {
      damping: 15,
      stiffness: 120,
      mass: 0.8,
    });
  }, [isDark]);

  const animatedContainerStyle = useAnimatedStyle(() => {
    const backgroundColor = interpolateColor(
      transition.value,
      [0, 1],
      ['rgba(0,0,0,0.06)', 'rgba(255,255,255,0.12)']
    );

    // Rotate the container for a dynamic feel
    const rotate = interpolate(
      transition.value,
      [0, 1],
      [0, 180]
    );

    return {
      backgroundColor,
      transform: [{ rotate: `${rotate}deg` }]
    };
  });

  const sunStyle = useAnimatedStyle(() => {
    const opacity = interpolate(transition.value, [0, 0.5, 1], [0, 0, 1]);
    const scale = interpolate(transition.value, [0, 0.7, 1], [0.3, 0.5, 1]);
    const rotate = interpolate(transition.value, [0, 1], [-90, 0]);

    return {
      opacity,
      transform: [{ scale }, { rotate: `${rotate}deg` }],
      position: 'absolute',
    };
  });

  const moonStyle = useAnimatedStyle(() => {
    const opacity = interpolate(transition.value, [0, 0.5, 1], [1, 0, 0]);
    const scale = interpolate(transition.value, [0, 0.3, 1], [1, 0.5, 0.3]);
    const rotate = interpolate(transition.value, [0, 1], [0, 90]);

    return {
      opacity,
      transform: [{ scale }, { rotate: `${rotate}deg` }],
      position: 'absolute',
    };
  });

  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        // Capture current bg BEFORE the change so the overlay matches what's on screen.
        // _layout.tsx will: fade in overlay → call toggle() → fade out overlay.
        startTransition(toggle, theme.colors.bg);
      }}
      activeOpacity={0.8}
    >
      <Animated.View style={[styles.headerIconBtn, animatedContainerStyle]}>
        <Animated.View style={[sunStyle, { position: 'absolute', alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name="sunny" size={20} color="#FFD700" />
        </Animated.View>
        <Animated.View style={[moonStyle, { position: 'absolute', alignItems: 'center', justifyContent: 'center' }]}>
          <Ionicons name="moon" size={20} color={isDark ? '#FFF' : '#333'} />
        </Animated.View>
      </Animated.View>
    </TouchableOpacity>
  );
};

// ── Watch Party Button with self-contained premium micro-animations ──
const WatchPartyButton = ({ onPress }: { onPress: () => void }) => {
  const theme = useTheme();
  
  // Internal diagonal shimmer translation
  const shimmerTranslateX = useSharedValue(-60);

  // Smooth floating and breathing micro-animations for the icon itself
  const iconTranslateY = useSharedValue(0);
  const iconScale = useSharedValue(1);

  useEffect(() => {
    // 1. Shimmer loop: sweeps across the button, then pauses for 1.8 seconds
    shimmerTranslateX.value = withRepeat(
      withSequence(
        withTiming(-60, { duration: 0 }),
        withTiming(60, { duration: 1200, easing: Easing.out(Easing.quad) }),
        withTiming(60, { duration: 1800 })
      ),
      -1,
      false
    );

    // 2. Floating / Breathing icon loop: floats up and slightly scales up, then reverses
    iconTranslateY.value = withRepeat(
      withTiming(-3, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
    iconScale.value = withRepeat(
      withTiming(1.08, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, []);

  const shimmerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: shimmerTranslateX.value },
      { rotate: '25deg' }
    ],
  }));

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: iconTranslateY.value },
      { scale: iconScale.value }
    ],
  }));

  return (
    <TouchableOpacity
      onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onPress(); }}
      activeOpacity={0.8}
    >
      <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
        {/* Core button with overflow hidden to perfectly clip the shimmer highlight */}
        <View style={[
          styles.categoryAction, 
          { 
            backgroundColor: `${theme.colors.primary}33`,
            overflow: 'hidden',
            position: 'relative'
          }
        ]}>
          {/* Outer soft shimmer bar */}
          <Animated.View style={[
            {
              position: 'absolute',
              width: 15,
              height: 60,
              backgroundColor: 'rgba(255, 255, 255, 0.15)',
              top: -12,
              left: 2,
            },
            shimmerStyle
          ]} />
          
          {/* Inner bright accent shimmer bar */}
          <Animated.View style={[
            {
              position: 'absolute',
              width: 6,
              height: 60,
              backgroundColor: 'rgba(255, 255, 255, 0.35)',
              top: -12,
              left: 10,
            },
            shimmerStyle
          ]} />

          {/* Animated Core Icon */}
          <Animated.View style={iconStyle}>
            <Ionicons name="people" size={20} color={theme.colors.primary} />
          </Animated.View>
        </View>
      </View>
    </TouchableOpacity>
  );
};

export default function HomeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const isDarkMode = useThemeStore(state => state.isDark);
  const toggleDarkMode = () => {
    useThemeStore.getState().toggleDark();
    useAppStore.getState().toggleDarkMode();
  };
  const [trending, setTrending] = useState<Movie[]>([]);
  const [recommended, setRecommended] = useState<Movie[]>([]);
  const [discover, setDiscover] = useState<Movie[]>([]);
  const [genreResults, setGenreResults] = useState<{ genre: Genre, movies: Movie[] }[]>([]);
  const [allGenres, setAllGenres] = useState<Genre[]>([]);
  const [loading, setLoading] = useState(true);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [recommendedLoading, setRecommendedLoading] = useState(true);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [watchPartyVisible, setWatchPartyVisible] = useState(false);
  const [linkDevicesVisible, setLinkDevicesVisible] = useState(false);
  const [hasHydrated, setHasHydrated] = useState(() => useAppStore.persist.hasHydrated());

  const selectedGenreIds = useAppStore(state => state.selectedGenreIds);
  const selectedLanguageIds = useAppStore(state => state.selectedLanguageIds);
  const activePlatform = useAppStore(state => state.activePlatform);
  const setActivePlatform = useAppStore(state => state.setActivePlatform);
  const activeLanguage = useAppStore(state => state.activeLanguage);
  const setActiveLanguage = useAppStore(state => state.setActiveLanguage);
  const insets = useSafeAreaInsets();

  const genreResultsRef = useRef(genreResults);
  const loadRequestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const baseRowsRef = useRef({ trending, recommended, discover });

  useEffect(() => {
    genreResultsRef.current = genreResults;
  }, [genreResults]);

  useEffect(() => {
    baseRowsRef.current = { trending, recommended, discover };
  }, [trending, recommended, discover]);

  // Global cancellation for this screen
  const cancelAllRequests = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Screen is focused, do nothing special here (data is loaded via loadData)
      return () => {
        // Screen is blurred (e.g. navigated to details page), cancel all pending fetches immediately!
        // This is CRITICAL for cellular performance so the background Home rows
        // don't starve the connection pool for the new screen.
        cancelAllRequests();
      };
    }, [cancelAllRequests])
  );

  const getCacheSignature = () => JSON.stringify({
    genres: selectedGenreIds,
    languages: selectedLanguageIds
  });
  const selectionSignatureRef = useRef(getCacheSignature());

  useEffect(() => {
    selectionSignatureRef.current = getCacheSignature();
  }, [JSON.stringify(selectedGenreIds), JSON.stringify(selectedLanguageIds)]);

  const restoreBaseRowsFromCache = async () => {
    try {
      const raw = await AsyncStorage.getItem(HOME_CACHE_KEY);
      if (!raw) return;

      const cached = JSON.parse(raw);
      if (cached.signature !== getCacheSignature()) return;

      // Only restore non-empty arrays to avoid showing "Failed to load" from stale poisoned cache
      if (Array.isArray(cached.trending) && cached.trending.length > 0) setTrending(cached.trending);
      if (Array.isArray(cached.recommended) && cached.recommended.length > 0) setRecommended(cached.recommended);
      if (Array.isArray(cached.discover) && cached.discover.length > 0) setDiscover(cached.discover);
      setLoading(false);
    } catch {
      // Cache is only an optimistic cellular fast path.
    }
  };

  const saveBaseRowsToCache = (patch: Partial<typeof baseRowsRef.current>) => {
    // Only merge in non-empty arrays so we don't overwrite valid cached rows with empty ones
    const filteredPatch: Partial<typeof baseRowsRef.current> = {};
    if (patch.trending && patch.trending.length > 0) filteredPatch.trending = patch.trending;
    if (patch.recommended && patch.recommended.length > 0) filteredPatch.recommended = patch.recommended;
    if (patch.discover && patch.discover.length > 0) filteredPatch.discover = patch.discover;

    if (Object.keys(filteredPatch).length === 0) return; // Nothing valid to save

    const next = { ...baseRowsRef.current, ...filteredPatch };
    baseRowsRef.current = next;

    AsyncStorage.setItem(HOME_CACHE_KEY, JSON.stringify({
      signature: getCacheSignature(),
      savedAt: Date.now(),
      ...next
    })).catch(() => { });
  };

  const loadData = async (isRefresh = false, isBackground = false, options: LoadDataOptions = {}) => {
    // 1. Cancel any existing requests first
    cancelAllRequests();

    const requestId = ++loadRequestIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const { signal } = controller;

    const isStale = () => requestId !== loadRequestIdRef.current || signal.aborted;
    const requestSignature = getCacheSignature();
    const canApplyResult = () => requestSignature === selectionSignatureRef.current && !signal.aborted;

    if (!isRefresh && !isBackground) {
      setTrendingLoading(true);
      setRecommendedLoading(true);
      setDiscoverLoading(true);
      setLoading(true);
      restoreBaseRowsFromCache();
    }

    try {
      const randPage = () => Math.floor(Math.random() * 5) + 1;
      const shuffle = (array: any[]) => [...array].sort(() => Math.random() - 0.5);

      const applyTrending = (movies: Movie[] | null) => {
        if (!isStale()) setTrendingLoading(false);
        if (!movies || movies.length === 0 || !canApplyResult()) return;
        const next = shuffle(movies);
        setTrending(next);
        saveBaseRowsToCache({ trending: next });
      };
      const applyRecommended = (movies: Movie[] | null) => {
        if (!isStale()) setRecommendedLoading(false);
        if (!movies || movies.length === 0 || !canApplyResult()) return;
        const next = shuffle(movies);
        setRecommended(next);
        saveBaseRowsToCache({ recommended: next });
      };
      const applyDiscover = (movies: Movie[] | null) => {
        if (!isStale()) setDiscoverLoading(false);
        if (!movies || movies.length === 0 || !canApplyResult()) return;
        const next = shuffle(movies);
        setDiscover(next);
        saveBaseRowsToCache({ discover: next });
      };

      let missingGenreIds = selectedGenreIds;
      let hasNoMissingBackgroundGenres = false;
      if (isBackground && !options.forceGenreRows) {
        missingGenreIds = selectedGenreIds.filter(id => !genreResultsRef.current.some(g => g.genre.id === id));
        hasNoMissingBackgroundGenres = missingGenreIds.length === 0;
      }

      let genres = allGenres;
      const needsGenres = missingGenreIds.length > 0 && genres.length === 0;

      if (!isBackground) {
        const requests = [
          fetchTrendingMovies(randPage(), signal),
          selectedGenreIds.length === 0 && selectedLanguageIds.length === 0
            ? fetchTrendingMovies(randPage(), signal)
            : discoverMovies(selectedGenreIds, randPage(), selectedLanguageIds, signal),
          discoverMovies([], randPage(), selectedLanguageIds, signal),
          needsGenres ? fetchGenres(signal) : Promise.resolve(genres),
          ...missingGenreIds.map(id => discoverMovies([id], randPage(), selectedLanguageIds, signal))
        ];

        const results = await Promise.allSettled(requests);
        if (isStale()) return;

        if (results[0].status === 'fulfilled') applyTrending(results[0].value as Movie[]);
        setTrendingLoading(false);
        setLoading(false); // First paint ready

        if (results[1].status === 'fulfilled') applyRecommended(results[1].value as Movie[]);
        setRecommendedLoading(false);

        if (results[2].status === 'fulfilled') applyDiscover(results[2].value as Movie[]);
        setDiscoverLoading(false);

        if (needsGenres && results[3].status === 'fulfilled' && Array.isArray(results[3].value)) {
          genres = results[3].value as Genre[];
          if (genres.length > 0) setAllGenres(genres);
        }

        const allProcessed: { genre: any, movies: any[] }[] = [];
        for (let i = 0; i < missingGenreIds.length; i++) {
          const id = missingGenreIds[i];
          const res = results[4 + i];
          if (res.status === 'fulfilled') {
            const gName = genres.find(g => g.id === id);
            const rawMovies = res.value;
            const pureMovies = rawMovies.filter((m: any) => m.genre_ids.length === 1 && m.genre_ids.includes(id));
            const primaryMovies = rawMovies.filter((m: any) => m.genre_ids[0] === id && m.genre_ids.length > 1);

            let finalMovies = [...pureMovies, ...primaryMovies].slice(0, 15);
            if (finalMovies.length < 5) {
              finalMovies = rawMovies.filter((m: any) => m.genre_ids.includes(id)).slice(0, 15);
            }

            allProcessed.push({
              genre: gName || { id, name: 'Unknown' },
              movies: finalMovies
            });
          }
        }
        setGenreResults(allProcessed);

      } else {
        // Background mode: fetch recommended + any missing genre rows in parallel
        const genreRequests = missingGenreIds.map(id => discoverMovies([id], randPage(), selectedLanguageIds, signal));
        const [rData, ...genreResponses] = await Promise.all([
          discoverMovies(selectedGenreIds, randPage(), selectedLanguageIds, signal).catch(() => null),
          ...genreRequests.map(r => r.catch(() => null))
        ]);
        if (isStale()) return;

        applyRecommended(rData);

        if (missingGenreIds.length > 0) {
          // Resolve genre names if needed
          if (needsGenres) {
            try {
              const fetchedGenres = await fetchGenres(signal);
              if (!isStale() && Array.isArray(fetchedGenres) && fetchedGenres.length > 0) {
                genres = fetchedGenres;
                setAllGenres(fetchedGenres);
              }
            } catch { }
          }

          const newResults: { genre: any, movies: any[] }[] = [...genreResultsRef.current];
          for (let i = 0; i < missingGenreIds.length; i++) {
            const id = missingGenreIds[i];
            const rawMovies = genreResponses[i];
            if (!rawMovies || !Array.isArray(rawMovies)) continue;

            const gName = genres.find(g => g.id === id);
            const pureMovies = rawMovies.filter((m: any) => m.genre_ids.length === 1 && m.genre_ids.includes(id));
            const primaryMovies = rawMovies.filter((m: any) => m.genre_ids[0] === id && m.genre_ids.length > 1);

            let finalMovies = [...pureMovies, ...primaryMovies].slice(0, 15);
            if (finalMovies.length < 5) {
              finalMovies = rawMovies.filter((m: any) => m.genre_ids.includes(id)).slice(0, 15);
            }

            // Replace or add
            const existingIdx = newResults.findIndex(r => r.genre.id === id);
            const entry = { genre: gName || { id, name: 'Unknown' }, movies: finalMovies };
            if (existingIdx >= 0) {
              newResults[existingIdx] = entry;
            } else {
              newResults.push(entry);
            }
          }

          if (!isStale()) setGenreResults(newResults);
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      console.error('Error loading home data:', error);
    } finally {
      if (!isRefresh && !isBackground && !isStale()) {
        setLoading(false);

        // ── TMDB outage probe (event-driven, never polled) ──────────────────
        // Only when the initial foreground load produced nothing at all AND
        // nothing is cached: probe once. If the API is down, the root-layout
        // gate blocks the whole app. Re-check happens only via the gate's
        // "Try Again" button or an app restart.
        if (
          baseRowsRef.current.trending.length === 0 &&
          baseRowsRef.current.recommended.length === 0 &&
          baseRowsRef.current.discover.length === 0
        ) {
          const state = useTmdbStatusStore.getState();
          if (state.status !== 'down') {
            state.recheck();
          }
        }
      }
    }
  };

  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const prevLangIdsRef = useRef(JSON.stringify(selectedLanguageIds));

  // Keep the latest loadData in a ref so recovery always uses current filters
  const loadDataRef = useRef(loadData);
  useEffect(() => { loadDataRef.current = loadData; });

  // When TMDB recovers (gate "Try Again" succeeded), reload all home rows
  useEffect(() => {
    useTmdbStatusStore.getState().registerRecovery(() => loadDataRef.current(false, false));
    return () => useTmdbStatusStore.getState().registerRecovery(null);
  }, []);

  useEffect(() => {
    if (hasHydrated) return;
    if (useAppStore.persist.hasHydrated()) {
      setHasHydrated(true);
      return;
    }

    const unsubscribe = useAppStore.persist.onFinishHydration(() => {
      setHasHydrated(true);
    });

    const fallbackTimer = setTimeout(() => {
      setHasHydrated(true);
    }, 1200);

    return () => {
      clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, [hasHydrated]);

  useEffect(() => {
    if (!hasHydrated) return;

    const langChanged = prevLangIdsRef.current !== JSON.stringify(selectedLanguageIds);
    prevLangIdsRef.current = JSON.stringify(selectedLanguageIds);

    if (isFirstLoad) {
      loadData();
      // Probe TMDB health IN PARALLEL with the data load. If the API is down,
      // the gate appears as soon as this returns (≤6s) — we don't wait for the
      // home requests (which retry for ~45s during an outage) to drain first.
      const tmdb = useTmdbStatusStore.getState();
      if (tmdb.status === 'unknown') tmdb.recheck();
      setIsFirstLoad(false);
    } else if (Platform.OS !== 'web') {
      if (langChanged) {
        // Force full silent refresh to update all native rows with new language filters
        loadData(false, false);
      } else {
        // Instantly drop unselected local row data perfectly in sync
        setGenreResults(prev => prev.filter(row => selectedGenreIds.includes(row.genre.id)));

        // Immediately fetch the background rows, forcing genre rows to be fetched for new genres
        loadData(false, true, { forceGenreRows: true });
      }
    }
  }, [hasHydrated, JSON.stringify(selectedGenreIds), JSON.stringify(selectedLanguageIds)]);

  // Handle auto-opening platform if it was selected in onboarding but not yet active
  useEffect(() => {
    const selectedPlatforms = useAppStore.getState().selectedPlatformIds;
    if (selectedPlatforms.length > 0 && !activePlatform) {
      setActivePlatform(selectedPlatforms[0]);
    }
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData(true);
    setRefreshing(false);
  };

  const { scrollY } = useScrollContext();
  const pullDownY = useSharedValue(0);
  const isRefreshingHandled = useSharedValue(false);

  const onMainScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const scrollRef = useRef<any>(null);

  const triggerHaptic = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => { });
  };



  const animatedContentStyle = useAnimatedStyle(() => {
    const iosCounteract = scrollY.value < 0 ? scrollY.value * 0.45 : 0;
    return {
      transform: [{
        translateY: Platform.OS === 'android' ? Math.max(0, pullDownY.value) : iosCounteract
      }]
    };
  });

  // Virtualized List Data
  const listItems = React.useMemo(() => {
    const items: any[] = [
      { id: 'header', type: 'header' },
      { id: 'hero', type: 'hero' },
      // Straight after the hero: picking something back up beats being recommended something new.
      // The row renders nothing at all when there is nothing in progress.
      { id: 'continue', type: 'continue' },
      { id: 'rec', type: 'row', title: selectedGenreIds.length > 0 ? "Recommended For You" : "Recommended", movies: recommended, w: 140, h: 210, rowLoading: recommendedLoading },
      { id: 'trend', type: 'row', title: "Trending Now", movies: trending.slice(0, 15), w: 140, h: 210, rowLoading: trendingLoading },
      { id: 'providers', type: 'providers' },
    ];

    selectedGenreIds.forEach((id, idx) => {
      const activeRow = genreResults.find(g => g.genre.id === id);

      if (activeRow) {
        // Display fulfilled data accurately aligned
        items.push({
          id: `genre-${activeRow.genre.id}`,
          type: 'row',
          title: `${activeRow.genre.name} Originals`,
          movies: activeRow.movies,
          w: 140,
          h: 210,
          rowLoading: false
        });
      } else {
        // Show row-specific local loading skeleton while preserving others
        const fallbackTitle = allGenres.find(g => g.id === id)?.name || 'Loading';
        items.push({
          id: `skeleton-genre-${id}-${idx}`,
          type: 'row',
          title: `${fallbackTitle} Originals`,
          movies: [], // Empty movies flag automatically transforms to Skeleton locally
          w: 140,
          h: 210,
          rowLoading: true
        });
      }
    });

    return items;
  }, [recommended, discover, trending, genreResults, selectedGenreIds, allGenres, recommendedLoading, discoverLoading, trendingLoading]);

  const renderItem = (item: any) => {
    if (item.type === 'header') {
      return (
        <View key={item.id} style={[styles.header, { marginTop: 20, justifyContent: 'space-between' }]}>
          <Text style={[styles.greeting, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>Explore</Text>
          <View style={[styles.headerActions, { flexDirection: 'row', gap: 12, alignItems: 'center' }]}>
            <WatchPartyButton onPress={() => setWatchPartyVisible(true)} />
            <ThemeToggleButton isDark={isDarkMode} toggle={toggleDarkMode} />
            <TouchableOpacity onPress={() => router.push('/onboarding')} style={[styles.categoryAction, { backgroundColor: theme.colors.surface, borderRadius: 20 }]}>
              <Ionicons name="options-outline" size={20} color={theme.colors.textPrimary} />
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    if (item.type === 'hero') {
      if (trendingLoading && trending.length === 0) {
        return (
          <View key="hero-skeleton" style={{ paddingHorizontal: 20, marginBottom: 24 }}>
            <Skeleton width="100%" height={380} borderRadius={24} />
          </View>
        );
      }
      return <HeroCarousel key="hero" movies={trending.slice(0, 6)} />;
    }

    if (item.type === 'continue') {
      return <ContinueWatchingRow key="continue" />;
    }

    if (item.type === 'providers') {
      return <ProvidersRow key="providers" />;
    }

    return (
      <HorizontalAnimatedList
        key={item.id}
        title={item.title}
        movies={item.movies}
        loading={item.rowLoading !== undefined ? item.rowLoading : loading}
        itemWidth={item.w}
        itemHeight={item.h}
        autoScroll={item.autoScroll}
      />
    );
  };
  return (
    <CinematicBackground>
      {refreshing && <RefreshingIndicator />}
      <Animated.ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        onScroll={onMainScroll}
        scrollEventThrottle={16}
        overScrollMode="always"
        bounces={true}
        contentContainerStyle={{ paddingBottom: 120, paddingTop: insets.top }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Platform.OS === 'ios' ? 'transparent' : theme.colors.accent}
            colors={[theme.colors.accent]}
            progressBackgroundColor={theme.colors.surface}
          />
        }
      >
        <Animated.View style={[animatedContentStyle, Platform.OS === 'web' && { maxWidth: 1200, alignSelf: 'center', width: '100%' }]}>
          {listItems.map(renderItem)}
        </Animated.View>
      </Animated.ScrollView>
      {activePlatform && (
        <PlatformSubPage
          slug={activePlatform}
          onClose={() => setActivePlatform(null)}
        />
      )}
      {activeLanguage && (
        <LanguageSubPage
          langId={activeLanguage}
          onClose={() => setActiveLanguage(null)}
        />
      )}
      <WatchPartyModal visible={watchPartyVisible} onClose={() => setWatchPartyVisible(false)} />
      <LinkDevicesSheet visible={linkDevicesVisible} onClose={() => setLinkDevicesVisible(false)} />
    </CinematicBackground>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 20,
    zIndex: 10,
    gap: 12,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    borderRadius: 20,
    paddingHorizontal: 16,
  },
  greeting: {
    fontSize: Theme.typography.sizes.h1,
    fontFamily: Theme.typography.fontFamily.heavy,
    color: '#FFF',
    paddingRight: 8,
  },
  categoryAction: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroContainer: {
    alignItems: 'center',
    marginBottom: 40,
    position: 'relative',
  },
  heroGlow: {
    shadowColor: Theme.colors.primary,
    shadowOffset: { width: 0, height: 20 },
    shadowOpacity: 0.3,
    shadowRadius: 30,
    elevation: 20,
  },
  heroGradient: {
    position: 'absolute',
    bottom: -20,
    left: 0,
    right: 0,
    height: 100,
  },
  content: {
    paddingBottom: 60,
  },
  listContainer: {
    marginBottom: 30,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingRight: 20,
    marginBottom: 16,
  },
  sectionArrows: {
    flexDirection: 'row',
    gap: 8,
  },
  arrowBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: Theme.typography.sizes.h3,
    fontFamily: Theme.typography.fontFamily.bold,
    color: '#FFF',
    marginLeft: 20,
    marginBottom: 16,
  },
  listContent: {
    paddingLeft: 20,
    paddingRight: 4,
  },
  refreshingBanner: {
    position: 'absolute',
    top: 60,
    zIndex: 1000,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 24,
    alignSelf: 'center',
    borderWidth: 1.5,
    shadowColor: Theme.colors.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 15,
    elevation: 20,
  },
  reelContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  filmStripHoles: {
    flexDirection: 'row',
    gap: 3,
    marginLeft: 6,
  },
  miniHole: {
    width: 4,
    height: 4,
    borderRadius: 1,
  },
  refreshingText: {
    color: Theme.colors.primary,
    fontFamily: Theme.typography.fontFamily.heavy,
    fontSize: Theme.typography.sizes.base,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  providersScroll: {
    paddingLeft: 20,
    paddingRight: 8,
    gap: 10,
  },
  providerTile: {
    width: 64,
    height: 64,
    borderRadius: 20, // Squircle shape
    backgroundColor: 'transparent',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  providerLogoContainer: {
    width: '100%',
    height: '100%',
    padding: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerLogo: {
    width: '100%',
    height: '100%',
  },
  providerFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  providerEmoji: {
    fontSize: 22,
  },
  providerLabel: {
    fontSize: 9,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.1,
  },
});
