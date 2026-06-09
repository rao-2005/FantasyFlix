import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  withTiming,
  SharedValue,
} from 'react-native-reanimated';
import { SPRING_PRESETS } from '../../utils/animations';

interface SvgHeartBurstProps {
  active: boolean;
  size?: number;
  activeColor?: string;
  inactiveColor?: string;
}

const HEART_PATH = "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

interface HeartParticleProps {
  progress: SharedValue<number>;
  angle: number;
  radius: number;
  activeColor: string;
}


const HeartParticle: React.FC<HeartParticleProps> = ({
  progress,
  angle,
  radius,
  activeColor,
}) => {
  const rad = (angle * Math.PI) / 180;
  const targetX = Math.cos(rad) * radius;
  const targetY = Math.sin(rad) * radius;

  const animatedStyle = useAnimatedStyle(() => {
    const currentScale = progress.value < 0.2 
      ? (progress.value / 0.2) * 1.4 // scale 0 -> 1.4
      : 1.4 - ((progress.value - 0.2) / 0.8) * 1.4; // scale 1.4 -> 0

    const currentX = progress.value * targetX;
    const currentY = progress.value * targetY;

    return {
      transform: [
        { translateX: currentX },
        { translateY: currentY },
        { scale: Math.max(0, currentScale) }
      ],
      opacity: 1 - progress.value,
    };
  });

  return (
    <Animated.View style={[styles.particle, animatedStyle]}>
      <Svg width={8} height={8} viewBox="0 0 24 24">
        <Path d={HEART_PATH} fill={activeColor} />
      </Svg>
    </Animated.View>
  );
};

export const SvgHeartBurst: React.FC<SvgHeartBurstProps> = ({
  active,
  size = 24,
  activeColor = '#E5C46B', // warm gold
  inactiveColor = '#FFF',
}) => {
  const mainScale = useSharedValue(1);
  const particleProgress = useSharedValue(0); // 0 -> 1

  // 6 particles at 60 degree intervals
  const angles = [0, 60, 120, 180, 240, 300];
  const radius = 18;

  useEffect(() => {
    if (active) {
      // Main heart bounce
      mainScale.value = withSequence(
        withSpring(0.7, { damping: 10, stiffness: 200 }),
        withSpring(1.3, { damping: 10, stiffness: 200 }),
        withSpring(1, SPRING_PRESETS.elastic)
      );

      // Surrounding particles burst outward
      particleProgress.value = 0;
      particleProgress.value = withTiming(1, { duration: 600 });
    } else {
      mainScale.value = withSequence(
        withTiming(0.8, { duration: 100 }),
        withSpring(1, SPRING_PRESETS.snappy)
      );
      particleProgress.value = withTiming(0, { duration: 200 });
    }
  }, [active]);

  const mainStyle = useAnimatedStyle(() => ({
    transform: [{ scale: mainScale.value }],
  }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={styles.particleOverlay} pointerEvents="none">
        {angles.map((angle) => (
          <HeartParticle
            key={angle}
            progress={particleProgress}
            angle={angle}
            radius={radius}
            activeColor={activeColor}
          />
        ))}
      </View>

      <Animated.View style={mainStyle}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            d={HEART_PATH}
            fill={active ? activeColor : 'none'}
            stroke={active ? activeColor : inactiveColor}
            strokeWidth={2}
          />
        </Svg>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  particleOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  particle: {
    position: 'absolute',
  },
});

