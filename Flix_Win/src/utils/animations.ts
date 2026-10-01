/**
 * FantasyFlix — Central Framer Motion System
 * Confident, physical, and restrained motion with zero cartoon bounce.
 */

import { Transition, Variants } from 'framer-motion';

// ── Motion Tokens ────────────────────────────────────────────────────────────

export const EASE_OUT_EXPO = [0.22, 1, 0.36, 1] as const;

export const SOFT_SPRING: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 30,
  mass: 1,
};

export const DURATIONS = {
  micro: 0.18, // 180ms
  ui: 0.32,    // 320ms
  scene: 0.6,  // 600ms
} as const;

// ── Common Transitions ───────────────────────────────────────────────────────

export const TRANSITION_ENTRANCE: Transition = {
  duration: DURATIONS.ui,
  ease: EASE_OUT_EXPO,
};

export const TRANSITION_SCENE: Transition = {
  duration: DURATIONS.scene,
  ease: EASE_OUT_EXPO,
};

export const TRANSITION_MICRO: Transition = {
  duration: DURATIONS.micro,
  ease: EASE_OUT_EXPO,
};

// ── Page Transition Variants ─────────────────────────────────────────────────
// Cross-fade with 12px upward settle and slight de-blur. No horizontal sliding.

export const pageTransitionVariants: Variants = {
  initial: {
    opacity: 0,
    y: 12,
    filter: 'blur(2px)',
  },
  animate: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: {
      duration: DURATIONS.ui,
      ease: EASE_OUT_EXPO,
    },
  },
  exit: {
    opacity: 0,
    y: -8,
    filter: 'blur(1px)',
    transition: {
      duration: 0.2,
      ease: EASE_OUT_EXPO,
    },
  },
};

// ── Stagger Container & Child Variants ───────────────────────────────────────

export const staggerContainerVariants: Variants = {
  initial: {},
  animate: {
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.05,
    },
  },
};

export const staggerItemVariants: Variants = {
  initial: {
    opacity: 0,
    y: 14,
  },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: DURATIONS.ui,
      ease: EASE_OUT_EXPO,
    },
  },
};

// ── Popover / Picker Variants (origin-aware scale+fade) ──────────────────────

export const popoverVariants: Variants = {
  initial: {
    opacity: 0,
    scale: 0.94,
    y: 6,
  },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      duration: DURATIONS.micro,
      ease: EASE_OUT_EXPO,
    },
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    y: 4,
    transition: {
      duration: 0.14,
      ease: EASE_OUT_EXPO,
    },
  },
};

// ── Interactive Tap & Hover Presets ──────────────────────────────────────────

export const buttonPressProps = {
  whileTap: { scale: 0.97 },
  transition: { duration: 0.1 },
};

export const cardHoverProps = {
  whileHover: { y: -6, scale: 1.03 },
  transition: { duration: 0.24, ease: EASE_OUT_EXPO },
};
