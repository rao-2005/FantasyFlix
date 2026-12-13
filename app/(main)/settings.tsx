import { Feather, Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Dimensions,
} from 'react-native';
import Animated, {
  useAnimatedScrollHandler,
  useSharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  FadeIn,
  FadeOut,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { getImageUrl } from '../../api/tmdb';
import { DownloadGlyph } from '../../components/ui/DownloadGlyph';
import { useScrollContext } from '../../constants/ScrollContext';
import { useTheme } from '../../constants/ThemeContext';
import { useThemeStore, ThemeType, getThemeTokens } from '../../themes';
import { useAppStore } from '../../store/appStore';
import { useDownloadStore } from '../../store/downloadStore';
import { useHistoryStore } from '../../store/historyStore';
import { useUpdateStore } from '../../store/updateStore';
import { AnimatedButton } from '../../components/ui/AnimatedButton';
import BetaTag from '../../components/ui/BetaTag';
import { AnimatedCard } from '../../components/ui/AnimatedCard';
import { LinkDevicesSheet } from '../../components/ui/LinkDevicesSheet';
import { useContinuityStore } from '../../store/continuityStore';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const SCREEN_DIAGONAL = Math.sqrt(SCREEN_WIDTH * SCREEN_WIDTH + SCREEN_HEIGHT * SCREEN_HEIGHT);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const THEME_NAMES: Record<ThemeType, string> = {
  light: 'Immersive Light',
  midnight: 'Midnight Gold',
  emerald: 'Midnight Emerald',
  nordic: 'Nordic Blue',
  purple: 'Cyber Purple',
};

const THEME_ICONS: Record<ThemeType, string> = {
  light: 'sun',
  midnight: 'zap',
  emerald: 'leaf',
  nordic: 'compass',
  purple: 'aperture',
};

export default function MySpaceScreen() {
  const router = useRouter();
  const theme = useTheme();
  const currentThemeId = useThemeStore(state => state.theme);
  const setThemeStore = useThemeStore(state => state.setTheme);

  const rawHistory = useHistoryStore(state => state.history);
  const history = React.useMemo(() => [...rawHistory].sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)), [rawHistory]);
  const removeFromHistory = useHistoryStore(state => state.removeFromHistory);
  const downloads = useDownloadStore(state => state.downloads);

  const {
    isChecking,
    isDownloading,
    downloadProgress,
    downloadedBytes,
    totalBytes,
    updateReadyToInstall,
    message,
    checkAndDownloadUpdates,
    promptInstall
  } = useUpdateStore();
  const { scrollY } = useScrollContext();

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const [deviceId, setDeviceId] = useState('Loading...');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [linkDevicesVisible, setLinkDevicesVisible] = useState(false);

  const isContinuityLinked = useContinuityStore(s => s.isLinked);
  const continuityDeviceName = useContinuityStore(s => s.deviceName);
  const isLanMode = useContinuityStore(s => s.isLanMode);

  // Radial Reveal Transition States
  const [transitionVisible, setTransitionVisible] = useState(false);
  const [transitionTheme, setTransitionTheme] = useState<ThemeType>('purple');
  const [transitionCoords, setTransitionCoords] = useState({ x: SCREEN_WIDTH / 2, y: SCREEN_HEIGHT / 2 });
  
  const circleRadius = useSharedValue(0);
  const transitionOpacity = useSharedValue(1);
  const triggerRefs = useRef<Record<string, View | null>>({});

  useEffect(() => {
    AsyncStorage.getItem('auth_device_id').then(id => {
      setDeviceId(id || 'Unknown');
    }).catch(() => setDeviceId('Unknown'));
  }, []);

  // Prefer what the installed binary reports — after a GitHub update the
  // running APK is the source of truth, not the bundled config.
  const appVersion = Application.nativeApplicationVersion || Constants?.expoConfig?.version || '1.1.0';
  const buildNumber = Platform.OS === 'android'
    ? (Application.nativeBuildVersion || Constants?.expoConfig?.android?.versionCode || '1.1.0')
    : (Constants?.expoConfig?.ios?.buildNumber || '1.1.0');

  const handleResume = (item: any) => {
    router.push({
      pathname: '/media/[id]',
      params: {
        id: String(item.id),
        type: item.type,
        initialSeason: item.seasonNumber ? String(item.seasonNumber) : undefined,
        initialEpisode: item.episodeNumber ? String(item.episodeNumber) : undefined,
      }
    });
  };

  const handleLongPress = useCallback((id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setSelectionMode(true);
    setSelectedIds(new Set([id]));
  }, []);

  const handleCardPress = useCallback((item: any) => {
    if (selectionMode) {
      Haptics.selectionAsync().catch(() => {});
      setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(item.id)) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
        if (next.size === 0) setSelectionMode(false);
        return next;
      });
    } else {
      handleResume(item);
    }
  }, [selectionMode]);

  const cancelSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const deleteSelected = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    selectedIds.forEach(id => removeFromHistory(id));
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, [selectedIds, removeFromHistory]);

  const handleThemeSwitch = (targetTheme: ThemeType, themeKey: string) => {
    if (targetTheme === currentThemeId) return;

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    // Capture coords of the theme item tapped
    triggerRefs.current[themeKey]?.measure((x, y, width, height, pageX, pageY) => {
      const px = pageX + width / 2;
      const py = pageY + height / 2;
      setTransitionCoords({ x: px || SCREEN_WIDTH / 2, y: py || SCREEN_HEIGHT / 2 });
      
      setTransitionTheme(targetTheme);
      setTransitionVisible(true);
      transitionOpacity.value = 1;

      if (Platform.OS === 'ios') {
        // iOS: Circle expansion radial reveal
        circleRadius.value = 0;
        circleRadius.value = withTiming(SCREEN_DIAGONAL, { duration: 450 }, (finished) => {
          if (finished) {
            runOnJS(setThemeStore)(targetTheme);
            transitionOpacity.value = withTiming(0, { duration: 300 }, (f) => {
              if (f) runOnJS(setTransitionVisible)(false);
            });
          }
        });
      } else {
        // Android fallback: smooth 350ms opacity crossfade
        circleRadius.value = SCREEN_DIAGONAL; // skip circle expansion to prevent lag
        runOnJS(setThemeStore)(targetTheme);
        transitionOpacity.value = withTiming(0, { duration: 350 }, (f) => {
          if (f) runOnJS(setTransitionVisible)(false);
        });
      }
    });
  };

  const animatedCircleProps = useAnimatedProps(() => ({
    cx: transitionCoords.x,
    cy: transitionCoords.y,
    r: circleRadius.value,
  }));

  const transitionOverlayStyle = useAnimatedStyle(() => ({
    opacity: transitionOpacity.value,
  }));

  const nextThemeTokens = getThemeTokens(transitionTheme);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.bg }]} edges={['top']}>
      <View style={styles.root}>
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          <View style={styles.contentContainer}>
            <Text style={[styles.header, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
              My Space
            </Text>

            {/* ── Watch History Section ── */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                CONTINUE WATCHING
              </Text>
              {selectionMode ? (
                <View style={styles.selectionActions}>
                  <TouchableOpacity onPress={cancelSelection} style={styles.selectionBtn}>
                    <Text style={[styles.clearText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyBold }]}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={deleteSelected} style={[styles.selectionBtn, styles.deleteBtn]}>
                    <Feather name="trash-2" size={13} color="#FFF" style={{ marginRight: 4 }} />
                    <Text style={[styles.clearText, { color: '#FFF', fontFamily: theme.typography.fontFamily.bodyBold }]}>Delete ({selectedIds.size})</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                history.length > 0 && (
                  <TouchableOpacity onPress={() => useHistoryStore.getState().clearHistory()}>
                    <Text style={[styles.clearText, { color: theme.colors.accent, fontFamily: theme.typography.fontFamily.bodyBold }]}>Clear All</Text>
                  </TouchableOpacity>
                )
              )}
            </View>

            {history.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.historyScroll}
              >
                {history.map((item) => {
                  const progress = item.duration > 0 ? (item.progress / item.duration) : 0;
                  const isSelected = selectedIds.has(String(item.id));
                  return (
                    <View
                      key={item.id}
                      style={[styles.historyCard, isSelected && styles.historyCardSelected]}
                    >
                      <AnimatedCard
                        width={140}
                        height={200}
                        imageUrl={item.thumbnail ? getImageUrl(item.thumbnail, 'w500') || undefined : undefined}
                        style={isSelected ? { borderWidth: 3, borderColor: theme.colors.accent, borderRadius: 12 } : undefined}
                        onPress={() => handleCardPress(item)}
                        onLongPress={() => handleLongPress(item.id)}
                      >
                        {isSelected ? (
                          <View style={[styles.playOverlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
                            <View style={[styles.checkCircle, { backgroundColor: theme.colors.accent }]}>
                              <Feather name="check" size={20} color="#000" />
                            </View>
                          </View>
                        ) : (
                          <View style={[styles.playOverlay, { backgroundColor: 'rgba(0,0,0,0.3)' }]}>
                            <Feather name="play" size={24} color="#FFF" />
                          </View>
                        )}
                        {/* Progress bar. Inset from the card edges: sitting flush at bottom:0 it was
                            cut by the card's corner radius, so only a short stub in the middle showed.
                            The track is always drawn — these cards are all part-watched, so an empty
                            track still says "you are somewhere in this" — and the fill never goes
                            below a sliver, which a minute into a film would otherwise be invisible. */}
                        <View style={styles.progressBarBg}>
                          <View
                            style={[
                              styles.progressBarFill,
                              {
                                width: `${progress > 0 ? Math.min(Math.max(progress * 100, 3), 100) : 0}%`,
                                backgroundColor: theme.colors.accent,
                              },
                            ]}
                          />
                        </View>
                      </AnimatedCard>

                      <TouchableOpacity onPress={() => handleCardPress(item)} activeOpacity={0.8}>
                        <Text style={[styles.historyTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]} numberOfLines={1}>
                          {item.title}
                        </Text>
                        {item.type === 'tv' && (
                          <Text style={[styles.historySubtitle, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]} numberOfLines={1}>
                            S{item.seasonNumber} E{item.episodeNumber}
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={[styles.emptyHistory, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
                <Feather name="clock" size={36} color={theme.colors.textSecondary} style={{ marginBottom: 12, opacity: 0.5 }} />
                <Text style={[styles.emptyText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
                  Your watch history will appear here.
                </Text>
              </View>
            )}

            {/* ── App Theme Section ── */}
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 40, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              APP THEME
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.themeScroll}
            >
              {(['purple', 'midnight', 'emerald', 'nordic'] as ThemeType[]).map((id) => {
                const active = currentThemeId === id;
                const configTokens = getThemeTokens(id);
                return (
                  <View
                    key={id}
                    ref={ref => { triggerRefs.current[id] = ref; }}
                    collapsable={false}
                  >
                    <TouchableOpacity
                      onPress={() => handleThemeSwitch(id, id)}
                      activeOpacity={0.82}
                      style={[
                        styles.themeCard,
                        {
                          backgroundColor: active ? `${configTokens.colors.accent}1A` : theme.colors.surface,
                          borderColor: active ? configTokens.colors.accent : 'transparent',
                          borderWidth: active ? 2 : 1,
                          borderStyle: 'solid'
                        },
                        !active && { borderColor: theme.colors.border }
                      ]}
                    >
                      {/* Premium Circular Swatch */}
                      <View style={[styles.themeCircleOuter, { borderColor: theme.colors.surface }]}>
                        <LinearGradient
                          colors={[configTokens.colors.accent, configTokens.colors.bg]}
                          start={{ x: 0.1, y: 0.1 }}
                          end={{ x: 0.9, y: 0.9 }}
                          style={styles.themeCircleInner}
                        />
                      </View>

                      {/* Name */}
                      <Text style={[styles.themeName, { color: active ? configTokens.colors.accent : theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                        {THEME_NAMES[id]}
                      </Text>

                      {active && (
                        <View style={[styles.themeCheckBadge, { backgroundColor: configTokens.colors.accent }]}>
                          <Feather name="check" size={12} color="#000" />
                        </View>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </ScrollView>

            {/* ── Downloads Section ── */}
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 40, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              DOWNLOADS
            </Text>
            <TouchableOpacity
              onPress={() => router.push('/downloads')}
              activeOpacity={0.7}
              style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={[styles.linkDevicesIcon, { backgroundColor: theme.colors.primary + '20' }]}>
                  <DownloadGlyph size={20} color={theme.colors.primary} />
                </View>
                <View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[styles.label, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 15 }]}>
                      My Downloads
                    </Text>
                    <BetaTag color={theme.colors.primary} />
                  </View>
                  <Text style={[styles.value, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body, fontSize: 12 }]}>
                    Saved movies &amp; episodes for offline viewing
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.colors.textMuted} />
            </TouchableOpacity>

            {/* ── Link Devices Section ── */}
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 40, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              LINK DEVICES
            </Text>
            <TouchableOpacity
              onPress={() => setLinkDevicesVisible(true)}
              activeOpacity={0.7}
              style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={[styles.linkDevicesIcon, { backgroundColor: isContinuityLinked ? 'rgba(52,199,89,0.15)' : theme.colors.primary + '20' }]}>
                  <Ionicons
                    name={isContinuityLinked ? 'checkmark-circle' : 'link-outline'}
                    size={20}
                    color={isContinuityLinked ? '#34C759' : theme.colors.primary}
                  />
                </View>
                <View>
                  <Text style={[styles.label, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold, fontSize: 15 }]}>
                    {isContinuityLinked ? 'Devices Linked' : 'Link Devices'}
                  </Text>
                  <Text style={[styles.value, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body, fontSize: 12 }]}>
                    {isContinuityLinked
                      ? `${continuityDeviceName}${isLanMode ? ' · LAN' : ''}`
                      : 'Continue watching across your devices'}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
            </TouchableOpacity>

            {/* ── App Info Section ── */}
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 40, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              APP INFO
            </Text>
            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
              <View style={styles.row}>
                <Text style={[styles.label, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>Device ID</Text>
                <Text style={[styles.value, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]} selectable>{deviceId}</Text>
              </View>
              <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>App Version</Text>
                <Text style={[styles.value, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>{appVersion}</Text>
              </View>
              <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>OS Build</Text>
                <Text style={[styles.value, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>{Platform.OS.toUpperCase()} {buildNumber}</Text>
              </View>
              <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>Update Channel</Text>
                <Text style={[styles.value, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>
                  {Platform.OS === 'android' ? 'GitHub Releases' : 'Expo OTA'}
                </Text>
              </View>
            </View>

            {/* ── System Updates Section ── */}
            <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 40, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              SYSTEM UPDATES
            </Text>
            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, padding: 20 }]}>
              <Text style={[styles.infoText, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.body, lineHeight: 20 }]}>
                {Platform.OS === 'android'
                  ? 'Updates download automatically when you open and close the app, and install on the next launch.'
                  : 'Small UI changes and bug fixes download and install automatically in the background.'}
              </Text>

              {message ? (
                <Text style={[styles.messageText, { color: theme.colors.accent, fontFamily: theme.typography.fontFamily.bodyBold }]}>{message}</Text>
              ) : null}

              {isDownloading ? (
                <View style={styles.progressBlock} accessibilityRole="progressbar">
                  <View style={[styles.progressTrack, { backgroundColor: theme.colors.border }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          backgroundColor: theme.colors.accent,
                          // Without a content-length the bar shows a small
                          // sliver rather than sitting at a dead zero.
                          width: `${totalBytes > 0 ? Math.round(Math.min(Math.max(downloadProgress, 0), 1) * 100) : 8}%`,
                        },
                      ]}
                    />
                  </View>
                  <View style={styles.progressMeta}>
                    <Text style={[styles.progressText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
                      {totalBytes > 0 ? `${Math.round(Math.min(Math.max(downloadProgress, 0), 1) * 100)}%` : 'Starting...'}
                    </Text>
                    {totalBytes > 0 ? (
                      <Text style={[styles.progressText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
                        {(downloadedBytes / (1024 * 1024)).toFixed(1)} MB / {(totalBytes / (1024 * 1024)).toFixed(1)} MB
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {updateReadyToInstall ? (
                <AnimatedButton
                  style={[styles.installButton, { backgroundColor: theme.colors.accent }]}
                  onPress={promptInstall}
                  accessibilityLabel="Install downloaded updates"
                >
                  <Text style={[styles.buttonText, { color: '#000', fontFamily: theme.typography.fontFamily.bodyBold }]}>Install Update Now</Text>
                </AnimatedButton>
              ) : (
                <AnimatedButton
                  style={[styles.updateButton, { backgroundColor: theme.colors.accent }]}
                  disabled={isChecking || isDownloading}
                  onPress={() => checkAndDownloadUpdates(true)}
                  accessibilityLabel="Check for software updates"
                >
                  {isChecking || isDownloading ? (
                    <ActivityIndicator color="#000" size="small" />
                  ) : (
                    <View style={styles.buttonContent}>
                      <Feather name="refresh-cw" size={16} color="#000" style={{ marginRight: 8 }} />
                      <Text style={[styles.buttonText, { color: '#000', fontFamily: theme.typography.fontFamily.bodyBold }]}>Check for Updates</Text>
                    </View>
                  )}
                </AnimatedButton>
              )}
            </View>

            <Text style={[styles.developerText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
              Developed By Rakshak Rao
            </Text>
            <View style={{ height: Platform.OS === 'android' ? 160 : 120 }} />
          </View>
        </Animated.ScrollView>
      </View>

      {/* Radial Reveal Svg Overlay */}
      {transitionVisible && (
        <Animated.View
          style={[StyleSheet.absoluteFill, styles.transitionOverlay, transitionOverlayStyle]}
          pointerEvents="none"
        >
          <Svg style={StyleSheet.absoluteFill}>
            <AnimatedCircle
              fill={nextThemeTokens.colors.bg}
              animatedProps={animatedCircleProps}
            />
          </Svg>
        </Animated.View>
      )}
      <LinkDevicesSheet visible={linkDevicesVisible} onClose={() => setLinkDevicesVisible(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  root: {
    flex: 1,
  },
  contentContainer: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
  },
  header: {
    fontSize: 32,
    marginTop: 24,
    marginBottom: 32,
    marginLeft: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 13,
    letterSpacing: 1.2,
    marginLeft: 8,
    marginBottom: 8,
  },
  clearText: {
    fontSize: 12,
    marginRight: 8,
  },
  historyScroll: {
    paddingLeft: 0,
    paddingRight: 0,
    gap: 12,
    paddingBottom: 8,
  },
  historyCard: {
    width: 140,
    marginRight: 12,
  },
  historyCardSelected: {
    transform: [{ scale: 0.95 }],
  },
  selectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 8,
  },
  selectionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  deleteBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 10,
  },
  checkCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  progressBarBg: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    right: 8,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  historyTitle: {
    marginTop: 10,
    fontSize: 14,
    marginLeft: 4,
  },
  historySubtitle: {
    fontSize: 12,
    marginLeft: 4,
    marginTop: 2,
  },
  emptyHistory: {
    height: 120,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 8,
  },
  emptyText: {
    fontSize: 13,
    opacity: 0.6,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginHorizontal: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
    alignItems: 'center',
  },
  divider: {
    height: 0.5,
    marginHorizontal: 16,
  },
  linkDevicesIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 14,
  },
  value: {
    fontSize: 14,
  },
  infoText: {
    fontSize: 14,
    opacity: 0.8,
    marginBottom: 20,
    textAlign: 'center',
  },
  messageText: {
    fontSize: 14,
    marginBottom: 16,
    textAlign: 'center',
  },
  progressBlock: {
    marginBottom: 16,
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  progressMeta: {
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressText: {
    fontSize: 13,
  },
  updateButton: {
    height: 50,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  installButton: {
    height: 50,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 16,
  },
  developerText: {
    marginTop: 40,
    textAlign: 'center',
    fontSize: 12,
    opacity: 0.5,
    letterSpacing: 0.5,
  },
  themeScroll: {
    flexDirection: 'row',
    paddingLeft: 4,
    paddingRight: 16,
    gap: 16,
    paddingBottom: 16,
    paddingTop: 8,
  },
  themeCard: {
    width: 100,
    height: 120,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  themeCircleOuter: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 3,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 8,
  },
  themeCircleInner: {
    width: '100%',
    height: '100%',
    borderRadius: 24,
  },
  themeCheckBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
    elevation: 4,
  },
  themeName: {
    fontSize: 12,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  transitionOverlay: {
    zIndex: 999999,
  },
});
