/**
 * Fullscreen touch gestures for the phone player.
 *
 *  - Pinch: zoom the picture between "fit" (whole frame, letterboxed) and "fill" (no bars), and no
 *    further. The limit is computed from the video's real size, so a 2.39:1 film stops exactly when
 *    it fills a phone's screen. Releasing snaps to whichever end is nearer, as YouTube does.
 *  - Vertical swipe on the right side: volume (Android only).
 *    A swipe only starts after a clear vertical move, and never on the top bar or the scrubber, so
 *    it cannot be confused with a tap, a double-tap seek or a scrub.
 *
 * The HUDs (vertical sliders and the zoom toast) are animated with GSAP. GSAP tweens plain
 * numbers here and writes them into Reanimated shared values, which move the views; the slider
 * fill itself follows the finger directly, without a tween, so it never lags the gesture.
 */
import React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing, runOnJS, type SharedValue } from 'react-native-reanimated';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { gsap } from 'gsap';

const PJ = { surface: 'rgba(20,16,31,0.86)', line: 'rgba(243,241,250,0.14)', text: '#F3F1FA', muted: '#8D88A3' };

/** iOS keeps a web video's volume read-only, so the volume swipe is Android-only for now. */
export const VOLUME_GESTURE_SUPPORTED = Platform.OS === 'android';

interface Props {
  enabled: boolean;
  /** Zoom is kept for as long as this is true, even while gestures are disabled by a panel. */
  fullscreen: boolean;
  width: number;
  height: number;
  videoSize: { w: number; h: number } | null;
  /** Scale applied to the video layer by the parent. */
  zoom: SharedValue<number>;
  volume: number;
  accentColor: string;
  onVolume: (v: number) => void;
  /** Called while a volume swipe is in progress, so the parent can keep controls hidden. */
  onSwipeActive?: (active: boolean) => void;
  children: React.ReactNode;
}

/** How far the picture may scale: from contain to cover, never beyond. */
export function fillScaleFor(width: number, height: number, video: { w: number; h: number } | null): number {
  if (!video || !video.w || !video.h || !width || !height) return 1;
  const fit = Math.min(width / video.w, height / video.h);
  const fill = Math.max(width / video.w, height / video.h);
  return Math.max(1, Math.min(3, fill / fit));
}

/** A GSAP tween on a plain number, mirrored into a shared value every frame. */
function tweenShared(sv: SharedValue<number>, proxy: { v: number }, to: number, vars: gsap.TweenVars) {
  gsap.killTweensOf(proxy);
  proxy.v = sv.value;
  gsap.to(proxy, { v: to, ...vars, onUpdate: () => { sv.value = proxy.v; } });
}

