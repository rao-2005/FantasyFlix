import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';

const AnimatedLinearGradient = Animated.createAnimatedComponent(LinearGradient);

interface SkeletonLoaderProps {
  children?: React.ReactElement;
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
}

export const SkeletonLoader: React.FC<SkeletonLoaderProps> = ({
  children,
  width = '100%',
  height = '100%',
  borderRadius = 8,
}) => {
  const theme = useTheme();
  const translateX = useSharedValue(-1.5); // Starts from left

  useEffect(() => {
    translateX.value = withRepeat(
      withTiming(1.5, {
        duration: 1200,
        easing: Easing.linear,
      }),
      -1, // loop forever
      false
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value * 200 }], // sweep translation
  }));

  const isDark = theme.id !== 'light';
  const baseColor = isDark ? '#1C1C28' : '#E8E6F0';
  const highlightColor = isDark ? '#2A2A3C' : '#F4F2FF';
  const shimmerColors = [baseColor, highlightColor, baseColor] as const;

  // If no children provided, render a simple single shape shimmer block
  if (!children) {
    return (
      <View
        style={{
          width: width as any,
          height: height as any,
          borderRadius,
          overflow: 'hidden',
          backgroundColor: baseColor,
          position: 'relative',
        }}
      >
        <AnimatedLinearGradient
          colors={shimmerColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[StyleSheet.absoluteFill, animatedStyle]}
        />
      </View>
    );
  }

  // Otherwise, use the children elements as a mask for the sweep
  return (
    <View style={{ width: width as any, height: height as any, overflow: 'hidden' }}>
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={children}
      >
        {/* Base background layer */}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: baseColor }]} />

        {/* Shimmer sweeping layer */}
        <AnimatedLinearGradient
          colors={shimmerColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[StyleSheet.absoluteFill, animatedStyle]}
        />
      </MaskedView>
    </View>
  );
};
