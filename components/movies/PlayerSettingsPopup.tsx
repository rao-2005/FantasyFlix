/**
 * PlayerSettingsPopup — compact floating popup for player settings.
 * Replaces the bottom sheet which breaks in landscape on iOS.
 * Works in both portrait and landscape — fixed 300pt wide card, centered.
 */
import React from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  TextInput,
  FlatList,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePlayerPreferencesStore } from '../../store/playerPreferencesStore';
import { AvailableLanguageItem } from './CustomPhonePlayer';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const POPUP_WIDTH = 320;
const POPUP_MAX_CONTENT_HEIGHT = 260;

// ─── Settings Popup ──────────────────────────────────────────────────────────

interface PlayerSettingsPopupProps {
  visible: boolean;
  onClose: () => void;
  accentColor: string;
  // Tab state
  activeTab: 'speed' | 'quality' | 'mirror' | 'language' | 'more';
  onTabChange: (tab: 'speed' | 'quality' | 'mirror' | 'language' | 'more') => void;
  /**
   * The provider currently playing. Needed only by the audio-label fix, which is remembered per
   * provider because it is the provider that mislabels the track, not the title.
   */
  providerId?: string;
  // Language
  availableLanguages: AvailableLanguageItem[];
  currentLanguage: string;
  onSelectLanguage: (item: AvailableLanguageItem) => void;
  // Mirror
  streamUrls: string[];
  currentMirrorIndex: number;
  onSelectMirror: (idx: number) => void;
  // Speed
  selectedSpeed: number;
  onSelectSpeed: (s: number) => void;
  // Quality
  qualities: Array<{ height: number; level: number }>;
  selectedQuality: number | 'auto';
  onSelectQuality: (level: number | 'auto') => void;
}

