import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react';
import { audioTrackLabel } from '../../utils/audioTrackLabel';
import Hls from 'hls.js';
import { Play, Pause, Volume1, Volume2, VolumeX, Maximize, Minimize, RotateCcw, RotateCw, Settings, Layers, Loader2, AlertTriangle, RefreshCw, ArrowLeft, Subtitles, Check, Type, MonitorPlay, MoveHorizontal, FastForward, Languages, Search, SkipForward, ChevronLeft, ChevronRight } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { fetchSubtitleContent, isHlsStreamUrl } from '../../api/streamApi';
import { usePlayerPreferencesStore } from '../../store/playerPreferencesStore';
import {
  PROJECTOR_UI,
  motionOn,
  EASE,
  revealControls,
  swapPlayPause,
  pulseRing,
  seekPop,
  runSeekArrows,
  hudPop,
  menuRefTopRight,
  menuRefBottomRight,
} from './playerMotion';
import { gsap } from 'gsap';
import type { Segments, Segment } from '../../api/segmentsApi';
import { ScrubPreview } from './ScrubPreview';
import { BufferingIndicator } from './BufferingIndicator';


export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseSubtitles(content: string): SubtitleCue[] {
  if (!content) return [];
  const normalized = content.replace(/\r\n|\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length === 0) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }

    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const match = timeLine.match(/(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/);
    if (!match) continue;

    const parseTime = (h?: string, m?: string, s?: string, ms?: string) => {
      const hours = h ? parseInt(h, 10) : 0;
      const mins = m ? parseInt(m, 10) : 0;
      const secs = s ? parseInt(s, 10) : 0;
      const millis = ms ? parseInt(ms, 10) : 0;
      return hours * 3600 + mins * 60 + secs + millis / 1000;
    };

    const start = parseTime(match[1], match[2], match[3], match[4]);
    const end = parseTime(match[5], match[6], match[7], match[8]);
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();

    if (text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

function convertToWebVttBlobUrl(content: string): string {
  let text = content.replace(/\r\n|\r/g, '\n');
  if (!text.trim().startsWith('WEBVTT')) {
    text = 'WEBVTT\n\n' + text;
  }
  text = text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  const blob = new Blob([text], { type: 'text/vtt' });
  return URL.createObjectURL(blob);
}

function sanitizeSubtitleHtml(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<font[^>]*>/gi, '')
    .replace(/<\/font>/gi, '')
    .replace(/<(?!\/?(i|b|em|u)\b)[^>]+>/gi, '');
}

export interface CustomVideoPlayerProps {
  streamUrls: string[];
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
  onLanguageChange?: (language: string) => void;
  providerId?: string;
  providerName?: string;
  title?: string;
  posterUrl?: string;
  initialTime?: number;
  initialMirror?: number;
  thumbnailsUrl?: string;
  /** intro / recap / credits markers (TheIntroDB), desktop only */
  segments?: Segments;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string; fps?: number; release?: string }>;
  onBack?: () => void;
  headerRight?: React.ReactNode;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onPlay?: () => void;
  onPause?: () => void;
  onEnded?: () => void;
  onNextEpisode?: () => void;
  hasNextEpisode?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  mediaType?: 'movie' | 'tv';
  season?: number;
  episode?: number;
  cleanTitle?: string;
  onAllMirrorsFailed?: () => void;
  targetIsPlaying?: boolean;
  targetTimestamp?: number;
  targetMirrorIndex?: number;
  onMirrorChange?: (index: number) => void;
  onSeek?: (time: number) => void;
  autoPlay?: boolean;
  isExternalMenuOpen?: boolean;
  /**
   * A fixed quality name from the source (a downloaded file's label, e.g. "Best Quality"). When set
   * the Quality row shows exactly that and offers no picker: a file has one quality, and it is
   * whatever the server called it, not something to be re-derived from the video or from a
   * stale preference left over from an earlier stream.
   */
  fixedQualityLabel?: string | null;
  onCloseExternalMenus?: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const SUBTITLE_SIZE_PRESETS = [
  { label: '75%', val: 75, name: 'Small' },
  { label: '100%', val: 100, name: 'Normal' },
  { label: '125%', val: 125, name: 'Large' },
  { label: '150%', val: 150, name: 'X-Large' },
  { label: '200%', val: 200, name: 'Huge' },
];

// ─── Audio-track language matching ────────────────────────────────────────────────
// Providers label a stream "Hindi" while the manifest names its audio track "hin", "Hindi - Stereo"
// or "audio_hi". Exact string matching missed those, so the track never switched and the default
// (usually English) kept playing under the chosen label. Everything below compares canonical names.
const LANG_ALIASES: Record<string, string> = {
  en: 'english', eng: 'english', hi: 'hindi', hin: 'hindi', ta: 'tamil', tam: 'tamil',
  te: 'telugu', tel: 'telugu', ml: 'malayalam', mal: 'malayalam', kn: 'kannada', kan: 'kannada',
  bn: 'bengali', ben: 'bengali', mr: 'marathi', mar: 'marathi', pa: 'punjabi', pan: 'punjabi',
  ur: 'urdu', urd: 'urdu', es: 'spanish', spa: 'spanish', esp: 'spanish', fr: 'french',
  fra: 'french', fre: 'french', de: 'german', deu: 'german', ger: 'german', it: 'italian',
  ita: 'italian', ja: 'japanese', jpn: 'japanese', ko: 'korean', kor: 'korean', ru: 'russian',
  rus: 'russian', pt: 'portuguese', por: 'portuguese', ar: 'arabic', ara: 'arabic',
  zh: 'chinese', zho: 'chinese', chi: 'chinese', mandarin: 'chinese', tr: 'turkish', tur: 'turkish',
  id: 'indonesian', ind: 'indonesian', th: 'thai', tha: 'thai', vi: 'vietnamese', vie: 'vietnamese',
  pl: 'polish', pol: 'polish', nl: 'dutch', nld: 'dutch', dut: 'dutch',
};
const KNOWN_LANGS = new Set(Object.values(LANG_ALIASES));
/** "Hindi - Stereo" / "hin" / "audio_hi" -> "hindi". Unknown values fall back to cleaned text. */
function canonLang(value?: string | null): string {
  if (!value) return '';
  const cleaned = String(value)
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\b(audio|sound|stereo|surround|track|dub|dubbed|original|orig|aac|ac3|eac3|dts|mp3|opus|2\.0|5\.1|7\.1)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = [cleaned, ...cleaned.split(/[ ()\[\],/|]+/).filter(Boolean)];
  for (const tok of tokens) {
    if (KNOWN_LANGS.has(tok)) return tok;
    if (LANG_ALIASES[tok]) return LANG_ALIASES[tok];
  }
  return cleaned;
}
/** Index of the audio track for `lang`, or -1. Exact canonical match first, then a loose contains. */
function findAudioTrack(tracks: Array<{ name?: string; lang?: string }>, lang?: string): number {
  const want = canonLang(lang);
  if (!want || !tracks || tracks.length === 0) return -1;
  // The very track that was picked, when a language has several dubs.
  const same = tracks.findIndex((t) => audioTrackLabel(t.name, t.lang) === lang);
  if (same !== -1) return same;
  const exact = tracks.findIndex((t) => canonLang(t.name) === want || canonLang(t.lang) === want);
  if (exact !== -1) return exact;
  return tracks.findIndex((t) => `${t.name || ''} ${t.lang || ''}`.toLowerCase().includes(want));
}

// Skip button slides in once when it mounts (stable identity: no replay on re-render).
const skipBtnRef = (el: HTMLElement | null) => {
  if (el && motionOn()) gsap.fromTo(el, { x: 18, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.24, ease: EASE.out, clearProps: 'transform,opacity,visibility' });
};

// Selected row in menus: Projector keeps rows neutral (brighter text + a violet tick), TV keeps the tint.
const SEL_BG = PROJECTOR_UI ? 'transparent' : 'rgba(139,92,246,0.2)';
const SEL_FG = PROJECTOR_UI ? '#F3F1FA' : 'var(--accent, #8b5cf6)';
const UNSEL_FG = PROJECTOR_UI ? 'rgba(255,255,255,0.88)' : '#fff';
const TICK = PROJECTOR_UI ? '#8B5CF7' : undefined;

/** How long the controls stay up after the last pointer movement, and so how long the mouse counts
 *  as "in use" when deciding whether a keyboard volume change should wake them. */
const CONTROLS_HIDE_MS = 2800;

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  streamUrls,
  languages,
  selectedLanguage,
  onLanguageChange,
  providerId,
  providerName,
  title,
  posterUrl,
  initialTime = 0,
  initialMirror = 0,
  subtitles = [],
  onBack,
  headerRight,
  onTimeUpdate,
  onPlay,
  onPause,
  onEnded,
  onNextEpisode,
  segments,
  hasNextEpisode,
  isFullscreen: propIsFullscreen,
  onToggleFullscreen,
  mediaType,
  season,
  episode,
  cleanTitle,
  onAllMirrorsFailed,
  targetIsPlaying,
  targetTimestamp,
  targetMirrorIndex,
  onMirrorChange,
  onSeek,
  autoPlay = true,
  isExternalMenuOpen = false,
  fixedQualityLabel = null,
  onCloseExternalMenus,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const progressHoverRef = useRef<HTMLDivElement>(null);
  const initialTimeRef = useRef(initialTime);
  const targetSeekRetriesRef = useRef(0);

  const isMultiLangProvider =
    providerId === 'viduki' ||
    Boolean(providerName?.toLowerCase().includes('viduki')) ||
    providerId === 'filmu' ||
    Boolean(providerName?.toLowerCase().includes('filmu')) ||
    providerId === 'vidora' ||
    Boolean(providerName?.toLowerCase().includes('vidora')) ||
    Boolean(languages && languages.length > 0);

  const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang?: string }>>([]);

  // Multi-Language stream support (combines extracted server language list + HLS embedded audio tracks)
  const swappedAudioProviders = usePlayerPreferencesStore((st) => st.swappedAudioProviders);
  const toggleSwappedAudio = usePlayerPreferencesStore((st) => st.toggleSwappedAudio);

  // The provider's labels, with the viewer's correction applied. Labels stay put and the URLs trade
  // places, so "Hindi" keeps meaning Hindi and simply points at the other stream.
  const audioSwapped = Boolean(providerId && swappedAudioProviders?.[providerId]);
  const langEntries = useMemo(() => {
    if (!languages || languages.length !== 2 || !audioSwapped) return languages;
    return [
      { ...languages[0], url: languages[1].url, headers: languages[1].headers },
      { ...languages[1], url: languages[0].url, headers: languages[0].headers },
    ];
  }, [languages, audioSwapped]);

  const availableLanguages = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    if (langEntries && langEntries.length > 0) {
      for (const item of langEntries) {
        if (item.language && !seen.has(item.language.toLowerCase())) {
          seen.add(item.language.toLowerCase());
          list.push(item.language);
        }
      }
    }
    if (hlsAudioTracks && hlsAudioTracks.length > 0) {
      for (const track of hlsAudioTracks) {
        if (track.name && !seen.has(track.name.toLowerCase())) {
          seen.add(track.name.toLowerCase());
          list.push(track.name);
        }
      }
    }
    return list;
  }, [langEntries, hlsAudioTracks]);

  const [currentLanguage, setCurrentLanguage] = useState<string>(() => {
    if (selectedLanguage) return selectedLanguage;
    if (langEntries && langEntries.length > 0) return langEntries[0].language;
    return '';
  });

  const [showLanguageMenu, setShowLanguageMenu] = useState(false);

  useEffect(() => {
    if (selectedLanguage) {
      const selLower = String(selectedLanguage).toLowerCase();
      const match = availableLanguages.find((l) => l && l.toLowerCase() === selLower)
        || availableLanguages.find((l) => canonLang(l) === canonLang(selectedLanguage));
      // Not offered here (a watch party host's language, say): keep what is playing. Forcing it made
      // this and the audio track event undo each other, reloading the stream each time.
      if (match || availableLanguages.length === 0) setCurrentLanguage(match || selectedLanguage);
    } else if (availableLanguages.length > 0) {
      setCurrentLanguage((curr) => {
        if (curr && availableLanguages.some((l) => l && l.toLowerCase() === curr.toLowerCase())) {
          return curr;
        }
        return availableLanguages.find((l) => l && l.toLowerCase() === 'english') || availableLanguages[0];
      });
    }
  }, [selectedLanguage, availableLanguages]);

  // Keep Hls.js audioTrack in sync with currentLanguage
  useEffect(() => {
    if (!currentLanguage || !hlsRef.current || !hlsRef.current.audioTracks) return;
    const tracks = hlsRef.current.audioTracks;
    const trackIdx = findAudioTrack(tracks, currentLanguage);
    if (trackIdx !== -1 && hlsRef.current.audioTrack !== trackIdx) {
      hlsRef.current.audioTrack = trackIdx;
    } else if (trackIdx === -1 && tracks.length > 1) {
      console.warn(`[CustomVideoPlayer] No audio track matches "${currentLanguage}" (have: ${tracks.map(t => t.name || t.lang).join(', ')})`);
    }
  }, [currentLanguage, hlsAudioTracks]);

  const streamsForCurrentLang = useMemo(() => {
    if (!langEntries || langEntries.length === 0) return streamUrls;
    const curLower = (currentLanguage || '').toLowerCase();
    const matched = langEntries.filter(
      (l) => l && l.language && l.language.toLowerCase() === curLower
    );
    if (matched.length > 0) {
      return matched.map((l) => l.url);
    }
    return streamUrls;
  }, [langEntries, currentLanguage, streamUrls]);

  const nextStreamUrls = (langEntries && langEntries.length > 0) ? streamsForCurrentLang : streamUrls;
  // Same URLs, same array: when the languages are audio tracks of ONE stream, a new array here made
  // the player reload it and start again from 0 instead of just switching the audio track.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const effectiveStreamUrls = useMemo(() => nextStreamUrls, [nextStreamUrls.join('\n')]);

  // Stream mirror selection - initialized to initialMirror if provided
  const [currentStreamIndex, setCurrentStreamIndex] = useState(() => {
    if (initialMirror !== undefined && initialMirror >= 0) {
      return initialMirror;
    }
    return 0;
  });
  const activeStreamUrl = effectiveStreamUrls[currentStreamIndex] || effectiveStreamUrls[0] || streamUrls[0];

  const mirrorStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearMirrorStallTimer = useCallback(() => {
    if (mirrorStallTimerRef.current) {
      clearTimeout(mirrorStallTimerRef.current);
      mirrorStallTimerRef.current = null;
    }
  }, []);

  const handleSelectLanguage = useCallback((lang: string) => {
    if (lang.toLowerCase() === currentLanguage.toLowerCase()) return;

    // Check if the current HLS stream has this audio track
    if (hlsRef.current && hlsRef.current.audioTracks && hlsRef.current.audioTracks.length > 0) {
      const trackIdx = findAudioTrack(hlsRef.current.audioTracks, lang);
      if (trackIdx !== -1) {
        hlsRef.current.audioTrack = trackIdx;
        setCurrentLanguage(lang);
        setErrorMessage(null);
        onLanguageChange?.(lang);
        return;
      }
    }

    // Check if target language uses the same stream URL (embedded audio track waiting to load)
    const currentStream = effectiveStreamUrls[currentStreamIndex] || streamUrls[0];
    const targetStream = langEntries?.find((l) => l.language.toLowerCase() === lang.toLowerCase())?.url;
    if (targetStream && currentStream && targetStream === currentStream) {
      setCurrentLanguage(lang);
      onLanguageChange?.(lang);
      return;
    }

    if (videoRef.current) {
      initialTimeRef.current = videoRef.current.currentTime;
    }
    // Clear any stale error overlay from the previous language/stream
    setErrorMessage(null);
    setIsLoading(true);
    clearMirrorStallTimer();
    setCurrentLanguage(lang);
    setCurrentStreamIndex(0);
    onLanguageChange?.(lang);
  }, [currentLanguage, effectiveStreamUrls, currentStreamIndex, streamUrls, langEntries, onLanguageChange, clearMirrorStallTimer]);

  const appliedInitialMirrorRef = useRef(false);
  useEffect(() => {
    if (!appliedInitialMirrorRef.current && initialMirror !== undefined && initialMirror > 0) {
      if (initialMirror < effectiveStreamUrls.length) {
        setCurrentStreamIndex(initialMirror);
        appliedInitialMirrorRef.current = true;
      }
    } else if (currentStreamIndex >= effectiveStreamUrls.length && effectiveStreamUrls.length > 0) {
      setCurrentStreamIndex(0);
    }
  }, [effectiveStreamUrls, initialMirror, currentStreamIndex]);

  useEffect(() => {
    onMirrorChange?.(currentStreamIndex);
  }, [currentStreamIndex, onMirrorChange]);

  // ─── Watch Party Guest Sync: Play / Pause ──────────────────────────────
  useEffect(() => {
    if (targetIsPlaying === undefined) return;
    const video = videoRef.current;
    if (!video) return;

    if (targetIsPlaying && video.paused) {
      console.info('[CustomVideoPlayer] WatchParty host playing -> resume guest');
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    } else if (!targetIsPlaying && !video.paused) {
      console.info('[CustomVideoPlayer] WatchParty host paused -> pause guest');
      video.pause();
      setIsPlaying(false);
    }
  }, [targetIsPlaying]);

  // ─── Watch Party Guest Sync: Timestamp / Seek ──────────────────────────
  useEffect(() => {
    if (targetTimestamp === undefined || targetTimestamp < 0) return;
    const video = videoRef.current;
    if (!video) return;

    // Check drift or seek difference (over 1.5s difference means sync)
    const diff = Math.abs(video.currentTime - targetTimestamp);
    if (diff > 1.5) {
      console.info(`[CustomVideoPlayer] WatchParty sync seek from ${video.currentTime.toFixed(1)} to ${targetTimestamp.toFixed(1)}`);
      video.currentTime = targetTimestamp;
      setCurrentTime(targetTimestamp);
    }
  }, [targetTimestamp]);

  // ─── Watch Party Guest Sync: Mirror ────────────────────────────────────
  useEffect(() => {
    if (targetMirrorIndex === undefined || targetMirrorIndex < 0) return;
    if (targetMirrorIndex !== currentStreamIndex && targetMirrorIndex < streamUrls.length) {
      console.info(`[CustomVideoPlayer] WatchParty host changed mirror to ${targetMirrorIndex} -> sync guest`);
      setCurrentStreamIndex(targetMirrorIndex);
    }
  }, [targetMirrorIndex, currentStreamIndex, streamUrls.length]);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => !!document.fullscreenElement || !!propIsFullscreen
  );
  const [isLoading, setIsLoading] = useState(true);
  // Delays the buffering overlay so momentary stalls never flash it (see onWaiting).
  const waitingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearWaitingTimer = () => {
    if (waitingTimerRef.current) { clearTimeout(waitingTimerRef.current); waitingTimerRef.current = null; }
  };
  useEffect(() => clearWaitingTimer, []);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Persistent user preferences (retained across episodes, seasons, servers)
  const {
    playbackSpeed,
    preferredQuality,
    subtitleSize = 100,
    setPlaybackSpeed,
    setPreferredQuality,
    setSubtitleSize,
    skipMode = 'button',
    setSkipMode,
  } = usePlayerPreferencesStore();
  const [spaceHoldBoost, setSpaceHoldBoost] = useState(false);
  const spaceHoldActiveRef = useRef(false);
  const spaceDownRef = useRef(false);
  const spaceHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const effectivePlaybackSpeed = spaceHoldBoost ? 2 : playbackSpeed;
  const [activeHlsLevel, setActiveHlsLevel] = useState<number>(-1);

  // Keep video playback rate in sync with persistent playbackSpeed (or active Spacebar 2x hold)
  useEffect(() => {
    if (videoRef.current && videoRef.current.playbackRate !== effectivePlaybackSpeed) {
      videoRef.current.playbackRate = effectivePlaybackSpeed;
    }
  }, [effectivePlaybackSpeed]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (propIsFullscreen !== undefined) {
      setIsFullscreen(propIsFullscreen);
    }
  }, [propIsFullscreen]);

  // Quality levels
  const [qualities, setQualities] = useState<Array<{ height: number; level: number }>>([]);

  // Current effective quality being played or selected
  const currentQualityHeight = useMemo(() => {
    if (qualities.length === 0) return null;
    if (preferredQuality === 'auto' || (hlsRef.current && hlsRef.current.currentLevel === -1)) {
      if (activeHlsLevel >= 0) {
        return qualities.find((q) => q.level === activeHlsLevel)?.height || null;
      }
      return null;
    }
    const exact = qualities.find((q) => q.height === preferredQuality);
    if (exact) return exact.height;

    if (hlsRef.current && hlsRef.current.currentLevel >= 0) {
      const fromHls = qualities.find((q) => q.level === hlsRef.current?.currentLevel);
      if (fromHls) return fromHls.height;
    }
    if (activeHlsLevel >= 0) {
      const fromActive = qualities.find((q) => q.level === activeHlsLevel);
      if (fromActive) return fromActive.height;
    }
    return qualities[0]?.height || null;
  }, [qualities, preferredQuality, activeHlsLevel]);

  const qualityDisplayLabel = useMemo(() => {
    if (fixedQualityLabel) return fixedQualityLabel;
    if (preferredQuality === 'auto') {
      return currentQualityHeight ? `Auto (${currentQualityHeight}p)` : 'Auto';
    }
    if (currentQualityHeight) {
      return `${currentQualityHeight}p`;
    }
    return typeof preferredQuality === 'number' ? `${preferredQuality}p` : 'Auto';
  }, [preferredQuality, currentQualityHeight, fixedQualityLabel]);

  // Controls overlay visibility
  const [showControls, setShowControls] = useState(true);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Menu toggles
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showServerMenu, setShowServerMenu] = useState(false);
  const [showSubtitlesMenu, setShowSubtitlesMenu] = useState(false);
  const settingsListRef = useRef<HTMLDivElement>(null);
  const [expandedSetting, setExpandedSetting] = useState<'quality' | 'subtitleSize' | 'subtitleTiming' | 'speed' | 'language' | 'skip' | null>(null);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1);
  const [subtitleSearch, setSubtitleSearch] = useState('');

  // Track if any menu is open (subtitles, settings, server mirror, language, season, episode, etc.)
  const isInternalMenuOpen = showSettingsMenu || showSubtitlesMenu || showServerMenu || showLanguageMenu;
  const isAnyMenuOpen = isInternalMenuOpen || Boolean(isExternalMenuOpen);

  // One top-level menu at a time. Whichever menu was opened last wins and the previous one
  // collapses; this is done from the state itself rather than in each button's onClick, so
  // no entry point (button, shortcut, programmatic open) can leave two open. Sub-menus inside
  // Settings (expandedSetting) are not top-level menus and are left alone.
  const prevMenusRef = useRef({ settings: false, subs: false, server: false, language: false });
  useEffect(() => {
    const prev = prevMenusRef.current;
    const now = { settings: showSettingsMenu, subs: showSubtitlesMenu, server: showServerMenu, language: showLanguageMenu };
    prevMenusRef.current = now;

    const opened = (Object.keys(now) as Array<keyof typeof now>).filter(k => now[k] && !prev[k]);
    if (opened.length === 0) return;
    const keep = opened[opened.length - 1];

    if (keep !== 'settings' && now.settings) { setShowSettingsMenu(false); setExpandedSetting(null); }
    if (keep !== 'subs' && now.subs) setShowSubtitlesMenu(false);
    if (keep !== 'server' && now.server) setShowServerMenu(false);
    if (keep !== 'language' && now.language) setShowLanguageMenu(false);
  }, [showSettingsMenu, showSubtitlesMenu, showServerMenu, showLanguageMenu]);

  // An internal menu opening also collapses the header menus the page owns (season, episode,
  // server, watch-party room), and a header menu opening collapses every internal one.
  const wasInternalOpenRef = useRef(false);
  const wasExternalOpenRef = useRef(false);
  useEffect(() => {
    const internalJustOpened = isInternalMenuOpen && !wasInternalOpenRef.current;
    const externalJustOpened = Boolean(isExternalMenuOpen) && !wasExternalOpenRef.current;
    wasInternalOpenRef.current = isInternalMenuOpen;
    wasExternalOpenRef.current = Boolean(isExternalMenuOpen);

    if (externalJustOpened && isInternalMenuOpen) {
      setShowSettingsMenu(false);
      setShowSubtitlesMenu(false);
      setShowServerMenu(false);
      setShowLanguageMenu(false);
      setExpandedSetting(null);
    } else if (internalJustOpened && isExternalMenuOpen) {
      onCloseExternalMenus?.();
    }
  }, [isInternalMenuOpen, isExternalMenuOpen, onCloseExternalMenus]);

  // Settings drills in and out. The panel sizes itself to the new content straight away (a height
  // tween exposed an empty, oversized box while the content was still hidden); only the content
  // moves: the list slides in from the side you are heading toward and its rows follow quickly.
  const prevExpandedRef = useRef<typeof expandedSetting>(null);
  useLayoutEffect(() => {
    const list = settingsListRef.current;
    if (!showSettingsMenu || !list) { prevExpandedRef.current = null; return; }
    const prev = prevExpandedRef.current;
    prevExpandedRef.current = expandedSetting;
    if (prev === expandedSetting || !motionOn()) return;
    const dir = expandedSetting ? 1 : -1;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.st-block button')).slice(0, 12);
    gsap.killTweensOf([list, ...rows]);
    const tl = gsap.timeline({ defaults: { ease: EASE.out } });
    tl.fromTo(list, { x: 14 * dir, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.16, clearProps: 'transform,opacity,visibility' }, 0)
      .fromTo(rows, { y: 4, autoAlpha: 0.2 }, { y: 0, autoAlpha: 1, duration: 0.16, stagger: 0.014, clearProps: 'transform,opacity,visibility' }, 0.02);
  }, [expandedSetting, showSettingsMenu]);
  const isAnyMenuOpenRef = useRef(false);
  const pointerOverBarsRef = useRef(false);   // pointer is resting on the top/bottom bars: keep them up
  isAnyMenuOpenRef.current = isAnyMenuOpen;

  // Subtitle cue parsing & active caption state
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const cuesRef = useRef<SubtitleCue[]>([]);
  cuesRef.current = cues;
  const [activeCaption, setActiveCaption] = useState<string | null>(null);
  const [trackBlobUrl, setTrackBlobUrl] = useState<string | null>(null);

  // Subtitle timing offset in seconds (negative = appears earlier / advances lagging subs; positive = appears later / delays fast subs)
  const [subtitleOffset, setSubtitleOffset] = useState<number>(0);
  const subtitleOffsetRef = useRef<number>(0);
  subtitleOffsetRef.current = subtitleOffset;

  // Reset subtitle timing offset when video source changes
  useEffect(() => {
    setSubtitleOffset(0);
  }, [activeStreamUrl, title]);

  // Evaluates matching caption taking timing offset into account
  const updateActiveCaption = useCallback((curTime: number, offset: number) => {
    if (cuesRef.current.length === 0) {
      setActiveCaption(null);
      return;
    }
    const effectiveTime = curTime - offset;
    const match = cuesRef.current.find((c) => effectiveTime >= c.start && effectiveTime <= c.end);
    setActiveCaption(match ? match.text : null);
  }, []);

  const handleSubtitleOffsetChange = useCallback(
    (newOffset: number) => {
      const rounded = Math.round(newOffset * 10) / 10;
      const clamped = Math.max(-10, Math.min(10, rounded));
      setSubtitleOffset(clamped);
      if (videoRef.current) {
        updateActiveCaption(videoRef.current.currentTime, clamped);
      }
    },
    [updateActiveCaption]
  );

  // Captions are picked to match the audio. Subtitles now arrive for every server (they used to be
  // missing on sniffer-based ones), and defaulting to English put English captions over Hindi audio.
  // When the audio language is known, only a matching track is turned on; otherwise English, as before.
  // A manual choice from the menu — including Off — is never overridden.
  const userChoseSubtitleRef = useRef(false);
  useEffect(() => {
    if (userChoseSubtitleRef.current) return;
    if (!subtitles || subtitles.length === 0 || selectedSubtitle !== -1) return;
    const idxFor = (want: string) =>
      subtitles.findIndex((sub) => canonLang(sub.label) === want || canonLang(sub.lang) === want);
    const audio = canonLang(currentLanguage);
    if (audio) {
      const i = idxFor(audio);
      if (i >= 0) setSelectedSubtitle(i);
      return;                       // audio language known but unmatched: leave captions off
    }
    const engIdx = idxFor('english');
    if (engIdx >= 0) setSelectedSubtitle(engIdx);
  }, [subtitles, currentLanguage]);

  // Load and parse subtitle tracks whenever selection changes
  useEffect(() => {
    let isCancelled = false;

    if (selectedSubtitle < 0 || !subtitles || !subtitles[selectedSubtitle]) {
      setCues([]);
      setActiveCaption(null);
      if (trackBlobUrl) {
        URL.revokeObjectURL(trackBlobUrl);
        setTrackBlobUrl(null);
      }
      return;
    }

    const sub = subtitles[selectedSubtitle];
    const subUrl = sub.url || sub.file;
    if (!subUrl) return;

    fetchSubtitleContent(subUrl).then((rawText) => {
      if (isCancelled || !rawText) return;

      let parsed = parseSubtitles(rawText);
      // A track timed for a 25 fps (PAL) release runs ~4.3% fast against the 23.976 fps streams
      // these servers carry: fine at the start, two minutes early by the end of an episode. Rescale it.
      const trackFps = Number((sub as any).fps) || 0;
      if (trackFps >= 24.9 && trackFps <= 25.1) {
        const k = 25 / 23.976;
        parsed = parsed.map((c) => ({ ...c, start: c.start * k, end: c.end * k }));
      }
      setCues(parsed);

      try {
        const vttBlobUrl = convertToWebVttBlobUrl(rawText);
        setTrackBlobUrl(vttBlobUrl);
      } catch (err) {
        console.warn('[Subtitles] Failed to build WebVTT blob:', err);
      }

      // Check current time immediately with subtitle timing offset
      if (videoRef.current) {
        const t = videoRef.current.currentTime;
        const effectiveTime = t - subtitleOffsetRef.current;
        const match = parsed.find((c) => effectiveTime >= c.start && effectiveTime <= c.end);
        setActiveCaption(match ? match.text : null);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [selectedSubtitle, subtitles]);

  // Sync HTML5 video text tracks display
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = 'hidden';
    }
  }, [trackBlobUrl, selectedSubtitle]);

  // `timeupdate` only fires about 4 times a second, so a caption could land up to 250 ms late and
  // linger just as long. While playing, read the clock every frame instead.
  useEffect(() => {
    if (!isPlaying || cues.length === 0) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        const t = v.currentTime - subtitleOffsetRef.current;
        const list = cuesRef.current;
        let text: string | null = null;
        for (let i = 0; i < list.length; i++) {
          if (t >= list[i].start && t <= list[i].end) { text = list[i].text; break; }
        }
        setActiveCaption((prev) => (prev === text ? prev : text));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, cues]);

  // Double-tap and keyboard seek visual indicators with automatic fade-out
  const [seekFeedback, setSeekFeedback] = useState<{ side: 'left' | 'right'; id: number; total: number } | null>(null);
  const seekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Each extra press in a streak replays the chevron run (the first one is played by seekPop on mount).
  useEffect(() => {
    if (!seekFeedback || seekFeedback.total <= 10) return;
    runSeekArrows(containerRef.current?.querySelector<HTMLElement>('.pj-seek') ?? null, seekFeedback.side);
  }, [seekFeedback?.total]);

  // Presses that land inside the window add up: five +10s read "+50", not five "+10" badges.
  const seekStreakRef = useRef<{ side: 'left' | 'right'; total: number; id: number } | null>(null);
  const triggerSeekFeedback = useCallback((side: 'left' | 'right') => {
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    const prev = seekStreakRef.current;
    const streak = prev && prev.side === side
      ? { side, total: prev.total + 10, id: prev.id }
      : { side, total: 10, id: Date.now() };
    seekStreakRef.current = streak;
    setSeekFeedback(streak);
    seekTimerRef.current = setTimeout(() => {
      seekStreakRef.current = null;
      setSeekFeedback(null);
    }, 900);
  }, []);

  // Central play/pause visual ripple feedback when clicking empty space or pressing space/k
  const [playPauseFeedback, setPlayPauseFeedback] = useState<{ type: 'play' | 'pause'; id: number } | null>(null);
  const playPauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerPlayPauseFeedback = useCallback((type: 'play' | 'pause') => {
    if (playPauseTimerRef.current) clearTimeout(playPauseTimerRef.current);
    setPlayPauseFeedback({ type, id: Date.now() });
    playPauseTimerRef.current = setTimeout(() => {
      setPlayPauseFeedback(null);
    }, 450);
  }, []);

  // Central volume feedback overlay (shows volume icon + percentage bar)
  // We keep a single mounted overlay and update its values in-place so that
  // holding the arrow key slides the bar smoothly instead of flash-spawning.
  const [volumeFeedback, setVolumeFeedback] = useState<{ level: number; muted: boolean } | null>(null);
  const [volumeVisible, setVolumeVisible] = useState(false);
  const [volDragging, setVolDragging] = useState(false);
  const volumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerVolumeFeedback = useCallback((level: number, muted: boolean) => {
    if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current);
    setVolumeFeedback({ level, muted });
    setVolumeVisible(true);
    volumeTimerRef.current = setTimeout(() => {
      setVolumeVisible(false);
    }, 900);
  }, []);

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      if (playPauseTimerRef.current) clearTimeout(playPauseTimerRef.current);
      if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current);
    };
  }, []);

  // Formatted time string
  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '00:00';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    const mm = m < 10 ? `0${m}` : `${m}`;
    const ss = s < 10 ? `0${s}` : `${s}`;
    if (h > 0) {
      return `${h}:${mm}:${ss}`;
    }
    return `${mm}:${ss}`;
  };

  const lastMediaSyncTimeRef = useRef<number>(0);

  // ── macOS & Windows System Media Session (Now Playing tile in Control Center / Menu Bar) ──
  const syncMediaPosition = useCallback((curTime?: number, durTime?: number, playRate?: number) => {
    if (
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function' ||
      !videoRef.current
    ) return;

    const vid = videoRef.current;
    const dur = durTime !== undefined && Number.isFinite(durTime) && durTime > 0
      ? durTime
      : (Number.isFinite(vid.duration) && vid.duration > 0
          ? vid.duration
          : (Number.isFinite(duration) && duration > 0 ? duration : 0));
    const cur = curTime !== undefined && Number.isFinite(curTime) && curTime >= 0
      ? curTime
      : (Number.isFinite(vid.currentTime) && vid.currentTime >= 0 ? vid.currentTime : 0);
    const rate = playRate !== undefined && Number.isFinite(playRate) && playRate > 0
      ? playRate
      : (Number.isFinite(vid.playbackRate) && vid.playbackRate > 0 ? vid.playbackRate : 1);

    if (dur > 0 && cur <= dur && rate > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: rate,
          position: cur,
        });
      } catch {
        // Ignored
      }
    }
  }, [duration]);

  useEffect(() => {
    const prevDocumentTitle = document.title;
    document.title = title ? `${title} — FantasyFlix` : 'FantasyFlix';

    if ('mediaSession' in navigator) {
      const artworkList: MediaImage[] = [];
      if (posterUrl && typeof posterUrl === 'string' && posterUrl.trim().length > 0) {
        artworkList.push(
          { src: posterUrl, sizes: '512x512', type: 'image/jpeg' },
          { src: posterUrl, sizes: '256x256', type: 'image/jpeg' },
          { src: posterUrl, sizes: '128x128', type: 'image/jpeg' },
          { src: posterUrl, sizes: '96x96', type: 'image/jpeg' }
        );
      } else {
        const origin = window.location.origin && window.location.origin !== 'null'
          ? window.location.origin
          : '';
        const iconUrl = origin ? `${origin}/icon.png` : 'icon.png';
        artworkList.push(
          { src: iconUrl, sizes: '512x512', type: 'image/png' },
          { src: iconUrl, sizes: '256x256', type: 'image/png' },
          { src: iconUrl, sizes: '128x128', type: 'image/png' }
        );
      }

      // Title line: show movie or TV series name
      const mainTitle = cleanTitle || (title ? title.replace(/\s*—\s*S\d+.*$/, '') : 'FantasyFlix');
      // Subtitle line: for TV series "S1 E1 – FantasyFlix", for movie "Movie Name – FantasyFlix"
      const artistText = mediaType === 'tv' && season && episode
        ? `S${season} E${episode}`
        : mainTitle;
      const albumText = 'FantasyFlix';

      navigator.mediaSession.metadata = new MediaMetadata({
        title: mainTitle,
        artist: artistText,
        album: albumText,
        artwork: artworkList,
      });

      const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler);
        } catch {
          // Action not supported by platform
        }
      };

      setHandler('play', () => {
        videoRef.current?.play().catch(() => {});
      });

      setHandler('pause', () => {
        videoRef.current?.pause();
      });

      setHandler('seekbackward', (details) => {
        const skip = details.seekOffset || 10;
        const vid = videoRef.current;
        if (vid) {
          initialTimeRef.current = 0;
          const nextTime = Math.max(0, vid.currentTime - skip);
          vid.currentTime = nextTime;
          setCurrentTime(nextTime);
          syncMediaPosition(nextTime, vid.duration, vid.playbackRate);
          triggerSeekFeedback('left');
          onSeek?.(nextTime);
        }
      });

      setHandler('seekforward', (details) => {
        const skip = details.seekOffset || 10;
        const vid = videoRef.current;
        if (vid) {
          initialTimeRef.current = 0;
          const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : duration;
          const nextTime = Math.min(dur || Infinity, vid.currentTime + skip);
          vid.currentTime = nextTime;
          setCurrentTime(nextTime);
          syncMediaPosition(nextTime, dur, vid.playbackRate);
          triggerSeekFeedback('right');
          onSeek?.(nextTime);
        }
      });

      setHandler('seekto', (details) => {
        if (videoRef.current && details.seekTime !== undefined) {
          initialTimeRef.current = 0;
          videoRef.current.currentTime = details.seekTime;
          setCurrentTime(details.seekTime);
          syncMediaPosition(details.seekTime, videoRef.current.duration, videoRef.current.playbackRate);
          onSeek?.(details.seekTime);
        }
      });

      if (hasNextEpisode && onNextEpisode) {
        setHandler('nexttrack', () => {
          onNextEpisode();
        });
      } else {
        setHandler('nexttrack', null);
      }

      syncMediaPosition();
    }

    return () => {
      document.title = prevDocumentTitle;
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.setActionHandler('play', null);
          navigator.mediaSession.setActionHandler('pause', null);
          navigator.mediaSession.setActionHandler('seekbackward', null);
          navigator.mediaSession.setActionHandler('seekforward', null);
          navigator.mediaSession.setActionHandler('seekto', null);
          navigator.mediaSession.setActionHandler('nexttrack', null);
          navigator.mediaSession.playbackState = 'none';
        } catch {}
      }
    };
  }, [title, cleanTitle, posterUrl, mediaType, season, episode, hasNextEpisode, onNextEpisode, triggerSeekFeedback, syncMediaPosition, duration]);

  // Keep system playback state (playing / paused) in sync
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {}
    if (videoRef.current) {
      syncMediaPosition(videoRef.current.currentTime, videoRef.current.duration, videoRef.current.playbackRate);
    }
  }, [isPlaying, syncMediaPosition]);

  // Reset controls timer - stays visible indefinitely while any menu is open
  const triggerControls = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimer.current) {
      clearTimeout(hideControlsTimer.current);
      hideControlsTimer.current = null;
    }

    // Never fade out if any menu (subtitles, settings, server, season, episode, mirror) is open
    if (isAnyMenuOpenRef.current) {
      return;
    }

    hideControlsTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !isAnyMenuOpenRef.current && !pointerOverBarsRef.current) {
        setShowControls(false);
      }
    }, CONTROLS_HIDE_MS);
  }, []);

  // When any menu opens or closes, ensure controls remain visible without fading
  useEffect(() => {
    if (isAnyMenuOpen) {
      if (hideControlsTimer.current) {
        clearTimeout(hideControlsTimer.current);
        hideControlsTimer.current = null;
      }
      setShowControls(true);
    } else {
      triggerControls();
    }
  }, [isAnyMenuOpen, triggerControls]);

  /** Clamp desired resume timestamp to known duration and seek if video is ready and far from target. */
  const applyPendingInitialSeek = useCallback((video: HTMLVideoElement | null): number | null => {
    const desired = initialTimeRef.current;
    if (!video || desired <= 0 || video.readyState < 1 || video.seeking) return null;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const target = dur > 0 ? Math.min(desired, Math.max(0, dur - 2)) : desired;
    if (Math.abs(video.currentTime - target) <= 3) return target;
    try {
      video.currentTime = target;
      setCurrentTime(target);
      return target;
    } catch (_) {
      return null;
    }
  }, []);

  useEffect(() => {
    if (initialTime > 0 && Math.abs(currentTime - initialTime) > 3) {
      initialTimeRef.current = initialTime;
      targetSeekRetriesRef.current = 0;
      if (videoRef.current && videoRef.current.currentTime < 5) {
        applyPendingInitialSeek(videoRef.current);
      }
    }
  }, [initialTime, applyPendingInitialSeek]);

  /**
   * When the mouse last MOVED over the player.
   *
   * Adjusting volume from the keyboard should surface only the volume preview, not wake the whole
   * control bar over the picture. "Is the pointer inside" is the wrong test for that: the pointer
   * sits parked over the player the entire time someone watches, so it is permanently true and the
   * controls woke on every arrow key. What actually matters is whether the viewer is working the
   * mouse right now — i.e. whether the controls are up because of recent pointer movement — so the
   * timestamp is compared against the same 2800 ms window the auto-hide uses.
   */
  const lastPointerMoveRef = useRef(0);
  const pointerIsActive = () => Date.now() - lastPointerMoveRef.current < CONTROLS_HIDE_MS;

  /**
   * Live playhead, and the source it belongs to.
   *
   * Switching mirror / quality / audio track swaps `activeStreamUrl` while this component stays
   * mounted, and most of those call sites never carried the position across — so the new source
   * loaded and began at whatever `initialTimeRef` happened to hold, i.e. the start. Rather than
   * patch each call site (mirror menu, error-screen retry, quality picker, stall failover), the
   * position is carried here for ANY source change, which is the one place they all pass through.
   */
  const lastPositionRef = useRef(0);
  const lastSourceRef = useRef<string | null>(null);
  const networkRetryCountRef = useRef(0);
  const preferredAppliedRef = useRef<string[] | null>(null);
  // Bounds the MEDIA_ERROR recovery attempts below; see the ERROR handler for why it must be capped.
  const mediaRetryCountRef = useRef(0);

  // Progress watchdog. A stream can stall AFTER it started (corrupt segment, dead CDN host) without
  // raising a fatal error, and the one-shot start guard below treats "not paused + has data" as healthy,
  // so playback sat on the spinner forever. If the position has not advanced for STALL_MS while the video
  // is supposed to be playing, move to the next mirror; with none left, report failure so the page can
  // fail over to another server.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStreamUrl) return;
    const STALL_MS = 20000;
    let lastPos = video.currentTime;
    let since = Date.now();
    // Temporary diagnostic (VidFast 4K flicker): dropped frames are the only signal that tells
    // "decoding fine" apart from "decoding badly" — neither raises an HLS error. Remove once settled.
    let lastDropped = 0;
    const timer = setInterval(() => {
      const v = videoRef.current;
      if (!v) return;
      try {
        const q = (v as any).getVideoPlaybackQuality?.();
        if (q && q.droppedVideoFrames > lastDropped) {
          console.warn(`[Video] dropped ${q.droppedVideoFrames - lastDropped} frames (total ${q.droppedVideoFrames}/${q.totalVideoFrames}) at ${v.videoWidth}x${v.videoHeight}`);
          lastDropped = q.droppedVideoFrames;
        }
      } catch {}
      if (v.paused || v.ended) { lastPos = v.currentTime; since = Date.now(); return; }
      if (Math.abs(v.currentTime - lastPos) > 0.25 && v.readyState >= 2) {
        lastPos = v.currentTime;
        since = Date.now();
        return;
      }
      if (Date.now() - since < STALL_MS) return;
      since = Date.now();
      console.warn(`[CustomVideoPlayer] Playback stalled at ${v.currentTime.toFixed(1)}s on mirror ${currentStreamIndex + 1}`);
      if (effectiveStreamUrls.length > currentStreamIndex + 1) {
        initialTimeRef.current = v.currentTime;      // keep the position across the mirror switch
        setCurrentStreamIndex((prev) => prev + 1);
      } else {
        setIsLoading(false);
        setErrorMessage('Playback stalled on this server.');
        onAllMirrorsFailed?.();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeStreamUrl, currentStreamIndex, effectiveStreamUrls.length, onAllMirrorsFailed]);

  // Initialize playback (HLS or Native MP4)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStreamUrl) return;

    // A source swap while we were already playing (mirror, quality, audio track): resume where the
    // viewer was. A genuinely new source arriving for the first time keeps whatever the caller set.
    if (lastSourceRef.current && lastSourceRef.current !== activeStreamUrl && lastPositionRef.current > 1) {
      initialTimeRef.current = lastPositionRef.current;
    }
    lastSourceRef.current = activeStreamUrl;

    targetSeekRetriesRef.current = 0;
    setIsLoading(true);
    setErrorMessage(null);
    clearMirrorStallTimer();

    // 18s stall guard for dead/hanging mirrors that never emit errors
    mirrorStallTimerRef.current = setTimeout(() => {
      const vid = videoRef.current;
      if (vid) {
        // Health is decoded data, NOT `!paused`: play() is called as soon as the source is set, so
        // a mirror that never delivers a byte is unpaused too. Treating that as healthy cleared
        // this one-shot guard, dropped the loading flag without a stream and without an error, and
        // left the viewer on the buffering spinner for good.
        if (vid.readyState >= 2) {
          clearMirrorStallTimer();
          setIsLoading(false);
          setErrorMessage(null);
          return;
        }
        console.warn(`[CustomVideoPlayer] Mirror ${currentStreamIndex + 1} timed out loading, failing over...`);
        if (effectiveStreamUrls.length > currentStreamIndex + 1) {
          setCurrentStreamIndex((prev) => prev + 1);
        } else {
          setIsLoading(false);
          setErrorMessage('All stream mirrors timed out on this server.');
          onAllMirrorsFailed?.();
        }
      }
    }, 18000);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls =
      isHlsStreamUrl(activeStreamUrl) ||
      Boolean(langEntries?.some((l: any) => l.url === activeStreamUrl && l.type === 'hls'));

    if (isHls && Hls.isSupported()) {
      const startPos = initialTimeRef.current > 0 ? initialTimeRef.current : -1;
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        // Start-up. The defaults assume a very slow link (a 500 kbps first estimate, one fragment
        // at a time), so playback begins on the lowest quality with a thin buffer and then spends
        // the first minute climbing and re-buffering. Assume a normal connection instead, begin
        // loading the first fragment as soon as the playlist is parsed, and hold a deeper buffer.
        abrEwmaDefaultEstimate: 3_000_000,
        startFragPrefetch: true,
        maxBufferLength: 45,
        maxMaxBufferLength: 120,
        maxBufferHole: 0.5,
        fragLoadingMaxRetry: 4,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
        startPosition: startPos,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;

      // Diagnostic: does the URL being played actually belong to the selected language? `match`
      // is the whole question: true = the server mislabels its own audio, false = we pick wrong.
      {
        const wanted = (langEntries || []).find(
          (l) => l && l.language && l.language.toLowerCase() === (currentLanguage || '').toLowerCase(),
        );
        console.warn(                                // warn: main.ts only forwards level >= 2 to the log
          `[CustomVideoPlayer] language="${currentLanguage || '-'}" match=${wanted ? String(wanted.url === activeStreamUrl).toUpperCase() : 'NO-ENTRY'} ` +
          `mirror=${currentStreamIndex}/${effectiveStreamUrls.length} ` +
          `playing=…${String(activeStreamUrl).slice(-46)} ` +
          `wanted=…${wanted ? String(wanted.url).slice(-46) : '-'}`,
        );
      }
      hls.loadSource(activeStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsLoading(false);
        setErrorMessage(null);
        clearMirrorStallTimer();
        networkRetryCountRef.current = 0;
        mediaRetryCountRef.current = 0;   // fresh source: previous decode failures no longer count
        const mappedQualities = data.levels.map((lvl, index) => ({
          height: lvl.height,
          level: index,
        }));
        // Remove duplicates and sort descending
        const uniqueQualities = mappedQualities
          .filter((v, i, a) => a.findIndex((t) => t.height === v.height) === i)
          .sort((a, b) => b.height - a.height);
        setQualities(uniqueQualities);

        // Apply user's quality preference across episode/season/server switches
        if (preferredQuality === 'auto') {
          hls.currentLevel = -1;
        } else if (uniqueQualities.length > 0) {
          let target = uniqueQualities.find((q) => q.height === preferredQuality);
          if (!target) {
            target = uniqueQualities.reduce((prev, curr) => {
              return Math.abs(curr.height - (preferredQuality as number)) < Math.abs(prev.height - (preferredQuality as number))
                ? curr
                : prev;
            });
          }
          if (target) {
            hls.currentLevel = target.level;
            setActiveHlsLevel(target.level);
          }
        }

        if (video) {
          video.playbackRate = spaceHoldActiveRef.current ? 2 : playbackSpeedRef.current;
        }

        if (initialTimeRef.current > 0) {
          applyPendingInitialSeek(video);
        }

        if (autoPlay) {
          const playPromise = video.play();
          if (playPromise !== undefined) {
            playPromise
              .then(() => {
                setIsPlaying(true);
                setIsLoading(false);
              })
              .catch((err) => {
                console.log('[Player] Autoplay unmuted was restricted, waiting for user click:', err.message);
                setIsPlaying(false);
                setIsLoading(false);
              });
          }
        } else {
          video.pause();
          setIsPlaying(false);
          setIsLoading(false);
        }
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        clearMirrorStallTimer();
        setIsLoading(false);
        setErrorMessage(null);
      });

      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        if (data.details && Number.isFinite(data.details.totalduration) && data.details.totalduration > 0) {
          setDuration(data.details.totalduration);
          if (videoRef.current) {
            syncMediaPosition(videoRef.current.currentTime, data.details.totalduration, videoRef.current.playbackRate);
          }
        }
        if (initialTimeRef.current > 0 && videoRef.current) {
          applyPendingInitialSeek(videoRef.current);
        }
        // Sync HLS internal audio tracks if available
        if (hls.audioTracks && hls.audioTracks.length > 0) {
          setHlsAudioTracks(
            hls.audioTracks.map((t, idx) => ({
              id: t.id ?? idx,
              name: audioTrackLabel(t.name, t.lang) || t.lang || `Track ${idx + 1}`,
              lang: t.lang,
            }))
          );
          if (currentLanguage) {
            const trackIdx = findAudioTrack(hls.audioTracks, currentLanguage);
            if (trackIdx !== -1 && hls.audioTrack !== trackIdx) {
              hls.audioTrack = trackIdx;
            }
          }
        }
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        if (data.audioTracks && data.audioTracks.length > 0) {
          setHlsAudioTracks(
            data.audioTracks.map((t, idx) => ({
              id: t.id ?? idx,
              name: audioTrackLabel(t.name, t.lang) || t.lang || `Track ${idx + 1}`,
              lang: t.lang,
            }))
          );
          if (currentLanguage) {
            const trackIdx = findAudioTrack(data.audioTracks, currentLanguage);
            if (trackIdx !== -1 && hls.audioTrack !== trackIdx) {
              hls.audioTrack = trackIdx;
            }
          }
        }
      });

      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
        if (hls.audioTracks && hls.audioTracks[data.id]) {
          const switched = hls.audioTracks[data.id];
          // Only relabel when the track really is a different language. "hin" switching in for the
          // chosen "Hindi" is the same language, and renaming the label there used to swap the UI.
          const label = audioTrackLabel(switched.name, switched.lang);
          setCurrentLanguage((cur) => (label && canonLang(label) !== canonLang(cur) ? label : cur));
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        // warn, not info: main.ts only forwards level >= 2 to the log file, and level churn is
        // invisible there otherwise — it re-renders on every switch without any error.
        console.warn(`[HLS] level -> ${data.level} (${hls.levels?.[data.level]?.height ?? '?'}p)`);
        // Track current ABR level without overwriting user's Auto preference
        setActiveHlsLevel(data.level);
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        console.warn('[HLS Error]', data.details, data.fatal ? '(FATAL)' : '');
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              console.warn('[HLS] Network error encountered, attempting recovery');
              if (networkRetryCountRef.current < 2) {
                networkRetryCountRef.current++;
                hls.startLoad();
              } else {
                networkRetryCountRef.current = 0;
                hls.destroy();
                if (effectiveStreamUrls.length > currentStreamIndex + 1) {
                  console.warn('[HLS] Switching to next stream mirror after network failure');
                  setCurrentStreamIndex((prev) => prev + 1);
                } else {
                  setIsLoading(false);
                  setErrorMessage('Playback error on this stream. Please try selecting another server.');
                  onAllMirrorsFailed?.();
                }
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              // recoverMediaError() re-arms immediately, so calling it unconditionally turns a
              // stream the decoder cannot handle into an endless error -> recover -> error storm:
              // thousands of cycles a second, a pinned core, and a permanently black picture.
              // The stall guard cannot rescue it either, because audio keeps decoding and
              // currentTime keeps advancing, so playback still looks healthy from the outside.
              // Cap the attempts and then treat the mirror as dead, like the network branch above.
              if (mediaRetryCountRef.current < 2) {
                mediaRetryCountRef.current++;
                console.warn(`[HLS] Media error, recovery attempt ${mediaRetryCountRef.current}/2`);
                // Second try: a mismatched audio codec is the usual cause that swapping can fix.
                if (mediaRetryCountRef.current === 2) {
                  try { hls.swapAudioCodec(); } catch {}
                }
                hls.recoverMediaError();
              } else {
                mediaRetryCountRef.current = 0;
                console.warn('[HLS] Media error is unrecoverable — this stream cannot be decoded');
                hls.destroy();
                if (effectiveStreamUrls.length > currentStreamIndex + 1) {
                  console.warn('[HLS] Switching to next stream mirror after decode failure');
                  setCurrentStreamIndex((prev) => prev + 1);
                } else {
                  setIsLoading(false);
                  setErrorMessage('This stream could not be decoded. Trying another server…');
                  onAllMirrorsFailed?.();
                }
              }
              break;
            default:
              console.error('[HLS] Fatal unrecoverable error:', data);
              hls.destroy();
              if (effectiveStreamUrls.length > currentStreamIndex + 1) {
                console.info('[HLS] Automatically switching to next stream server');
                setCurrentStreamIndex((prev) => prev + 1);
              } else {
                setIsLoading(false);
                setErrorMessage('Playback error. Please try selecting another server.');
                onAllMirrorsFailed?.();
              }
              break;
          }
        }
      });
    } else {
      // Native Video Playback (MP4 or direct stream)
      video.src = activeStreamUrl;
      video.load();

      const onCanPlay = () => {
        clearMirrorStallTimer();
        setIsLoading(false);
        setErrorMessage(null);
        if (video) {
          video.playbackRate = spaceHoldActiveRef.current ? 2 : playbackSpeedRef.current;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            setDuration(video.duration);
            syncMediaPosition(video.currentTime, video.duration, video.playbackRate);
          }
        }
        if (initialTimeRef.current > 0) {
          applyPendingInitialSeek(video);
        }
        if (autoPlay) {
          video.play().then(() => setIsPlaying(true)).catch(() => {
            setIsPlaying(false);
            setIsLoading(false);
          });
        } else {
          video.pause();
          setIsPlaying(false);
          setIsLoading(false);
        }
      };

      const onLoadedMetadata = () => {
        if (initialTimeRef.current > 0) {
          applyPendingInitialSeek(video);
        }
      };

      const onError = () => {
        clearMirrorStallTimer();
        console.warn('[Video] Playback error on:', activeStreamUrl);
        if (effectiveStreamUrls.length > currentStreamIndex + 1) {
          console.warn('[Video] Switching to next stream mirror');
          setCurrentStreamIndex((prev) => prev + 1);
        } else {
          setIsLoading(false);
          setErrorMessage('Playback error on this stream. Please try selecting another server.');
          onAllMirrorsFailed?.();
        }
      };

      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('error', onError);

      // Extract quality levels if multiple MP4 resolutions are present
      const mappedQualities: Array<{ height: number; level: number }> = [];
      effectiveStreamUrls.forEach((u, idx) => {
        const m = u.match(/(1080|720|480|360)/);
        const h = m ? parseInt(m[1], 10) : 1080 - idx * 360;
        mappedQualities.push({ height: h, level: idx });
      });
      if (mappedQualities.length > 1) {
        setQualities(mappedQualities);
        // Once per set of streams: applied again after a failed file, it sent the player straight back
        // to that file, over and over.
        if (preferredQuality !== 'auto' && preferredAppliedRef.current !== effectiveStreamUrls) {
          preferredAppliedRef.current = effectiveStreamUrls;
          let target = mappedQualities.find((q) => q.height === preferredQuality);
          if (!target) {
            target = mappedQualities.reduce((prev, curr) => {
              return Math.abs(curr.height - (preferredQuality as number)) < Math.abs(prev.height - (preferredQuality as number))
                ? curr
                : prev;
            });
          }
          if (target && target.level !== currentStreamIndex) {
            setCurrentStreamIndex(target.level);
          }
        }
      } else {
        setQualities([]);
      }

      return () => {
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('canplay', onCanPlay);
        video.removeEventListener('error', onError);
      };
    }

    return () => {
      clearMirrorStallTimer();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeStreamUrl, effectiveStreamUrls, currentStreamIndex]);

  // Video event handlers
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;

    const cur = video.currentTime;

    // Wait until playback reaches the requested resume position; never overwrite saved history
    // with pre-seek positions (0..5s) or abort early before reaching initialTime.
    if (initialTimeRef.current > 0) {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const target = dur > 0 ? Math.min(initialTimeRef.current, Math.max(0, dur - 2)) : initialTimeRef.current;
      if (Math.abs(cur - target) <= 5 || (dur > 0 && target > 5 && cur >= target - 5)) {
        initialTimeRef.current = 0;
        targetSeekRetriesRef.current = 0;
      } else {
        if (targetSeekRetriesRef.current < 8) {
          const sought = applyPendingInitialSeek(video);
          if (sought !== null) targetSeekRetriesRef.current += 1;
        }
        return;
      }
    }

    if (isLoading && cur > 0) {
      setIsLoading(false);
    }
    if (errorMessage && (cur > 0 || (video && !video.paused))) {
      setErrorMessage(null);
    }
    setCurrentTime(cur);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      setDuration(video.duration);
    }

    // Periodically update MediaSession position safely (every 3 seconds)
    const now = Date.now();
    if (now - lastMediaSyncTimeRef.current >= 3000) {
      lastMediaSyncTimeRef.current = now;
      syncMediaPosition(cur, video.duration, video.playbackRate);
    }

    // Sync active caption from parsed cues taking subtitle timing offset into account
    if (cuesRef.current.length > 0) {
      const effectiveTime = cur - subtitleOffsetRef.current;
      const match = cuesRef.current.find((c) => effectiveTime >= c.start && effectiveTime <= c.end);
      setActiveCaption(match ? match.text : null);
    } else {
      setActiveCaption(null);
    }

    if (video.buffered.length > 0) {
      for (let i = video.buffered.length - 1; i >= 0; i--) {
        if (video.buffered.start(i) <= cur) {
          setBuffered(video.buffered.end(i));
          break;
        }
      }
    }

    if (cur > 0) lastPositionRef.current = cur;
    onTimeUpdate?.(cur, video.duration || 0);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
      setIsPlaying(true);
      onPlay?.();
    } else {
      video.pause();
      setIsPlaying(false);
      onPause?.();
    }
    triggerControls();
  };

  const seek = (seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    initialTimeRef.current = 0;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    const nextTime = Math.max(0, Math.min(dur || video.currentTime + seconds, video.currentTime + seconds));
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
    syncMediaPosition(nextTime, dur, video.playbackRate);
    triggerControls();
    onSeek?.(nextTime);
  };

  const setProgressPercent = (percent: number) => {
    const video = videoRef.current;
    if (!video || !video.duration) return;
    initialTimeRef.current = 0;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    if (!dur) return;
    const nextTime = Math.max(0, Math.min(dur, percent * dur));
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
    syncMediaPosition(nextTime, dur, video.playbackRate);
    triggerControls();
    onSeek?.(nextTime);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const next = !isMuted;
    video.muted = next;
    setIsMuted(next);
    triggerVolumeFeedback(video.volume, next);
    triggerControls();
  };

  const changeVolume = (val: number, showFeedback = false, fromKeyboard = false) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(1, val));
    video.volume = clamped;
    setVolume(clamped);
    let muted = isMuted;
    if (clamped === 0) {
      setIsMuted(true);
      video.muted = true;
      muted = true;
    } else if (isMuted) {
      setIsMuted(false);
      video.muted = false;
      muted = false;
    }
    if (showFeedback) {
      triggerVolumeFeedback(clamped, muted);
    }
    // Keyboard volume while the mouse is idle: show the volume preview only (see lastPointerMoveRef).
    if (!fromKeyboard || pointerIsActive()) triggerControls();
  };

  const toggleFullscreen = () => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
      triggerControls();
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    if (!document.fullscreenElement) {
      container.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
    triggerControls();
  };

  // Keyboard Shortcuts
  useEffect(() => {
    const releaseSpaceHold = (fromKeyUp: boolean) => {
      if (spaceHoldTimerRef.current) {
        clearTimeout(spaceHoldTimerRef.current);
        spaceHoldTimerRef.current = null;
      }
      if (!spaceDownRef.current) return;
      spaceDownRef.current = false;

      if (spaceHoldActiveRef.current) {
        spaceHoldActiveRef.current = false;
        setSpaceHoldBoost(false);
        const vid = videoRef.current;
        if (vid) {
          vid.playbackRate = playbackSpeedRef.current;
        }
        return;
      }

      if (fromKeyUp) {
        togglePlay();
        const vid = videoRef.current;
        triggerPlayPauseFeedback(vid && !vid.paused ? 'play' : 'pause');
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Hitting Escape closes any open menu immediately
      if (e.key === 'Escape') {
        if (isAnyMenuOpenRef.current) {
          e.preventDefault();
          e.stopPropagation();
          (e.target as HTMLElement)?.blur();
          setShowSettingsMenu(false);
          setShowSubtitlesMenu(false);
          setShowServerMenu(false);
          setShowLanguageMenu(false);
          setExpandedSetting(null);
          onCloseExternalMenus?.();
          triggerControls();
          return;
        }
      }

      // Don't intercept if user is typing in an input
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      // Ignore modified combos (Alt/Shift + Up/Down).
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (e.repeat || spaceDownRef.current) return;
        spaceDownRef.current = true;
        spaceHoldActiveRef.current = false;
        spaceHoldTimerRef.current = setTimeout(() => {
          spaceHoldTimerRef.current = null;
          if (!spaceDownRef.current) return;
          spaceHoldActiveRef.current = true;
          setSpaceHoldBoost(true);
          const vid = videoRef.current;
          if (vid) {
            vid.playbackRate = 2;
            if (vid.paused) {
              vid.play().then(() => setIsPlaying(true)).catch(() => {});
            }
          }
        }, 250);
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'k':
          e.preventDefault();
          togglePlay();
          // Show central play/pause feedback from keyboard too
          {
            const vid = videoRef.current;
            // After togglePlay, the video state has flipped
            triggerPlayPauseFeedback(vid && !vid.paused ? 'play' : 'pause');
          }
          break;
        case 'arrowleft':
        case 'j':
          e.preventDefault();
          seek(-10);
          triggerSeekFeedback('left');
          break;
        case 'arrowright':
        case 'l':
          e.preventDefault();
          seek(10);
          triggerSeekFeedback('right');
          break;
        case 'arrowup':
          e.preventDefault();
          changeVolume(volume + 0.05, true, true);
          break;
        case 'arrowdown':
          e.preventDefault();
          changeVolume(volume - 0.05, true, true);
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'c':
          e.preventDefault();
          if (subtitles && subtitles.length > 0) {
            setSelectedSubtitle((prev) => (prev >= 0 ? -1 : 0));
          }
          break;
        case '[':
          e.preventDefault();
          setSubtitleSize(Math.max(50, subtitleSize - 10));
          break;
        case ']':
          e.preventDefault();
          setSubtitleSize(Math.min(200, subtitleSize + 10));
          break;
        case 'g':
          e.preventDefault();
          handleSubtitleOffsetChange(subtitleOffsetRef.current - 0.1);
          break;
        case 'h':
          e.preventDefault();
          handleSubtitleOffsetChange(subtitleOffsetRef.current + 0.1);
          break;
        case 'escape':
          if (isAnyMenuOpenRef.current) {
            e.preventDefault();
            e.stopPropagation();
            setShowSettingsMenu(false);
            setShowSubtitlesMenu(false);
            setShowServerMenu(false);
            setShowLanguageMenu(false);
            setExpandedSetting(null);
            onCloseExternalMenus?.();
            triggerControls();
          }
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        if (!['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
          e.preventDefault();
        }
        releaseSpaceHold(true);
      }
    };

    const onWindowBlur = () => {
      releaseSpaceHold(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      releaseSpaceHold(false);
    };
  }, [volume, isMuted, isPlaying, subtitleSize, subtitles, selectedSubtitle, handleSubtitleOffsetChange, onCloseExternalMenus, triggerControls]);

  // Double-click to seek left / right, single click empty space to play/pause
  const handleVideoClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // If click originated from interactive controls (buttons, inputs, dropdown menus, sliders), ignore
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, .player-interactive, .player-dropdown-glass, [role="button"], a')) {
      return;
    }

    // Stop event from bubbling to parent container so it only executes once
    e.stopPropagation();

    // If any menu is open, clicking video dismisses the menu instead of toggling video playback
    if (isAnyMenuOpenRef.current) {
      setShowSettingsMenu(false);
      setShowSubtitlesMenu(false);
      setShowServerMenu(false);
      setShowLanguageMenu(false);
      setExpandedSetting(null);
      onCloseExternalMenus?.();
      triggerControls();
      return;
    }

    if (e.detail === 2) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = e.clientX - rect.left;
      if (x < rect.width * 0.35) {
        seek(-10);
        triggerSeekFeedback('left');
      } else if (x > rect.width * 0.65) {
        seek(10);
        triggerSeekFeedback('right');
      } else {
        toggleFullscreen();
      }
    } else if (e.detail === 1) {
      const video = videoRef.current;
      const isCurrentlyPlaying = video ? !video.paused : isPlaying;
      if (isCurrentlyPlaying) {
        if (video) video.pause();
        setIsPlaying(false);
        onPause?.();
        triggerPlayPauseFeedback('pause');
      } else {
        if (video) video.play().catch(() => {});
        setIsPlaying(true);
        onPlay?.();
        triggerPlayPauseFeedback('play');
      }
      triggerControls();
    }
  };

  // ── Projector UI motion (desktop). All tweens live in playerMotion.ts ──────────────────────
  const overlayRef = useRef<HTMLDivElement>(null);
  const playIconRef = useRef<HTMLSpanElement>(null);
  const pauseIconRef = useRef<HTMLSpanElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const playStateSeenRef = useRef(false);

  // Controls appear as one choreographed moment (top drops, bottom rises, buttons stagger).
  useLayoutEffect(() => {
    if (showControls) revealControls(overlayRef.current);
  }, [showControls]);

  // Play <-> pause glyph swap + a single ring pulse, whatever triggered it (click, Space, remote).
  useEffect(() => {
    if (!playStateSeenRef.current) { playStateSeenRef.current = true; return; }
    swapPlayPause(playIconRef.current, pauseIconRef.current, isPlaying);
    pulseRing(ringRef.current);
  }, [isPlaying]);

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  // ── Skip intro / credits (TheIntroDB markers) ─────────────────────────────
  const segs: Segments = PROJECTOR_UI && skipMode !== 'off' ? (segments || []) : [];
  const segEnd = (g: Segment) => (g.end == null ? duration : Math.min(g.end, duration || g.end));
  // The button shows from 3 s before a segment starts until it ends.
  // With a next episode, the existing Next Episode card already covers credits: no second button.
  const creditsHandledByCard = Boolean(hasNextEpisode && onNextEpisode);
  const activeSeg: Segment | undefined = duration > 0
    ? segs.find(g => !(creditsHandledByCard && (g.kind === 'credits' || g.kind === 'preview'))
        && currentTime >= g.start - 3 && currentTime < segEnd(g) - 0.5)
    : undefined;
  const skipLabel = !activeSeg ? '' :
    activeSeg.kind === 'intro' ? 'Skip intro' :
    activeSeg.kind === 'recap' ? 'Skip recap' :
    'Skip credits';
  const doSkip = useCallback((g: Segment) => {
    const v = videoRef.current;
    if (!v) return;
    const toEnd = g.end == null || (duration > 0 && g.end >= duration - 2);
    if ((g.kind === 'credits' || g.kind === 'preview') && toEnd && hasNextEpisode && onNextEpisode) { onNextEpisode(); return; }
    v.currentTime = toEnd ? Math.max(0, (duration || v.duration) - 0.5) : (g.end as number);
  }, [duration, hasNextEpisode, onNextEpisode]);
  // Auto-skip: once per segment, only when playback actually enters it.
  const autoSkippedRef = useRef<Set<string>>(new Set());
  useEffect(() => { autoSkippedRef.current = new Set(); }, [segments]);
  useEffect(() => {
    if (skipMode !== 'auto' || !activeSeg || currentTime < activeSeg.start) return;
    const k = `${activeSeg.kind}:${activeSeg.start}`;
    if (autoSkippedRef.current.has(k)) return;
    autoSkippedRef.current.add(k);
    doSkip(activeSeg);
  }, [skipMode, activeSeg, currentTime, doSkip]);
  const bufferPercent = duration > 0 ? (buffered / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      className={PROJECTOR_UI ? 'player-ui-projector' : undefined}
      onMouseMove={() => { lastPointerMoveRef.current = Date.now(); triggerControls(); }}
      onMouseLeave={() => { lastPointerMoveRef.current = 0; }}
      onClick={handleVideoClick}
      style={{
        width: '100%',
        height: '100%',
        backgroundColor: '#000',
        position: 'relative',
        overflow: 'hidden',
        cursor: showControls ? 'default' : 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        userSelect: 'none',
      }}
    >
      {/* ── VIDEO TAG ── */}
      <video
        ref={videoRef}
        onTimeUpdate={handleTimeUpdate}
        onDurationChange={() => {
          const vid = videoRef.current;
          if (vid && Number.isFinite(vid.duration) && vid.duration > 0) {
            setDuration(vid.duration);
            syncMediaPosition(vid.currentTime, vid.duration, vid.playbackRate);
          }
        }}
        onLoadedMetadata={() => {
          const vid = videoRef.current;
          if (vid) {
            if (vid.playbackRate !== effectivePlaybackSpeed) {
              vid.playbackRate = effectivePlaybackSpeed;
            }
            if (Number.isFinite(vid.duration) && vid.duration > 0) {
              setDuration(vid.duration);
              syncMediaPosition(vid.currentTime, vid.duration, vid.playbackRate);
            }
            if (initialTimeRef.current > 0) {
              applyPendingInitialSeek(vid);
            }
          }
        }}
        onPlay={() => {
          setErrorMessage(null);
          clearMirrorStallTimer();
          const vid = videoRef.current;
          if (vid && vid.playbackRate !== effectivePlaybackSpeed) {
            vid.playbackRate = effectivePlaybackSpeed;
          }
          setIsPlaying(true);
          if (vid) {
            syncMediaPosition(vid.currentTime, vid.duration, vid.playbackRate);
          }
          onPlay?.();
        }}
        onPause={() => {
          setIsPlaying(false);
          if (videoRef.current) {
            syncMediaPosition(videoRef.current.currentTime, videoRef.current.duration, videoRef.current.playbackRate);
          }
          onPause?.();
        }}
        onEnded={() => {
          setIsPlaying(false);
          onEnded?.();
        }}
        onWaiting={() => {
          // `waiting` fires for every brief hiccup (a segment boundary, a seek settling), and the
          // overlay used to flash up for each one. Only show it once playback has really been held
          // up for a moment; short gaps resolve before then and never show anything.
          if (waitingTimerRef.current) return;
          waitingTimerRef.current = setTimeout(() => {
            waitingTimerRef.current = null;
            setIsLoading(true);
          }, 450);
        }}
        onPlaying={() => {
          clearWaitingTimer();
          setIsLoading(false);
          setErrorMessage(null);
          clearMirrorStallTimer();
          if (videoRef.current) {
            syncMediaPosition(videoRef.current.currentTime, videoRef.current.duration, videoRef.current.playbackRate);
          }
        }}
        onCanPlay={() => {
          clearWaitingTimer();
          setIsLoading(false);
          setErrorMessage(null);
          clearMirrorStallTimer();
          if (videoRef.current && Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0) {
            setDuration(videoRef.current.duration);
            syncMediaPosition(videoRef.current.currentTime, videoRef.current.duration, videoRef.current.playbackRate);
          }
        }}
        onLoadedData={() => setIsLoading(false)}
        playsInline
        crossOrigin="anonymous"
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
        }}
      >
        {trackBlobUrl && (
          <track
            key={trackBlobUrl}
            src={trackBlobUrl}
            kind="subtitles"
            srcLang={subtitles[selectedSubtitle]?.lang || 'en'}
            label={subtitles[selectedSubtitle]?.label || 'Subtitles'}
            default
          />
        )}
      </video>

      {/* ── CUSTOM CAPTION / SUBTITLE OVERLAY ── */}
      <div
        style={{
          position: 'absolute',
          bottom: showControls ? '104px' : '44px',
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          pointerEvents: 'none',
          zIndex: 14,
          transition: 'bottom 0.22s cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      >
        <AnimatePresence>
          {activeCaption && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.12 }}
              style={{
                maxWidth: '85%',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  display: 'inline-block',
                  background: 'rgba(0, 0, 0, 0.82)',
                  color: '#ffffff',
                  fontSize: `${(1.24 * (subtitleSize / 100)).toFixed(2)}rem`,
                  fontWeight: 600,
                  lineHeight: 1.42,
                  padding: `${Math.round(6 * Math.max(0.7, subtitleSize / 100))}px ${Math.round(14 * Math.max(0.7, subtitleSize / 100))}px`,
                  borderRadius: '7px',
                  textShadow: '0 2px 4px rgba(0, 0, 0, 0.95)',
                  whiteSpace: 'pre-line',
                  boxShadow: '0 4px 14px rgba(0, 0, 0, 0.55)',
                }}
                dangerouslySetInnerHTML={{ __html: sanitizeSubtitleHtml(activeCaption) }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── SUBTITLES / CAPTIONS CUE STYLING ── */}
      <style>{`
        video::cue {
          background-color: rgba(0, 0, 0, 0.78) !important;
          color: #ffffff !important;
          font-size: ${(1.18 * (subtitleSize / 100)).toFixed(2)}rem !important;
          font-weight: 600 !important;
          line-height: 1.4 !important;
          text-shadow: 0 2px 4px rgba(0, 0, 0, 0.95) !important;
          border-radius: 6px !important;
          padding: 4px 10px !important;
        }
      `}</style>

      {/* ── LOADING SPINNER ── */}
      <AnimatePresence>
        {isLoading && !errorMessage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              background: PROJECTOR_UI ? 'rgba(7,6,12,0.55)' : 'rgba(0,0,0,0.4)',
              zIndex: 15,
              pointerEvents: 'none',
            }}
          >
            {PROJECTOR_UI ? (
              <BufferingIndicator />
            ) : (
              <>
                <Loader2 className="animate-spin" size={48} color="var(--accent, #8b5cf6)" />
                <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)', fontWeight: 500 }}>
                  Buffering stream…
                </span>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ERROR DISPLAY ── */}
      {errorMessage && (!videoRef.current || videoRef.current.paused || videoRef.current.currentTime === 0) && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            background: 'rgba(10,10,15,0.96)',
            zIndex: 35,
            padding: 24,
            textAlign: 'center',
          }}
        >
          {/* Top Bar inside error overlay so user can ALWAYS go Back or Switch Server */}
          <div
            style={{
              position: 'absolute',
              top: isFullscreen ? 24 : 52,
              left: 28,
              right: 28,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              WebkitAppRegion: 'no-drag',
              zIndex: 40,
            } as any}
          >
            {onBack && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onBack();
                }}
                title="Back"
                aria-label="Back"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(255,255,255,0.12)',
                  border: '1px solid rgba(255,255,255,0.2)',
                  padding: '8px 16px',
                  borderRadius: 20,
                  color: '#fff',
                  cursor: 'pointer',
                  fontSize: 14,
                  fontWeight: 500,
                  backdropFilter: 'blur(8px)',
                }}
              >
                <ArrowLeft size={18} />
                <span>Back</span>
              </button>
            )}
            <div style={{ color: '#fff', fontSize: 16, fontWeight: 600 }}>{title}</div>
            <div>{headerRight}</div>
          </div>

          <AlertTriangle size={48} color="#ef4444" />
          <div style={{ color: '#fff', fontSize: 18, fontWeight: 700 }}>Stream Unreachable</div>
          <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14, maxWidth: 440, lineHeight: 1.5 }}>
            {errorMessage}
          </div>
          <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
            <button
              onClick={() => {
                setErrorMessage(null);
                setCurrentStreamIndex((prev) => (prev + 1) % Math.max(1, effectiveStreamUrls.length));
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'var(--accent, #8b5cf6)',
                color: '#fff',
                border: 'none',
                borderRadius: 20,
                padding: '10px 20px',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={15} /> Switch Mirror / Retry
            </button>
          </div>
        </div>
      )}

      {/* ── DOUBLE TAP / KEYBOARD SEEK FEEDBACK INDICATOR ── */}
      <AnimatePresence>
        {seekFeedback && (PROJECTOR_UI ? (
          <motion.div
            key={seekFeedback.id}
            className="pj-seek"
            data-side={seekFeedback.side}
            ref={(el: HTMLDivElement | null) => {
              if (el && el.dataset.popped !== '1') { el.dataset.popped = '1'; seekPop(el, seekFeedback.side); }
            }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            style={{ [seekFeedback.side === 'left' ? 'left' : 'right']: '16%' }}
          >
            {seekFeedback.side === 'left' && (
              <span className="pj-seek-arrows" aria-hidden="true">
                <ChevronLeft className="pj-seek-arrow" size={20} strokeWidth={2.4} />
                <ChevronLeft className="pj-seek-arrow" size={20} strokeWidth={2.4} />
                <ChevronLeft className="pj-seek-arrow" size={20} strokeWidth={2.4} />
              </span>
            )}
            <span className="pj-seek-num" key={seekFeedback.total}>{seekFeedback.side === 'left' ? '\u2212' : '+'}{seekFeedback.total}<small>s</small></span>
            {seekFeedback.side === 'right' && (
              <span className="pj-seek-arrows" aria-hidden="true">
                <ChevronRight className="pj-seek-arrow" size={20} strokeWidth={2.4} />
                <ChevronRight className="pj-seek-arrow" size={20} strokeWidth={2.4} />
                <ChevronRight className="pj-seek-arrow" size={20} strokeWidth={2.4} />
              </span>
            )}
          </motion.div>
        ) : (
          <motion.div
            key={seekFeedback.id}
            ref={(el: HTMLDivElement | null) => {
              // Pop once, when this badge mounts (React re-runs ref callbacks on re-render).
              if (el && el.dataset.popped !== '1') { el.dataset.popped = '1'; seekPop(el, seekFeedback.side); }
            }}
            initial={PROJECTOR_UI ? false : { opacity: 0, scale: 0.65 }}
            animate={PROJECTOR_UI ? undefined : { opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.2 }}
            style={{
              position: 'absolute',
              top: '42%',
              left: seekFeedback.side === 'left' ? '18%' : undefined,
              right: seekFeedback.side === 'right' ? '18%' : undefined,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              width: 76,
              height: 76,
              borderRadius: '50%',
              background: 'rgba(0, 0, 0, 0.72)',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              backdropFilter: PROJECTOR_UI ? 'none' : 'blur(8px)',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.6)',
              color: '#fff',
              zIndex: 20,
              pointerEvents: 'none',
            }}
          >
            {seekFeedback.side === 'left' ? <RotateCcw size={28} /> : <RotateCw size={28} />}
            <span style={{ fontSize: 12, fontWeight: 700 }}>
              {seekFeedback.side === 'left' ? '-10s' : '+10s'}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>

      {/* Central Play/Pause Visual Feedback */}
      <AnimatePresence>
        {playPauseFeedback && PROJECTOR_UI && (
          <motion.div
            key={playPauseFeedback.id}
            className="pj-hud"
            ref={(el: HTMLDivElement | null) => {
              if (el && el.dataset.popped !== '1') { el.dataset.popped = '1'; hudPop(el); }
            }}
            exit={{ opacity: 0, scale: 1.1 }}
            transition={{ duration: 0.18 }}
          >
            <span className="pj-hud-ring" aria-hidden="true" />
            <span className="pj-hud-glyph">
              {playPauseFeedback.type === 'play'
                ? <Play size={26} fill="currentColor" style={{ marginLeft: 3 }} />
                : <Pause size={26} fill="currentColor" />}
            </span>
          </motion.div>
        )}
        {playPauseFeedback && !PROJECTOR_UI && (
          <motion.div
            key={playPauseFeedback.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 30,
              pointerEvents: 'none',
            }}
          >
            <motion.div
              initial={{ scale: 0.65 }}
              animate={{ scale: 1 }}
              exit={{ scale: 1.25, opacity: 0 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 76,
                height: 76,
                borderRadius: '50%',
                background: 'rgba(15, 15, 22, 0.65)',
                backdropFilter: 'blur(20px)',
                WebkitBackdropFilter: 'blur(20px)',
                border: '1px solid rgba(255, 255, 255, 0.22)',
                boxShadow: '0 8px 32px rgba(0, 0, 0, 0.65), 0 0 24px rgba(139, 92, 246, 0.3)',
                color: '#fff',
              }}
            >
              {playPauseFeedback.type === 'play' ? (
                <Play size={34} fill="#fff" style={{ marginLeft: 3 }} />
              ) : (
                <Pause size={34} fill="#fff" />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hold Spacebar 2x Speed Pill */}
      <AnimatePresence>
        {spaceHoldBoost && (
          <div
            style={{
              position: 'absolute',
              top: isFullscreen ? 18 : 32,
              left: 0,
              right: 0,
              display: 'flex',
              justifyContent: 'center',
              zIndex: 31,
              pointerEvents: 'none',
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.94 }}
              transition={{ duration: 0.14 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 999,
                background: 'rgba(15, 15, 22, 0.78)',
                backdropFilter: 'blur(14px)',
                WebkitBackdropFilter: 'blur(14px)',
                border: '1px solid rgba(167, 139, 250, 0.4)',
                boxShadow: '0 6px 20px rgba(0, 0, 0, 0.5)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              <span>2× Speed</span>
              <FastForward size={14} color="#c4b5fd" />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Central Volume Feedback Overlay — stays mounted, transitions values in-place */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 30,
          pointerEvents: 'none',
          // Fade the whole overlay in/out
          opacity: volumeVisible ? 1 : 0,
          transition: 'opacity 0.22s ease',
        }}
      >
        {PROJECTOR_UI ? (
          <div className="pj-vhud" data-on={volumeVisible ? 'true' : 'false'}>
            <span className="pj-vhud-val">
              {volumeFeedback ? (volumeFeedback.muted ? '0' : `${Math.round(volumeFeedback.level * 100)}`) : ''}
            </span>
            <div className="pj-vhud-bar" aria-hidden="true">
              <i style={{ height: `${Math.round((volumeFeedback ? (volumeFeedback.muted ? 0 : volumeFeedback.level) : 0) * 100)}%` }} />
            </div>
            <span className="pj-vhud-icon">
              {!volumeFeedback || volumeFeedback.muted || volumeFeedback.level === 0 ? <VolumeX size={18} />
                : volumeFeedback.level < 0.5 ? <Volume1 size={18} /> : <Volume2 size={18} />}
            </span>
          </div>
        ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            width: 96,
            height: 96,
            borderRadius: 20,
            background: 'rgba(15, 15, 22, 0.65)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            border: '1px solid rgba(255, 255, 255, 0.22)',
            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.65), 0 0 24px rgba(139, 92, 246, 0.3)',
            color: '#fff',
            transform: volumeVisible ? 'scale(1)' : 'scale(0.92)',
            transition: 'transform 0.22s cubic-bezier(0.16,1,0.3,1)',
          }}
        >
          {volumeFeedback && (
            volumeFeedback.muted || volumeFeedback.level === 0 ? (
              <VolumeX size={30} />
            ) : volumeFeedback.level < 0.5 ? (
              <Volume1 size={30} />
            ) : (
              <Volume2 size={30} />
            )
          )}
          <div style={{ width: 56, height: 4, borderRadius: 2, background: 'rgba(243, 241, 250, 0.18)', overflow: 'hidden' }}>
            <div style={{
              width: volumeFeedback ? `${Math.round((volumeFeedback.muted ? 0 : volumeFeedback.level) * 100)}%` : '0%',
              height: '100%',
              borderRadius: 2,
              background: 'linear-gradient(90deg, #a78bfa, #8b5cf6)',
              transition: 'width 0.12s ease',
            }} />
          </div>
          <span style={{ fontSize: 13, fontWeight: 600, opacity: 0.9, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
            {volumeFeedback ? (volumeFeedback.muted ? 'Muted' : `${Math.round(volumeFeedback.level * 100)}%`) : ''}
          </span>
        </div>
        )}
      </div>

      {/* Skip intro / recap / credits */}
      {activeSeg && (
        <button
          key={`${activeSeg.kind}-${activeSeg.start}`}
          ref={skipBtnRef}
          onClick={(e) => { e.stopPropagation(); doSkip(activeSeg); }}
          className="skip-seg-btn"
          style={{ position: 'absolute', right: 28, bottom: 112, zIndex: 28 }}
        >
          <SkipForward size={16} />
          <span>{skipLabel}</span>
        </button>
      )}

      {/* ── OVERLAY CONTROLS ── */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            ref={overlayRef}
            className="player-controls"
            onClick={handleVideoClick}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              background:
                'linear-gradient(to bottom, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0) 25%, rgba(0,0,0,0) 65%, rgba(0,0,0,0.85) 100%)',
              padding: isFullscreen ? '14px 28px 24px 28px' : '26px 28px 24px 28px',   // top kept just clear of the macOS window buttons
              zIndex: 10,
              pointerEvents: 'auto',
            }}
          >
            {/* Top Bar (Back Button, Title, Server Mirrors & Header Right Controls) */}
            <div
              className="player-interactive"
              data-pm="top"
              onMouseEnter={() => { pointerOverBarsRef.current = true; }}
              onMouseLeave={() => { pointerOverBarsRef.current = false; triggerControls(); }}
              onClick={(e) => e.stopPropagation()}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                paddingTop: isFullscreen ? 2 : 4,
                WebkitAppRegion: 'no-drag',
              } as any}
            >
              {/* Left: Back button + Title */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                {onBack && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onBack();
                    }}
                    title="Back"
                    aria-label="Back"
                    className="player-glass-btn"
                  >
                    <ArrowLeft size={16} />
                  </button>
                )}
                <div className="player-title" style={{ color: '#fff', fontSize: 16, fontWeight: 600, textShadow: '0 2px 4px rgba(0,0,0,0.7)' }}>
                  {title}
                </div>
              </div>

              {/* Right: Mirror selector + Language selector + Header Right controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {(effectiveStreamUrls.length > 1 || (langEntries && langEntries.length > 0)) && (
                  <div style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setShowServerMenu((v) => !v);
                        setShowLanguageMenu(false);
                        setShowSettingsMenu(false);
                        setShowSubtitlesMenu(false);
                      }}
                      className="player-glass-btn"
                      style={{
                        background: showServerMenu ? 'rgba(139,92,246,0.25)' : undefined,
                        borderColor: showServerMenu ? 'rgba(139,92,246,0.45)' : undefined,
                      }}
                      title={`Mirror ${currentStreamIndex + 1}`}
                      aria-label={`Mirror ${currentStreamIndex + 1}`}
                    >
                      <Layers size={14} />
                    </button>

                    <AnimatePresence>
                      {showServerMenu && (
                        <motion.div
                          ref={menuRefTopRight}
                          initial={PROJECTOR_UI ? false : { opacity: 0, y: -6, scale: 0.96 }}
                          animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -6, scale: 0.96 }}
                          transition={{ duration: 0.15 }}
                          className="player-dropdown-glass"
                          style={{
                            top: 44,
                            right: 0,
                            minWidth: 140,
                          }}
                        >
                          {effectiveStreamUrls.map((_, idx) => (
                            <button
                              key={idx}
                              onClick={() => {
                                setCurrentStreamIndex(idx);
                                setShowServerMenu(false);
                                onMirrorChange?.(idx);
                              }}
                              className="player-dropdown-item"
                              style={{
                                background: currentStreamIndex === idx ? SEL_BG : 'transparent',
                                color: currentStreamIndex === idx ? SEL_FG : UNSEL_FG,
                                fontWeight: currentStreamIndex === idx ? 600 : 400,
                              }}
                            >
                              <span>Mirror {idx + 1}</span>
                              {currentStreamIndex === idx && <Check size={14} color={TICK} />}
                            </button>
                          ))}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}

                {/* Language button - placed right beside mirror option */}
                {(isMultiLangProvider || availableLanguages.length > 0) && (
                  <div style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setShowLanguageMenu((v) => !v);
                        setShowServerMenu(false);
                        setShowSettingsMenu(false);
                        setShowSubtitlesMenu(false);
                      }}
                      className="player-glass-btn"
                      style={{
                        background: showLanguageMenu ? 'rgba(139,92,246,0.25)' : undefined,
                        borderColor: showLanguageMenu ? 'rgba(139,92,246,0.45)' : undefined,
                      }}
                      title={`Language: ${currentLanguage || (availableLanguages[0] ?? 'English')}`}
                      aria-label={`Language: ${currentLanguage || (availableLanguages[0] ?? 'English')}`}
                    >
                      <Languages size={14} />
                    </button>

                    <AnimatePresence>
                      {showLanguageMenu && (
                        <motion.div
                          ref={menuRefTopRight}
                          initial={PROJECTOR_UI ? false : { opacity: 0, y: -6, scale: 0.96 }}
                          animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -6, scale: 0.96 }}
                          transition={{ duration: 0.15 }}
                          className="player-dropdown-glass"
                          style={{
                            top: 44,
                            right: 0,
                            minWidth: 170,
                            maxHeight: 280,
                            overflowY: 'auto',
                          }}
                        >
                          <div
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              color: 'rgba(255,255,255,0.4)',
                              letterSpacing: '0.06em',
                              padding: '6px 12px 4px',
                            }}
                          >
                            {PROJECTOR_UI ? 'Audio' : 'SELECT LANGUAGE'}
                          </div>
                          {availableLanguages.length > 0 ? (
                            availableLanguages.map((lang) => (
                              <button
                                key={lang}
                                onClick={() => {
                                  handleSelectLanguage(lang);
                                  setShowLanguageMenu(false);
                                }}
                                className="player-dropdown-item"
                                style={{
                                  background: currentLanguage.toLowerCase() === lang.toLowerCase() ? SEL_BG : 'transparent',
                                  color: currentLanguage.toLowerCase() === lang.toLowerCase() ? SEL_FG : UNSEL_FG,
                                  fontWeight: currentLanguage.toLowerCase() === lang.toLowerCase() ? 600 : 400,
                                }}
                              >
                                <span>{lang}</span>
                                {currentLanguage.toLowerCase() === lang.toLowerCase() && <Check size={14} color={TICK} />}
                              </button>
                            ))
                          ) : (
                            <div
                              style={{
                                padding: '8px 12px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                color: '#fff',
                                fontSize: 13,
                              }}
                            >
                              <span>{currentLanguage || 'English (Default)'}</span>
                              <Check size={14} color="var(--accent, #8b5cf6)" />
                            </div>
                          )}

                          {/* Some sources pair their audio with the wrong label — and the stream's own
                              language tag repeats the mistake, so nothing can detect it automatically.
                              One tap corrects it, remembered for this server. */}
                          {langEntries && langEntries.length === 2 && providerId && (
                            <>
                              <div style={{ height: 1, background: 'rgba(255,255,255,0.12)', margin: '6px 4px' }} />
                              <button
                                onClick={() => {
                                  if (videoRef.current) initialTimeRef.current = videoRef.current.currentTime;
                                  toggleSwappedAudio(providerId);
                                  setShowLanguageMenu(false);
                                }}
                                className="player-dropdown-item"
                                style={{
                                  gap: 8,
                                  background: 'transparent',
                                  whiteSpace: 'nowrap',
                                  color: audioSwapped ? '#F3F1FA' : 'rgba(255,255,255,0.72)',
                                  fontSize: 12.5,
                                  fontWeight: audioSwapped ? 600 : 400,
                                }}
                                title="Use when the audio you hear is not the language you picked"
                              >
                                <span>Wrong audio? Swap</span>
                                {audioSwapped && <Check size={14} color={TICK} />}
                              </button>
                            </>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}

                {headerRight}
              </div>
            </div>

            {/* Bottom Bar: Timeline + Controls */}
            <div
              className="player-interactive"
              data-pm="bottom"
              onMouseEnter={() => { pointerOverBarsRef.current = true; }}
              onMouseLeave={() => { pointerOverBarsRef.current = false; triggerControls(); }}
              onClick={(e) => e.stopPropagation()}
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              {/* Timeline Scrubber */}
              <div
                ref={progressHoverRef}
                className="player-timeline"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const clickPercent = (e.clientX - rect.left) / rect.width;
                  setProgressPercent(clickPercent);
                }}
                style={{
                  width: '100%',
                  height: 6,
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  borderRadius: 4,
                  cursor: 'pointer',
                  position: 'relative',
                  transition: 'height 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.height = '10px';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.height = '6px';
                }}
              >
                {/* Intro / recap / credits marks */}
                {duration > 0 && segs.map((g) => (
                  <div
                    key={`${g.kind}-${g.start}`}
                    title={g.kind}
                    style={{
                      position: 'absolute', top: 0, bottom: 0,
                      left: `${(g.start / duration) * 100}%`,
                      width: `${Math.max(0.3, ((segEnd(g) - g.start) / duration) * 100)}%`,
                      background: 'rgba(243,241,250,0.34)', borderRadius: 2, pointerEvents: 'none',
                    }}
                  />
                ))}

                {/* Buffered Bar */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: `${bufferPercent}%`,
                    backgroundColor: 'rgba(255,255,255,0.35)',
                    borderRadius: 4,
                  }}
                />
                {/* Current Playback Progress */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: `${progressPercent}%`,
                    backgroundColor: 'var(--accent, #8b5cf6)',
                    borderRadius: 4,
                  }}
                />
                {/* Scrubber Knob */}
                <div
                  className="player-knob"
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: `${progressPercent}%`,
                    transform: 'translate(-50%, -50%)',
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    backgroundColor: '#fff',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.6)',
                  }}
                />
                {PROJECTOR_UI && <ScrubPreview src={activeStreamUrl} duration={duration} />}
              </div>

              {/* Control Buttons Row */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                {/* Left controls: Play, Skip, Volume, Time */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button
                    onClick={togglePlay}
                    className="player-play-btn"
                    data-playing={isPlaying ? 'true' : 'false'}
                    title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  >
                    {PROJECTOR_UI ? (
                      <>
                        <span ref={ringRef} className="player-play-ring" aria-hidden="true" />
                        <span ref={playIconRef} className="player-play-icon player-play-icon--play" aria-hidden="true">
                          <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />
                        </span>
                        <span ref={pauseIconRef} className="player-play-icon player-play-icon--pause" aria-hidden="true">
                          <Pause size={22} fill="currentColor" />
                        </span>
                      </>
                    ) : isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
                  </button>

                  <button
                    onClick={() => seek(-10)}
                    title="Rewind 10s (J)"
                    className="player-icon-btn"
                  >
                    <RotateCcw size={18} />
                  </button>

                  <button
                    onClick={() => seek(10)}
                    title="Forward 10s (L)"
                    className="player-icon-btn"
                  >
                    <RotateCw size={18} />
                  </button>

                  {/* Volume group */}
                  <div
                    className="pj-vgroup"
                    data-drag={volDragging ? 'true' : 'false'}
                    style={{ display: 'flex', alignItems: 'center', gap: PROJECTOR_UI ? 0 : 6 }}
                  >
                    <button
                      onClick={toggleMute}
                      title={isMuted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'}
                      className="player-icon-btn"
                    >
                      {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                    {PROJECTOR_UI ? (
                      <div
                        className="pj-vslider"
                        role="slider"
                        aria-label="Volume"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round((isMuted ? 0 : volume) * 100)}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          const el = e.currentTarget;
                          el.setPointerCapture(e.pointerId);
                          setVolDragging(true);
                          const apply = (x: number) => {
                            const r = el.getBoundingClientRect();
                            changeVolume((x - r.left) / r.width);
                          };
                          apply(e.clientX);
                          const move = (ev: PointerEvent) => apply(ev.clientX);
                          const up = () => {
                            setVolDragging(false);
                            el.removeEventListener('pointermove', move);
                            el.removeEventListener('pointerup', up);
                            el.removeEventListener('pointercancel', up);
                          };
                          el.addEventListener('pointermove', move);
                          el.addEventListener('pointerup', up);
                          el.addEventListener('pointercancel', up);
                        }}
                      >
                        <div className="pj-vslider-track">
                          <div className="pj-vslider-fill" style={{ width: `${(isMuted ? 0 : volume) * 100}%` }} />
                        </div>
                        <div className="pj-vslider-thumb" style={{ left: `${(isMuted ? 0 : volume) * 100}%` }} />
                      </div>
                    ) : (
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={isMuted ? 0 : volume}
                        onChange={(e) => changeVolume(parseFloat(e.target.value))}
                        style={{ width: 72, cursor: 'pointer', accentColor: 'var(--accent, #8b5cf6)' }}
                      />
                    )}
                  </div>

                  {/* Time display */}
                  <div className="player-time" style={{ color: '#fff', fontSize: 13, fontWeight: 500, paddingLeft: 4 }}>
                    <span>{formatTime(currentTime)}</span>
                    <span style={{ margin: '0 4px', opacity: 0.5 }}>/</span>
                    <span style={{ opacity: 0.8 }}>{formatTime(duration)}</span>
                  </div>
                </div>

                {/* Right controls: Next Episode, Quality/Speed settings, Fullscreen */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {hasNextEpisode && onNextEpisode && (
                    <button
                      onClick={onNextEpisode}
                      className="player-next-btn"
                      title="Next Episode"
                    >
                      <span>Next Ep</span>
                      <span style={{ fontSize: 13 }}>➔</span>
                    </button>
                  )}

                  {/* Subtitles (CC) Button & Track Selection Menu (No size changing here) */}
                  {(
                    <div style={{ position: 'relative' }}>
                      <button
                        onClick={() => {
                          setShowSubtitlesMenu((v) => !v);
                          setShowSettingsMenu(false);
                          setShowServerMenu(false);
                          setShowLanguageMenu(false);
                        }}
                        title="Subtitles / Closed Captions (C)"
                        className="player-icon-btn"
                        style={{
                          background: selectedSubtitle >= 0 ? 'rgba(139,92,246,0.3)' : undefined,
                          borderColor: selectedSubtitle >= 0 ? 'rgba(139,92,246,0.5)' : undefined,
                          color: selectedSubtitle >= 0 ? 'var(--accent, #8b5cf6)' : undefined,
                        }}
                      >
                        <Subtitles size={18} />
                      </button>

                      <AnimatePresence>
                        {showSubtitlesMenu && (
                          <motion.div
                            ref={menuRefBottomRight}
                            initial={PROJECTOR_UI ? false : { opacity: 0, y: 8, scale: 0.96 }}
                            animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 8, scale: 0.96 }}
                            transition={{ duration: 0.15 }}
                            className="player-dropdown-glass"
                            style={{
                              bottom: 46,
                              right: 0,
                              padding: 12,
                              minWidth: 270,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '2px 4px 10px' }}>
                              <span style={{ fontSize: 15, fontWeight: 600, fontFamily: PROJECTOR_UI ? "'Outfit', sans-serif" : undefined }}>Subtitles</span>
                              <span style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.55)', fontVariantNumeric: 'tabular-nums' }}>{subtitles?.length ?? 0}</span>
                            </div>

                            {(!subtitles || subtitles.length === 0) && (
                              <div style={{ padding: '6px 4px 8px', fontSize: 13.5, color: 'rgba(255,255,255,0.65)' }}>
                                No subtitles available for this title yet.
                              </div>
                            )}

                            {/* Quick Search for 6+ languages */}
                            {(subtitles?.length ?? 0) > 6 && (
                              <div style={{ position: 'relative', marginBottom: 8 }}>
                                <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', opacity: 0.55, pointerEvents: 'none' }} />
                                <input
                                  type="text"
                                  placeholder="Search language"
                                  value={subtitleSearch}
                                  onChange={(e) => setSubtitleSearch(e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    width: '100%', boxSizing: 'border-box', padding: '9px 12px 9px 34px', fontSize: 13.5, borderRadius: 10,
                                    border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(255,255,255,0.07)',
                                    color: '#fff', outline: 'none',
                                  }}
                                />
                              </div>
                            )}

                            <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
                              {/* Off option */}
                              <button
                                onClick={() => {
                                  userChoseSubtitleRef.current = true;
                                  setSelectedSubtitle(-1);
                                  setShowSubtitlesMenu(false);
                                }}
                                style={{
                                  padding: '9px 12px',
                                  fontSize: 13.5,
                                  textAlign: 'left',
                                  borderRadius: 8,
                                  border: 'none',
                                  background: selectedSubtitle === -1 ? SEL_BG : 'transparent',
                                  color: selectedSubtitle === -1 ? SEL_FG : UNSEL_FG,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <span>Off</span>
                                {selectedSubtitle === -1 && <Check size={14} color={TICK} />}
                              </button>

                              {/* Track options */}
                              {(subtitles || [])
                                .map((sub, idx) => ({ sub, idx }))
                                .filter(
                                  ({ sub }) =>
                                    !subtitleSearch ||
                                    (sub.label || '').toLowerCase().includes(subtitleSearch.toLowerCase())
                                )
                                .map(({ sub, idx }) => (
                                  <button
                                    key={sub.url || idx}
                                    onClick={() => {
                                      userChoseSubtitleRef.current = true;
                                      setSelectedSubtitle(idx);
                                      setShowSubtitlesMenu(false);
                                    }}
                                    style={{
                                      padding: '9px 12px',
                                      fontSize: 13.5,
                                      textAlign: 'left',
                                      borderRadius: 8,
                                      border: 'none',
                                      background: selectedSubtitle === idx ? SEL_BG : 'transparent',
                                      color: selectedSubtitle === idx ? SEL_FG : UNSEL_FG,
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                    }}
                                  >
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                                      {sub.label || `Track ${idx + 1}`}
                                    </span>
                                    {selectedSubtitle === idx && <Check size={14} color={TICK} />}
                                  </button>
                                ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Settings dropdown (Quality, Subtitles, Speed) */}
                  <div style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setShowServerMenu(false);
                        setShowSubtitlesMenu(false);
                        setShowLanguageMenu(false);
                        setShowSettingsMenu((v) => {
                          if (v) {
                            setExpandedSetting(null);
                            return false;
                          }
                          return true;
                        });
                      }}
                      title="Settings"
                      className="player-icon-btn"
                      style={{
                        background: showSettingsMenu ? 'rgba(139,92,246,0.3)' : undefined,
                        borderColor: showSettingsMenu ? 'rgba(139,92,246,0.5)' : undefined,
                        color: showSettingsMenu ? 'var(--accent, #8b5cf6)' : undefined,
                      }}
                    >
                      <Settings size={18} />
                    </button>

                    <AnimatePresence>
                      {showSettingsMenu && (
                        <motion.div
                          ref={menuRefBottomRight}
                          initial={PROJECTOR_UI ? false : { opacity: 0, y: 8, scale: 0.96 }}
                          animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.96 }}
                          transition={{ duration: 0.15 }}
                          className="player-dropdown-glass"
                          style={{
                            bottom: 46,
                            right: 0,
                            padding: '10px 10px',
                            minWidth: 280,
                            maxWidth: 320,
                            maxHeight: 460,
                            overflowY: 'auto',
                          }}
                        >
                          <div
                            style={{
                              display: expandedSetting ? 'none' : undefined,
                              fontSize: PROJECTOR_UI ? 13 : 11,
                              fontWeight: 700,
                              color: 'rgba(255,255,255,0.4)',
                              letterSpacing: '0.06em',
                              marginBottom: 8,
                              padding: '0 4px',
                            }}
                          >
                            {PROJECTOR_UI ? 'Settings' : 'SETTINGS'}
                          </div>

                          <div ref={settingsListRef} className="st-list" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {/* 1. Quality Setting */}
                            <div
                              className="st-block" style={{ display: expandedSetting && expandedSetting !== 'quality' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (fixedQualityLabel) return;     // a single fixed quality: nothing to pick
                                  setExpandedSetting((curr) => (curr === 'quality' ? null : 'quality'));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '9px 10px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {expandedSetting === 'quality' && <ChevronLeft size={16} color="#F3F1FA" />}
<MonitorPlay
                                    size={16}
                                    color={expandedSetting === 'quality' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'}
                                  />
                                  <span style={{ fontSize: 13, fontWeight: 600 }}>Quality</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontWeight: 500 }}>
                                    {qualityDisplayLabel}
                                  </span>
                                  {expandedSetting === 'quality' || fixedQualityLabel ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                </div>
                              </button>

                              <AnimatePresence initial={false}>
                                {expandedSetting === 'quality' && (
                                  <motion.div
                                    initial={PROJECTOR_UI ? false : { height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={PROJECTOR_UI ? undefined : { height: 0, opacity: 0 }}
                                    transition={{ duration: 0.2 }}
                                    style={{ overflow: 'hidden' }}
                                  >
                                    <div
                                      style={{
                                        padding: '4px 8px 8px 8px',
                                        borderTop: '1px solid rgba(255,255,255,0.06)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 2,
                                      }}
                                    >
                                      <button
                                        onClick={() => {
                                          if (hlsRef.current) hlsRef.current.currentLevel = -1;
                                          setPreferredQuality('auto');
                                        }}
                                        style={{
                                          padding: '7px 10px',
                                          fontSize: 12,
                                          textAlign: 'left',
                                          borderRadius: 6,
                                          border: 'none',
                                          background:
                                            preferredQuality === 'auto' ? SEL_BG : 'transparent',
                                          color: preferredQuality === 'auto' ? SEL_FG : UNSEL_FG,
                                          cursor: 'pointer',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                        }}
                                      >
                                        <span>Auto</span>
                                        {preferredQuality === 'auto' && <Check size={14} color={TICK} />}
                                      </button>
                                      {qualities.map((q) => {
                                        const isSelected =
                                          preferredQuality !== 'auto' &&
                                          (currentQualityHeight === q.height ||
                                            (hlsRef.current && hlsRef.current.currentLevel === q.level));
                                        return (
                                          <button
                                            key={`${q.height}-${q.level}`}
                                            onClick={() => {
                                              if (hlsRef.current) {
                                                hlsRef.current.currentLevel = q.level;
                                              } else if (effectiveStreamUrls[q.level]) {
                                                if (videoRef.current) {
                                                  initialTimeRef.current = videoRef.current.currentTime;
                                                }
                                                setCurrentStreamIndex(q.level);
                                              }
                                              setPreferredQuality(q.height);
                                            }}
                                            style={{
                                              padding: '7px 10px',
                                              fontSize: 12,
                                              textAlign: 'left',
                                              borderRadius: 6,
                                              border: 'none',
                                              background: isSelected ? SEL_BG : 'transparent',
                                              color: isSelected ? SEL_FG : UNSEL_FG,
                                              cursor: 'pointer',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                            }}
                                          >
                                            <span>{q.height ? `${q.height}p` : `Level ${q.level + 1}`}</span>
                                            {isSelected && <Check size={14} color={TICK} />}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            {/* Audio / Language Setting (when multi-language streams available) */}
                            {(isMultiLangProvider || availableLanguages.length > 0) && (
                              <div
                                className="st-block" style={{ display: expandedSetting && expandedSetting !== 'language' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                              >
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedSetting((curr) => (curr === 'language' ? null : 'language'));
                                  }}
                                  style={{
                                    width: '100%',
                                    padding: '9px 10px',
                                    background: 'transparent',
                                    border: 'none',
                                    color: '#fff',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    {expandedSetting === 'language' && <ChevronLeft size={16} color="#F3F1FA" />}
<Languages
                                      size={16}
                                      color={expandedSetting === 'language' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'}
                                    />
                                    <span style={{ fontSize: 13, fontWeight: 600 }}>Audio / Language</span>
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontWeight: 500 }}>
                                      {currentLanguage || (availableLanguages[0] ?? 'English')}
                                    </span>
                                    {expandedSetting === 'language' ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                  </div>
                                </button>

                                <AnimatePresence initial={false}>
                                  {expandedSetting === 'language' && (
                                    <motion.div
                                      initial={PROJECTOR_UI ? false : { height: 0, opacity: 0 }}
                                      animate={{ height: 'auto', opacity: 1 }}
                                      exit={PROJECTOR_UI ? undefined : { height: 0, opacity: 0 }}
                                      transition={{ duration: 0.2 }}
                                      style={{ overflow: 'hidden' }}
                                    >
                                      <div
                                        style={{
                                          padding: '4px 8px 8px 8px',
                                          borderTop: '1px solid rgba(255,255,255,0.06)',
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: 2,
                                        }}
                                      >
                                        {availableLanguages.length > 0 ? (
                                          availableLanguages.map((lang) => (
                                            <button
                                              key={lang}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleSelectLanguage(lang);
                                                setExpandedSetting(null);
                                              }}
                                              style={{
                                                padding: '7px 8px',
                                                borderRadius: 6,
                                                border: 'none',
                                                background: currentLanguage.toLowerCase() === lang.toLowerCase() ? SEL_BG : 'transparent',
                                                color: currentLanguage.toLowerCase() === lang.toLowerCase() ? SEL_FG : UNSEL_FG,
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                fontSize: 12,
                                                fontWeight: currentLanguage.toLowerCase() === lang.toLowerCase() ? 600 : 400,
                                              }}
                                            >
                                              <span>{lang}</span>
                                              {currentLanguage.toLowerCase() === lang.toLowerCase() && <Check size={13} />}
                                            </button>
                                          ))
                                        ) : (
                                          <div
                                            style={{
                                              padding: '7px 8px',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                              color: '#fff',
                                              fontSize: 12,
                                            }}
                                          >
                                            <span>{currentLanguage || 'English (Default)'}</span>
                                            <Check size={13} color={TICK} />
                                          </div>
                                        )}
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                            )}



                            {/* 2. Subtitle Size Setting */}
                            <div
                              className="st-block" style={{ display: expandedSetting && expandedSetting !== 'subtitleSize' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedSetting((curr) => (curr === 'subtitleSize' ? null : 'subtitleSize'));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '9px 10px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {expandedSetting === 'subtitleSize' && <ChevronLeft size={16} color="#F3F1FA" />}
<Type
                                    size={16}
                                    color={expandedSetting === 'subtitleSize' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'}
                                  />
                                  <span style={{ fontSize: 13, fontWeight: 600 }}>Subtitle Size</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontWeight: 500 }}>
                                    {subtitleSize}%
                                  </span>
                                  {expandedSetting === 'subtitleSize' ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                </div>
                              </button>

                              <AnimatePresence initial={false}>
                                {expandedSetting === 'subtitleSize' && (
                                  <motion.div
                                    initial={PROJECTOR_UI ? false : { height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={PROJECTOR_UI ? undefined : { height: 0, opacity: 0 }}
                                    transition={{ duration: 0.2 }}
                                    style={{ overflow: 'hidden' }}
                                  >
                                    <div
                                      style={{
                                        padding: '8px 8px 8px 8px',
                                        borderTop: '1px solid rgba(255,255,255,0.06)',
                                      }}
                                    >
                                      {/* Stepper + Slider */}
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setSubtitleSize(Math.max(50, subtitleSize - 10));
                                          }}
                                          title="Decrease size (Hotkey: [)"
                                          style={{
                                            background: 'rgba(255,255,255,0.08)',
                                            border: '1px solid rgba(255,255,255,0.15)',
                                            borderRadius: 4,
                                            color: '#fff',
                                            width: 22,
                                            height: 22,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            fontSize: 12,
                                            fontWeight: 700,
                                            cursor: subtitleSize <= 50 ? 'not-allowed' : 'pointer',
                                            opacity: subtitleSize <= 50 ? 0.4 : 1,
                                          }}
                                          disabled={subtitleSize <= 50}
                                        >
                                          -
                                        </button>
                                        <input
                                          type="range"
                                          min={50}
                                          max={200}
                                          step={5}
                                          value={subtitleSize}
                                          onChange={(e) => {
                                            e.stopPropagation();
                                            setSubtitleSize(Number(e.target.value));
                                          }}
                                          onClick={(e) => e.stopPropagation()}
                                          style={{
                                            flex: 1,
                                            height: 4,
                                            cursor: 'pointer',
                                            accentColor: 'var(--accent, #8b5cf6)',
                                          }}
                                        />
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setSubtitleSize(Math.min(200, subtitleSize + 10));
                                          }}
                                          title="Increase size (Hotkey: ])"
                                          style={{
                                            background: 'rgba(255,255,255,0.08)',
                                            border: '1px solid rgba(255,255,255,0.15)',
                                            borderRadius: 4,
                                            color: '#fff',
                                            width: 22,
                                            height: 22,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            fontSize: 12,
                                            fontWeight: 700,
                                            cursor: subtitleSize >= 200 ? 'not-allowed' : 'pointer',
                                            opacity: subtitleSize >= 200 ? 0.4 : 1,
                                          }}
                                          disabled={subtitleSize >= 200}
                                        >
                                          +
                                        </button>
                                      </div>

                                      {/* Presets */}
                                      <div
                                        style={{
                                          display: 'grid',
                                          gridTemplateColumns: 'repeat(5, 1fr)',
                                          gap: 3,
                                          marginBottom: 8,
                                        }}
                                      >
                                        {SUBTITLE_SIZE_PRESETS.map((preset) => (
                                          <button
                                            key={preset.val}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setSubtitleSize(preset.val);
                                            }}
                                            title={`${preset.name} (${preset.label})`}
                                            style={{
                                              padding: '3px 0',
                                              fontSize: 10,
                                              fontWeight: subtitleSize === preset.val ? 700 : 500,
                                              textAlign: 'center',
                                              borderRadius: 4,
                                              border:
                                                subtitleSize === preset.val
                                                  ? '1px solid var(--accent, #8b5cf6)'
                                                  : '1px solid rgba(255,255,255,0.08)',
                                              background:
                                                subtitleSize === preset.val
                                                  ? 'var(--accent, #8b5cf6)'
                                                  : 'rgba(255,255,255,0.06)',
                                              color: '#fff',
                                              cursor: 'pointer',
                                              transition: 'all 0.15s ease',
                                            }}
                                          >
                                            {preset.label}
                                          </button>
                                        ))}
                                      </div>

                                      {/* Live Preview Box */}
                                      <div
                                        style={{
                                          background: 'rgba(0,0,0,0.5)',
                                          borderRadius: 5,
                                          border: '1px dashed rgba(255,255,255,0.15)',
                                          padding: '4px 6px',
                                          textAlign: 'center',
                                          minHeight: 24,
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                        }}
                                      >
                                        <span
                                          style={{
                                            fontSize: `${Math.max(0.72, Math.min(1.3, 0.85 * (subtitleSize / 100))).toFixed(2)}rem`,
                                            fontWeight: 600,
                                            color: '#ffffff',
                                            textShadow: '0 1px 3px rgba(0,0,0,0.9)',
                                            lineHeight: 1.2,
                                          }}
                                        >
                                          Aa Caption Sample ({subtitleSize}%)
                                        </span>
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            {/* 3. Subtitle Timing Setting */}
                            <div
                              className="st-block" style={{ display: expandedSetting && expandedSetting !== 'subtitleTiming' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedSetting((curr) => (curr === 'subtitleTiming' ? null : 'subtitleTiming'));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '9px 10px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {expandedSetting === 'subtitleTiming' && <ChevronLeft size={16} color="#F3F1FA" />}
<MoveHorizontal
                                    size={16}
                                    color={expandedSetting === 'subtitleTiming' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'}
                                  />
                                  <span style={{ fontSize: 13, fontWeight: 600 }}>Subtitle Timing</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span
                                    style={{
                                      fontSize: 12,
                                      color: subtitleOffset === 0 ? 'rgba(255,255,255,0.6)' : 'var(--accent, #8b5cf6)',
                                      fontWeight: subtitleOffset === 0 ? 500 : 700,
                                    }}
                                  >
                                    {subtitleOffset === 0 ? '0.0s' : subtitleOffset > 0 ? `+${subtitleOffset.toFixed(1)}s` : `${subtitleOffset.toFixed(1)}s`}
                                  </span>
                                  {expandedSetting === 'subtitleTiming' ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                </div>
                              </button>

                              <AnimatePresence initial={false}>
                                {expandedSetting === 'subtitleTiming' && (
                                  <motion.div
                                    initial={PROJECTOR_UI ? false : { height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={PROJECTOR_UI ? undefined : { height: 0, opacity: 0 }}
                                    transition={{ duration: 0.2 }}
                                    style={{ overflow: 'hidden' }}
                                  >
                                    <div
                                      style={{
                                        padding: '8px 8px 8px 8px',
                                        borderTop: '1px solid rgba(255,255,255,0.06)',
                                      }}
                                    >
                                      {/* Status / helper badge */}
                                      <div
                                        style={{
                                          padding: '5px 8px',
                                          borderRadius: 6,
                                          background: subtitleOffset === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(139,92,246,0.15)',
                                          border: subtitleOffset === 0 ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(139,92,246,0.3)',
                                          marginBottom: 8,
                                          textAlign: 'center',
                                        }}
                                      >
                                        <div style={{ fontSize: 11, fontWeight: 600, color: subtitleOffset === 0 ? 'rgba(255,255,255,0.85)' : '#c4b5fd' }}>
                                          {subtitleOffset === 0
                                            ? 'In Sync (0.0s offset)'
                                            : subtitleOffset < 0
                                            ? `Appears ${Math.abs(subtitleOffset).toFixed(1)}s earlier`
                                            : `Delayed by +${subtitleOffset.toFixed(1)}s`}
                                        </div>
                                        <div style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.45)', marginTop: 2 }}>
                                          {subtitleOffset === 0
                                            ? 'Use if subtitles are lagging behind or too fast'
                                            : subtitleOffset < 0
                                            ? 'Advanced for lagging subtitles'
                                            : 'Delayed for fast subtitles'}
                                        </div>
                                      </div>

                                      {/* Steppers & Value */}
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginBottom: 8 }}>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSubtitleOffsetChange(subtitleOffset - 0.5);
                                          }}
                                          title="Appear 0.5s earlier"
                                          style={{
                                            flex: 1,
                                            padding: '4px 2px',
                                            background: 'rgba(255,255,255,0.07)',
                                            border: '1px solid rgba(255,255,255,0.12)',
                                            borderRadius: 5,
                                            color: '#fff',
                                            fontSize: 10,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          −0.5s
                                        </button>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSubtitleOffsetChange(subtitleOffset - 0.1);
                                          }}
                                          title="Appear 0.1s earlier (Hotkey: G)"
                                          style={{
                                            flex: 1,
                                            padding: '4px 2px',
                                            background: 'rgba(255,255,255,0.07)',
                                            border: '1px solid rgba(255,255,255,0.12)',
                                            borderRadius: 5,
                                            color: '#fff',
                                            fontSize: 10,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          −0.1s
                                        </button>

                                        <div
                                          style={{
                                            minWidth: 48,
                                            textAlign: 'center',
                                            fontSize: 12,
                                            fontWeight: 700,
                                            color: subtitleOffset === 0 ? '#fff' : 'var(--accent, #a78bfa)',
                                          }}
                                        >
                                          {subtitleOffset === 0 ? '0.0s' : subtitleOffset > 0 ? `+${subtitleOffset.toFixed(1)}s` : `${subtitleOffset.toFixed(1)}s`}
                                        </div>

                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSubtitleOffsetChange(subtitleOffset + 0.1);
                                          }}
                                          title="Delay 0.1s later (Hotkey: H)"
                                          style={{
                                            flex: 1,
                                            padding: '4px 2px',
                                            background: 'rgba(255,255,255,0.07)',
                                            border: '1px solid rgba(255,255,255,0.12)',
                                            borderRadius: 5,
                                            color: '#fff',
                                            fontSize: 10,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          +0.1s
                                        </button>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSubtitleOffsetChange(subtitleOffset + 0.5);
                                          }}
                                          title="Delay 0.5s later"
                                          style={{
                                            flex: 1,
                                            padding: '4px 2px',
                                            background: 'rgba(255,255,255,0.07)',
                                            border: '1px solid rgba(255,255,255,0.12)',
                                            borderRadius: 5,
                                            color: '#fff',
                                            fontSize: 10,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          +0.5s
                                        </button>
                                      </div>

                                      {/* Slider */}
                                      <div style={{ marginBottom: 8, padding: '0 2px' }}>
                                        <input
                                          type="range"
                                          min={-5}
                                          max={5}
                                          step={0.1}
                                          value={subtitleOffset}
                                          onChange={(e) => {
                                            e.stopPropagation();
                                            handleSubtitleOffsetChange(parseFloat(e.target.value));
                                          }}
                                          onClick={(e) => e.stopPropagation()}
                                          style={{
                                            width: '100%',
                                            height: 4,
                                            cursor: 'pointer',
                                            accentColor: 'var(--accent, #8b5cf6)',
                                          }}
                                        />
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
                                          <span>Earlier (−5s)</span>
                                          <span>0s</span>
                                          <span>Later (+5s)</span>
                                        </div>
                                      </div>

                                      {/* Quick presets & Reset */}
                                      <div style={{ display: 'flex', gap: 4 }}>
                                        {[-2.0, -1.0, 0, 1.0, 2.0].map((preset) => {
                                          const isSelected = Math.abs(subtitleOffset - preset) < 0.05;
                                          const isZero = preset === 0;
                                          return (
                                            <button
                                              key={preset}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleSubtitleOffsetChange(preset);
                                              }}
                                              style={{
                                                flex: 1,
                                                padding: '4px 0',
                                                fontSize: 10,
                                                fontWeight: isSelected ? 700 : 500,
                                                borderRadius: 4,
                                                border: isSelected
                                                  ? '1px solid var(--accent, #8b5cf6)'
                                                  : '1px solid rgba(255,255,255,0.12)',
                                                background: isSelected
                                                  ? 'var(--accent, #8b5cf6)'
                                                  : 'rgba(255,255,255,0.05)',
                                                color: isSelected ? '#fff' : isZero ? '#93c5fd' : 'rgba(255,255,255,0.7)',
                                                cursor: 'pointer',
                                              }}
                                            >
                                              {isZero ? 'Reset' : preset > 0 ? `+${preset}s` : `${preset}s`}
                                            </button>
                                          );
                                        })}
                                      </div>

                                      {/* Keyboard shortcut hint */}
                                      <div
                                        style={{
                                          fontSize: 9.5,
                                          color: 'rgba(255,255,255,0.35)',
                                          textAlign: 'center',
                                          marginTop: 6,
                                        }}
                                      >
                                        Hotkeys: <span style={{ color: 'rgba(255,255,255,0.6)' }}>G</span> (earlier) · <span style={{ color: 'rgba(255,255,255,0.6)' }}>H</span> (later)
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            {/* 5. Skip intro & credits */}
                            <div
                              className="st-block" style={{ display: expandedSetting && expandedSetting !== 'skip' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedSetting((curr) => (curr === 'skip' ? null : 'skip'));
                                }}
                                style={{ width: '100%', padding: '9px 10px', background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {expandedSetting === 'skip' && <ChevronLeft size={16} color="#F3F1FA" />}
                                  <SkipForward size={16} color={expandedSetting === 'skip' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'} />
                                  <span style={{ fontSize: 13, fontWeight: 600 }}>Skip intro &amp; credits</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontWeight: 500 }}>
                                    {skipMode === 'off' ? 'Off' : skipMode === 'auto' ? 'Auto' : 'Button'}
                                  </span>
                                  {expandedSetting === 'skip' ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                </div>
                              </button>
                              {expandedSetting === 'skip' && (
                                <div style={{ padding: '4px 8px 8px 8px', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  {([['button', 'Show skip button'], ['auto', 'Skip automatically'], ['off', 'Off']] as const).map(([m, label]) => (
                                    <button
                                      key={m}
                                      onClick={() => setSkipMode(m)}
                                      style={{ padding: '9px 12px', fontSize: 13.5, textAlign: 'left', borderRadius: 8, border: 'none', background: skipMode === m ? SEL_BG : 'transparent', color: skipMode === m ? SEL_FG : UNSEL_FG, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                                    >
                                      <span>{label}</span>
                                      {skipMode === m && <Check size={14} color={TICK} />}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* 4. Speed Setting */}
                            <div
                              className="st-block" style={{ display: expandedSetting && expandedSetting !== 'speed' ? 'none' : undefined, borderRadius: 8, overflow: 'hidden' }}
                            >
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedSetting((curr) => (curr === 'speed' ? null : 'speed'));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '9px 10px',
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {expandedSetting === 'speed' && <ChevronLeft size={16} color="#F3F1FA" />}
<FastForward
                                    size={16}
                                    color={expandedSetting === 'speed' ? '#F3F1FA' : 'rgba(255,255,255,0.7)'}
                                  />
                                  <span style={{ fontSize: 13, fontWeight: 600 }}>Speed</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontWeight: 500 }}>
                                    {playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}x`}
                                  </span>
                                  {expandedSetting === 'speed' ? null : <ChevronRight size={15} color="rgba(243,241,250,0.45)" />}
                                </div>
                              </button>

                              <AnimatePresence initial={false}>
                                {expandedSetting === 'speed' && (
                                  <motion.div
                                    initial={PROJECTOR_UI ? false : { height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={PROJECTOR_UI ? undefined : { height: 0, opacity: 0 }}
                                    transition={{ duration: 0.2 }}
                                    style={{ overflow: 'hidden' }}
                                  >
                                    <div
                                      style={{
                                        padding: '4px 8px 8px 8px',
                                        borderTop: '1px solid rgba(255,255,255,0.06)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 2,
                                      }}
                                    >
                                      {SPEED_OPTIONS.map((spd) => {
                                        const isSelected = playbackSpeed === spd;
                                        return (
                                          <button
                                            key={spd}
                                            onClick={() => {
                                              if (videoRef.current) {
                                                videoRef.current.playbackRate = spd;
                                              }
                                              setPlaybackSpeed(spd);
                                            }}
                                            style={{
                                              padding: '7px 10px',
                                              fontSize: 12,
                                              textAlign: 'left',
                                              borderRadius: 6,
                                              border: 'none',
                                              background: isSelected ? SEL_BG : 'transparent',
                                              color: isSelected ? SEL_FG : UNSEL_FG,
                                              cursor: 'pointer',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                            }}
                                          >
                                            <span>{spd === 1 ? 'Normal (1x)' : `${spd}x`}</span>
                                            {isSelected && <Check size={14} color={TICK} />}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Fullscreen Button */}
                  <button
                    onClick={toggleFullscreen}
                    title="Fullscreen (F)"
                    className="player-icon-btn"
                  >
                    {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
