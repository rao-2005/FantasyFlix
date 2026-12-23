/**
 * Download picker — the phone version of desktop's DownloadModal.
 *
 * Opening it asks every server for the title at once (checkDownloadSources). Servers report in as
 * they answer; the best one is chosen for you as soon as one has the title, and you can switch to
 * any other. The chosen stream is read for its qualities, audio tracks and runtime, so you pick
 * from what it really offers. For a series you can take this episode or pick any episodes of the
 * season (with select all / deselect all); episodes already downloaded or queued are skipped.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { DownloadGlyph } from '../ui/DownloadGlyph';
import { ScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as FileSystem from 'expo-file-system/legacy';
import { AnimatedBottomSheet } from '../ui/AnimatedBottomSheet';
import { useTheme } from '../../constants/ThemeContext';
import { fetchSeasonDetails } from '../../api/tmdb';
import { isImdbId } from '../../api/imdb';
import { getTmdbId } from '../../api/streamExtraction';
import { isUnreleased } from '../../utils/releaseGate';
import { canonAudioLang, HlsStreamInfo } from '../../utils/hlsDownload';
import { useDownloadStore, buildDownloadKey } from '../../store/downloadStore';
import {
  checkDownloadSources,
  downloadEpisodes,
  downloadServers,
  DownloadSourceOption,
  inspectDownloadCandidate,
  preferredLanguageFor,
  SourceCheckState,
  startDownload,
} from '../../store/downloadService';

export interface DownloadSheetTarget {
  tmdbId: number | string;
  mediaType: 'movie' | 'tv';
  title: string;
  posterPath: string;
  imdbId?: string;
  season?: number;
  episode?: number;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  target: DownloadSheetTarget | null;
}

type Scope = 'episode' | 'season';

/**
 * A readable name for a language label or code: "hi" / "HIN" / "Hindi" give "Hindi". canonAudioLang
 * maps known codes to lowercase English names; anything it does not know keeps its own label.
 */
function langName(label: string): string {
  const canon = canonAudioLang(label);
  const base = /^[a-z]+$/.test(canon) ? canon : label;
  const extra = label.match(/\(([^)]+)\)/)?.[1];          // "Portuguese (BR)" keeps its region
  const name = base.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  return extra && !name.includes(extra) ? `${name} (${extra})` : name;
}

/** "4K" for 2160p-class streams (cinema crops report heights like 2152), else "1080p" etc. */
function qualityLabel(h: number): string {
  if (h >= 2000) return '4K';
  if (h >= 1400) return '1440p';
  if (h >= 1000) return '1080p';
  if (h >= 700) return '720p';
  return `${h}p`;
}

/** "640 MB", "1.4 GB". */
function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function formatRuntime(seconds: number | null | undefined): string | null {
  if (!seconds || seconds < 60) return null;
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** `color` at `alpha` (0..1). Handles #RGB/#RRGGBB and rgb()/rgba(); anything else is returned as is. */
function withAlpha(color: string, alpha: number): string {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((x) => x + x).join('') : hex[1];
    const n = parseInt(h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const rgb = color.match(/^rgba?\(([^,]+),([^,]+),([^,)]+)/i);
  return rgb ? `rgba(${rgb[1].trim()}, ${rgb[2].trim()}, ${rgb[3].trim()}, ${alpha})` : color;
}

function Chip({ label, active, onPress, disabled, left }: {
  label: string; active?: boolean; onPress?: () => void; disabled?: boolean; left?: React.ReactNode;
}) {
  const { colors: c, typography: { fontFamily: f } } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      style={({ pressed }) => [
        styles.chip,
        {
          borderColor: active ? c.accent : c.border,
          backgroundColor: active ? withAlpha(c.accent, 0.16) : 'transparent',
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        },
      ]}
    >
      {left}
      <Text style={[styles.chipText, { color: active ? c.textPrimary : c.textSecondary, fontFamily: active ? f.bodyBold : f.bodyMedium }]}>
        {label}
      </Text>
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors: c, typography: { fontFamily: f } } = useTheme();
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: c.textMuted, fontFamily: f.bodyBold }]}>{title}</Text>
      <View style={styles.chipRow}>{children}</View>
    </View>
  );
}

