/**
 * Player panels — one panel per job, opened straight from its own control, no tabs.
 *
 * The old popup put Audio, Mirror, Speed, Quality and More behind tabs in one centred card, so a
 * change usually took two or three taps (open, find the tab, pick). Phone players that are
 * comfortable to use one-handed (Netflix, Prime Video, Disney+, YouTube) converge on the same
 * structure, and this follows it:
 *
 *  - Everything changed mid-film is one tap from the controls: Audio & Subtitles, Speed, Quality.
 *  - The server list lives on the title screen, outside the player, so it is not repeated here.
 *  - Audio and subtitles share one panel, side by side, because they are chosen together.
 *  - Rarely-touched preferences (skip mode, subtitle size, the audio-label fix) sit behind one
 *    "tune" control, where they do not crowd the bar.
 *
 * Fullscreen (landscape): a sheet slides in from the right edge, within thumb reach, and the
 * picture stays visible beside it. It renders inside the player rather than in a Modal: a Modal
 * opened during the landscape lock came up rotated on iOS.
 * Panels animate in but not out: an exit animation still running when the player swaps its
 * stream (picking a language does) crashed Fabric with "Unable to find SurfaceMountingManager".
 * Inline (portrait): a bottom sheet in a portrait-only Modal, since the inline frame is too short
 * to hold a list.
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
  useWindowDimensions,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import Animated, { useReducedMotion, useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePlayerPreferencesStore } from '../../store/playerPreferencesStore';
import type { AvailableLanguageItem } from './CustomPhonePlayer';

export type PanelKind = 'audiosubs' | 'speed' | 'quality' | 'more';

export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

// The sheet runs this far past the bottom edge, so no rounding or system inset can open a gap
// under it; its padding moves the content back up by the same amount.
const OVERHANG = 48;

const PJ = { surface: '#14101F', raised: 'rgba(243,241,250,0.07)', line: 'rgba(243,241,250,0.1)', text: '#F3F1FA', muted: '#8D88A3' };

export interface PlayerPanelProps {
  panel: PanelKind | null;
  onClose: () => void;
  fullscreen: boolean;
  accentColor: string;
  providerId?: string;
  // Audio
  availableLanguages: AvailableLanguageItem[];
  currentLanguage: string;
  onSelectLanguage: (item: AvailableLanguageItem) => void;
  // Subtitles
  subtitles: Array<{ label: string }>;
  selectedSubtitleIndex: number;
  /** Playing a download: there are no servers or other qualities to point to. */
  offline?: boolean;
  onSelectSubtitle: (index: number) => void;
  /** Subtitle timing in seconds; positive shows captions later (same sign as desktop). */
  subtitleOffset: number;
  onSubtitleOffsetChange: (seconds: number) => void;
  // Speed
  selectedSpeed: number;
  onSelectSpeed: (s: number) => void;
  // Quality (server choice lives outside the player, on the title screen)
  streamUrls: string[];
  currentMirrorIndex: number;
  onSelectMirror: (idx: number) => void;
  qualities: Array<{ height: number; level: number }>;
  selectedQuality: number | 'auto';
  onSelectQuality: (level: number | 'auto') => void;
}

const TITLES: Record<PanelKind, string> = {
  audiosubs: 'Audio & Subtitles',
  speed: 'Playback speed',
  quality: 'Quality',
  more: 'Player options',
};

