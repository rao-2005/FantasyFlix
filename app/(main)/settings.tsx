import { Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedScrollHandler } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getImageUrl } from '../../api/tmdb';
import { useScrollContext } from '../../constants/ScrollContext';
import { THEME_CONFIGS, ThemeID } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';
import { useAppStore } from '../../store/appStore';
import { useDownloadStore } from '../../store/downloadStore';
import { useHistoryStore } from '../../store/historyStore';
import { useUpdateStore } from '../../store/updateStore';

// Icon for each theme
const THEME_ICONS: Record<ThemeID, string> = {
  default:  'zap',
  midnight: 'moon',
  forest:   'feather',
  sunset:   'sun',
  cyber:    'cpu',
  classic:  'disc',
};

export default function MySpaceScreen() {
  const router = useRouter();
  const isDarkMode = useAppStore(state => state.isDarkMode);
  const themeId = useAppStore(state => state.themeId);
  const setTheme = useAppStore(state => state.setTheme);
  const theme = useTheme();
  const rawHistory = useHistoryStore(state => state.history);
  const history = React.useMemo(() => [...rawHistory].sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)), [rawHistory]);
  const removeFromHistory = useHistoryStore(state => state.removeFromHistory);
  const downloads = useDownloadStore(state => state.downloads);
  const {
    isChecking,
    isDownloading,
    downloadProgress,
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

  useEffect(() => {
    AsyncStorage.getItem('auth_device_id').then(id => {
      setDeviceId(id || 'Unknown');
    }).catch(() => setDeviceId('Unknown'));
  }, []);

  const themeColors = {
    bg: theme.colors.background,
    surface: theme.colors.surface,
    text: theme.colors.text,
    subtext: theme.colors.textSecondary,
    border: theme.colors.border,
    primary: theme.colors.primary
  };

  const appVersion = Constants?.expoConfig?.version || Application.nativeApplicationVersion || '1.1.0';
  const buildNumber = Constants?.expoConfig?.ios?.buildNumber || Constants?.expoConfig?.android?.versionCode || '1.1.0';

  const handleResume = (item: any) => {
    router.push({
      pathname: `/media/${item.id}` as any,
      params: {
        type: item.type,
        initialSeason: item.seasonNumber,
        initialEpisode: item.episodeNumber
      }
    });
  };

  const handleLongPress = useCallback((id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSelectionMode(true);
    setSelectedIds(new Set([id]));
  }, []);

  const handleCardPress = useCallback((item: any) => {
    if (selectionMode) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(item.id)) {
          next.delete(item.id);
        } else {
          next.add(item.id);
          Haptics.selectionAsync();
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
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    selectedIds.forEach(id => removeFromHistory(id));
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, [selectedIds, removeFromHistory]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.bg }]} edges={['top']}>
      <View style={styles.root}>
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          <View style={styles.contentContainer}>
            <Text style={[styles.header, { color: themeColors.text }]}>My Space</Text>

            {/* ── Watch History Section ── */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: themeColors.subtext }]}>CONTINUE WATCHING</Text>
              {selectionMode ? (
                <View style={styles.selectionActions}>
                  <TouchableOpacity onPress={cancelSelection} style={styles.selectionBtn}>
                    <Text style={[styles.clearText, { color: themeColors.subtext }]}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={deleteSelected} style={[styles.selectionBtn, styles.deleteBtn]}>
                    <Feather name="trash-2" size={13} color="#FFF" style={{ marginRight: 4 }} />
                    <Text style={[styles.clearText, { color: '#FFF' }]}>Delete ({selectedIds.size})</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                history.length > 0 && (
                  <TouchableOpacity onPress={() => useHistoryStore.getState().clearHistory()}>
                    <Text style={[styles.clearText, { color: themeColors.primary }]}>Clear All</Text>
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
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.historyCard, isSelected && styles.historyCardSelected]}
                      onPress={() => handleCardPress(item)}
                      onLongPress={() => handleLongPress(item.id)}
                      delayLongPress={350}
                      activeOpacity={0.8}
                    >
                      <View style={[
                        styles.posterContainer,
                        isSelected && { opacity: 0.65 }
                      ]}>
                        <Image
                          source={{ uri: item.thumbnail ? getImageUrl(item.thumbnail, 'w500') || '' : '' }}
                          style={styles.poster}
                        />
                        {isSelected ? (
                          <View style={[styles.playOverlay, { backgroundColor: themeColors.primary + '88' }]}>
                            <View style={[styles.checkCircle, { backgroundColor: themeColors.primary }]}>
                              <Feather name="check" size={18} color="#FFF" />
                            </View>
                          </View>
                        ) : (
                          <View style={[styles.playOverlay, { backgroundColor: 'rgba(0,0,0,0.3)' }]}>
                            <Feather name="play" size={24} color="#FFF" />
                          </View>
                        )}
                        {/* Progress Bar */}
                        <View style={styles.progressBarBg}>
                          <View style={[styles.progressBarFill, { width: `${Math.min(progress * 100, 100)}%`, backgroundColor: themeColors.primary }]} />
                        </View>
                      </View>
                      <Text style={[styles.historyTitle, { color: themeColors.text }]} numberOfLines={1}>
                        {item.title}
                      </Text>
                      {item.type === 'tv' && (
                        <Text style={[styles.historySubtitle, { color: themeColors.subtext }]}>
                          S{item.seasonNumber} E{item.episodeNumber}
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={[styles.emptyHistory, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
                <Feather name="clock" size={40} color={themeColors.subtext} style={{ marginBottom: 12, opacity: 0.5 }} />
                <Text style={[styles.emptyText, { color: themeColors.subtext }]}>Your watch history will appear here.</Text>
              </View>
            )}

            <Text style={[styles.sectionTitle, { color: themeColors.subtext, marginTop: 40 }]}>APP THEME</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.themeScroll}
            >
            {(Object.keys(THEME_CONFIGS) as ThemeID[]).map((id) => {
                const config = THEME_CONFIGS[id];
                const active = themeId === id;
                return (
                  <TouchableOpacity
                    key={id}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setTheme(id);
                    }}
                    activeOpacity={0.82}
                    style={[
                      styles.themeCard,
                      {
                        backgroundColor: active ? config.primary + '18' : themeColors.surface,
                        borderColor: active ? config.primary : themeColors.border,
                        shadowColor: active ? config.primary : 'transparent',
                        shadowOpacity: active ? 0.45 : 0,
                        shadowRadius: 10,
                        shadowOffset: { width: 0, height: 4 },
                        elevation: active ? 8 : 0,
                      }
                    ]}
                  >
                    {/* Split colour swatch strip */}
                    <View style={styles.themeSwatch}>
                      <View style={[styles.themeSwatchLeft,  { backgroundColor: config.primary }]} />
                      <View style={[styles.themeSwatchRight, { backgroundColor: config.accent  }]} />
                    </View>

                    {/* Active checkmark badge overlaying the swatch */}
                    {active && (
                      <View style={[styles.themeCheckBadge, { backgroundColor: config.primary, borderColor: active ? config.primary + '40' : '#FFF' }]}>
                        <Feather name="check" size={9} color="#FFF" />
                      </View>
                    )}

                    {/* Theme icon */}
                    <View style={[styles.themeIconBg, { backgroundColor: config.primary + '1A' }]}>
                      <Feather name={THEME_ICONS[id] as any} size={17} color={config.primary} />
                    </View>

                    {/* Name */}
                    <Text style={[styles.themeName, { color: active ? config.primary : themeColors.text }]}>
                      {config.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <Text style={[styles.sectionTitle, { color: themeColors.subtext, marginTop: 40 }]}>APP INFO</Text>
            <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
              <View style={styles.row}>
                <Text style={[styles.label, { color: themeColors.subtext }]}>Device ID</Text>
                <Text style={[styles.value, { color: themeColors.text }]} selectable>{deviceId}</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: themeColors.subtext }]}>App Version</Text>
                <Text style={[styles.value, { color: themeColors.text }]}>{appVersion}</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: themeColors.subtext }]}>OS Build</Text>
                <Text style={[styles.value, { color: themeColors.text }]}>{Platform.OS.toUpperCase()} {buildNumber}</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <Text style={[styles.label, { color: themeColors.subtext }]}>Runtime</Text>
                <Text style={[styles.value, { color: themeColors.text }]}>{Updates.runtimeVersion || 'None'}</Text>
              </View>
            </View>

            {/* ── System Updates Section ── */}
            <Text style={[styles.sectionTitle, { color: themeColors.subtext, marginTop: 40 }]}>SYSTEM UPDATES</Text>
            <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border, padding: 20 }]}>
              <Text style={[styles.infoText, { color: themeColors.text }]}>
                Small UI changes and bug fixes download and install automatically in the background.
              </Text>

              {message ? (
                <Text style={[styles.messageText, { color: themeColors.primary }]}>{message}</Text>
              ) : null}

              {updateReadyToInstall ? (
                <TouchableOpacity
                  style={[styles.installButton, { backgroundColor: themeColors.primary }]}
                  onPress={promptInstall}
                >
                  <Text style={styles.buttonText}>Install Update Now</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.updateButton, (isChecking || isDownloading) && styles.disabledButton, { backgroundColor: themeColors.primary }]}
                  onPress={() => checkAndDownloadUpdates(true)}
                  disabled={isChecking || isDownloading}
                >
                  {isChecking || isDownloading ? (
                    <ActivityIndicator color="#FFF" size="small" />
                  ) : (
                    <View style={styles.buttonContent}>
                      <Feather name="refresh-cw" size={18} color="#FFF" style={{ marginRight: 8 }} />
                      <Text style={styles.buttonText}>Check for Updates</Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}
            </View>

            <Text style={[styles.developerText, { color: themeColors.subtext }]}>
              Developed By Rakshak Rao
            </Text>
            <View style={{ height: 100 }} />
          </View>
        </Animated.ScrollView>
      </View>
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
    fontFamily: 'Inter-Bold',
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
    fontFamily: 'Inter-Bold',
    letterSpacing: 1.2,
    marginLeft: 8,
    marginBottom: 8,
  },
  clearText: {
    fontSize: 12,
    fontFamily: 'Inter-Bold',
    marginRight: 8,
  },
  historyScroll: {
    paddingLeft: 0,
    paddingRight: 0,
    gap: 12,
  },
  historyCard: {
    width: 140,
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
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  posterContainer: {
    width: 140,
    height: 200,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
  },
  poster: {
    width: '100%',
    height: '100%',
  },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  progressBarBg: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#8B5CF6',
  },
  historyTitle: {
    marginTop: 10,
    fontSize: 14,
    fontFamily: 'Inter-Bold',
    marginLeft: 4,
  },
  historySubtitle: {
    fontSize: 12,
    fontFamily: 'Inter-Medium',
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
    fontFamily: 'Inter-Medium',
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
    height: 1,
    backgroundColor: 'rgba(150, 150, 150, 0.1)',
    marginLeft: 16,
  },
  label: {
    fontSize: 14,
    fontFamily: 'Inter-Regular',
  },
  value: {
    fontSize: 14,
    fontFamily: 'Inter-Medium',
  },
  infoText: {
    fontSize: 14,
    fontFamily: 'Inter-Regular',
    lineHeight: 20,
    opacity: 0.8,
    marginBottom: 20,
    textAlign: 'center',
  },
  messageText: {
    fontSize: 14,
    fontFamily: 'Inter-Medium',
    marginBottom: 16,
    textAlign: 'center',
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
    color: '#FFF',
    fontSize: 16,
    fontFamily: 'Inter-Bold',
  },
  disabledButton: {
    opacity: 0.6,
  },
  developerText: {
    marginTop: 40,
    textAlign: 'center',
    fontSize: 12,
    fontFamily: 'Inter-Medium',
    opacity: 0.5,
    letterSpacing: 0.5,
  },

  // My Downloads card
  downloadsCard: {
    borderRadius: 16,
    borderWidth: 1,
    marginHorizontal: 4,
    marginBottom: 8,
    overflow: 'hidden',
  },
  downloadsCardInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
  },
  downloadsIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  downloadsTitle: {
    fontSize: 15,
    fontFamily: 'Inter-Bold',
    marginBottom: 2,
  },
  downloadsSub: {
    fontSize: 12,
    fontFamily: 'Inter-Regular',
    opacity: 0.7,
  },
  themeScroll: {
    paddingLeft: 4,
    paddingRight: 16,
    gap: 10,
    paddingBottom: 8,
  },
  themeCard: {
    width: 92,
    borderRadius: 18,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    paddingBottom: 12,
  },
  themeSwatch: {
    flexDirection: 'row',
    width: '100%',
    height: 42,
    marginBottom: 10,
  },
  themeSwatchLeft: {
    flex: 1,
  },
  themeSwatchRight: {
    flex: 1,
  },
  themeCheckBadge: {
    position: 'absolute',
    top: 28,
    right: 7,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFF',
    zIndex: 5,
  },
  themeIconBg: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  themeName: {
    fontSize: 11,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.4,
  },
});
