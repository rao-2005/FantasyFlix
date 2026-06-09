import React, { useEffect } from 'react';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withTiming,
  withSpring,
} from 'react-native-reanimated';

const AnimatedPath = Animated.createAnimatedComponent(Path);

interface SvgBookmarkSnapProps {
  active: boolean;
  size?: number;
  activeColor?: string;
  inactiveColor?: string;
}

export const SvgBookmarkSnap: React.FC<SvgBookmarkSnapProps> = ({
  active,
  size = 24,
  activeColor = '#E5C46B',
  inactiveColor = '#FFF',
}) => {
  const dashOffset = useSharedValue(80);
  const fillOpacity = useSharedValue(0);

  // standard 24x24 bookmark path. Total length is around 70-80.
  const BOOKMARK_PATH = "M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z";

  useEffect(() => {
    if (active) {
      dashOffset.value = withTiming(0, { duration: 350 });
      fillOpacity.value = withTiming(1, { duration: 450 });
    } else {
      dashOffset.value = withTiming(80, { duration: 250 });
      fillOpacity.value = withTiming(0, { duration: 150 });
    }
  }, [active]);

  const animatedProps = useAnimatedProps(() => {
    return {
      strokeDashoffset: dashOffset.value,
      fillOpacity: fillOpacity.value,
    };
  });

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <AnimatedPath
        d={BOOKMARK_PATH}
        stroke={active ? activeColor : inactiveColor}
        strokeWidth={2}
        strokeDasharray={80}
        fill={activeColor}
        animatedProps={animatedProps}
      />
    </Svg>
  );
};
