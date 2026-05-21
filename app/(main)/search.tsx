import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, View, Text, TextInput, ScrollView, Platform, TouchableOpacity, Pressable } from 'react-native';
import { useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, useAnimatedScrollHandler } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useScrollContext } from '../../constants/ScrollContext';

import { CinematicBackground } from '../../components/ui/CinematicBackground';
import { searchMovies, Movie } from '../../api/tmdb';
import { Theme } from '../../constants/theme';
import { MovieCard } from '../../components/movies/MovieCard';
import { Skeleton } from '../../components/ui/Skeleton';
import { useTheme } from '../../constants/ThemeContext';
import { useSearchHistoryStore } from '../../store/searchHistoryStore';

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
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setQuery('');
    setResults([]);
  };

  const handleHistoryItemPress = (item: string) => {
    Haptics.selectionAsync();
    setQuery(item);
  };

  const handleRemoveHistoryItem = (item: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    removeFromHistory(item);
  };

  const handleClearAllHistory = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    clearHistory();
  };

  return (
    <CinematicBackground>
      <View style={[styles.root, { paddingTop: insets.top }]}>

        {/* Header */}
        <View style={[styles.header, Platform.OS === 'web' && { maxWidth: 1200, alignSelf: 'center', width: '100%' }]}>
          <Text style={[styles.title, { color: theme.colors.text }]}>Search</Text>
          <View style={[styles.searchContainer, { backgroundColor: theme.colors.surfaceHighlight, borderColor: theme.colors.border, borderWidth: 1 }]}>
            <Ionicons name="search" size={20} color={theme.colors.textSecondary} style={styles.searchIcon} />
            <TextInput
              style={[styles.searchInput, { color: theme.colors.text }]}
              placeholder="Search movies & series..."
              placeholderTextColor={theme.colors.textMuted}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={handleClearSearch} style={styles.clearButton}>
                <Ionicons name="close-circle" size={20} color={theme.colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>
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
                    <Animated.View
                      key={`${movie.id}-${index}`}
                      entering={FadeInDown.delay(index * 50).springify()}
                      style={{ width: cardWidth, marginBottom: 16 }}
                    >
                      <MovieCard
                        movie={movie}
                        width={cardWidth}
                        height={cardHeight}
                        showTitle
                        containerStyle={{ marginRight: 0 }}
                      />
                    </Animated.View>
                  ))}
                </View>
              )}

              {results.length === 0 && query.length > 0 && !loading && (
                <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>No results found.</Text>
              )}

              {query.length === 0 && (
                <View style={styles.historyContainer}>
                  {history.length > 0 ? (
                    <>
                      <View style={styles.historyHeader}>
                        <View />
                        <TouchableOpacity onPress={handleClearAllHistory}>
                          <Text style={[styles.clearAllText, { color: theme.colors.primary }]}>Clear All</Text>
                        </TouchableOpacity>
                      </View>
                      {history.length > 5 ? (
                        <View style={{ maxHeight: 400 }}>
                          <ScrollView 
                            showsVerticalScrollIndicator={false}
                            nestedScrollEnabled={true}
                          >
                            {history.map((item, index) => (
                              <Animated.View 
                                key={`history-${item}`}
                                entering={FadeInDown.delay(index * 30).springify()}
                              >
                                <Pressable 
                                  style={({ pressed }) => [
                                    styles.historyItem,
                                    pressed && { backgroundColor: theme.colors.surfaceHighlight }
                                  ]}
                                  onPress={() => handleHistoryItemPress(item)}
                                >
                                  <View style={styles.historyItemLeft}>
                                    <Ionicons name="time-outline" size={20} color={theme.colors.textSecondary} />
                                    <Text style={[styles.historyItemText, { color: theme.colors.text }]}>{item}</Text>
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
                        </View>
                      ) : (
                        history.map((item, index) => (
                          <Animated.View 
                            key={`history-${item}`}
                            entering={FadeInDown.delay(index * 30).springify()}
                          >
                            <Pressable 
                              style={({ pressed }) => [
                                styles.historyItem,
                                pressed && { backgroundColor: theme.colors.surfaceHighlight }
                              ]}
                              onPress={() => handleHistoryItemPress(item)}
                            >
                              <View style={styles.historyItemLeft}>
                                <Ionicons name="time-outline" size={20} color={theme.colors.textSecondary} />
                                <Text style={[styles.historyItemText, { color: theme.colors.text }]}>{item}</Text>
                              </View>
                              <TouchableOpacity 
                                onPress={() => handleRemoveHistoryItem(item)}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                              >
                                <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
                              </TouchableOpacity>
                            </Pressable>
                          </Animated.View>
                        ))
                      )}
                    </>
                  ) : (
                    <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>Find your next favorite.</Text>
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
    fontSize: Theme.typography.sizes.h1,
    fontFamily: Theme.typography.fontFamily.heavy,
    marginBottom: 16,
    paddingRight: 8,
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
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.medium,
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
  emptyText: {
    fontSize: Theme.typography.sizes.body,
    textAlign: 'center',
    width: '100%',
    marginTop: 40,
    fontFamily: Theme.typography.fontFamily.regular,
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
    fontSize: Theme.typography.sizes.h3,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  clearAllText: {
    fontSize: Theme.typography.sizes.base,
    fontFamily: Theme.typography.fontFamily.medium,
  },
  historyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  historyItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  historyItemText: {
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.regular,
    marginLeft: 12,
  },
});