export function PlayerSettingsPopup({
  visible,
  onClose,
  accentColor,
  activeTab,
  onTabChange,
  availableLanguages,
  currentLanguage,
  onSelectLanguage,
  streamUrls,
  currentMirrorIndex,
  onSelectMirror,
  selectedSpeed,
  onSelectSpeed,
  qualities,
  selectedQuality,
  onSelectQuality,
  providerId,
}: PlayerSettingsPopupProps) {
  const skipMode = usePlayerPreferencesStore(st => st.skipMode);
  const setSkipMode = usePlayerPreferencesStore(st => st.setSkipMode);
  const subtitleSize = usePlayerPreferencesStore(st => st.subtitleSize);
  const setSubtitleSize = usePlayerPreferencesStore(st => st.setSubtitleSize);
  const swappedAudioProviders = usePlayerPreferencesStore(st => st.swappedAudioProviders);
  const toggleSwappedAudio = usePlayerPreferencesStore(st => st.toggleSwappedAudio);
  const audioSwapped = Boolean(providerId && swappedAudioProviders?.[providerId]);

  const tabs: Array<{ key: typeof activeTab; label: string }> = [
    { key: 'language', label: 'Audio' },
    { key: 'mirror', label: 'Mirror' },
    { key: 'speed', label: `${selectedSpeed}x` },
    { key: 'quality', label: 'Quality' },
    { key: 'more', label: 'More' },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={[
        'portrait',
        'portrait-upside-down',
        'landscape',
        'landscape-left',
        'landscape-right',
      ]}
      onRequestClose={onClose}
    >
      {/* Backdrop — tap to dismiss */}
      <Pressable style={styles.backdrop} onPress={onClose} />

      {/* Popup card — absolutely centered */}
      <View pointerEvents="box-none" style={styles.centeredContainer}>
        <View style={[styles.card, { width: POPUP_WIDTH }]}>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Settings</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
              <Ionicons name="close" size={20} color="#8D88A3" />
            </TouchableOpacity>
          </View>

          {/* Tab row */}
          <View style={styles.tabRow}>
            {tabs.map(t => {
              const isActive = activeTab === t.key;
              return (
                <TouchableOpacity
                  key={t.key}
                  style={[styles.tab, isActive && { borderBottomColor: accentColor, borderBottomWidth: 2 }]}
                  onPress={() => onTabChange(t.key)}
                >
                  <Text style={[styles.tabText, isActive && styles.optionTextSel]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Content */}
          <ScrollView
            style={{ maxHeight: POPUP_MAX_CONTENT_HEIGHT }}
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.contentPad}
          >
            {/* Language */}
            {activeTab === 'language' && (
              <>
                {availableLanguages.length > 0 ? (
                  availableLanguages.map((item, idx) => {
                    const isCur = item.label.toLowerCase() === currentLanguage.toLowerCase();
                    return (
                      <TouchableOpacity
                        key={`${item.label}-${idx}`}
                        style={[styles.option, isCur && styles.optionSel]}
                        onPress={() => onSelectLanguage(item)}
                      >
                        <Ionicons name="globe-outline" size={16} color={isCur ? accentColor : '#FFF'} />
                        <Text style={[styles.optionText, isCur && styles.optionTextSel]}>
                          {item.label}
                        </Text>
                        {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <>
                    <TouchableOpacity
                      style={[styles.option, styles.optionSel]}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="volume-high-outline" size={16} color={accentColor} />
                      <Text style={[styles.optionText, styles.optionTextSel]}>
                        {currentLanguage || 'Default'}
                      </Text>
                      <Ionicons name="checkmark" size={16} color={accentColor} />
                    </TouchableOpacity>
                    <Text style={styles.hintText}>
                      For multi-language dubs, switch server from Mirrors tab.
                    </Text>
                  </>
                )}
              </>
            )}

            {/* Mirror */}
            {activeTab === 'mirror' &&
              streamUrls.map((_, idx) => {
                const isCur = idx === currentMirrorIndex;
                return (
                  <TouchableOpacity
                    key={idx}
                    style={[styles.option, isCur && styles.optionSel]}
                    onPress={() => onSelectMirror(idx)}
                  >
                    <Ionicons name="server-outline" size={16} color={isCur ? accentColor : '#FFF'} />
                    <Text style={[styles.optionText, isCur && styles.optionTextSel]}>
                      Mirror {idx + 1}
                    </Text>
                    {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                  </TouchableOpacity>
                );
              })}

            {/* Speed */}
            {activeTab === 'speed' &&
              SPEED_OPTIONS.map(s => {
                const isCur = selectedSpeed === s;
                return (
                  <TouchableOpacity
                    key={s}
                    style={[styles.option, isCur && styles.optionSel]}
                    onPress={() => onSelectSpeed(s)}
                  >
                    <Text style={[styles.optionText, { marginLeft: 0 }, isCur && styles.optionTextSel]}>
                      {s === 1 ? '1.0x (Normal)' : `${s}x`}
                    </Text>
                    {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                  </TouchableOpacity>
                );
              })}

            {/* Quality */}
            {activeTab === 'quality' && (
              <>
                <TouchableOpacity
                  style={[styles.option, selectedQuality === 'auto' && styles.optionSel]}
                  onPress={() => onSelectQuality('auto')}
                >
                  <Text style={[styles.optionText, { marginLeft: 0 }, selectedQuality === 'auto' && styles.optionTextSel]}>
                    Auto (Adaptive)
                  </Text>
                  {selectedQuality === 'auto' && <Ionicons name="checkmark" size={16} color={accentColor} />}
                </TouchableOpacity>
                {qualities.map(q => {
                  const isCur = selectedQuality === q.level;
                  return (
                    <TouchableOpacity
                      key={q.level}
                      style={[styles.option, isCur && styles.optionSel]}
                      onPress={() => onSelectQuality(q.level)}
                    >
                      <Text style={[styles.optionText, { marginLeft: 0 }, isCur && styles.optionTextSel]}>
                        {q.height}p
                      </Text>
                      {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                    </TouchableOpacity>
                  );
                })}
              </>
            )}

            {/* More: the player-level preferences desktop keeps in its own settings panel. They
                live here rather than in the app's Settings page so the viewer can change them
                while watching, which is the only time they matter. */}
            {activeTab === 'more' && (
              <>
                <Text style={styles.groupLabel}>Skip intro &amp; credits</Text>
                {([
                  { key: 'button', label: 'Show skip button', hint: 'Tap to skip' },
                  { key: 'auto', label: 'Skip automatically', hint: 'No tap needed' },
                  { key: 'off', label: 'Off', hint: 'Never skip' },
                ] as const).map(opt => {
                  const isCur = skipMode === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[styles.option, isCur && styles.optionSel]}
                      onPress={() => setSkipMode(opt.key)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionText, { marginLeft: 0 }, isCur && styles.optionTextSel]}>
                          {opt.label}
                        </Text>
                        <Text style={styles.optionHint}>{opt.hint}</Text>
                      </View>
                      {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                    </TouchableOpacity>
                  );
                })}

                <Text style={styles.groupLabel}>Subtitle size</Text>
                <View style={styles.stepperRow}>
                  <TouchableOpacity
                    style={[styles.stepperBtn, subtitleSize <= 50 && { opacity: 0.35 }]}
                    disabled={subtitleSize <= 50}
                    onPress={() => setSubtitleSize(subtitleSize - 10)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name="remove" size={20} color="#FFF" />
                  </TouchableOpacity>
                  <Text style={styles.stepperValue}>{subtitleSize}%</Text>
                  <TouchableOpacity
                    style={[styles.stepperBtn, subtitleSize >= 200 && { opacity: 0.35 }]}
                    disabled={subtitleSize >= 200}
                    onPress={() => setSubtitleSize(subtitleSize + 10)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name="add" size={20} color="#FFF" />
                  </TouchableOpacity>
                </View>

                {providerId && (
                  <>
                    <Text style={styles.groupLabel}>Audio labels</Text>
                    <TouchableOpacity
                      style={[styles.option, audioSwapped && styles.optionSel]}
                      onPress={() => toggleSwappedAudio(providerId)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionText, { marginLeft: 0 }, audioSwapped && styles.optionTextSel]}>
                          Audio tracks are mislabelled
                        </Text>
                        <Text style={styles.optionHint}>
                          Turn on if this server&apos;s languages are the wrong way round
                        </Text>
                      </View>
                      {audioSwapped && <Ionicons name="checkmark" size={16} color={accentColor} />}
                    </TouchableOpacity>
                  </>
                )}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ─── Subtitles Popup ──────────────────────────────────────────────────────────

interface SubtitlesPopupProps {
  visible: boolean;
  onClose: () => void;
  accentColor: string;
  subtitles: Array<{ label: string }>;
  filteredSubtitles: Array<{ label: string }>;
  selectedSubtitleIndex: number;
  subtitleSearch: string;
  onSearchChange: (text: string) => void;
  onSelectSubtitle: (index: number) => void;
}

export function SubtitlesPopup({
  visible,
  onClose,
  accentColor,
  subtitles,
  filteredSubtitles,
  selectedSubtitleIndex,
  subtitleSearch,
  onSearchChange,
  onSelectSubtitle,
}: SubtitlesPopupProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={[
        'portrait',
        'portrait-upside-down',
        'landscape',
        'landscape-left',
        'landscape-right',
      ]}
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose} />

      <View pointerEvents="box-none" style={styles.centeredContainer}>
        <View style={[styles.card, { width: POPUP_WIDTH }]}>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Subtitles / CC</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
              <Ionicons name="close" size={20} color="#8D88A3" />
            </TouchableOpacity>
          </View>

          {/* Search */}
          {subtitles.length > 5 && (
            <View style={styles.searchBox}>
              <Ionicons name="search" size={14} color="rgba(255,255,255,0.4)" />
              <TextInput
                style={styles.searchInput}
                placeholder="Search languages…"
                placeholderTextColor="rgba(255,255,255,0.4)"
                value={subtitleSearch}
                onChangeText={onSearchChange}
              />
            </View>
          )}

          {/* Off option */}
          <TouchableOpacity
            style={[styles.option, { marginHorizontal: 8 }, selectedSubtitleIndex === -1 && styles.optionSel]}
            onPress={() => onSelectSubtitle(-1)}
          >
            <Ionicons name="close-circle-outline" size={16} color={selectedSubtitleIndex === -1 ? accentColor : '#FFF'} />
            <Text style={[styles.optionText, selectedSubtitleIndex === -1 && styles.optionTextSel]}>
              Off
            </Text>
            {selectedSubtitleIndex === -1 && <Ionicons name="checkmark" size={16} color={accentColor} />}
          </TouchableOpacity>

          <FlatList
            data={filteredSubtitles}
            keyExtractor={(_, i) => String(i)}
            style={{ maxHeight: POPUP_MAX_CONTENT_HEIGHT - 40 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}
            renderItem={({ item, index }) => {
              const isCur = selectedSubtitleIndex === index;
              return (
                <TouchableOpacity
                  style={[styles.option, isCur && styles.optionSel]}
                  onPress={() => onSelectSubtitle(index)}
                >
                  <Ionicons name="chatbubble-outline" size={14} color={isCur ? accentColor : '#FFF'} />
                  <Text style={[styles.optionText, isCur && styles.optionTextSel]}>
                    {item.label}
                  </Text>
                  {isCur && <Ionicons name="checkmark" size={16} color={accentColor} />}
                </TouchableOpacity>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(7,6,12,0.62)',
  },
  centeredContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Projector menu surface: solid, hairline edge, no blur.
  card: {
    backgroundColor: '#14101F',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(243,241,250,0.14)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 6,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(243,241,250,0.08)',
  },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    color: '#F3F1FA',
    fontSize: 15,
    fontFamily: 'Inter-Bold',
    letterSpacing: -0.1,
  },
  tabRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(243,241,250,0.08)',
  },
  // 44pt tall so each tab is an honest touch target.
  tab: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabText: {
    color: '#8D88A3',
    fontSize: 12.5,
    fontFamily: 'Inter-Medium',
  },
  contentPad: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    gap: 12,
  },
  // Selected row keeps the surface; only a faint lift and the accent tick mark it (desktop).
  optionSel: { backgroundColor: 'rgba(243,241,250,0.07)' },
  optionTextSel: { color: '#F3F1FA', fontFamily: 'Inter-Bold' },
  groupLabel: {
    color: '#8D88A3',
    fontSize: 11,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 14,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  optionHint: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 11,
    marginTop: 2,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    gap: 14,
  },
  stepperBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(243,241,250,0.08)',
  },
  stepperValue: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    minWidth: 56,
    textAlign: 'center',
  },
  optionText: {
    color: 'rgba(243,241,250,0.88)',
    fontSize: 14.5,
    fontFamily: 'Inter-Medium',
    flex: 1,
  },
  hintText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 11,
    paddingHorizontal: 10,
    paddingTop: 4,
    paddingBottom: 8,
    lineHeight: 16,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(243,241,250,0.07)',
    borderRadius: 10,
    marginHorizontal: 8,
    marginTop: 8,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    color: '#F3F1FA',
    fontSize: 14,
    fontFamily: 'Inter-Regular',
  },
});

