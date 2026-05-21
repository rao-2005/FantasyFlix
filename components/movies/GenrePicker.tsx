import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, Dimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  runOnJS,
} from 'react-native-reanimated';
import { useShallow } from 'zustand/react/shallow';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';

import { Theme } from '../../constants/theme';
import { Genre, fetchGenreThumbnail } from '../../api/tmdb';
import { useAppStore } from '../../store/appStore';

interface GenrePickerProps {
  genre: Genre;
}

const SCREEN_WIDTH = Dimensions.get('window').width;
const SCROLL_PADDING = 20; // matches scrollContent paddingHorizontal in onboarding
const GAP = 8; // gap between columns
// Calculate card width precisely to fit 3 columns with gaps. 
// We use Math.floor and subtract a tiny margin (0.5) to prevent sub-pixel wrapping on some Android screens.
export const GENRE_CARD_WIDTH = Math.floor((SCREEN_WIDTH - (SCROLL_PADDING * 2) - (GAP * 2)) - 0.5) / 3;
const CARD_HEIGHT = 90;

const blurhash = 'L009jI^|00?b~q_39F?b~q_39F?b';

export const GenrePicker = React.memo(({ genre }: GenrePickerProps) => {
  const toggleGenre = useAppStore(state => state.toggleGenre);
  const isSelected = useAppStore(state => state.selectedGenreIds.indexOf(genre.id) !== -1);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const thumbnailSource = React.useMemo(() => (
    thumbnail ? { uri: thumbnail } : null
  ), [thumbnail]);

  useEffect(() => {
    fetchGenreThumbnail(genre.id).then(url => setThumbnail(url));
  }, [genre.id]);

  const scale = useSharedValue(1);
  const selectionProgress = useSharedValue(isSelected ? 1 : 0);
  const checkmarkScale = useSharedValue(isSelected ? 1 : 0);

  useEffect(() => {
    // Selection progress is used for the border and overall card state
    selectionProgress.value = withTiming(isSelected ? 1 : 0, { duration: 250 });
    // Checkmark has its own independently animated scale for character
    checkmarkScale.value = withSpring(isSelected ? 1 : 0, {
      ...Theme.animation.spring,
      stiffness: 300, 
      damping: 18,
    });
  }, [isSelected]);

  const handleToggle = () => {
    // Fire haptics and toggle state
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleGenre(genre.id);
  };

  const tap = Gesture.Tap()
    .maxDuration(250)
    .maxDeltaX(15) // Prevent selection when scrolling horizontally
    .maxDeltaY(15) // Prevent selection when scrolling vertically
    .shouldCancelWhenOutside(true)
    .onBegin(() => {
      scale.value = withSpring(0.92, Theme.animation.spring);
    })
    .onEnd((_event, success) => {
      if (success) {
        runOnJS(handleToggle)();
      }
    })
    .onFinalize(() => {
      scale.value = withSpring(1, Theme.animation.spring);
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const borderStyle = useAnimatedStyle(() => ({
    opacity: selectionProgress.value,
    borderWidth: 2.5,
    borderColor: Theme.colors.primary,
  }));

  const checkStyle = useAnimatedStyle(() => ({
    opacity: checkmarkScale.value,
    transform: [{ scale: checkmarkScale.value }],
  }));

  return (
    <GestureDetector gesture={tap}>
      <Animated.View shouldRasterizeIOS style={[styles.card, animatedStyle]}>
        {/* Background Image */}
        <Image
          source={thumbnailSource}
          placeholder={blurhash}
          style={StyleSheet.absoluteFillObject}
          contentFit="cover"
          transition={400}
        />

        {/* Gradient Layer */}
        <LinearGradient
          colors={['rgba(0,0,0,0.1)', 'rgba(0,0,0,0.65)']}
          style={StyleSheet.absoluteFillObject}
        />

        {/* Text Container */}
        <View style={styles.labelRow}>
          <Text style={styles.label} numberOfLines={1}>{genre.name}</Text>
        </View>

        {/* Selection Overlay (Border) - Absolute sibling for performance */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.borderOverlay, borderStyle]} />

        {/* Checkmark Badge */}
        <Animated.View style={[styles.checkBadge, checkStyle]}>
          <Ionicons name="checkmark" size={12} color="#FFF" />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  card: {
    width: GENRE_CARD_WIDTH,
    height: CARD_HEIGHT,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: Theme.colors.surfaceHighlight,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
    justifyContent: 'flex-end',
  },
  borderOverlay: {
    borderRadius: 14,
  },
  labelRow: {
    padding: 10,
    zIndex: 2,
  },
  label: {
    color: '#FFF',
    fontSize: Theme.typography.sizes.base,
    fontFamily: Theme.typography.fontFamily.bold,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  checkBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
});
