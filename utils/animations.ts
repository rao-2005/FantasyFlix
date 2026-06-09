import { WithSpringConfig, WithTimingConfig } from 'react-native-reanimated';

/**
 * Standard spring configs driven by reanimated on the UI thread
 */
export const SPRING_PRESETS = {
  // Navigation stack transitions
  navigation: {
    mass: 0.8,
    damping: 16,
    stiffness: 180,
  } as WithSpringConfig,

  // Custom Bottom Sheet springy slide
  bottomSheet: {
    damping: 30,
    stiffness: 180,
  } as WithSpringConfig,

  // Movie card press-out bounce back
  cardPressOut: {
    damping: 18,
    stiffness: 200,
  } as WithSpringConfig,

  // Snappy animations (ripples, toggle transitions)
  snappy: {
    damping: 15,
    stiffness: 150,
    mass: 0.5,
  } as WithSpringConfig,

  // Elastic pop / bounce effects
  elastic: {
    damping: 12,
    stiffness: 180,
    mass: 0.8,
  } as WithSpringConfig,
};

/**
 * Timing configs for fading/sweeping animations
 */
export const TIMING_PRESETS = {
  fade: {
    duration: 300,
  } as WithTimingConfig,
  
  shimmer: {
    duration: 1200,
  } as WithTimingConfig,

  radialReveal: {
    duration: 450,
  } as WithTimingConfig,
};
