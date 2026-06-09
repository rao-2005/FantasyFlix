import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Dimensions,
  Platform,
} from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  FadeInDown,
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  withTiming,
} from 'react-native-reanimated';

import { CinematicBackground } from '../../components/ui/CinematicBackground';
import { MovieCard } from '../../components/movies/MovieCard';
import { Skeleton } from '../../components/ui/Skeleton';
import { fetchByProvider, ProviderFetchConfig, Movie } from '../../api/tmdb';
import { useTheme } from '../../constants/ThemeContext';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CARD_WIDTH = (SCREEN_WIDTH - 48) / 3;
const CARD_HEIGHT = CARD_WIDTH * 1.5;
const NUM_COLS = 3;

// ─── Provider Configuration ────────────────────────────────────────────────
export interface ProviderConfig {
  slug: string;
  label: string;
  accentColor: string;
  gradientColors: [string, string];
  emoji: string;
  logoUrl?: string;
  logoBgColor?: string;
  fetchConfig: ProviderFetchConfig;
}

export const PROVIDERS: ProviderConfig[] = [
  {
    slug: 'netflix',
    label: 'Netflix',
    accentColor: '#E50914',
    gradientColors: ['#E50914', '#8B0000'],
    emoji: '🎬',
    logoUrl: 'https://image.tmdb.org/t/p/original/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg',
    logoBgColor: '#000000',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 8 },
  },
  {
    slug: 'jiohotstar',
    label: 'JioHotstar',
    accentColor: '#0E6FD8',
    gradientColors: ['#0E6FD8', '#07398A'],
    emoji: '⭐',
    logoUrl: 'https://image.tmdb.org/t/p/original/kVqjgpcwvDJOhCupjcLzwwtOp52.jpg',
    logoBgColor: '#0D0E12',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 2336, watchRegion: 'IN' },
  },
  {
    slug: 'hulu',
    label: 'Hulu',
    accentColor: '#1CE783',
    gradientColors: ['#1CE783', '#0B7B44'],
    emoji: '📺',
    logoUrl: 'https://image.tmdb.org/t/p/original/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg',
    logoBgColor: '#1CE783',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 15 },
  },
  {
    slug: 'hbo',
    label: 'HBO',
    accentColor: '#A259FF',
    gradientColors: ['#A259FF', '#4B006E'],
    emoji: '🏆',
    logoUrl: 'https://image.tmdb.org/t/p/original/jbe4gVSfRlbPTdESXhEKpornsfu.jpg',
    logoBgColor: '#000000',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 1899 },
  },
  {
    slug: 'marvel',
    label: 'Marvel',
    accentColor: '#ED1D24',
    gradientColors: ['#ED1D24', '#7A0000'],
    emoji: '🦸',
    logoUrl: 'https://image.tmdb.org/t/p/original/hUzeosd33nzE5MCNsZxCGEKTXaQ.png',
    logoBgColor: '#ED1D24',
    // Marvel Studios = 420
    fetchConfig: { queryType: 'company', companyIds: [420] },
  },
  {
    slug: 'prime',
    label: 'Prime Video',
    accentColor: '#00A8E1',
    gradientColors: ['#00A8E1', '#004A73'],
    emoji: '📦',
    logoUrl: 'https://image.tmdb.org/t/p/original/pvske1MyAoymrs5bguRfVqYiM9a.jpg',
    logoBgColor: '#00A8E1',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 9 }, // Amazon Prime Video is 9
  },
  {
    slug: 'disney',
    label: 'Disney+',
    accentColor: '#113CCF',
    gradientColors: ['#113CCF', '#07185C'],
    emoji: '✨',
    logoUrl: 'https://image.tmdb.org/t/p/original/97yvRBw1GzX7fXprcF80er19ot.jpg',
    logoBgColor: '#113CCF',
    fetchConfig: { queryType: 'watch_provider', watchProviderId: 337 },
  },
  {
    slug: 'dc',
    label: 'DC',
    accentColor: '#0078F0',
    gradientColors: ['#0078F0', '#002FA7'],
    emoji: '🦇',
    logoUrl: 'https://image.tmdb.org/t/p/original/53WLa6t6HKBpIEUSmsit29kBUOV.png',
    logoBgColor: '#0078F0',
    // DC Comics = 9993
    fetchConfig: { queryType: 'company', companyIds: [9993] },
  },
];

export function getProvider(slug: string): ProviderConfig | undefined {
  return PROVIDERS.find(p => p.slug === slug);
}

// ─── Skeleton loader ───────────────────────────────────────────────────────
const GridSkeleton = () => (
  <View style={styles.skeletonGrid}>
    {Array.from({ length: 12 }).map((_, i) => (
      <Skeleton key={i} width={CARD_WIDTH} height={CARD_HEIGHT} borderRadius={14} style={{ marginBottom: 12 }} />
    ))}
  </View>
);

