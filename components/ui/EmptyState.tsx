import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';

interface EmptyStateProps {
  title: string;
  description: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description }) => {
  const theme = useTheme();
  const scale = useSharedValue(0.97);

  useEffect(() => {
    scale.value = withRepeat(
      withTiming(1.0, {
        duration: 1200,
        easing: Easing.inOut(Easing.ease),
      }),
      -1, // loop infinitely
      true // reverse animation
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.svgWrapper, animatedStyle]}>
        <Svg width={140} height={140} viewBox="0 0 100 100" fill="none">
          {/* Outer Ring */}
          <Circle cx="50" cy="50" r="40" stroke={theme.colors.border} strokeWidth="2" strokeDasharray="4 4" />
          
          {/* Cinematic Board / Popcorn Silhouette */}
          <Rect x="35" y="35" width="30" height="30" rx="6" fill={`${theme.colors.accent}1F`} stroke={theme.colors.accent} strokeWidth="2" />
          
          {/* Reel holes or details inside */}
          <Circle cx="43" cy="43" r="3" fill={theme.colors.accent} />
          <Circle cx="57" cy="43" r="3" fill={theme.colors.accent} />
          <Path d="M40 55C40 55 45 58 50 58C55 58 60 55 60 55" stroke={theme.colors.accent} strokeWidth="2" strokeLinecap="round" />
          
          {/* Magnifying glass or search accent */}
          <Path d="M62 62 L80 80" stroke={theme.colors.accent2} strokeWidth="4" strokeLinecap="round" />
          <Circle cx="62" cy="62" r="6" stroke={theme.colors.accent2} strokeWidth="3" fill={theme.colors.bg} />
        </Svg>
      </Animated.View>

      <Text style={[styles.title, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
        {title}
      </Text>
      <Text style={[styles.description, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
        {description}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 48,
    width: '100%',
  },
  svgWrapper: {
    marginBottom: 24,
  },
  title: {
    fontSize: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
});