export function PlayerGestureLayer(p: Props) {
  const { enabled, width, height } = p;
  const maxZoom = fillScaleFor(width, height, p.videoSize);
  const zoomStart = useSharedValue(1);

  // HUD state: whether the slider is mounted, its level (0..1) and its visibility, all on the UI thread.
  const [hudMounted, setHudMounted] = React.useState(false);
  const level = useSharedValue(0);
  const hudOpacity = useSharedValue(0);
  const hudShift = useSharedValue(0);
  const hudProxy = React.useRef({ v: 0 }).current;
  const shiftProxy = React.useRef({ v: 0 }).current;
  const hideTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const toastOpacity = useSharedValue(0);
  const toastY = useSharedValue(8);
  const toastProxy = React.useRef({ v: 0 }).current;
  const toastYProxy = React.useRef({ v: 8 }).current;

  const showHud = React.useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setHudMounted(true);
    // Slides in from the right edge and fades up; GSAP owns the motion.
    hudShift.value = 14;
    tweenShared(hudOpacity, hudProxy, 1, { duration: 0.18, ease: 'power2.out' });
    tweenShared(hudShift, shiftProxy, 0, { duration: 0.26, ease: 'back.out(1.6)' });
  }, [hudOpacity, hudShift, hudProxy, shiftProxy]);
  const hideHudSoon = React.useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      tweenShared(hudOpacity, hudProxy, 0, { duration: 0.28, ease: 'power2.in' });
    }, 650);
  }, [hudOpacity, hudProxy]);
  const flashToast = React.useCallback((text: string) => {
    setToast(text);
    tweenShared(toastOpacity, toastProxy, 1, { duration: 0.16, ease: 'power2.out' });
    toastY.value = 8;
    tweenShared(toastY, toastYProxy, 0, { duration: 0.3, ease: 'back.out(1.8)' });
    setTimeout(() => tweenShared(toastOpacity, toastProxy, 0, { duration: 0.3, ease: 'power2.in', delay: 0.9 }), 0);
  }, [toastOpacity, toastY, toastProxy, toastYProxy]);

  React.useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    gsap.killTweensOf([hudProxy, shiftProxy, toastProxy, toastYProxy]);
  }, [hudProxy, shiftProxy, toastProxy, toastYProxy]);

  // Leaving fullscreen always returns to the original framing.
  React.useEffect(() => {
    if (!p.fullscreen) p.zoom.value = withTiming(1, { duration: 200 });
  }, [p.fullscreen, p.zoom]);

  // Every function handed to runOnJS is registered on the UI runtime and kept for the
  // app's lifetime (software-mansion/react-native-reanimated#9661). The player re-renders
  // ~4x/s while playing, so re-creating these would leak a closure graph per render until
  // the Hermes heap aborts. They must keep one identity for the component's whole life,
  // so the changing props they need are read from a ref instead of captured.
  const latest = React.useRef(p);
  latest.current = p;

  // JS-side appliers for the swipe (called with runOnJS, coalesced to one per frame).
  const pending = React.useRef<number | null>(null);
  const raf = React.useRef<number | null>(null);
  const applyLevel = React.useCallback((v: number) => {
    pending.current = v;
    if (raf.current != null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      if (pending.current != null) latest.current.onVolume(pending.current);
    });
  }, []);
  const startSwipe = React.useCallback(() => {
    latest.current.onSwipeActive?.(true);
    showHud();
  }, [showHud]);
  const endSwipe = React.useCallback(() => {
    latest.current.onSwipeActive?.(false);
    hideHudSoon();
  }, [hideHudSoon]);
  const announceZoom = React.useCallback((filled: boolean) => flashToast(filled ? 'Zoomed to fill' : 'Original'), [flashToast]);

  // ── Gestures ──
  const TOP_GUARD = 64;      // title bar
  const BOTTOM_GUARD = 110;  // scrubber + bar
  const armed = useSharedValue(false);   // touch started in the volume band
  const startLevel = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const volumeNow = useSharedValue(p.volume);
  React.useEffect(() => { volumeNow.value = p.volume; }, [volumeNow, p.volume]);

  const pinch = React.useMemo(() => Gesture.Pinch()
    .enabled(enabled && maxZoom > 1.01)
    .onStart(() => { zoomStart.value = p.zoom.value; })
    .onUpdate(e => {
      p.zoom.value = Math.max(1, Math.min(maxZoom, zoomStart.value * e.scale));
    })
    .onEnd(() => {
      const filled = p.zoom.value > (1 + maxZoom) / 2;
      p.zoom.value = withTiming(filled ? maxZoom : 1, { duration: 220, easing: Easing.out(Easing.cubic) });
      runOnJS(announceZoom)(filled);
    }), [enabled, maxZoom, zoomStart, p.zoom, announceZoom]);

  const swipe = React.useMemo(() => Gesture.Pan()
    .enabled(enabled)
    .manualActivation(true)
    .onTouchesDown((e, state) => {
      const t = e.allTouches[0];
      if (!t || e.allTouches.length > 1) { state.fail(); return; }
      startX.value = t.x;
      startY.value = t.y;
      const inBand = t.y > TOP_GUARD && t.y < height - BOTTOM_GUARD;
      armed.value = VOLUME_GESTURE_SUPPORTED && inBand && t.x > width * 0.6;
      if (!armed.value) state.fail();
    })
    .onTouchesMove((e, state) => {
      const t = e.allTouches[0];
      if (!t || e.allTouches.length > 1) { state.fail(); return; }
      const dx = Math.abs(t.x - startX.value);
      const dy = Math.abs(t.y - startY.value);
      if (dx > 24 && dx > dy) state.fail();
      else if (dy > 12) state.activate();
    })
    .onStart(() => {
      startLevel.value = volumeNow.value;
      level.value = startLevel.value;
      runOnJS(startSwipe)();
    })
    .onUpdate(e => {
      // A full swipe across 70% of the screen height covers the whole range.
      const next = Math.max(0, Math.min(1, startLevel.value - e.translationY / (height * 0.7)));
      level.value = next;
      runOnJS(applyLevel)(next);
    })
    .onFinalize(() => { if (armed.value) runOnJS(endSwipe)(); }),
    [enabled, width, height, armed, startX, startY, startLevel, level, volumeNow, startSwipe, applyLevel, endSwipe]);

  const gesture = React.useMemo(() => Gesture.Simultaneous(pinch, swipe), [pinch, swipe]);

  // ── HUD styles ──
  const hudStyle = useAnimatedStyle(() => ({ opacity: hudOpacity.value, transform: [{ translateX: hudShift.value }] }));
  const fillStyle = useAnimatedStyle(() => ({ height: `${Math.round(level.value * 100)}%` }));
  const toastStyle = useAnimatedStyle(() => ({ opacity: toastOpacity.value, transform: [{ translateY: toastY.value }] }));

  const icon = p.volume <= 0.001 ? 'volume-off' : p.volume < 0.34 ? 'volume-low' : p.volume < 0.67 ? 'volume-medium' : 'volume-high';

  return (
    <GestureDetector gesture={gesture}>
      <View style={StyleSheet.absoluteFill} collapsable={false}>
        {p.children}

        {enabled && hudMounted && (
          <Animated.View
            pointerEvents="none"
            style={[styles.hud, { right: Math.max(28, width * 0.06) }, hudStyle]}
          >
            <MaterialCommunityIcons name={icon as any} size={22} color={PJ.text} />
            <View style={styles.track}>
              <Animated.View style={[styles.fill, { backgroundColor: p.accentColor }, fillStyle]} />
            </View>
            <Text style={styles.pct}>{`${Math.round(p.volume * 100)}%`}</Text>
          </Animated.View>
        )}

        {enabled && toast && (
          <Animated.View pointerEvents="none" style={[styles.toast, toastStyle]}>
            <MaterialCommunityIcons name={toast === 'Original' ? 'fit-to-screen-outline' : 'arrow-expand-all'} size={16} color={PJ.text} />
            <Text style={styles.toastText}>{toast}</Text>
          </Animated.View>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  hud: {
    position: 'absolute',
    top: '50%',
    marginTop: -110,
    width: 56,
    height: 220,
    borderRadius: 28,
    backgroundColor: PJ.surface,
    borderWidth: 1,
    borderColor: PJ.line,
    alignItems: 'center',
    paddingVertical: 14,
    gap: 10,
    zIndex: 200,
  },
  track: {
    flex: 1,
    width: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(243,241,250,0.18)',
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  fill: { width: '100%', borderRadius: 3 },
  pct: { color: PJ.text, fontSize: 12, fontFamily: 'Inter-Bold', fontVariant: ['tabular-nums'] },
  toast: {
    position: 'absolute',
    top: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    backgroundColor: PJ.surface,
    borderWidth: 1,
    borderColor: PJ.line,
    zIndex: 200,
  },
  toastText: { color: PJ.text, fontSize: 13.5, fontFamily: 'Inter-Bold' },
});
