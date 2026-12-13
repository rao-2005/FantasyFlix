import React from 'react';
import Svg, { Path } from 'react-native-svg';

/**
 * The download mark: an arrow dropping onto a tray line, drawn with round caps and a slightly
 * heavy stroke so it matches the app's other icons. It replaces the outlined cloud-with-arrow
 * (Ionicons "cloud-download-outline"), which read as dated next to the rest of the UI.
 */
export function DownloadGlyph({ size = 22, color = '#FFF', strokeWidth = 2 }: { size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3v12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M7 10.5l5 5 5-5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M5 20.5h14" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    </Svg>
  );
}
