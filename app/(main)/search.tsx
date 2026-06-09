import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, View, Text, TextInput, ScrollView, Platform, TouchableOpacity, Pressable, useWindowDimensions } from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedScrollHandler,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useScrollContext } from '../../constants/ScrollContext';
import { CinematicBackground } from '../../components/ui/CinematicBackground';
import { searchMovies, Movie } from '../../api/tmdb';
import { MovieCard } from '../../components/movies/MovieCard';
import { Skeleton } from '../../components/ui/Skeleton';
import { useTheme } from '../../constants/ThemeContext';
import { useSearchHistoryStore } from '../../store/searchHistoryStore';
import { EmptyState } from '../../components/ui/EmptyState';
import { SPRING_PRESETS } from '../../utils/animations';

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { width: screenWidth } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(false);
  const { scrollY } = useScrollContext();
  
  const { history, addToHistory, removeFromHistory, clearHistory } = useSearchHistoryStore();
  const abortControllerRef = useRef<AbortController | null>(null);

  // Search Bar Spring Width Animation
  const searchBarWidth = useSharedValue(80); // 80% default width

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const GRID_PADDING = 20;
  const numColumns = screenWidth > 1100 ? 5 : screenWidth > 800 ? 4 : screenWidth > 600 ? 3 : 2;
  const cardWidth = Math.floor((screenWidth - GRID_PADDING * 2) / numColumns) - 6;
  const cardHeight = Math.floor(cardWidth * 1.5);

  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      if (query.trim()) {
        if (abortControllerRef.current) abortControllerRef.current.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;

        setLoading(true);
        try {
          const data = await searchMovies(query, 1, controller.signal);
          if (!controller.signal.aborted) {
            setResults(data);
            setLoading(false);
            if (data.length > 0) {
              addToHistory(query.trim());
            }
          }
        } catch (err) {
          if (!controller.signal.aborted) setLoading(false);
        }
      } else {
        if (abortControllerRef.current) abortControllerRef.current.abort();
        setResults([]);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [query]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, []);

  const handleClearSearch = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setQuery('');
    setResults([]);
  };

  const handleHistoryItemPress = (item: string) => {
    Haptics.selectionAsync().catch(() => {});
    setQuery(item);
  };

  const handleRemoveHistoryItem = (item: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    removeFromHistory(item);
  };

  const handleClearAllHistory = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    clearHistory();
  };

  const handleFocus = () => {
    searchBarWidth.value = withSpring(100, SPRING_PRESETS.snappy);
  };

  const handleBlur = () => {
    if (query.length === 0) {
      searchBarWidth.value = withSpring(80, SPRING_PRESETS.snappy);
    }
  };

  const animatedSearchContainerStyle = useAnimatedStyle(() => ({
    width: `${searchBarWidth.value}%`,
  }));

  return (
    <CinematicBackground>
      <View style={[styles.root, { paddingTop: insets.top }]}>

        {/* Header */}
        <View style={[styles.header, Platform.OS === 'web' && { maxWidth: 1200, alignSelf: 'center', width: '100%' }]}>
          <Text style={[styles.title, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
            Search
          </Text>
          
          <Animated.View
            style={[
              styles.searchContainer,
              {
                backgroundColor: theme.colors.surfaceHighlight,
                borderColor: theme.colors.border,
                borderWidth: 1,
              },
              animatedSearchContainerStyle,
            ]}
          >
            <Ionicons name="search" size={20} color={theme.colors.textSecondary} style={styles.searchIcon} />
            <TextInput
              style={[styles.searchInput, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.body }]}
              placeholder="Search movies & series..."
              placeholderTextColor={theme.colors.textMuted}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              onFocus={handleFocus}
              onBlur={handleBlur}
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={handleClearSearch} style={styles.clearButton}>
                <Ionicons name="close-circle" size={20} color={theme.colors.textMuted} />
              </TouchableOpacity>
            )}
          </Animated.View>
        </View>

        <Animated.ScrollView 
          contentContainerStyle={styles.scrollContent} 
          showsVerticalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
        >
          {loading ? (
            <View style={styles.grid}>
              {Array.from({ length: 6 }).map((_, i) => (
                <View key={`skeleton-${i}`} style={{ width: cardWidth, marginBottom: 16 }}>
                  <Skeleton width={cardWidth} height={cardHeight} borderRadius={16} />
                </View>
              ))}
            </View>
          ) : (
            <View>
              {results.length > 0 && (
                <View style={styles.grid}>
                  {results.map((movie, index) => (
                    <MovieCard
                      key={`${movie.id}-${index}`}
                      movie={movie}
                      width={cardWidth}
                      height={cardHeight}
                      showTitle
                      containerStyle={{ marginRight: 0, marginBottom: 16 }}
                      index={index}
                    />
                  ))}
                </View>
              )}

              {results.length === 0 && query.length > 0 && !loading && (
                <EmptyState
                  title="No Results Found"
                  description={`We couldn't find any matches for "${query}". Check the spelling or try searching for another term.`}
                />
              )}

              {query.length === 0 && (
                <View style={styles.historyContainer}>
                  {history.length > 0 ? (
                    <>
                      <View style={styles.historyHeader}>
                        <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                          RECENT SEARCHES
                        </Text>
                        <TouchableOpacity onPress={handleClearAllHistory}>
                          <Text style={[styles.clearAllText, { color: theme.colors.accent, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                            Clear All
                          </Text>
                        </TouchableOpacity>
                      </View>
                      
                      <ScrollView 
                        showsVerticalScrollIndicator={false}
                        nestedScrollEnabled={true}
                        style={{ maxHeight: 400 }}
                      >
                        {history.map((item, index) => (
                          <Animated.View 
                            key={`history-${item}`}
                            entering={FadeInDown.delay(index * 30).springify()}
                          >
                            <Pressable 
                              style={({ pressed }) => [
                                styles.historyItem,
                                { borderBottomColor: theme.colors.border },
                                pressed && { backgroundColor: theme.colors.surfaceHighlight }
                              ]}
                              onPress={() => handleHistoryItemPress(item)}
                            >
                              <View style={styles.historyItemLeft}>
                                <Ionicons name="time-outline" size={20} color={theme.colors.textSecondary} />
                                <Text style={[styles.historyItemText, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.body }]}>
                                  {item}
                                </Text>
                              </View>
                              <TouchableOpacity 
                                onPress={() => handleRemoveHistoryItem(item)}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                              >
                                <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
                              </TouchableOpacity>
                            </Pressable>
                          </Animated.View>
                        ))}
                      </ScrollView>
                    </>
                  ) : (
                    <EmptyState
                      title="Find your next favorite"
                      description="Search for movies, series, genres, or keywords to start discovering premium content."
                    />
                  )}
                </View>
              )}
            </View>
          )}
        </Animated.ScrollView>
      </View>
    </CinematicBackground>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 20,
    zIndex: 10,
  },
  title: {
    fontSize: 32,
    marginBottom: 16,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    paddingHorizontal: 16,
    height: 50,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
  },
  clearButton: {
    marginLeft: 8,
  },
  scrollContent: {
    paddingBottom: 100,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 20,
    justifyContent: 'space-between',
  },
  historyContainer: {
    paddingHorizontal: 20,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    marginTop: 10,
  },
  sectionTitle: {
    fontSize: 12,
    letterSpacing: 1.2,
  },
  clearAllText: {
    fontSize: 12,
  },
  historyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  historyItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  historyItemText: {
    fontSize: 15,
    marginLeft: 12,
  },
});
