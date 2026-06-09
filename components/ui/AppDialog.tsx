import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import React, { useEffect } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  ZoomIn,
  ZoomOut,
} from 'react-native-reanimated';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';

export interface AppDialogConfig {
  title: string;
  message: string;
  icon?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  buttons?: { text: string; onPress?: () => void; style?: 'default' | 'destructive' | 'accent' }[];
  autoDismissMs?: number;
}

interface AppDialogProps {
  config: AppDialogConfig | null;
  onDismiss: () => void;
}

export function AppDialog({ config, onDismiss }: AppDialogProps) {
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  useEffect(() => {
    if (config?.autoDismissMs) {
      const timer = setTimeout(onDismiss, config.autoDismissMs);
      return () => clearTimeout(timer);
    }
  }, [config]);

  if (!config) return null;

  const buttons = config.buttons ?? [{ text: 'OK', style: 'accent' as const }];

  return (
    <Modal visible transparent animationType="none" onRequestClose={onDismiss}>
      <Animated.View
        entering={FadeIn.duration(200)}
        exiting={FadeOut.duration(150)}
        style={styles.backdrop}
      >
        <BlurView
          intensity={40}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onDismiss} />

        <Animated.View
          entering={ZoomIn.duration(200)}
          exiting={ZoomOut.duration(150)}
          style={[
            styles.card,
            {
              backgroundColor: isDark ? 'rgba(28,29,42,0.97)' : 'rgba(255,255,255,0.97)',
              borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
            },
          ]}
        >
          {config.icon && (
            <View style={[styles.iconCircle, { backgroundColor: (config.iconColor || theme.colors.primary) + '18' }]}>
              <Ionicons
                name={config.icon}
                size={28}
                color={config.iconColor || theme.colors.primary}
              />
            </View>
          )}

          <Text style={[styles.title, { color: theme.colors.text }]}>{config.title}</Text>
          <Text style={[styles.message, { color: theme.colors.textSecondary }]}>
            {config.message}
          </Text>

          <View style={styles.buttonRow}>
            {buttons.map((btn, i) => {
              const isAccent = btn.style === 'accent';
              const isDestructive = btn.style === 'destructive';
              return (
                <TouchableOpacity
                  key={i}
                  style={[
                    styles.button,
                    buttons.length === 1 && styles.buttonFull,
                    isAccent && { backgroundColor: theme.colors.primary },
                    isDestructive && { backgroundColor: '#FF3B30' },
                    !isAccent && !isDestructive && {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                    },
                  ]}
                  activeOpacity={0.7}
                  onPress={() => {
                    btn.onPress?.();
                    onDismiss();
                  }}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      {
                        color: isAccent || isDestructive ? '#FFF' : theme.colors.text,
                      },
                    ]}
                  >
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 24,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 20,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontFamily: Theme.typography.fontFamily.bold,
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    fontSize: 14,
    fontFamily: Theme.typography.fontFamily.regular,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  button: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  buttonFull: {
    flex: 1,
  },
  buttonText: {
    fontSize: 15,
    fontFamily: Theme.typography.fontFamily.bold,
  },
});