export function PlayerPanel(props: PlayerPanelProps) {
  const { panel, onClose, fullscreen } = props;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  // Slide-in driven by a shared value rather than a Reanimated layout animation: inside a Modal on
  // iOS the layout animation could settle short of the edge (the gap under the sheet), and an exit
  // animation still running when the stream swapped crashed Fabric.
  const slide = useSharedValue(1);
  const fade = useSharedValue(0);
  React.useEffect(() => {
    if (!panel) return;
    slide.value = reduce ? 0 : 1;
    fade.value = reduce ? 1 : 0;
    slide.value = withTiming(0, { duration: reduce ? 0 : 240, easing: Easing.out(Easing.cubic) });
    fade.value = withTiming(1, { duration: reduce ? 0 : 160 });
  }, [panel, reduce, slide, fade]);
  const sideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: slide.value * 420 }] }));
  const bottomStyle = useAnimatedStyle(() => ({ transform: [{ translateY: slide.value * 520 }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  if (!panel) return null;

  const body = <PanelBody {...props} panel={panel} twoColumn={fullscreen && panel === 'audiosubs'} />;
  const header = (
    <View style={styles.header}>
      <Text style={styles.headerTitle}>{TITLES[panel]}</Text>
      <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
        <Ionicons name="close" size={22} color={PJ.muted} />
      </TouchableOpacity>
    </View>
  );

  if (fullscreen) {
    const sheetW = panel === 'audiosubs' ? Math.min(560, width * 0.6) : panel === 'speed' ? Math.min(380, width * 0.42) : Math.min(400, width * 0.45);
    return (
      // Above every player layer (tap zones, controls, gesture HUDs): without this it drew under the
      // tap zones, so touches meant for the panel toggled the controls instead.
      <View style={[StyleSheet.absoluteFill, styles.fsRoot]} pointerEvents="box-none">
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrimSide, scrimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close panel" />
        </Animated.View>
        <Animated.View
          style={[
            sideStyle,
            styles.sideSheet,
            { width: sheetW, paddingTop: Math.max(insets.top, 10), paddingBottom: Math.max(insets.bottom, 10), paddingRight: Math.max(insets.right, 6) },
          ]}
        >
          {header}
          {body}
        </Animated.View>
      </View>
    );
  }

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait']} onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrimBottom, scrimStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close panel" />
      </Animated.View>
      <Animated.View
        style={[styles.bottomSheet, bottomStyle, { maxHeight: height * 0.66 + OVERHANG, paddingBottom: Math.max(insets.bottom, 12) + OVERHANG }]}
      >
        <View style={styles.grabber} />
        {header}
        {body}
      </Animated.View>
    </Modal>
  );
}

function Row({ label, hint, selected, onPress, accentColor, left }: {
  label: string; hint?: string; selected?: boolean; onPress: () => void; accentColor: string; left?: React.ReactNode;
}) {
  return (
    <TouchableOpacity
      style={[styles.row, selected && styles.rowSel]}
      onPress={onPress}
      activeOpacity={0.6}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
    >
      {left}
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowText, selected && styles.rowTextSel]} numberOfLines={1}>{label}</Text>
        {hint ? <Text style={styles.rowHint} numberOfLines={2}>{hint}</Text> : null}
      </View>
      {selected ? <Ionicons name="checkmark" size={20} color={accentColor} /> : null}
    </TouchableOpacity>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function PanelBody(p: PlayerPanelProps & { panel: PanelKind; twoColumn: boolean }) {
  const { accentColor } = p;
  const [query, setQuery] = React.useState('');
  const skipMode = usePlayerPreferencesStore(st => st.skipMode);
  const setSkipMode = usePlayerPreferencesStore(st => st.setSkipMode);
  const subtitleSize = usePlayerPreferencesStore(st => st.subtitleSize);
  const setSubtitleSize = usePlayerPreferencesStore(st => st.setSubtitleSize);
  const swapped = usePlayerPreferencesStore(st => st.swappedAudioProviders);
  const toggleSwapped = usePlayerPreferencesStore(st => st.toggleSwappedAudio);

  if (p.panel === 'audiosubs') {
    // Keep each subtitle's ORIGINAL index while filtering: picking from a filtered list used to
    // select whatever track sat at that position in the full list.
    const subs = p.subtitles
      .map((s, i) => ({ ...s, i }))
      .filter(s => !query || s.label.toLowerCase().includes(query.toLowerCase()));
    const audio = (
      <Section title="Audio">
        {p.availableLanguages.length > 0 ? (
          p.availableLanguages.map((item, idx) => (
            <Row
              key={`${item.label}-${idx}`}
              label={item.label}
              selected={item.label.toLowerCase() === p.currentLanguage.toLowerCase()}
              onPress={() => p.onSelectLanguage(item)}
              accentColor={accentColor}
            />
          ))
        ) : (
          <>
            <Row label={p.currentLanguage || 'Original'} selected onPress={() => {}} accentColor={accentColor} />
            <Text style={styles.note}>
              {p.offline
                ? 'This is the audio saved with the download.'
                : 'This source has one audio track. For other languages, pick a server tagged (multi-language) (such as Viduki or VidZee) from the server list below the player.'}
            </Text>
          </>
        )}
      </Section>
    );
    const subtitles = (
      <Section title="Subtitles">
        {p.subtitles.length > 8 && (
          <View style={styles.search}>
            <Ionicons name="search" size={16} color={PJ.muted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Find a language"
              placeholderTextColor={PJ.muted}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
          </View>
        )}
        <Row label="Off" selected={p.selectedSubtitleIndex === -1} onPress={() => p.onSelectSubtitle(-1)} accentColor={accentColor} />
        {subs.map(s => (
          <Row key={s.i} label={s.label} selected={p.selectedSubtitleIndex === s.i} onPress={() => p.onSelectSubtitle(s.i)} accentColor={accentColor} />
        ))}
      </Section>
    );
    if (p.twoColumn) {
      return (
        <View style={styles.columns}>
          <ScrollView style={styles.column} contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false}>{audio}</ScrollView>
          <View style={styles.columnRule} />
          <ScrollView style={styles.column} contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">{subtitles}</ScrollView>
        </View>
      );
    }
    return (
      <ScrollView contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {audio}
        {subtitles}
      </ScrollView>
    );
  }

  if (p.panel === 'speed') {
    return (
      <View style={styles.pad}>
        <View style={styles.speedGrid}>
          {SPEED_OPTIONS.map(s => {
            const on = p.selectedSpeed === s;
            return (
              <TouchableOpacity
                key={s}
                style={[styles.speedChip, on && { backgroundColor: accentColor, borderColor: accentColor }]}
                onPress={() => p.onSelectSpeed(s)}
                activeOpacity={0.7}
                accessibilityLabel={`${s}x speed`}
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.speedText, on && { color: '#FFF' }]}>{s === 1 ? '1x' : `${s}x`}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={styles.note}>1x is normal speed.</Text>
      </View>
    );
  }

  if (p.panel === 'quality') {
    return (
      <ScrollView contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false}>
        <Section title="Quality">
          <Row label="Auto" hint="Adjusts to your connection" selected={p.selectedQuality === 'auto'} onPress={() => p.onSelectQuality('auto')} accentColor={accentColor} />
          {[...p.qualities].sort((a, b) => b.height - a.height).map(q => (
            <Row key={q.level} label={`${q.height}p`} selected={p.selectedQuality === q.level} onPress={() => p.onSelectQuality(q.level)} accentColor={accentColor} />
          ))}
          {p.qualities.length === 0 && (
            <Text style={styles.note}>This stream does not expose separate quality levels, so the player follows the source.</Text>
          )}
        </Section>
        {p.streamUrls.length > 1 && (
          <Section title="Mirror">
            {p.streamUrls.map((_, idx) => (
              <Row key={idx} label={`Mirror ${idx + 1}`} selected={idx === p.currentMirrorIndex} onPress={() => p.onSelectMirror(idx)} accentColor={accentColor} />
            ))}
          </Section>
        )}
      </ScrollView>
    );
  }

  // more
  const audioSwapped = Boolean(p.providerId && swapped?.[p.providerId]);
  return (
    <ScrollView contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false}>
      <Section title="Skip intro & credits">
        {([
          { key: 'button', label: 'Show a skip button' },
          { key: 'auto', label: 'Skip automatically' },
          { key: 'off', label: 'Off' },
        ] as const).map(o => (
          <Row key={o.key} label={o.label} selected={skipMode === o.key} onPress={() => setSkipMode(o.key)} accentColor={accentColor} />
        ))}
      </Section>
      <Section title="Subtitle size">
        <View style={styles.stepper}>
          <TouchableOpacity
            style={[styles.stepBtn, subtitleSize <= 50 && { opacity: 0.35 }]}
            disabled={subtitleSize <= 50}
            onPress={() => setSubtitleSize(subtitleSize - 10)}
            accessibilityLabel="Smaller subtitles"
          >
            <Ionicons name="remove" size={22} color={PJ.text} />
          </TouchableOpacity>
          <Text style={styles.stepValue}>{subtitleSize}%</Text>
          <TouchableOpacity
            style={[styles.stepBtn, subtitleSize >= 200 && { opacity: 0.35 }]}
            disabled={subtitleSize >= 200}
            onPress={() => setSubtitleSize(subtitleSize + 10)}
            accessibilityLabel="Larger subtitles"
          >
            <Ionicons name="add" size={22} color={PJ.text} />
          </TouchableOpacity>
        </View>
      </Section>
      <Section title="Subtitle timing">
        <View style={styles.stepper}>
          <TouchableOpacity
            style={[styles.stepBtn, p.subtitleOffset <= -10 && { opacity: 0.35 }]}
            disabled={p.subtitleOffset <= -10}
            onPress={() => p.onSubtitleOffsetChange(p.subtitleOffset - 0.1)}
            accessibilityLabel="Show subtitles earlier"
          >
            <Ionicons name="remove" size={22} color={PJ.text} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => p.onSubtitleOffsetChange(0)} accessibilityLabel="Reset subtitle timing">
            <Text style={[styles.stepValue, p.subtitleOffset !== 0 && { color: accentColor }]}>
              {p.subtitleOffset === 0 ? '0.0s' : `${p.subtitleOffset > 0 ? '+' : ''}${p.subtitleOffset.toFixed(1)}s`}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.stepBtn, p.subtitleOffset >= 10 && { opacity: 0.35 }]}
            disabled={p.subtitleOffset >= 10}
            onPress={() => p.onSubtitleOffsetChange(p.subtitleOffset + 0.1)}
            accessibilityLabel="Show subtitles later"
          >
            <Ionicons name="add" size={22} color={PJ.text} />
          </TouchableOpacity>
        </View>
        <Text style={styles.note}>Tap the value to reset. Minus shows subtitles earlier, plus later.</Text>
      </Section>
      {p.providerId && (
        <Section title="Audio labels">
          <Row
            label="Audio tracks are mislabelled"
            hint="Turn on if this server's languages are the wrong way round"
            selected={audioSwapped}
            onPress={() => toggleSwapped(p.providerId!)}
            accentColor={accentColor}
          />
        </Section>
      )}
    </ScrollView>
  );
}

