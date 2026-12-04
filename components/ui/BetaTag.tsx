/**
 * BETA pill, used on every entry point into Downloads.
 *
 * Downloads works but is still rough (no background transfers, no retry on a dropped
 * connection), so every control that leads into it says so rather than only the screen
 * you land on. One component so the wording and shape stay identical everywhere.
 *
 * `compact` is for sitting on top of a 44pt icon button, where the full pill would cover
 * the icon.
 */
import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

interface BetaTagProps {
  /** Accent to tint the pill with. Defaults to the app's purple. */
  color?: string;
  /** Smaller type and padding, for badges pinned to an icon. */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export default function BetaTag({ color = '#8B5CF6', compact = false, style }: BetaTagProps) {
  return (
    <View
      style={[
        styles.pill,
        compact && styles.pillCompact,
        { backgroundColor: `${color}26`, borderColor: `${color}66` },
        style,
      ]}
      // The label beside it already names the feature; this is decoration on top of that.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.text, compact && styles.textCompact, { color }]}>BETA</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'center',
  },
  pillCompact: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 5,
  },
  text: {
    fontSize: 9.5,
    lineHeight: 13,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.7,
  },
  textCompact: {
    fontSize: 7.5,
    lineHeight: 10,
    letterSpacing: 0.4,
  },
});
