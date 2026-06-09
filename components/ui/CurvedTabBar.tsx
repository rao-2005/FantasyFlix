import { Feather } from '@expo/vector-icons';
import MaskedView from '@react-native-masked-view/masked-view';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { LayoutChangeEvent, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export default function CurvedTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDark = theme.id !== 'light';
  const [dimensions, setDimensions] = useState({ width: 0, height: 64 });

  // Adjusted mathematically for perfect concentric shoulders
  const SINK_R = 34; // Provides perfect 6px uniform gap around the 28px radius ball
  const BALL_CENTER_Y = 2; // Exact Y center of the elevated orb
  const SHOULDER_DROP_Y = 14; // Deep enough intersection point for a buttery smooth sweeping curve
  const CORNER_R = 20; // Edge rounding
  const SIDE_PADDING = 32; // Guarantees the sink never conflicts with corners

  const buttonWidth = (dimensions.width - (SIDE_PADDING * 2)) / state.routes.length;

  const activeIndex = state.index;
  const xPosition = useSharedValue(0);

  useEffect(() => {
    if (buttonWidth > 0) {
      const targetX = SIDE_PADDING + (activeIndex * buttonWidth) + (buttonWidth / 2);
      xPosition.value = withSpring(targetX, {
        damping: 18,
        stiffness: 160,
        mass: 0.5
      });
    }
  }, [activeIndex, buttonWidth]);

  const animatedPathProps = useAnimatedProps(() => {
    const w = dimensions.width;
    const h = dimensions.height;
    const cx = xPosition.value;

    // Calculate exact tangent intersection for G1 geometric continuity
    const yDiff = SHOULDER_DROP_Y - BALL_CENTER_Y;
    const dx = Math.sqrt(SINK_R * SINK_R - yDiff * yDiff);
    const cpDx = dx + (SHOULDER_DROP_Y * yDiff) / dx; // Control point X-offset from center

    const startX = cx - cpDx - 8; // Extra padding for a perfectly flat lead-in
    const endX = cx + cpDx + 8;

    // Circular Sink Path with mathematically flawless tangents
    const d = `
      M ${CORNER_R},0
      L ${startX},0
      Q ${cx - cpDx},0 ${cx - dx},${SHOULDER_DROP_Y}
      A ${SINK_R},${SINK_R} 0 0,0 ${cx + dx},${SHOULDER_DROP_Y}
      Q ${cx + cpDx},0 ${endX},0
      L ${w - CORNER_R},0
      A ${CORNER_R},${CORNER_R} 0 0,1 ${w},${CORNER_R}
      L ${w},${h - CORNER_R}
      A ${CORNER_R},${CORNER_R} 0 0,1 ${w - CORNER_R},${h}
      L ${CORNER_R},${h}
      A ${CORNER_R},${CORNER_R} 0 0,1 0,${h - CORNER_R}
      L 0,${CORNER_R}
      A ${CORNER_R},${CORNER_R} 0 0,1 ${CORNER_R},0
      Z
    `;
    return { d };
  });

  const getIconName = (routeName: string) => {
    switch (routeName) {
      case 'index': return 'home';
      case 'search': return 'search';
      case 'favorites': return 'heart';
      case 'settings': return 'user';
      default: return 'circle';
    }
  };

  const activeCircleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: xPosition.value - 28 },
      { translateY: -26 } // Ball center is now at exactly Y=2
    ]
  }));

  // Light mode: frosted white; Dark mode: deep frosted dark
  const transition = useSharedValue(isDark ? 1 : 0);

  useEffect(() => {
    transition.value = withTiming(isDark ? 1 : 0, { duration: 400 });
  }, [isDark]);

  const darkOverlayStyle = useAnimatedStyle(() => ({
    opacity: transition.value,
  }));

  const lightOverlayStyle = useAnimatedStyle(() => ({
    opacity: 1 - transition.value,
  }));

  const strokeColor = isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.08)';
  const inactiveColor = isDark ? 'rgba(255, 255, 255, 0.6)' : 'rgba(0, 0, 0, 0.5)';
  const activeColor = isDark ? '#FFFFFF' : '#000000';

  return (
    <View
      style={[
        styles.container,
        {
          paddingBottom: Platform.OS === 'ios'
            ? Math.max(0, insets.bottom - 10)
            : (insets.bottom > 0 ? insets.bottom : 6)
        }
      ]}
    >
      <View
        style={styles.tabBarWrap}
        onLayout={(e: LayoutChangeEvent) => setDimensions({ width: e.nativeEvent.layout.width, height: 64 })}
      >
        {/* SVG Background Layer */}
        {dimensions.width > 0 && (
          <View style={StyleSheet.absoluteFill}>
            {Platform.OS === 'web' ? (
              <View style={StyleSheet.absoluteFill}>
                <Svg width={dimensions.width} height={dimensions.height}>
                  <AnimatedPath
                    animatedProps={animatedPathProps}
                    fill={isDark ? 'rgba(25, 25, 30, 0.95)' : 'rgba(255, 255, 255, 0.95)'}
                  />
                </Svg>
              </View>
            ) : (
              <MaskedView
                style={StyleSheet.absoluteFill}
                maskElement={
                  <Svg width={dimensions.width} height={dimensions.height}>
                    <AnimatedPath
                      animatedProps={animatedPathProps}
                      fill="black"
                    />
                  </Svg>
                }
              >
                <View style={StyleSheet.absoluteFill}>
                  <BlurView
                    intensity={95}
                    tint={isDark ? 'dark' : 'light'}
                    style={StyleSheet.absoluteFill}
                  />
                  <View
                    style={[
                      StyleSheet.absoluteFill,
                      { backgroundColor: isDark ? 'rgba(15, 15, 20, 0.65)' : 'rgba(255, 255, 255, 0.85)' }
                    ]}
                  />
                </View>
              </MaskedView>
            )}

            {/* Outline overlay */}
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <Svg width={dimensions.width} height={dimensions.height}>
                <AnimatedPath
                  animatedProps={animatedPathProps}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={1.5}
                />
              </Svg>
            </View>
          </View>
        )}

        {/* Floating Active Circle */}
        {dimensions.width > 0 && (
          <Animated.View style={[styles.activeCircle, activeCircleStyle]} />
        )}

        {/* Tab Buttons */}
        <View style={styles.buttonsContainer}>
          {state.routes.map((route, index) => {
            const { options } = descriptors[route.key];
            const isFocused = state.index === index;

            const onPress = () => {
              if (Platform.OS !== 'web') {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => { });
              }
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });

              if (!isFocused && !event.defaultPrevented) {
                navigation.navigate(route.name, route.params);
              }
            };

            return (
              <TabItem
                key={route.key}
                isFocused={isFocused}
                onPress={onPress}
                iconName={getIconName(route.name)}
                inactiveColor={inactiveColor}
                activeColor={activeColor}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

function TabItem({ isFocused, onPress, iconName, title, inactiveColor, activeColor }: any) {
  const translateY = useSharedValue(0);
  useEffect(() => {
    translateY.value = withSpring(isFocused ? -30 : 0, { // Matches icon center to Y=2
      damping: 15,
      stiffness: 160,
      mass: 0.5
    });
  }, [isFocused]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Pressable style={styles.tabButton} onPress={onPress}>
      <Animated.View style={[styles.iconContainer, iconStyle]}>
        <Feather name={iconName} size={24} color={isFocused ? activeColor : inactiveColor} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    width: '100%',
    paddingHorizontal: 20,
    zIndex: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 20,
    elevation: 20,
  },
  tabBarWrap: {
    height: 64,
    width: '100%',
    position: 'relative',
  },
  activeCircle: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Theme.colors.primary,
    top: 0,
    left: 0,
    shadowColor: Theme.colors.primary,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.9,
    shadowRadius: 20,
    elevation: 15,
    zIndex: 1,
    borderWidth: 3,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  buttonsContainer: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    zIndex: 2,
    paddingHorizontal: 32, // Matches SIDE_PADDING
  },
  tabButton: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconContainer: {
    position: 'absolute',
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 3,
  },
  labelText: {
    color: Theme.colors.primary,
    fontSize: 11,
    fontFamily: Theme.typography.fontFamily.bold,
    letterSpacing: 0.5,
  }
});
