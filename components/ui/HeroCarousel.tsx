import React, { useEffect, useRef } from 'react';
import { StyleSheet, View, Text, Dimensions, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  withSpring,
  runOnJS,
  SharedValue,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Movie, getImageUrl } from '../../api/tmdb';
import { useTheme } from '../../constants/ThemeContext';
import { SPRING_PRESETS } from '../../utils/animations';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CAROUSEL_HEIGHT = 380;
const DOT_SIZE = 8;
const DOT_SPACING = 16;

interface HeroCarouselProps {
  movies: Movie[];
}

export const HeroCarousel: React.FC<HeroCarouselProps> = ({ movies }) => {
  const theme = useTheme();
  const router = useRouter();
  const scrollX = useSharedValue(0);
  const flatListRef = useRef<any>(null);
  const activeIndex = useRef(0);
  const isInteracting = useRef(false);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  // Auto-scroll loop every 5s
  useEffect(() => {
    if (movies.length === 0) return;

    const timer = setInterval(() => {
      if (isInteracting.current) return;
      
      const nextIdx = (activeIndex.current + 1) % movies.length;
      activeIndex.current = nextIdx;

      flatListRef.current?.scrollToOffset({
        offset: nextIdx * SCREEN_WIDTH,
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
      [0, (movies.length - 1) * SCREEN_WIDTH],
      [0, (movies.length - 1) * DOT_SPACING],
      Extrapolation.CLAMP
    );

    return {
      transform: [{ translateX }],
    };
  });

interface CarouselItemProps {
  item: Movie;
  index: number;
  scrollX: SharedValue<number>;
  theme: any;
  router: any;
}

const CarouselItem: React.FC<CarouselItemProps> = ({ item, index, scrollX, theme, router }) => {
  const backdropUrl = getImageUrl(item.backdrop_path || item.poster_path, 'w780');

  // Parallax background image translate style (moves at 0.4x scroll speed)
  const parallaxStyle = useAnimatedStyle(() => {
    const offset = scrollX.value - (index * SCREEN_WIDTH);
    return {
      transform: [{ translateX: offset * 0.4 }],
    };
  });

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    router.push({ pathname: '/media/[id]', params: { id: item.id, type: item.media_type || 'movie' } } as any);
  };

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={handlePress}
      style={styles.slide}
    >
      {/* Parallax Image Container */}
      <View style={styles.imageContainer}>
        <Animated.View style={[StyleSheet.absoluteFill, parallaxStyle]}>
          <Image
            source={{ uri: backdropUrl || '' }}
            style={styles.image}
            contentFit="cover"
            transition={300}
          />
        </Animated.View>
      </View>

      {/* Ambient Overlay Gradients */}
      <LinearGradient
        colors={
          theme.id === 'light'
            ? ['transparent', `${theme.colors.bg}99`, theme.colors.bg]
            : ['transparent', 'rgba(0,0,0,0.6)', theme.colors.bg]
        }
        style={styles.gradient}
      />

      {/* Slide text contents */}
      <View style={styles.info}>
        <Text
          style={[
            styles.title,
            { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero },
          ]}
          numberOfLines={2}
        >
          {item.title || item.name}
        </Text>

        <Text
          style={[
            styles.overview,
            { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body },
          ]}
          numberOfLines={2}
        >
          {item.overview}
        </Text>
      </View>
    </TouchableOpacity>
  );
};

  const renderItem = ({ item, index }: { item: Movie; index: number }) => (
    <CarouselItem
      item={item}
      index={index}
      scrollX={scrollX}
      theme={theme}
      router={router}
    />
  );

  if (movies.length === 0) return null;

  return (
    <View style={styles.container}>
      <Animated.FlatList
        ref={flatListRef}
        data={movies}
        renderItem={renderItem}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyExtractor={(item) => String(item.id)}
        onScrollBeginDrag={() => { isInteracting.current = true; }}
        onScrollEndDrag={() => { isInteracting.current = false; }}
        onMomentumScrollEnd={(e) => {
          activeIndex.current = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
          isInteracting.current = false;
        }}
      />

      {/* Dynamic Sliding Dot Indicator */}
      <View style={styles.indicatorContainer}>
        <View style={styles.dotsRow}>
          {movies.map((_, i) => (
            <View
              key={i}
              style={[styles.staticDot, { backgroundColor: theme.colors.border }]}
            />
          ))}
          
          {/* Animated active slider dot */}
          <Animated.View
            style={[
              styles.slidingDot,
              { backgroundColor: theme.colors.accent },
              sliderDotStyle,
            ]}
          />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: SCREEN_WIDTH,
    height: CAROUSEL_HEIGHT,
    position: 'relative',
    overflow: 'hidden',
  },
  slide: {
    width: SCREEN_WIDTH,
    height: CAROUSEL_HEIGHT,
    position: 'relative',
  },
  imageContainer: {
    width: SCREEN_WIDTH,
    height: CAROUSEL_HEIGHT,
    overflow: 'hidden',
    position: 'relative',
  },
  image: {
    width: SCREEN_WIDTH * 1.5, // wider so translation doesn't expose borders
    height: CAROUSEL_HEIGHT,
  },
  gradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '70%',
  },
  info: {
    position: 'absolute',
    bottom: 36,
    left: 20,
    right: 20,
    gap: 8,
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
  },
  overview: {
    fontSize: 14,
    lineHeight: 20,
    opacity: 0.8,
  },
  indicatorContainer: {
    position: 'absolute',
    bottom: 12,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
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
    left: (DOT_SPACING - DOT_SIZE) / 2 + 8, // align offset with margin
  },
});
