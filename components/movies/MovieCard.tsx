import React from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Pressable, Platform } from 'react-native';
import { Image } from 'expo-image';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Movie, getImageUrl } from '../../api/tmdb';
import { Theme } from '../../constants/theme';
import { Skeleton } from '../ui/Skeleton';
import { useAppStore } from '../../store/appStore';
import { useTheme } from '../../constants/ThemeContext';

interface MovieCardProps {
  movie: Movie;
  width?: number;
  height?: number;
  showTitle?: boolean;
  containerStyle?: any;
  isSelectionMode?: boolean;
  isSelected?: boolean;
  onSelectionToggle?: (id: number) => void;
}

const blurhash = 'L009jI^|00?b~q_39F?b~q_39F?b';

export const MovieCard: React.FC<MovieCardProps> = React.memo(({
  movie,
  width = 140,
  height = 210,
  showTitle = false,
  containerStyle,
  isSelectionMode = false,
  isSelected = false,
  onSelectionToggle,
}) => {
  const router = useRouter();
  const theme = useTheme();
  const scale = useSharedValue(1);
  const heartScale = useSharedValue(1);
  const heartTranslateX = useSharedValue(0);
  const isFavorite = useAppStore(state => state.isFavorite(movie.id));
  const toggleFavorite = useAppStore(state => state.toggleFavorite);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const heartStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: heartScale.value },
      { translateX: heartTranslateX.value }
    ],
  }));

  const posterSource = React.useMemo(() => {
    const uri = getImageUrl(movie.poster_path, 'w500');
    return uri ? { uri } : null;
  }, [movie.poster_path]);

  const handleFavoritePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    heartTranslateX.value = withSequence(
      withTiming(-1, { duration: 60 }),
      withTiming(1, { duration: 60 }),
      withTiming(-1, { duration: 60 }),
      withTiming(1, { duration: 60 }),
      withTiming(0, { duration: 60 })
    );
    
    setTimeout(() => {
      toggleFavorite(movie);
    }, 250);
  };

  const handlePress = () => {
    if (isSelectionMode) {
      Haptics.selectionAsync();
      onSelectionToggle?.(movie.id);
    } else {
      router.push({ pathname: '/media/[id]', params: { id: movie.id, type: movie.media_type || 'movie' } } as any);
    }
  };

  const handleLongPress = () => {
    if (!isSelectionMode) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onSelectionToggle?.(movie.id);
    }
  };

  if (!movie) return <Skeleton width={width} height={height} borderRadius={12} />;

  return (
    <Animated.View style={[styles.container, { width }, containerStyle, animatedStyle]}>
      <Pressable
        onPressIn={() => { scale.value = withSpring(0.95, Theme.animation.spring); }}
        onPressOut={() => { scale.value = withSpring(1, Theme.animation.spring); }}
        onPress={handlePress}
        onLongPress={handleLongPress}
        delayLongPress={400}
      >
        <View style={[
          styles.imageContainer, 
          { 
            height, 
            backgroundColor: theme.colors.surfaceHighlight,
            borderWidth: Platform.OS === 'android' ? 2 : (isSelectionMode && isSelected ? 2 : 0),
            borderColor: isSelectionMode && isSelected ? theme.colors.primary : 'transparent'
          }
        ]}>
          <Image
            source={posterSource}
            placeholder={blurhash}
            style={styles.image}
            contentFit="cover"
            transition={300}
          />
          {isFavorite && !isSelectionMode && (
            <TouchableOpacity 
              style={styles.favoriteBadge} 
              onPress={(e) => {
                e.stopPropagation(); // don't trigger the card navigation
                handleFavoritePress();
              }}
            >
              <Animated.View style={heartStyle}>
                <Ionicons name="heart" size={16} color={theme.colors.primary} />
              </Animated.View>
            </TouchableOpacity>
          )}

          {isSelectionMode && (
            <View style={[
              styles.selectionOverlay, 
              isSelected && { backgroundColor: `${theme.colors.primary}22` }
            ]}>
              <View style={[
                styles.checkbox, 
                isSelected ? { backgroundColor: theme.colors.primary } : { backgroundColor: 'rgba(0,0,0,0.3)', borderColor: 'rgba(255,255,255,0.5)', borderWidth: 1 }
              ]}>
                {isSelected && <Ionicons name="checkmark" size={14} color="white" />}
              </View>
            </View>
          )}
        </View>
        {showTitle && (
          <Text style={[styles.title, { color: theme.colors.text }]} numberOfLines={1}>
            {movie.title || movie.name}
          </Text>
        )}
      </Pressable>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginRight: 16,
  },
  imageContainer: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 8,
  },
  image: {
    flex: 1,
    width: '100%',
  },
  title: {
    marginTop: 8,
    fontSize: Theme.typography.sizes.small,
    fontFamily: Theme.typography.fontFamily.medium,
  },
  favoriteBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 12,
    padding: 6,
  },
  selectionOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    padding: 10,
    borderRadius: 16,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
});
