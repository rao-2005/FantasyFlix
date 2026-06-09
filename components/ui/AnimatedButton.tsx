import React, { useRef, useEffect } from 'react';
import { StyleSheet, Pressable, ViewStyle, StyleProp, GestureResponderEvent } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  useAnimatedProps,
  withRepeat,
  withSequence,
  interpolate,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { SvgRipple, SvgRippleRef } from './SvgRipple';
import { SPRING_PRESETS } from '../../utils/animations';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const AnimatedLinearGradient = Animated.createAnimatedComponent(LinearGradient);

interface AnimatedButtonProps {
  children: React.ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  loading?: boolean;
  hapticType?: Haptics.ImpactFeedbackStyle;
  rippleColor?: string;
  accessibilityLabel: string;
}

export const AnimatedButton: React.FC<AnimatedButtonProps> = ({
  children,
  onPress,
  onLongPress,
  style,
  disabled = false,
  loading = false,
  hapticType = Haptics.ImpactFeedbackStyle.Medium,
  rippleColor,
  accessibilityLabel,
}) => {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  const shimmerTranslateX = useSharedValue(-100);
  const rippleRef = useRef<SvgRippleRef>(null);

  // Disable opacity transition
  useEffect(() => {
    opacity.value = withTiming(disabled ? 0.38 : 1, { duration: 300 });
  }, [disabled]);

  // Shimmer loop when loading
  useEffect(() => {
    if (loading) {
      shimmerTranslateX.value = -100;
      shimmerTranslateX.value = withRepeat(
        withTiming(100, { duration: 1200 }),
        -1, // loop forever
        false
      );
    } else {
      shimmerTranslateX.value = -100;
    }
  }, [loading]);

  const handlePressIn = () => {
    if (disabled || loading) return;
    scale.value = withSpring(0.96, SPRING_PRESETS.snappy);
    Haptics.impactAsync(hapticType).catch(() => {});
  };

  const handlePressOut = () => {
    if (disabled || loading) return;
    scale.value = withSpring(1, SPRING_PRESETS.cardPressOut);
  };

  const handlePress = (e: GestureResponderEvent) => {
    if (disabled || loading) return;
    const { locationX, locationY } = e.nativeEvent;
    rippleRef.current?.trigger(locationX, locationY);
    onPress?.(e);
  };

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  const shimmerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(shimmerTranslateX.value, [-100, 100], [-150, 150]) }],
  }));

  return (
    <AnimatedPressable
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      onLongPress={onLongPress ? (e) => {
        if (disabled || loading) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
        onLongPress(e);
      } : undefined}
      disabled={disabled || loading}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      style={[styles.button, style, animatedStyle]}
    >
      {children}
      
      {/* Svg Tap Ripple Overlay */}
      {!disabled && !loading && (
        <SvgRipple ref={rippleRef} color={rippleColor} />
      )}

      {/* Loading Shimmer Sweep Layer */}
      {loading && (
        <AnimatedLinearGradient
          colors={['transparent', 'rgba(255, 255, 255, 0.15)', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[StyleSheet.absoluteFill, shimmerStyle]}
        />
      )}
    </AnimatedPressable>
  );
};

const styles = StyleSheet.create({
  button: {
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
