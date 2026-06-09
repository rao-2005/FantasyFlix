import { Feather } from '@expo/vector-icons';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View, Dimensions, Text } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  runOnJS,
  interpolate,
  Extrapolation,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../constants/ThemeContext';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const TAB_BAR_WIDTH = Math.min(SCREEN_WIDTH - 40, 420);
const BAR_HEIGHT = 74; 
const BAR_PADDING = 12;

export default function LiquidGlassTabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDark = theme.id !== 'light';
  
  const activeIndex = state.index;
  const numTabs = state.routes.length;
  const itemWidth = (TAB_BAR_WIDTH - (BAR_PADDING * 2)) / numTabs;
  
  // SHARED VALUES
  const translateX = useSharedValue(activeIndex * itemWidth);
  const indicatorScale = useSharedValue(1);
  const isDragging = useSharedValue(false);
  const hoverIndex = useSharedValue(activeIndex);

  // Sync translateX when activeIndex changes externally
  useEffect(() => {
    if (!isDragging.value) {
      translateX.value = withSpring(activeIndex * itemWidth, {
        damping: 15,
        stiffness: 120,
        mass: 0.8,
      });
    }
  }, [activeIndex]);

  const navigateToTab = (index: number) => {
    const route = state.routes[index];
    const isFocused = state.index === index;
    if (!isFocused) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      navigation.navigate(route.name, route.params);
    }
  };

  const panGesture = Gesture.Pan()
    .onStart(() => {
      isDragging.value = true;
      indicatorScale.value = withTiming(1.08, { duration: 250 });
      runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Medium);
    })
    .onUpdate((event) => {
      const newX = (activeIndex * itemWidth) + event.translationX;
      translateX.value = newX;
      
      const nextHover = Math.round(Math.max(0, Math.min(newX, (numTabs - 1) * itemWidth)) / itemWidth);
      if (nextHover !== hoverIndex.value) {
        hoverIndex.value = nextHover;
        runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Light);
      }
    })
    .onEnd(() => {
      isDragging.value = false;
      indicatorScale.value = withTiming(1, { duration: 250 });
      
      const finalX = translateX.value;
      const nearestIndex = Math.round(Math.max(0, Math.min(finalX, (numTabs - 1) * itemWidth)) / itemWidth);
      
      runOnJS(navigateToTab)(nearestIndex);
      
      translateX.value = withSpring(nearestIndex * itemWidth, {
        damping: 14,
        stiffness: 100,
        mass: 1,
      });
    });

  // Calculate stretch based on velocity more safely using distance from target
  // and derivative of translateX (Reanimated handles this well)
  const indicatorStyle = useAnimatedStyle(() => {
    const displayX = interpolate(
      translateX.value,
      [0, (numTabs - 1) * itemWidth],
      [0, (numTabs - 1) * itemWidth],
      Extrapolation.CLAMP
    );

    // Dynamic stretch based on the delta from current position
    // This is safer and cleaner than frame-by-frame velocity tracking
    const stretch = interpolate(
      Math.abs(translateX.value - (activeIndex * itemWidth)), 
      [0, itemWidth * 1.5], 
      [1, 1.45], 
      Extrapolation.CLAMP
    );
    const thinned = interpolate(
      Math.abs(translateX.value - (activeIndex * itemWidth)), 
      [0, itemWidth * 1.5], 
      [1, 0.85], 
      Extrapolation.CLAMP
    );

    return {
      transform: [
        { translateX: displayX },
        { scaleX: stretch * indicatorScale.value },
        { scaleY: thinned * indicatorScale.value },
      ],
    };
  });

  const getRouteInfo = (routeName: string) => {
    switch (routeName) {
      case 'index': return { name: 'home', label: 'Discover' };
      case 'search': return { name: 'search', label: 'Search' };
      case 'favorites': return { name: 'heart', label: 'Favourites' };
      case 'settings': return { name: 'user', label: 'My Space' };
      default: return { name: 'circle', label: '' };
    }
  };

  return (
    <View style={[styles.outerContainer, { bottom: insets.bottom + 12 }]}>
      <GestureDetector gesture={panGesture}>
        <View style={styles.maskContainer}>
          <View style={[styles.container, { paddingHorizontal: BAR_PADDING }]}>
            <BlurView
              intensity={Platform.OS === 'ios' ? 65 : 100}
              tint={isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
            <View style={[
              StyleSheet.absoluteFill, 
              { 
                backgroundColor: isDark ? 'rgba(15, 15, 25, 0.75)' : 'rgba(248, 248, 252, 0.85)',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.12)',
                borderWidth: 1.5,
                borderRadius: 36,
              }
            ]} />

            {/* Liquid Indicator */}
            <Animated.View 
              style={[
                styles.indicator, 
                { 
                  width: itemWidth, 
                  left: BAR_PADDING,
                  backgroundColor: theme.colors.primary,
                  shadowColor: theme.colors.primary,
                }, 
                indicatorStyle
              ]} 
            />

            <View style={styles.tabItems}>
              {state.routes.map((route, index) => {
                const info = getRouteInfo(route.name);
                return (
                  <MagnetIcon
                    key={route.key}
                    name={info.name}
                    label={info.label}
                    index={index}
                    activeIndex={state.index}
                    translateX={translateX}
                    itemWidth={itemWidth}
                    isDark={isDark}
                    onPress={() => !isDragging.value && navigateToTab(index)}
                  />
                );
              })}
            </View>
          </View>
        </View>
      </GestureDetector>
    </View>
  );
}