/** Icons for the bar, kept here so the player and its panels read as one set. */
export const PanelIcon = {
  audiosubs: (c: string, s = 22) => <MaterialCommunityIcons name="subtitles-outline" size={s} color={c} />,
  quality: (c: string, s = 22) => <MaterialCommunityIcons name="quality-high" size={s} color={c} />,
  more: (c: string, s = 22) => <MaterialCommunityIcons name="tune-variant" size={s} color={c} />,
};

const styles = StyleSheet.create({
  fsRoot: { zIndex: 1000, elevation: 60 },
  scrimSide: { backgroundColor: 'rgba(7,6,12,0.35)' },
  scrimBottom: { backgroundColor: 'rgba(7,6,12,0.55)' },
  sideSheet: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    backgroundColor: PJ.surface,
    borderLeftWidth: 1,
    borderLeftColor: PJ.line,
  },
  bottomSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -OVERHANG,
    backgroundColor: PJ.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: PJ.line,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(243,241,250,0.25)', marginTop: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 6, minHeight: 52 },
  headerTitle: { color: PJ.text, fontSize: 17, fontFamily: 'Inter-Bold', letterSpacing: -0.2 },
  closeBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  pad: { paddingHorizontal: 12, paddingBottom: 12 },
  columns: { flex: 1, flexDirection: 'row' },
  column: { flex: 1 },
  columnRule: { width: StyleSheet.hairlineWidth, backgroundColor: PJ.line, marginVertical: 8 },
  section: { marginBottom: 10 },
  sectionTitle: { color: PJ.muted, fontSize: 12, fontFamily: 'Inter-Bold', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 8, paddingTop: 8, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  rowSel: { backgroundColor: PJ.raised },
  rowText: { color: 'rgba(243,241,250,0.85)', fontSize: 15.5, fontFamily: 'Inter-Medium' },
  rowTextSel: { color: PJ.text, fontFamily: 'Inter-Bold' },
  rowHint: { color: PJ.muted, fontSize: 12, fontFamily: 'Inter-Regular', marginTop: 2 },
  note: { color: PJ.muted, fontSize: 12.5, fontFamily: 'Inter-Regular', lineHeight: 18, paddingHorizontal: 12, paddingTop: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 12, backgroundColor: PJ.raised, paddingHorizontal: 12, marginHorizontal: 4, marginBottom: 6 },
  searchInput: { flex: 1, color: PJ.text, fontSize: 15, fontFamily: 'Inter-Regular' },
  speedGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: 4 },
  speedChip: { minWidth: 72, height: 52, borderRadius: 14, borderWidth: 1, borderColor: PJ.line, backgroundColor: PJ.raised, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  speedText: { color: PJ.text, fontSize: 16, fontFamily: 'Inter-Bold', fontVariant: ['tabular-nums'] },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  stepBtn: { width: 52, height: 52, borderRadius: 26, backgroundColor: PJ.raised, alignItems: 'center', justifyContent: 'center' },
  stepValue: { color: PJ.text, fontSize: 17, fontFamily: 'Inter-Bold', fontVariant: ['tabular-nums'] },
});
