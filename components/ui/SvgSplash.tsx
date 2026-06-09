import React, { useEffect } from 'react';
import { StyleSheet, Dimensions, View } from 'react-native';
import Svg, { Path, Circle, G } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedProps,
  withSpring,
  withTiming,
  withDelay,
  runOnJS,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);

interface SvgSplashProps {
  onComplete: () => void;
}

export const SvgSplash: React.FC<SvgSplashProps> = ({ onComplete }) => {
  const theme = useTheme();
  
  // Animation shared values
  const strokeDash = useSharedValue(200);
  const logoScale = useSharedValue(0);
  const logoRotate = useSharedValue(0);
  const particleProgress = useSharedValue(0); // 0 -> 1
  const containerOpacity = useSharedValue(1);

  // SVG Path representing a stylized "C" & "F" cinematic mark
  const LOGO_PATH = "M 25 35 L 25 65 L 55 65 M 25 50 L 45 50 M 25 35 L 55 35 L 55 45";

  // Particle offset configurations (16 circles radiating outward)
  const particles = Array.from({ length: 16 }).map((_, idx) => {
    const angle = (idx * 360) / 16;
    const rad = (angle * Math.PI) / 180;
    const distance = 80 + Math.random() * 40; // distance of travel
    return {
      x: Math.cos(rad) * distance,
      y: Math.sin(rad) * distance,
      r: 3 + Math.random() * 3, // size of particle
    };
  });

  useEffect(() => {
    // 1. Draw the SVG line path
    strokeDash.value = withTiming(0, { duration: 1200, easing: Easing.bezier(0.25, 0.1, 0.25, 1) });

    // 2. Bounce, scale, and rotate the logo
    logoScale.value = withDelay(
      400,
      withSpring(1.0, { mass: 0.6, damping: 14, stiffness: 160 })
    );
    logoRotate.value = withDelay(
      500,
      withSpring(360, { mass: 0.6, damping: 14, stiffness: 160 })
    );

    // 3. Trigger particle scatter outward
    particleProgress.value = withDelay(
      1500,
      withTiming(1, { duration: 900, easing: Easing.out(Easing.quad) })
    );

    // 4. Fade out container and complete
    containerOpacity.value = withDelay(
      2600,
      withTiming(0, { duration: 500 }, (finished) => {
        if (finished) {
          runOnJS(onComplete)();
        }
      })
    );
  }, []);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.value,
  }));

  const logoProps = useAnimatedProps(() => ({
    transform: `translate(50, 50) scale(${logoScale.value}) rotate(${logoRotate.value}) translate(-50, -50)`,
  }));

  const logoPathProps = useAnimatedProps(() => ({
    strokeDashoffset: strokeDash.value,
  }));

  return (
    <Animated.View
      style={[
        styles.container,
        { backgroundColor: theme.colors.bg },
        containerStyle,
      ]}
    >
      <View style={styles.centerWrap}>
        {/* Particle and logo drawing Canvas */}
        <Svg width={300} height={300} viewBox="0 0 100 100">
          
          {/* 16 Scatter particles */}
          {particles.map((p, idx) => {
            const particleProps = useAnimatedProps(() => {
              const currentX = 50 + particleProgress.value * p.x;
              const currentY = 50 + particleProgress.value * p.y;
              const currentOpacity = particleProgress.value < 0.1
                ? (particleProgress.value / 0.1)
                : 1 - particleProgress.value;

              return {
                cx: currentX,
                cy: currentY,
                r: p.r * (1 - particleProgress.value * 0.4),
                opacity: Math.max(0, currentOpacity),
              };
            });

            return (
              <AnimatedCircle
                key={idx}
                fill={theme.colors.accent}
                animatedProps={particleProps}
              />
            );
          })}

          {/* Core Logomark */}
          <AnimatedG animatedProps={logoProps}>
            <AnimatedPath
              d={LOGO_PATH}
              stroke={theme.colors.accent}
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="200"
              animatedProps={logoPathProps}
              fill="none"
            />
          </AnimatedG>
        </Svg>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 99999,
  },
  centerWrap: {
    width: 300,
    height: 300,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
