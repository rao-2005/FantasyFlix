import React, { useEffect } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Movie, getImageUrl } from '../../api/tmdb';
import { AnimatedCard } from '../ui/AnimatedCard';
import { SvgHeartBurst } from '../ui/SvgHeartBurst';
import { useAppStore } from '../../store/appStore';
import { useTheme } from '../../constants/ThemeContext';
import { SPRING_PRESETS } from '../../utils/animations';

interface MovieCardProps {
  movie: Movie;
  width?: number;
  height?: number;
  showTitle?: boolean;
  containerStyle?: any;
  isSelectionMode?: boolean;
  isSelected?: boolean;
  onSelectionToggle?: (id: number) => void;
  index?: number; // index for stagger animation delay
}

export const MovieCard: React.FC<MovieCardProps> = React.memo(({
  movie,
  width = 140,
  height = 210,
  showTitle = false,
  containerStyle,
  isSelectionMode = false,
  isSelected = false,
  onSelectionToggle,
  index = 0,
}) => {
  const router = useRouter();
  const theme = useTheme();
  const isFavorite = useAppStore(state => state.isFavorite(movie.id));
  const toggleFavorite = useAppStore(state => state.toggleFavorite);

  const handleFavoritePress = () => {
    if (isFavorite) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    toggleFavorite(movie);
  };

  const handlePress = () => {
    if (isSelectionMode) {
      Haptics.selectionAsync().catch(() => {});
      onSelectionToggle?.(movie.id);
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      router.push({
        pathname: '/media/[id]',
        params: { id: movie.id, type: movie.media_type || 'movie' },
      } as any);
    }
  };

  const handleLongPress = () => {
    if (!isSelectionMode) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      onSelectionToggle?.(movie.id);
    }
  };

  if (!movie) {
    return (
      <View style={[styles.skeleton, { width, height, borderRadius: theme.borderRadius.card }]} />
    );
  }

  const imageUrl = getImageUrl(movie.poster_path, 'w500');

  return (
    <View style={[styles.container, containerStyle, { width }]}>
      <AnimatedCard
        width={width}
        height={height}
        imageUrl={imageUrl || undefined}
        index={index}
        onPress={handlePress}
        onLongPress={handleLongPress}
        sharedTransitionTag={`poster-${movie.id}`}
        style={
          isSelectionMode && isSelected
            ? { borderColor: theme.colors.accent, borderWidth: 3, borderRadius: theme.borderRadius.card }
            : undefined
        }
      >
        {/* Selected Overlay in Selection Mode */}
        {isSelectionMode && (
          <View
            style={[
              styles.selectionOverlay,
              isSelected && { backgroundColor: `${theme.colors.accent}1F` },
            ]}
          >
            <View
              style={[
                styles.checkbox,
                isSelected
                  ? { backgroundColor: theme.colors.accent }
                  : { backgroundColor: 'rgba(0,0,0,0.4)', borderColor: 'rgba(255,255,255,0.6)', borderWidth: 1 },
              ]}
            >
              {isSelected && <Ionicons name="checkmark" size={14} color="#000" />}
            </View>
          </View>
        )}

        {/* Floating Heart Favorite Badge (only outside selection mode) */}
        {isFavorite && !isSelectionMode && (
          <TouchableOpacity
            style={styles.favoriteBadge}
            activeOpacity={0.8}
            onPress={(e) => {
              e.stopPropagation();
              handleFavoritePress();
            }}
            accessibilityLabel="Remove from favorites"
          >
            <SvgHeartBurst active={true} size={16} activeColor={theme.colors.accent} />
          </TouchableOpacity>
        )}
      </AnimatedCard>

      {showTitle && (
        <Text
          style={[
            styles.title,
            {
              color: theme.colors.textPrimary,
              fontFamily: theme.typography.fontFamily.bodyMedium,
            },
          ]}
          numberOfLines={1}
        >
          {movie.title || movie.name}
        </Text>
      )}
    </View>
  );
});

// Import Ionicons inside the file context for compile safety
import { Ionicons } from '@expo/vector-icons';

const styles = StyleSheet.create({
  container: {
    marginRight: 16,
  },
  skeleton: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  title: {
    marginTop: 8,
    fontSize: 12,
  },
  favoriteBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 12,
    padding: 6,
    zIndex: 10,
  },
  selectionOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    padding: 10,
    zIndex: 9,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
});

MovieCard.displayName = 'MovieCard';