// ─── Main Screen ───────────────────────────────────────────────────────────
export default function ProviderScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDarkMode = theme.id !== 'light';

  const provider = getProvider(slug);

  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const pageRef = useRef(1);

  const scrollY = useSharedValue(0);

  const onScroll = useAnimatedScrollHandler(e => {
    scrollY.value = e.contentOffset.y;
  });

  const headerAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 60], [0, 1], Extrapolation.CLAMP),
  }));

  const titleAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [20, 80], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(scrollY.value, [20, 80], [8, 0], Extrapolation.CLAMP) },
    ],
  }));

  const loadPage = useCallback(async (p: number, reset = false) => {
    if (!provider) return;
    if (p === 1) setLoading(true);
    else setLoadingMore(true);

    try {
      const results = await fetchByProvider(provider.fetchConfig, p);
      if (reset || p === 1) {
        setMovies(results);
      } else {
        setMovies(prev => {
          const existingIds = new Set(prev.map(m => m.id));
          return [...prev, ...results.filter(m => !existingIds.has(m.id))];
        });
      }
      setHasMore(results.length >= 10);
    } catch (e) {
      console.warn('Provider fetch error', e);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [provider]);

  useEffect(() => {
    pageRef.current = 1;
    setPage(1);
    setMovies([]);
    setHasMore(true);
    loadPage(1, true);
  }, [slug]);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore || loading) return;
    const next = pageRef.current + 1;
    pageRef.current = next;
    setPage(next);
    loadPage(next);
  }, [loadingMore, hasMore, loading, loadPage]);

  const renderItem = useCallback(({ item, index }: { item: Movie; index: number }) => (
    <Animated.View entering={index < 12 ? FadeInDown.delay((index % 9) * 40).duration(300) : undefined}>
      <MovieCard 
        movie={item} 
        width={CARD_WIDTH} 
        height={CARD_HEIGHT} 
        containerStyle={{ marginRight: 0 }}
        index={index}
      />
    </Animated.View>
  ), []);

  const keyExtractor = useCallback((item: Movie) => String(item.id), []);

  if (!provider) {
    return (
      <CinematicBackground>
        <View style={styles.center}>
          <Text style={{ color: '#FFF', fontSize: 18 }}>Provider not found</Text>
          <TouchableOpacity onPress={() => router.back()} style={styles.backFab}>
            <Ionicons name="arrow-back" size={24} color="#FFF" />
          </TouchableOpacity>
        </View>
      </CinematicBackground>
    );
  }

  const bgColor = theme.colors.bg;
  const textColor = theme.colors.textPrimary;

  return (
    <View style={[styles.root, { backgroundColor: bgColor }]}>
      {/* ── Animated blurred header ── */}
      <Animated.View style={[styles.headerBlur, { height: insets.top + 56 }, headerAnimStyle]}>
        <BlurView
          intensity={isDarkMode ? 70 : 60}
          tint={isDarkMode ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* ── Always-visible back button ── */}
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.backBtn, { backgroundColor: theme.colors.border }]}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="chevron-back" size={22} color={textColor} />
        </TouchableOpacity>
        <Animated.Text style={[styles.topBarTitle, { color: textColor, fontFamily: theme.typography.fontFamily.bodyBold }, titleAnimStyle]} numberOfLines={1}>
          {provider.label}
        </Animated.Text>
        <View style={{ width: 40 }} />
      </View>

      <Animated.FlatList
        data={loading ? [] : movies}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        numColumns={NUM_COLS}
        columnWrapperStyle={styles.columnWrapper}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.listContent, { paddingTop: insets.top + 56 + 8 }]}
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={() => (
          <View style={styles.heroHeader}>
            {/* Giant provider name + gradient accent banner */}
            <LinearGradient
              colors={[provider.gradientColors[0] + '33', 'transparent']}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={styles.heroBanner}
            >
              {provider.logoUrl ? (
                <Image 
                  source={{ uri: provider.logoUrl }} 
                  style={styles.heroLogo} 
                  contentFit="contain"
                />
              ) : (
                <Text style={styles.heroEmoji}>{provider.emoji}</Text>
              )}
              <Text style={[styles.heroTitle, { color: provider.accentColor, fontFamily: theme.typography.fontFamily.hero }]}>
                {provider.label}
              </Text>
              <Text style={[styles.heroSub, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
                Top movies & series
              </Text>
              <View style={[styles.heroDivider, { backgroundColor: provider.accentColor + '55' }]} />
            </LinearGradient>
          </View>
        )}
        ListEmptyComponent={() =>
          loading ? (
            <GridSkeleton />
          ) : (
            <View style={styles.center}>
              <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyMedium, fontSize: 14 }}>
                No titles found
              </Text>
            </View>
          )
        }
        ListFooterComponent={() =>
          loadingMore ? (
            <ActivityIndicator color={provider.accentColor} style={{ marginVertical: 24 }} />
          ) : null
        }
        removeClippedSubviews={Platform.OS === 'android'}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={5}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerBlur: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    overflow: 'hidden',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 101,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 10,
    justifyContent: 'space-between',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarTitle: {
    fontSize: 17,
    fontFamily: 'Inter-Bold',
    flex: 1,
    textAlign: 'center',
  },
  listContent: {
    paddingHorizontal: 12,
    paddingBottom: 120,
    gap: 12,
  },
  columnWrapper: {
    gap: 12,
  },
  heroHeader: {
    marginBottom: 16,
    marginHorizontal: -12, // bleed past padding
  },
  heroBanner: {
    alignItems: 'center',
    paddingTop: 40,
    paddingBottom: 32,
    paddingHorizontal: 20,
  },
  heroLogo: {
    width: 240,
    height: 120,
    marginBottom: 16,
  },
  heroEmoji: {
    fontSize: 56,
    marginBottom: 12,
  },
  heroTitle: {
    fontSize: 42,
    fontFamily: 'Inter-Heavy',
    letterSpacing: 1,
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 14,
    fontFamily: 'Inter-Regular',
    letterSpacing: 0.5,
    marginBottom: 24,
  },
  heroDivider: {
    height: 1,
    width: '60%',
    borderRadius: 4,
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 0,
    justifyContent: 'space-between',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
  },
  backFab: {
    marginTop: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    padding: 12,
    borderRadius: 24,
  },
});
