import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Dimensions, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown, useSharedValue, useAnimatedScrollHandler, useAnimatedStyle, interpolate, Extrapolation } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';

import { MovieCard } from './MovieCard';
import { Skeleton } from '../ui/Skeleton';
import { discoverMovies, Movie } from '../../api/tmdb';
import { Theme } from '../../constants/theme';
import { useAppStore } from '../../store/appStore';
import { useTheme } from '../../constants/ThemeContext';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CARD_WIDTH = (SCREEN_WIDTH - 48) / 3;
const CARD_HEIGHT = CARD_WIDTH * 1.5;

const LANGUAGES: Record<string, { label: string; native: string }> = {
  hi: { label: 'Hindi', native: 'हिन्दी' },
  en: { label: 'English', native: 'English' },
  ta: { label: 'Tamil', native: 'தமிழ்' },
  te: { label: 'Telugu', native: 'తెలుగు' },
  kn: { label: 'Kannada', native: 'ಕನ್ನಡ' },
  ml: { label: 'Malayalam', native: 'മലയാളം' },
};

export const LanguageSubPage = ({ langId, onClose }: { langId: string, onClose: () => void }) => {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDarkMode = theme.id !== 'light';
  const selectedGenreIds = useAppStore(state => state.selectedGenreIds);
  
  const language = LANGUAGES[langId] || { label: 'Unknown', native: 'Unknown' };
  
  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const scrollY = useSharedValue(0);

  const onScroll = useAnimatedScrollHandler(e => {
    scrollY.value = e.contentOffset.y;
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    const results = await discoverMovies(selectedGenreIds, 1, [langId]);
    setMovies(results);
    setPage(1);
    setLoading(false);
  }, [langId, selectedGenreIds]);

  const loadMoreData = useCallback(async () => {
    if (loading || loadingMore) return;
    setLoadingMore(true);
    const nextPage = page + 1;
    const results = await discoverMovies(selectedGenreIds, nextPage, [langId]);
    if (results && results.length > 0) {
      setMovies(prev => {
        const existingIds = new Set(prev.map(m => m.id));
        const newMovies = results.filter((m: Movie) => !existingIds.has(m.id));
        return [...prev, ...newMovies];
      });
      setPage(nextPage);
    }
    setLoadingMore(false);
  }, [loading, loadingMore, page, selectedGenreIds, langId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const headerAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 60], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View entering={FadeInDown} style={[styles.root, { backgroundColor: theme.colors.bg }]}>
      <Animated.View style={[styles.headerBlur, { height: insets.top + 56 }, headerAnimStyle]}>
        <BlurView intensity={isDarkMode ? 80 : 60} tint={isDarkMode ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      </Animated.View>

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity onPress={onClose} style={[styles.backBtn, { backgroundColor: theme.colors.border }]}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.topBarTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>{language.native} ({language.label})</Text>
        <View style={{ width: 44 }} />
      </View>

      <Animated.FlatList
        data={loading ? [] : movies}
        onScroll={onScroll}
        scrollEventThrottle={16}
        numColumns={3}
        contentContainerStyle={[styles.listContent, { paddingTop: insets.top + 64 }]}
        keyExtractor={(item, index) => `${item.id}-${index}`}
        onEndReached={loadMoreData}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={() => (
           <View style={styles.heroHeader}>
             <Text style={[styles.heroTitle, { color: theme.colors.primary, fontFamily: theme.typography.fontFamily.hero }]}>{language.native}</Text>
             <Text style={[styles.heroSubtitle, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
               Top movies & series in {language.label}
             </Text>
           </View>
        )}
        renderItem={({ item, index }) => (
          <MovieCard movie={item} width={CARD_WIDTH} height={CARD_HEIGHT} index={index} containerStyle={{ marginBottom: 16 }} />
        )}
        ListEmptyComponent={() => (
          loading ? (
            <View style={styles.skeletonGrid}>
              {Array.from({ length: 9 }).map((_, i) => (
                <Skeleton key={i} width={CARD_WIDTH} height={CARD_HEIGHT} borderRadius={12} />
              ))}
            </View>
          ) : (
            <View style={styles.empty}>
              <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }}>No movies found</Text>
            </View>
          )
        )}
        ListFooterComponent={() => (
          loadingMore ? (
            <View style={{ padding: 20, alignItems: 'center' }}>
              <ActivityIndicator color={Theme.colors.primary} />
            </View>
          ) : <View style={{ height: 40 }} />
        )}
      />
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2000,
  },
  headerBlur: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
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
    paddingBottom: 8,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 100,
  },
  heroHeader: {
    marginBottom: 30,
    marginTop: 20,
    alignItems: 'center',
  },
  heroTitle: {
    fontSize: 48,
    fontFamily: Theme.typography.fontFamily.heavy,
    marginBottom: 8,
  },
  heroSubtitle: {
    fontSize: 16,
    fontFamily: Theme.typography.fontFamily.regular,
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
    marginTop: 100,
  }
});
