import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, Text, Dimensions, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  withTiming,
  withSpring,
  runOnJS,
  SharedValue,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { Movie, getImageUrl, fetchMovieDetails } from '../../api/tmdb';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useTheme } from '../../constants/ThemeContext';
import { useThemeStore } from '../../themes';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const ITEM_WIDTH = SCREEN_WIDTH * 0.65;
const ITEM_HEIGHT = ITEM_WIDTH * 1.4;
const DOT_SIZE = 6;
const DOT_SPACING = 12;

interface HeroCarouselProps {
  movies: Movie[];
}

interface CarouselItemProps {
  item: Movie;
  index: number;
  scrollX: SharedValue<number>;
  router: any;
}

const CarouselItem = React.memo(({ item, index, scrollX, router }: CarouselItemProps) => {
  const backdropUrl = getImageUrl(item.poster_path || item.backdrop_path, 'w500');

  const animatedStyle = useAnimatedStyle(() => {
    const scale = interpolate(
      scrollX.value,
      [(index - 1) * ITEM_WIDTH, index * ITEM_WIDTH, (index + 1) * ITEM_WIDTH],
      [0.85, 1, 0.85],
      Extrapolation.CLAMP
    );
    return {
      transform: [{ scale }],
    };
  });

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    router.push({ pathname: '/media/[id]', params: { id: item.id, type: item.media_type || 'movie' } });
  };

  return (
    <Animated.View style={[{ width: ITEM_WIDTH, alignItems: 'center', justifyContent: 'center' }, animatedStyle]}>
      <TouchableOpacity activeOpacity={0.9} onPress={handlePress} style={styles.imageContainer}>
        <Image
          source={{ uri: backdropUrl || '' }}
          style={styles.image}
          contentFit="cover"
          transition={300}
        />
      </TouchableOpacity>
    </Animated.View>
  );
});

