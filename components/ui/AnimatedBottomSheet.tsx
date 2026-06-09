import React, { useEffect } from 'react';
import { StyleSheet, View, Text, Dimensions, Modal, Pressable, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  interpolate,
  Extrapolation,
} from 'react-native-reanimated';
import { useTheme } from '../../constants/ThemeContext';
import { SPRING_PRESETS } from '../../utils/animations';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const SHEET_HEIGHT = SCREEN_HEIGHT * 0.55; // 55% of screen height

interface AnimatedBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

export const AnimatedBottomSheet: React.FC<AnimatedBottomSheetProps> = ({
  visible,
  onClose,
  title,
  children,
}) => {
  const theme = useTheme();
  const translateY = useSharedValue(SCREEN_HEIGHT);
  const backdropOpacity = useSharedValue(0);

  // Sync animation with visible prop
  useEffect(() => {
    if (visible) {
      translateY.value = withTiming(0, { duration: 250 });
      backdropOpacity.value = withTiming(1, { duration: 250 });
    } else {
      translateY.value = withTiming(SCREEN_HEIGHT, { duration: 250 });
      backdropOpacity.value = withTiming(0, { duration: 250 });
    }
  }, [visible]);

  const handleClose = () => {
    backdropOpacity.value = withTiming(0, { duration: 220 });
    translateY.value = withTiming(SCREEN_HEIGHT, { duration: 220 }, (finished) => {
      if (finished) {
        runOnJS(onClose)();
      }
    });
  };

  const panGesture = Gesture.Pan()
    .onChange((event) => {
      let nextY = event.translationY;
      if (nextY < 0) {
        // Rubber-band overdrag: compress movement above the snap point
        nextY = nextY * 0.2;
      }
      translateY.value = nextY;
    })
    .onEnd((event) => {
      const dragDistance = event.translationY;
      const velocity = event.velocityY;

      // Dismiss if dragged past 40% of sheet height or swipe velocity is fast
      if (dragDistance > SHEET_HEIGHT * 0.4 || velocity > 800) {
        runOnJS(handleClose)();
      } else {
        // Snap back to open position
        translateY.value = withTiming(0, { duration: 200 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateY: translateY.value }],
    };
  });

  const backdropStyle = useAnimatedStyle(() => {
    return {
      opacity: backdropOpacity.value,
    };
  });

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={handleClose}
    >
      <View style={styles.container}>
        {/* Backdrop overlay */}
        <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={handleClose}>
            <BlurView intensity={25} tint="dark" style={StyleSheet.absoluteFill} />
          </Pressable>
        </Animated.View>

        {/* Bottom Sheet Frame */}
        <GestureDetector gesture={panGesture}>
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
            {/* Grab Handle */}
            <View style={styles.handleContainer}>
              <View style={[styles.handle, { backgroundColor: theme.colors.border }]} />
            </View>

            {/* Optional Title Header */}
            {title && (
              <View style={styles.header}>
                <Text style={[styles.titleText, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
                  {title}
                </Text>
              </View>
            )}

            {/* Sheet Content Area */}
            <View style={styles.content}>
              {children}
            </View>
          </Animated.View>
        </GestureDetector>
      </View>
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