function MagnetIcon({ name, label, index, activeIndex, translateX, itemWidth, isDark, onPress }: any) {
  const isFocused = activeIndex === index;
  const activeColor = '#FFF';
  const inactiveColor = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';
  
  const animatedIconStyle = useAnimatedStyle(() => {
    const pillCenter = translateX.value + itemWidth / 2;
    const iconCenter = index * itemWidth + itemWidth / 2;
    const distance = pillCenter - iconCenter;
    
    const pull = interpolate(
      distance,
      [-itemWidth * 1.5, 0, itemWidth * 1.5],
      [itemWidth * 0.15, 0, -itemWidth * 0.15],
      Extrapolation.CLAMP
    );

    const scale = interpolate(
      Math.abs(distance),
      [0, itemWidth * 0.8],
      [1.1, 0.95],
      Extrapolation.CLAMP
    );

    return {
      transform: [
        { translateX: pull },
        { scale: scale }
      ],
      opacity: interpolate(
        Math.abs(distance),
        [0, itemWidth * 1.5],
        [1, 0.6],
        Extrapolation.CLAMP
      ),
    };
  });

  return (
    <Pressable onPress={onPress} style={styles.tabButton}>
      <Animated.View style={[animatedIconStyle, styles.iconWrapper]}>
        <Feather 
          name={name} 
          size={22} 
          color={isFocused ? activeColor : inactiveColor} 
        />
        <Animated.Text style={[
          styles.label, 
          { color: isFocused ? activeColor : inactiveColor }
        ]}>
          {label}
        </Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  outerContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10000,
  },
  maskContainer: {
    width: TAB_BAR_WIDTH,
    height: BAR_HEIGHT,
    borderRadius: 36,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 24,
    elevation: 20,
  },
  container: {
    width: TAB_BAR_WIDTH,
    height: BAR_HEIGHT,
    borderRadius: 36,
    flexDirection: 'row',
    alignItems: 'center',
  },
  indicator: {
    position: 'absolute',
    height: 52,
    top: (BAR_HEIGHT - 52) / 2,
    borderRadius: 26,
    zIndex: 0,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabItems: {
    flex: 1,
    flexDirection: 'row',
    zIndex: 1,
  },
  tabButton: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconWrapper: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 4,
  },
  label: {
    fontSize: 9.5,
    marginTop: 3,
    letterSpacing: -0.1,
  }
});
