import React, { useEffect } from 'react';
import { StyleSheet, Pressable, View, ViewStyle, StyleProp } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  interpolateColor,
  FadeInDown,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useTheme } from '../../constants/ThemeContext';
import { SPRING_PRESETS } from '../../utils/animations';

interface AnimatedCardProps {
  children?: React.ReactNode;
  imageUrl?: string;
  blurhash?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  width: number;
  height: number;
  index?: number; // for scroll entry stagger delay
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  sharedTransitionTag?: string;
}

export const AnimatedCard: React.FC<AnimatedCardProps> = ({
  children,
  imageUrl,
  blurhash = 'L009jI^|00?b~q_39F?b~q_39F?b',
  onPress,
  onLongPress,
  width,
  height,
  index = 0,
  style,
  containerStyle,
  sharedTransitionTag,
}) => {
  const theme = useTheme();
  const scale = useSharedValue(1);
  const glowProgress = useSharedValue(0); // 0 -> 1

  const handlePressIn = () => {
    scale.value = withTiming(0.96, { duration: 120 });
    glowProgress.value = withTiming(1, { duration: 120 });
  };

  const handlePressOut = () => {
    scale.value = withSpring(1, SPRING_PRESETS.cardPressOut);
    glowProgress.value = withTiming(0, { duration: 200 });
  };

  const animatedStyle = useAnimatedStyle(() => {
    const borderColor = interpolateColor(
      glowProgress.value,
      [0, 1],
      [theme.colors.border, theme.colors.accent]
    );

    return {
      transform: [{ scale: scale.value }],
      borderColor: borderColor,
      borderWidth: 1,
      // Brightness overlay simulated using opacity blend on elevation or a overlay view
    };
  });

  const brightnessOverlayStyle = useAnimatedStyle(() => ({
    opacity: glowProgress.value * 0.15, // +15% brightness highlight overlay
  }));

  // stagger delay of 40ms per item, only active for first 6 items to prevent layout lags on scroll
  const enteringAnim = index < 6
    ? FadeInDown.delay(index * 40).duration(300)
    : undefined;

  return (
    <Animated.View
      entering={enteringAnim}
      style={[
        styles.container,
        { width },
        containerStyle,
      ]}
    >
      <Pressable
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={400}
        style={{ width: '100%', height }}
      >
        <Animated.View
          style={[
            styles.card,
            {
              height,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.borderRadius.card,
            },
            animatedStyle,
            style,
          ]}
        >
          {/* Faint 1px Inner-Light Rim */}
          <Animated.View
            style={[
              styles.rimHighlight,
              {
                borderColor: theme.colors.rimLight,
                borderRadius: theme.borderRadius.card - 1,
              },
            ]}
            pointerEvents="none"
          />

          {imageUrl && (
            <Image
              source={{ uri: imageUrl }}
              placeholder={blurhash}
              style={[styles.image, { borderRadius: theme.borderRadius.card - 1 }]}
              contentFit="cover"
              transition={300}
              {...(sharedTransitionTag ? { sharedTransitionTag } : {})}
            />
          )}

          {/* Brightness / glow overlay */}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.brightnessOverlay,
              { borderRadius: theme.borderRadius.card - 1 },
              brightnessOverlayStyle,
            ]}
            pointerEvents="none"
          />

          {/* Children sit above the artwork. Without a zIndex of their own they paint at 0, under
              the image (1), the brightness overlay (2) and the rim (3) — which is what hid the
              Continue Watching progress bar behind the poster. */}
          {children != null && (
            <View style={styles.overlayLayer} pointerEvents="box-none">
              {children}
            </View>
          )}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'relative',
  },
  card: {
    width: '100%',
    overflow: 'hidden',
    position: 'relative',
  },
  rimHighlight: {
    ...StyleSheet.absoluteFillObject,
    borderTopWidth: 1.2,
    borderLeftWidth: 0.5,
    borderRightWidth: 0.5,
    zIndex: 3,
  },
  image: {
    width: '100%',
    height: '100%',
    zIndex: 1,
  },
  brightnessOverlay: {
    backgroundColor: '#FFF',
    zIndex: 2,
  },
  overlayLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
  },
});