export const HeroCarousel: React.FC<HeroCarouselProps> = ({ movies }) => {
  const theme = useTheme();
  const router = useRouter();
  const isDark = useThemeStore(state => state.isDark);
  const scrollX = useSharedValue(0);
  const flatListRef = useRef<any>(null);
  const activeIndex = useRef(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [displayIndex, setDisplayIndex] = useState(0);
  const metadataOpacity = useSharedValue(1);
  const [currentDetails, setCurrentDetails] = useState<any>(null);
  const isInteracting = useRef(false);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
    onMomentumEnd: (e) => {
      const index = Math.round(e.contentOffset.x / ITEM_WIDTH);
      runOnJS(setCurrentIndex)(index);
    }
  });

  useEffect(() => {
    if (displayIndex !== currentIndex) {
      metadataOpacity.value = withTiming(0, { duration: 150 }, (finished) => {
        if (finished) {
          runOnJS(setDisplayIndex)(currentIndex);
          metadataOpacity.value = withTiming(1, { duration: 150 });
        }
      });
    }
  }, [currentIndex, displayIndex]);

  useEffect(() => {
    const currentMovie = movies[currentIndex] || movies[0];
    if (!currentMovie) return;

    let isMounted = true;
    setCurrentDetails(null); // Show loading state briefly

    fetchMovieDetails(currentMovie.id, currentMovie.media_type || 'movie').then(data => {
      if (isMounted && data) {
        setCurrentDetails(data);
      }
    });

    return () => { isMounted = false; };
  }, [currentIndex, movies]);

  useEffect(() => {
    if (movies.length === 0) return;

    const timer = setInterval(() => {
      if (isInteracting.current) return;
      
      const nextIdx = (activeIndex.current + 1) % movies.length;
      activeIndex.current = nextIdx;
      setCurrentIndex(nextIdx);

      flatListRef.current?.scrollToOffset({
        offset: nextIdx * ITEM_WIDTH,
        animated: true,
      });
    }, 5000);

    return () => clearInterval(timer);
  }, [movies]);

  // Dot Indicator Slider Style
  const sliderDotStyle = useAnimatedStyle(() => {
    if (movies.length === 0) return { transform: [{ translateX: 0 }] };
    const translateX = interpolate(
      scrollX.value,
      [0, (movies.length - 1) * ITEM_WIDTH],
      [0, (movies.length - 1) * DOT_SPACING],
      Extrapolation.CLAMP
    );

    return {
      transform: [{ translateX }],
    };
  });

  const renderItem = ({ item, index }: { item: Movie; index: number }) => (
    <CarouselItem item={item} index={index} scrollX={scrollX} router={router} />
  );

  if (movies.length === 0) return null;

  const currentMovie = movies[currentIndex] || movies[0];
  const displayMovie = movies[displayIndex] || movies[0];

  const formatRuntime = (mins?: number) => {
    if (!mins) return 'N/A';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0) return `${h}h ${m}min`;
    return `${m}min`;
  };

  const getRuntime = () => {
    if (!currentDetails) return '...';
    if (displayMovie.media_type === 'tv') {
      return formatRuntime(currentDetails.episode_run_time?.[0] || currentDetails.runtime);
    }
    return formatRuntime(currentDetails.runtime);
  };

  const getGenre = () => {
    if (!currentDetails) return 'Loading...';
    if (currentDetails.genres && currentDetails.genres.length > 0) {
      return currentDetails.genres[0].name;
    }
    return 'Action';
  };

  const metadataAnimatedStyle = useAnimatedStyle(() => ({
    opacity: metadataOpacity.value,
  }));

  return (
    <View style={styles.container}>
      <Animated.FlatList
        ref={flatListRef}
        data={movies}
        renderItem={renderItem}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: (SCREEN_WIDTH - ITEM_WIDTH) / 2 }}
        snapToInterval={ITEM_WIDTH}
        decelerationRate="fast"
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyExtractor={(item) => String(item.id)}
        onScrollBeginDrag={() => { isInteracting.current = true; }}
        onScrollEndDrag={() => { isInteracting.current = false; }}
        onMomentumScrollEnd={(e) => {
          const newIndex = Math.round(e.nativeEvent.contentOffset.x / ITEM_WIDTH);
          activeIndex.current = newIndex;
          setCurrentIndex(newIndex);
          isInteracting.current = false;
        }}
      />

      <View style={styles.metadataContainer}>
        {/* Dynamic Sliding Dot Indicator */}
        <View style={styles.indicatorContainer}>
          <View style={styles.dotsRow}>
            {movies.map((_, i) => (
              <View
                key={i}
                style={[styles.staticDot, { backgroundColor: theme.colors.border }]}
              />
            ))}
            
            <Animated.View
              style={[
                styles.slidingDot,
                { backgroundColor: theme.colors.accent },
                sliderDotStyle,
              ]}
            />
          </View>
        </View>

        <Animated.View style={[{ alignItems: 'center', width: '100%' }, metadataAnimatedStyle]}>
          <Text style={[styles.year, { color: theme.colors.textSecondary }]}>
            {displayMovie.release_date ? displayMovie.release_date.substring(0, 4) : '2026'}
          </Text>
          <Text style={[styles.title, { color: theme.colors.textPrimary }]} numberOfLines={1}>
            {(displayMovie.title || displayMovie.name || '').toUpperCase()}
          </Text>
          
          <View style={styles.tagsContainer}>
            <View style={[styles.tag, { backgroundColor: isDark ? '#1A1A1A' : theme.colors.elevated }]}>
              <Text style={[styles.tagText, { color: isDark ? '#FFFFFF' : theme.colors.textPrimary }]}>{getGenre()}</Text>
            </View>
            <View style={[styles.tag, { backgroundColor: isDark ? '#1A1A1A' : theme.colors.elevated }]}>
              <Text style={[styles.tagText, { color: isDark ? '#FFFFFF' : theme.colors.textPrimary }]}>{getRuntime()}</Text>
            </View>
            <View style={[styles.tag, { backgroundColor: isDark ? '#1A1A1A' : theme.colors.elevated }]}>
              <Text style={[styles.tagText, { color: isDark ? '#FFFFFF' : theme.colors.textPrimary }]}>⭐️ {(displayMovie.vote_average || 0).toFixed(1)}</Text>
            </View>
          </View>
        </Animated.View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: SCREEN_WIDTH,
    alignItems: 'center',
    marginBottom: 16,
  },
  imageContainer: {
    width: ITEM_WIDTH,
    height: ITEM_HEIGHT,
    borderRadius: 24,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  metadataContainer: {
    alignItems: 'center',
    marginTop: 16,
    width: '100%',
    paddingHorizontal: 20,
  },
  indicatorContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    paddingHorizontal: 8,
  },
  staticDot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    marginHorizontal: (DOT_SPACING - DOT_SIZE) / 2,
  },
  slidingDot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    position: 'absolute',
    left: (DOT_SPACING - DOT_SIZE) / 2 + 8,
  },
  year: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 16,
  },
  tagsContainer: {
    flexDirection: 'row',
    gap: 12,
  },
  tag: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  tagText: {
    color: '#CCC',
    fontSize: 12,
    fontWeight: '600',
  },
});
