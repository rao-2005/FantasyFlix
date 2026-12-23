import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, withRepeat, Easing } from 'react-native-reanimated';

/**
 * Thin bar for the quiet server search (details screen, player overlay). Fills with the number of
 * servers checked; a faint pulse shows it is alive before the first one reports.
 */
export function SearchProgressBar({ done, total, color, label }: { done: number; total: number; color: string; label?: string }) {
  const frac = useSharedValue(0.06);
  const pulse = useSharedValue(0.55);
  useEffect(() => {
    const f = total > 0 ? Math.max(0.06, Math.min(1, done / total)) : 0.06;
    frac.value = withTiming(f, { duration: 350, easing: Easing.out(Easing.quad) });
  }, [done, total, frac]);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 700 }), -1, true);
  }, [pulse]);
  const fill = useAnimatedStyle(() => ({ width: `${frac.value * 100}%`, opacity: pulse.value }));
  return (
    <View accessibilityLabel={label ?? 'Checking servers'} style={{ height: 3, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.12)' }}>
      <Animated.View style={[{ height: 3, borderRadius: 2, backgroundColor: color }, fill]} />
    </View>
  );
}