export function DownloadSheet({ visible, onClose, target }: Props) {
  const theme = useTheme();
  const c = theme.colors;
  const f = theme.typography.fontFamily;

  const servers = useMemo(() => (visible ? downloadServers() : []), [visible]);
  const [states, setStates] = useState<Record<string, SourceCheckState>>({});
  const [options, setOptions] = useState<DownloadSourceOption[]>([]);
  const [finished, setFinished] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pickedByHandRef = useRef(false);
  const [runId, setRunId] = useState(0);

  // What the selected stream offers.
  const [info, setInfo] = useState<HlsStreamInfo | null>(null);
  const [infoState, setInfoState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');

  // Choices.
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const [language, setLanguage] = useState<string | undefined>(undefined);
  const [subtitleLangs, setSubtitleLangs] = useState<string[]>([]);
  const [scope, setScope] = useState<Scope>('episode');
  const [showAllSubs, setShowAllSubs] = useState(false);
  const [seasonEpisodes, setSeasonEpisodes] = useState<number[]>([]);
  const [pickedEpisodes, setPickedEpisodes] = useState<number[]>([]);

  const isTv = target?.mediaType === 'tv';

  // Free space on the phone, to warn before a download that cannot fit.
  const [freeBytes, setFreeBytes] = useState<number | null>(null);
  useEffect(() => {
    if (!visible) return;
    FileSystem.getFreeDiskStorageAsync().then(setFreeBytes).catch(() => setFreeBytes(null));
  }, [visible]);

  // ── Parallel check ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!visible || !target) return;
    setStates({});
    setOptions([]);
    setFinished(false);
    setSelectedId(null);
    pickedByHandRef.current = false;
    const run = checkDownloadSources(
      { tmdbId: target.tmdbId, mediaType: target.mediaType, season: target.season, episode: target.episode, imdbId: target.imdbId },
      (st, found) => {
        setStates(st);
        setOptions(found);
        // The best server so far is chosen until the user picks one themselves.
        if (!pickedByHandRef.current && found[0]) setSelectedId(found[0].providerId);
      },
    );
    // A restarted check (new title, "Check again", a reload) must not be marked finished by the
    // run it replaced.
    let live = true;
    run.done.finally(() => { if (live) setFinished(true); }).catch(() => {});
    return () => { live = false; run.cancel(); };
  }, [visible, target, runId]);

  const selected = options.find((o) => o.providerId === selectedId) ?? null;

  // ── Language default: what the player last used for this title ─────────────
  const preferredLang = useMemo(() => {
    if (!target) return undefined;
    return preferredLanguageFor(target.tmdbId, target.mediaType);
  }, [target]);

  // Audio choices: separate streams per language (Vidora, FilmU...) or audio tracks in the playlist.
  const audioChoices = useMemo(() => {
    if (!selected) return [] as string[];
    if (selected.languages.length > 0) return selected.languages;
    const fromPlaylist = (info?.audio ?? []).map((a) => a.name || a.lang).filter(Boolean);
    return fromPlaylist.length > 1 ? fromPlaylist : [];
  }, [selected, info]);

  // The track the download will use: the one picked or remembered when this server has it, else
  // English when there is an English track, else the server's own default.
  const effectiveLanguage = useMemo(() => {
    if (audioChoices.length === 0) return language;
    const want = canonAudioLang(language);
    return audioChoices.find((l) => language && l.toLowerCase() === language.toLowerCase())
      ?? (want ? audioChoices.find((l) => canonAudioLang(l) === want) : undefined)
      ?? audioChoices.find((l) => canonAudioLang(l) === 'english')
      ?? undefined;
  }, [audioChoices, language]);

  const subtitleChoices = useMemo(() => {
    const seen = new Set<string>();
    const out: { lang: string; label: string; code: string }[] = [];
    for (const t of selected?.subtitles ?? []) {
      // Keyed by language and region, so "Portuguese" and "Portuguese (BR)" both stay.
      const label = langName(t.label || t.lang);
      const code = canonAudioLang(t.label || t.lang) || canonAudioLang(t.lang);
      if (!code || seen.has(label)) continue;
      seen.add(label);
      out.push({ lang: t.label || t.lang, label, code });
    }
    return out.sort((a, b) => Number(b.code === 'english') - Number(a.code === 'english') || a.label.localeCompare(b.label));
  }, [selected]);

  // New server: reset the choices that depend on it. The audio language starts as the one last
  // used for this title in the player, when the server has it.
  const subtitleTouchedRef = useRef(false);
  useEffect(() => {
    setMaxHeight(undefined);
    subtitleTouchedRef.current = false;
    if (!selected) return;
    const want = canonAudioLang(preferredLang);
    setLanguage(selected.languages.find((l) => canonAudioLang(l) === want) ?? selected.languages.find((l) => canonAudioLang(l) === 'english') ?? selected.languages[0] ?? preferredLang);
  }, [selected?.providerId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The stream the download starts with: the chosen language's own stream on multi-language
  // servers, else the first. Read it for qualities, audio tracks and runtime.
  const firstCandidate = useMemo(() => {
    if (!selected) return null;
    const want = canonAudioLang(effectiveLanguage);
    return selected.candidates.find((x) => want && canonAudioLang(x.language) === want) ?? selected.candidates[0] ?? null;
  }, [selected, effectiveLanguage]);
  useEffect(() => {
    setInfo(null);
    if (!firstCandidate) { setInfoState('idle'); return; }
    let live = true;
    setInfoState('loading');
    inspectDownloadCandidate(firstCandidate)
      .then((i) => { if (live) { setInfo(i); setInfoState('ready'); } })
      .catch(() => { if (live) setInfoState('failed'); });
    return () => { live = false; };
  }, [firstCandidate?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // English subtitles ticked by default when the server has them, until the user picks.
  useEffect(() => {
    if (subtitleTouchedRef.current) return;
    const english = subtitleChoices.find((s) => s.code === 'english');
    setSubtitleLangs(english ? [english.lang] : []);
  }, [subtitleChoices]);
  /** Any number of tracks can be saved; tapping one adds or removes it. `null` clears them all. */
  const toggleSubtitle = (lang: string | null) => {
    subtitleTouchedRef.current = true;
    Haptics.selectionAsync().catch(() => {});
    setSubtitleLangs((prev) => lang === null ? [] : prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]);
  };

  // ── Season scope ───────────────────────────────────────────────────────────
  const downloads = useDownloadStore((s) => s.downloads);
  useEffect(() => {
    setScope('episode');
    setSeasonEpisodes([]);
    if (!visible || !target || target.mediaType !== 'tv' || !target.season) return;
    let live = true;
    // The episode list comes from TMDB, so a title held under an IMDb id needs its TMDB id first
    // (cached for the session). A title TMDB has no record of simply has no season scope here —
    // its episodes can still be downloaded one at a time from the details screen.
    const seasonTmdbId = isImdbId(target.tmdbId)
      ? getTmdbId(String(target.tmdbId), 'tv')
      : Promise.resolve(Number(target.tmdbId) || 0);
    seasonTmdbId
      .then((numericId) => (numericId > 0 ? fetchSeasonDetails(numericId, target.season!) : null))
      .then((d: any) => {
        if (!live) return;
        const eps: number[] = (d?.episodes ?? [])
          .filter((e: any) => typeof e?.episode_number === 'number' && !isUnreleased(e.air_date))
          .map((e: any) => e.episode_number);
        setSeasonEpisodes(eps);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [visible, target]);

  // Each episode of the season: already downloaded, being downloaded or queued (neither can be
  // picked again), or free to pick. A failed one is free, so picking it again is the retry.
  const episodeState = useCallback((ep: number): 'done' | 'active' | 'free' => {
    if (!target) return 'free';
    const key = buildDownloadKey({ tmdbId: target.tmdbId, mediaType: 'tv', season: target.season, episode: ep });
    const row = downloads.find((d) => d.key === key);
    if (row?.status === 'completed' && row.localUri) return 'done';
    return row?.status === 'downloading' || row?.status === 'paused' ? 'active' : 'free';
  }, [downloads, target]);

  // Starts as just the episode the sheet was opened on; the viewer adds to it.
  useEffect(() => {
    if (target?.episode && seasonEpisodes.includes(target.episode)) setPickedEpisodes([target.episode]);
    else setPickedEpisodes([]);
  }, [seasonEpisodes]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the button will download: the picked episodes that are still free.
  const pendingSeason = useMemo(
    () => seasonEpisodes.filter((ep) => pickedEpisodes.includes(ep) && episodeState(ep) === 'free'),
    [seasonEpisodes, pickedEpisodes, episodeState],
  );
  const freeEpisodes = useMemo(() => seasonEpisodes.filter((ep) => episodeState(ep) === 'free'), [seasonEpisodes, episodeState]);
  const toggleEpisode = (ep: number) => {
    Haptics.selectionAsync().catch(() => {});
    setPickedEpisodes((prev) => prev.includes(ep) ? prev.filter((e) => e !== ep) : [...prev, ep]);
  };
  const pickAllEpisodes = () => { Haptics.selectionAsync().catch(() => {}); setPickedEpisodes(freeEpisodes); };
  const pickNoEpisodes = () => { Haptics.selectionAsync().catch(() => {}); setPickedEpisodes([]); };

  // ── Start ──────────────────────────────────────────────────────────────────
  const start = useCallback(() => {
    if (!target || !selected) return;
    if (isTv && scope === 'season' && pendingSeason.length === 0) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const common = { language: effectiveLanguage, maxHeight, subtitleLangs, providerId: selected.providerId };
    if (isTv && scope === 'season' && target.season) {
      downloadEpisodes(
        { tmdbId: target.tmdbId, title: target.title, posterPath: target.posterPath, imdbId: target.imdbId },
        pendingSeason.map((episode) => ({ season: target.season!, episode })),
        { ...common, checked: { season: target.season, episode: target.episode ?? 1, source: selected } },
      ).catch(() => {});
    } else {
      startDownload({
        tmdbId: target.tmdbId,
        mediaType: target.mediaType,
        title: target.title,
        posterPath: target.posterPath,
        season: target.season,
        episode: target.episode,
        imdbId: target.imdbId,
        source: selected,
        ...common,
      }).catch(() => { /* the failure is shown on the download's row */ });
    }
    onClose();
  }, [target, selected, effectiveLanguage, maxHeight, subtitleLangs, isTv, scope, pendingSeason, onClose]);

  if (!target) return null;

  const checkedCount = servers.filter((s) => states[s.id] && states[s.id] !== 'checking').length;
  const nothingFound = finished && options.length === 0;

  const runtime = formatRuntime(info?.seconds);
  const streamLine = !selected ? null
    : infoState === 'loading' ? 'Reading stream…'
    : infoState === 'failed' ? 'Could not read this stream now; the download will try again and fall back to other servers.'
    : [selected.candidates[0]?.kind === 'mp4' ? 'MP4' : 'HLS', runtime, info?.heights[0] ? `up to ${qualityLabel(info.heights[0])}` : null]
      .filter(Boolean).join(' · ');

  const seasonCount = pendingSeason.length;
  const nothingPicked = scope === 'season' && seasonCount === 0;

  // Approximate size of what the button will download. A season is this episode's size times the
  // episode count: episodes run about the same length, and it is labelled as an estimate.
  const episodeBytes = info
    ? (maxHeight !== undefined ? info.sizes[maxHeight] : info.sizes[info.heights[0] ?? 0] ?? info.sizes[0])
    : undefined;
  const totalBytes = episodeBytes && !nothingPicked ? episodeBytes * (scope === 'season' ? seasonCount : 1) : undefined;
  const tooBig = !!totalBytes && freeBytes !== null && totalBytes > freeBytes;
  const buttonLabel = !selected
    ? (nothingFound ? 'No server has this title' : 'Checking servers…')
    : nothingPicked ? 'Pick at least one episode'
    : scope === 'season' ? `Download ${seasonCount} episode${seasonCount === 1 ? '' : 's'}` : 'Download';

  return (
    <AnimatedBottomSheet visible={visible} onClose={onClose} heightRatio={0.78}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.hero }]} numberOfLines={1}>Download</Text>
        <Text style={[styles.subtitle, { color: c.textSecondary, fontFamily: f.body }]} numberOfLines={1}>
          {isTv ? `S${target.season}:E${target.episode} · ` : ''}{target.title}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Servers */}
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, { color: c.textMuted, fontFamily: f.bodyBold }]}>SERVER</Text>
            <Text style={[styles.sectionMeta, { color: c.textMuted, fontFamily: f.body }]}>
              {finished ? `${options.length} of ${servers.length} have it` : `Checking ${checkedCount}/${servers.length}`}
            </Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: c.border }]}>
            <View style={[styles.progressFill, { backgroundColor: c.accent, width: `${servers.length ? (checkedCount / servers.length) * 100 : 0}%` }]} />
          </View>
          <View style={styles.chipRow}>
            {servers.map((s) => {
              const st = states[s.id] ?? 'checking';
              const opt = options.find((o) => o.providerId === s.id);
              return (
                <Chip
                  key={s.id}
                  label={s.name}
                  active={selectedId === s.id}
                  disabled={st === 'none'}
                  onPress={opt ? () => { pickedByHandRef.current = true; setSelectedId(s.id); Haptics.selectionAsync().catch(() => {}); } : undefined}
                  left={st === 'checking'
                    ? <ActivityIndicator size="small" color={c.textMuted} style={styles.chipIcon} />
                    : st === 'found'
                      ? <Ionicons name="checkmark-circle" size={15} color={c.success} style={styles.chipIcon} />
                      : <Ionicons name="close-circle" size={15} color={c.textMuted} style={styles.chipIcon} />}
                />
              );
            })}
          </View>
          {streamLine ? (
            <Text style={[styles.note, { color: infoState === 'failed' ? c.error : c.textSecondary, fontFamily: f.body }]}>{streamLine}</Text>
          ) : null}
        </View>

        {nothingFound && (
          <View style={styles.empty}>
            <Text style={[styles.note, { color: c.textSecondary, fontFamily: f.body, textAlign: 'center' }]}>
              No server returned a stream for this title. Servers come and go; try again in a while.
            </Text>
            <Chip label="Check again" onPress={() => setRunId((n) => n + 1)} left={<Ionicons name="refresh" size={15} color={c.textSecondary} style={styles.chipIcon} />} />
          </View>
        )}

        {selected && (
          <>
            {/* Quality */}
            {info && info.heights.length > 1 && (
              <Section title="QUALITY">
                <Chip
                  label={`Best (${qualityLabel(info.heights[0])})${info.sizes[info.heights[0]] ? ` · ${formatSize(info.sizes[info.heights[0]])}` : ''}`}
                  active={maxHeight === undefined}
                  onPress={() => setMaxHeight(undefined)}
                />
                {info.heights.slice(1).map((h) => (
                  <Chip
                    key={h}
                    label={`${qualityLabel(h)}${info.sizes[h] ? ` · ${formatSize(info.sizes[h])}` : ''}`}
                    active={maxHeight === h}
                    onPress={() => setMaxHeight(h)}
                  />
                ))}
              </Section>
            )}

            {/* Audio */}
            {audioChoices.length > 0 && (
              <Section title="AUDIO">
                {audioChoices.map((l) => (
                  <Chip
                    key={l}
                    label={langName(l)}
                    active={effectiveLanguage === l}
                    onPress={() => setLanguage(l)}
                  />
                ))}
              </Section>
            )}

            {/* Subtitles */}
            {subtitleChoices.length > 0 && (
              <Section title={subtitleLangs.length > 1 ? `SUBTITLES (${subtitleLangs.length} SELECTED)` : 'SUBTITLES'}>
                <Chip label="None" active={subtitleLangs.length === 0} onPress={() => toggleSubtitle(null)} />
                {subtitleChoices.slice(0, showAllSubs ? undefined : 8).map((s) => (
                  <Chip key={s.lang} label={s.label} active={subtitleLangs.includes(s.lang)} onPress={() => toggleSubtitle(s.lang)} />
                ))}
                {!showAllSubs && subtitleChoices.length > 8 && (
                  <Chip label={`+${subtitleChoices.length - 8} more`} onPress={() => setShowAllSubs(true)} />
                )}
              </Section>
            )}

            {/* Season */}
            {isTv && seasonEpisodes.length > 1 && (
              <Section title="EPISODES">
                <Chip label={`This episode (E${target.episode})`} active={scope === 'episode'} onPress={() => setScope('episode')} />
                <Chip label={`Choose episodes · Season ${target.season}`} active={scope === 'season'} onPress={() => setScope('season')} />
              </Section>
            )}
            {isTv && scope === 'season' && seasonEpisodes.length > 1 && (
              <View style={styles.section}>
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionMeta, { color: c.textSecondary, fontFamily: f.bodyMedium }]}>
                    {seasonCount} of {freeEpisodes.length} selected
                  </Text>
                  <View style={styles.pickActions}>
                    <Pressable
                      onPress={pickAllEpisodes}
                      disabled={seasonCount === freeEpisodes.length}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.pickAction, { opacity: seasonCount === freeEpisodes.length ? 0.4 : pressed ? 0.6 : 1 }]}
                    >
                      <Text style={[styles.pickActionText, { color: c.accent, fontFamily: f.bodyBold }]}>Select all</Text>
                    </Pressable>
                    <Pressable
                      onPress={pickNoEpisodes}
                      disabled={seasonCount === 0}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.pickAction, { opacity: seasonCount === 0 ? 0.4 : pressed ? 0.6 : 1 }]}
                    >
                      <Text style={[styles.pickActionText, { color: c.accent, fontFamily: f.bodyBold }]}>Deselect all</Text>
                    </Pressable>
                  </View>
                </View>
                <View style={styles.epGrid}>
                  {seasonEpisodes.map((ep) => {
                    const st = episodeState(ep);
                    const on = pickedEpisodes.includes(ep) && st === 'free';
                    return (
                      <Pressable
                        key={ep}
                        onPress={() => toggleEpisode(ep)}
                        disabled={st !== 'free'}
                        accessibilityRole="checkbox"
                        accessibilityLabel={`Episode ${ep}${st === 'done' ? ', already downloaded' : st === 'active' ? ', already queued' : ''}`}
                        accessibilityState={{ checked: on, disabled: st !== 'free' }}
                        style={({ pressed }) => [
                          styles.epTile,
                          {
                            borderColor: on ? c.accent : c.border,
                            backgroundColor: on ? withAlpha(c.accent, 0.16) : 'transparent',
                            opacity: st !== 'free' ? 0.45 : pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.epNum, { color: on ? c.textPrimary : c.textSecondary, fontFamily: on ? f.bodyBold : f.bodyMedium }]}>{ep}</Text>
                        {st !== 'free' && (
                          <Ionicons name={st === 'done' ? 'checkmark-circle' : 'time-outline'} size={12} color={st === 'done' ? c.success : c.textMuted} style={styles.epBadge} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
                {seasonEpisodes.some((ep) => episodeState(ep) !== 'free') && (
                  <Text style={[styles.note, { color: c.textMuted, fontFamily: f.body }]}>
                    Dimmed episodes are already downloaded or queued, so they are skipped.
                  </Text>
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: c.border }]}>
        {selected ? (
          <Text style={[styles.sizeLine, { color: tooBig ? c.error : c.textSecondary, fontFamily: f.bodyMedium }]}>
            {infoState === 'loading'
              ? 'Working out the size…'
              : totalBytes
                ? `About ${formatSize(totalBytes)}${scope === 'season' ? ` for ${seasonCount} episode${seasonCount === 1 ? '' : 's'}` : ''}`
                  + (tooBig ? ` · only ${formatSize(freeBytes!)} free on this phone` : freeBytes !== null ? ` · ${formatSize(freeBytes)} free` : '')
                : 'Size unknown for this stream'}
          </Text>
        ) : null}
        <Pressable
          onPress={start}
          disabled={!selected || nothingPicked}
          accessibilityRole="button"
          accessibilityState={{ disabled: !selected || nothingPicked }}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: selected && !nothingPicked ? c.accent : c.border, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          {!selected && !nothingFound
            ? <ActivityIndicator size="small" color="#FFF" style={{ marginRight: 8 }} />
            : <View style={{ marginRight: 8, opacity: nothingPicked ? 0.5 : 1 }}><DownloadGlyph size={20} color="#FFF" /></View>}
          <Text style={[styles.buttonText, { fontFamily: f.bodyBold }]}>{buttonLabel}</Text>
        </Pressable>
        {scope === 'season' && selected && !nothingPicked ? (
          <Text style={[styles.footNote, { color: c.textMuted, fontFamily: f.body }]}>
            Episodes download one after another; each finds its own stream on {selected.providerName} first.
          </Text>
        ) : null}
      </View>
    </AnimatedBottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 24, paddingBottom: 12 },
  title: { fontSize: 24 },
  subtitle: { fontSize: 14, marginTop: 2 },
  body: { paddingHorizontal: 24, paddingBottom: 16 },
  section: { marginTop: 14 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  sectionTitle: { fontSize: 11, letterSpacing: 1.2, marginBottom: 8 },
  sectionMeta: { fontSize: 13 },
  progressTrack: { height: 3, borderRadius: 2, overflow: 'hidden', marginBottom: 12 },
  progressFill: { height: 3, borderRadius: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: 99,
    borderWidth: 1.5,
  },
  chipIcon: { marginRight: 6 },
  pickActions: { flexDirection: 'row', gap: 4 },
  pickAction: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  pickActionText: { fontSize: 14 },
  epGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  epTile: { width: 52, height: 48, borderRadius: 14, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  epNum: { fontSize: 15 },
  epBadge: { position: 'absolute', top: 3, right: 4 },
  chipText: { fontSize: 14 },
  note: { fontSize: 13, marginTop: 10, lineHeight: 18 },
  empty: { alignItems: 'center', gap: 12, marginTop: 16 },
  footer: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 28, borderTopWidth: StyleSheet.hairlineWidth },
  button: { height: 52, borderRadius: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFF', fontSize: 16 },
  sizeLine: { fontSize: 13, textAlign: 'center', marginBottom: 10 },
  footNote: { fontSize: 12, marginTop: 8, textAlign: 'center' },
});

export default DownloadSheet;
