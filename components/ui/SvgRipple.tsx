import React, { useImperativeHandle, forwardRef } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withTiming,
  Easing,
} from 'react-native-reanimated';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface SvgRippleRef {
  trigger: (x: number, y: number) => void;
}

interface SvgRippleProps {
  color?: string;
}

export const SvgRipple = forwardRef<SvgRippleRef, SvgRippleProps>(({ color = 'rgba(255, 255, 255, 0.35)' }, ref) => {
  const centerX = useSharedValue(0);
  const centerY = useSharedValue(0);
  const progress = useSharedValue(0); // 0 -> 1

  useImperativeHandle(ref, () => ({
    trigger: (x: number, y: number) => {
      'worklet';
      centerX.value = x;
      centerY.value = y;
      progress.value = 0;
      progress.value = withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) });
    },
  }));

  const animatedProps = useAnimatedProps(() => {
    return {
      cx: centerX.value,
      cy: centerY.value,
      r: progress.value * 32, // expands radius 0 -> 32
      opacity: 1 - progress.value, // fades from 1 -> 0
    };
  });

  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <AnimatedCircle
        fill={color}
        animatedProps={animatedProps}
      />
    </Svg>
  );
});

SvgRipple.displayName = 'SvgRipple';
