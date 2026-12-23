import { BlurView } from 'expo-blur';
import React, { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';

interface AnimatedBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  /** Sheet height as a share of the window. Default 0.55. */
  heightRatio?: number;
}

export const AnimatedBottomSheet: React.FC<AnimatedBottomSheetProps> = ({
  visible,
  onClose,
  title,
  children,
  heightRatio = 0.55,
}) => {
  const theme = useTheme();
  // Always read live window dimensions — works in portrait AND landscape/fullscreen
  const { height: windowHeight } = useWindowDimensions();
  const SHEET_HEIGHT = windowHeight * heightRatio;

  const translateY = useSharedValue(windowHeight);
  const backdropOpacity = useSharedValue(0);
  // Keep dismiss threshold accessible on the UI thread without stale JS closure
  const dismissThresholdSV = useSharedValue(SHEET_HEIGHT * 0.4);

  // Keep shared values in sync with window height changes (orientation changes)
  useEffect(() => {
    dismissThresholdSV.value = windowHeight * heightRatio * 0.4;
  }, [windowHeight, heightRatio]);

  // Open / close animations
  useEffect(() => {
    if (visible) {
      translateY.value = withTiming(0, { duration: 250 });
      backdropOpacity.value = withTiming(1, { duration: 250 });
    } else {
      translateY.value = withTiming(windowHeight, { duration: 250 });
      backdropOpacity.value = withTiming(0, { duration: 250 });
    }
  }, [visible, windowHeight]);

  const handleClose = () => {
    backdropOpacity.value = withTiming(0, { duration: 220 });
    translateY.value = withTiming(windowHeight, { duration: 220 }, (finished) => {
      if (finished) {
        runOnJS(onClose)();
      }
    });
  };

  // Drag-to-close, on the handle and title only: over the whole sheet it took every scroll of the
  // list inside (seasons, episodes, servers) and moved the sheet instead.
  // Runs on the UI thread — reads dismissThresholdSV directly (no stale closure)
  const panGesture = Gesture.Pan()
    .onChange((event) => {
      // Never above its resting place: that lifted the sheet off the bottom of the screen.
      translateY.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (event.translationY > dismissThresholdSV.value || event.velocityY > 800) {
        runOnJS(handleClose)();
      } else {
        translateY.value = withTiming(0, { duration: 200 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={handleClose}
      // Required on iOS so the modal re-orients itself in landscape/fullscreen without crashing
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']}
    >
      {/*
        GestureHandlerRootView is required inside a Modal on iOS — without it,
        react-native-gesture-handler cannot find its root context and crashes
        when the parent view has a ScreenOrientation lock active (e.g. fullscreen landscape).
      */}
      <GestureHandlerRootView style={styles.container}>
        {/* Blurred backdrop */}
        <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={handleClose}>
            <BlurView intensity={25} tint="dark" style={StyleSheet.absoluteFill} />
          </Pressable>
        </Animated.View>

        {/* Bottom Sheet */}
        <Animated.View
          style={[
            styles.sheet,
            {
              height: SHEET_HEIGHT,
              backgroundColor: theme.colors.surface,
              borderTopLeftRadius: theme.borderRadius.sheet,
              borderTopRightRadius: theme.borderRadius.sheet,
              borderTopWidth: 1,
              borderLeftWidth: 0.5,
              borderRightWidth: 0.5,
              borderColor: theme.colors.rimLight,
            },
            sheetStyle,
          ]}
        >
          <GestureDetector gesture={panGesture}>
            <View collapsable={false}>
              {/* Grab handle */}
              <View style={styles.handleContainer}>
                <View style={[styles.handle, { backgroundColor: theme.colors.border }]} />
              </View>

              {/* Title */}
              {title && (
                <View style={styles.header}>
                  <Text
                    style={[
                      styles.titleText,
                      { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero },
                    ]}
                  >
                    {title}
                  </Text>
                </View>
              )}
            </View>
          </GestureDetector>

          {/* Content */}
          <View style={styles.content}>{children}</View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
    elevation: 24,
    overflow: 'hidden',
  },
  handleContainer: {
    width: '100%',
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  header: {
    paddingHorizontal: 24,
    paddingBottom: 16,
    alignItems: 'center',
  },
  titleText: {
    fontSize: 20,
  },
  content: {
    flex: 1,
  },
});
