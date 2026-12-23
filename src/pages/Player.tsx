import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, CalendarClock, ChevronDown, HardDrive, MonitorSmartphone, Server, SkipForward, Users, LogOut, Loader2, RefreshCw, Check, X as XIcon, Minus } from 'lucide-react';
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { fetchMovieDetails, fetchSeasonDetails, findTmdbByImdbId } from '../api/tmdb';
import { isUnreleased, formatReleaseDate, releaseCountdown } from '../utils/releaseGate';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from '../store/providerStore';
import { normalizeServer } from '../constants/providers';
import { useContinuityStore } from '../store/continuityStore';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useHistoryStore } from '../store/historyStore';
import { useDownloadStore } from '../store/downloadStore';
import { fetchProviderStream, cancelStreamRun, probeStream, applyProbeOrder, fetchSubtitlesForTitle, measureStreamQuality, type StreamQuality } from '../api/streamApi';
import { PROJECTOR_UI, menuRefTopRight } from '../components/player/playerMotion';
import { ServerSearchScreen } from '../components/player/ServerSearchScreen';
import { CustomVideoPlayer } from '../components/player/CustomVideoPlayer';
import { fetchSegments, type Segments } from '../api/segmentsApi';
import { RoomChip } from '../components/player/RoomChip';
import { CallPanel } from '../components/call/CallPanel';
import { usePlayerPreferencesStore, QUALITY_FIRST_SERVERS } from '../store/playerPreferencesStore';
import { adoptPrefetch, prefetchKey, startPrefetch, cancelAllPrefetchExcept, prefetchEnabled, type PrefetchEntry } from '../utils/streamPrefetch';


// Projector (desktop): colour, border, blur and shadow come from the stylesheet so hover/press states
// work (inline values would always win). Only layout stays inline.
const PILL: React.CSSProperties = PROJECTOR_UI
  ? { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', whiteSpace: 'nowrap' }
  : {
      display: 'flex', alignItems: 'center', gap: 8,
      background: 'rgba(20,20,28,0.65)',
      padding: '8px 16px', borderRadius: 20,
      border: '1px solid rgba(255,255,255,0.14)',
      color: 'white', cursor: 'pointer', fontSize: 13.5, fontWeight: 500,
      whiteSpace: 'nowrap',
      backdropFilter: 'blur(16px)',
      WebkitBackdropFilter: 'blur(16px)',
      boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
      transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
    };

const DROPDOWN: React.CSSProperties = {
  position: 'absolute', top: 48, right: 0,
  background: PROJECTOR_UI ? 'rgba(20,20,26,0.72)' : 'rgba(14,14,20,0.96)',
  backdropFilter: PROJECTOR_UI ? 'blur(28px) saturate(1.5)' : 'blur(24px)',
  WebkitBackdropFilter: PROJECTOR_UI ? 'blur(28px) saturate(1.5)' : 'blur(24px)',
  ...(PROJECTOR_UI ? { textShadow: '0 1px 2px rgba(0,0,0,0.4)' } : {}),
  borderRadius: PROJECTOR_UI ? 12 : 14, padding: 6,
  border: '1px solid rgba(255,255,255,0.14)',
  minWidth: 175, maxHeight: 380, overflowY: 'auto',
  zIndex: 100,
  boxShadow: PROJECTOR_UI ? '0 12px 28px rgba(0,0,0,0.55)' : '0 16px 36px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.05)',
};

const TICK_SVG = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238B5CF7' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E\")";

const ITEM = (active: boolean): React.CSSProperties => PROJECTOR_UI
  ? {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      width: '100%', padding: '9px 38px 9px 14px',
      textAlign: 'left', borderRadius: 8, border: 'none', cursor: 'pointer',
      fontSize: 13.5, fontWeight: active ? 600 : 400,
      background: 'transparent',
      backgroundImage: active ? TICK_SVG : 'none',
      backgroundRepeat: 'no-repeat', backgroundPosition: 'right 14px center',
      color: active ? '#fff' : 'rgba(255,255,255,0.88)',
      transition: 'background-color 0.12s ease, color 0.12s ease',
    }
  : {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      width: '100%', padding: '9px 14px',
      textAlign: 'left', borderRadius: 8, border: 'none', cursor: 'pointer',
      fontSize: 13.5, fontWeight: active ? 600 : 400,
      background: active ? 'rgba(139,92,246,0.22)' : 'transparent',
      color: active ? 'var(--accent, #a78bfa)' : '#ffffff',
      transition: 'all 0.12s ease',
    };

/** Ref for a menu's chosen row. Module level on purpose: a new function per render would run again on
 *  every status update and pull the list back while the viewer scrolls. */
const revealOnOpen = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

/** Live state of a server during (parallel) stream search. */
type ServerStatus = 'queued' | 'trying' | 'ok' | 'failed';
/** Max servers extracted at once (sniffer providers spawn hidden windows/WebViews). */
// All enabled servers start at once, in priority order. The natives already cap heavy hidden
// sniffers (2 at a time) and queue the rest by `priority`, so a high limit here cannot swamp
// the device, while quick direct-API servers no longer wait behind slow-to-fail ones.
const PARALLEL_SERVER_LIMIT = 12;
/** Resume: how long the saved server gets to itself before the others join the search. */
const RESUME_SOLO_MS = 15000;
// A working server that is NOT the highest-priority one only wins after this long without a
// better server passing; hard cap from race start.
//
// How long that wait is worth depends on WHAT is still pending ahead of the winner:
//  - the server the user actually chose, or the one that played this title last time, is worth
//    holding a working stream back for — switching away from it is a visible change.
//  - every other "higher priority" server is just provider list order, which the user never
//    picked. Waiting the full grace for those meant a server proven playable in 3.3s only
//    started at 6.5s in testing, and then lost to a slower one anyway.
const RACE_GRACE_MS = 3500;
const RACE_LIST_GRACE_MS = 1200;
const RACE_MAX_WAIT_MS = 12000;
/**
 * Absolute ceiling on one search. Every step below it is bounded, but a step that never answers at
 * all — a native extraction whose callback is lost, a sniffer that never gets a slot — left the
 * race with nothing to react to: no server resolved, no timer was armed, and the viewer sat on the
 * search spinner forever. After this long the search gives up on whatever is still outstanding and
 * reports what it has, so the spinner always ends in either a stream or the recovery screen.
 */
const RACE_HARD_DEADLINE_MS = 45000;

/** Spinner = trying, green check = stream found, red cross = failed, dim dash = queued. */
function ServerStatusIcon({ status }: { status?: ServerStatus }) {
  if (!status) return null;
  const common: React.CSSProperties = { flexShrink: 0, marginLeft: 10 };
  if (status === 'trying') return <Loader2 className="animate-spin" size={14} color="var(--accent, #a78bfa)" style={common} aria-label="Trying" />;
  if (status === 'ok') return <Check size={15} color="#34d399" strokeWidth={3} style={common} aria-label="Working" />;
  if (status === 'failed') return <XIcon size={15} color="#f87171" strokeWidth={3} style={common} aria-label="Unavailable" />;
  return <Minus size={14} color="rgba(255,255,255,0.35)" style={common} aria-label="Queued" />;
}

/**
 * Provider names carry their own parenthetical, e.g. "Viduki(multi-language)". On the recovery
 * screen that parenthetical is real information about the server, so it is split out and set as a
 * quiet tag beside the name instead of being repeated inside every row's label.
 */
function splitProviderName(raw: string): { name: string; tag: string } {
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(raw || '');
  return m ? { name: m[1].trim(), tag: m[2].trim() } : { name: raw, tag: '' };
}

/**
 * What the race already learned about a server, in words the viewer can act on.
 *
 * A failure is deliberately NOT red here. On the "no server has this" screen every row has failed,
 * and eleven red labels turn the list into a wall of alarm that says nothing the heading has not
 * already said. Dimming the row instead keeps the colour budget for the one state worth spotting
 * while scanning: a server that is actually available.
 */
function serverStateLabel(status?: ServerStatus): { text: string; color: string; dim: boolean } | null {
  if (status === 'ok') return { text: 'Available', color: '#34d399', dim: false };
  if (status === 'failed') return { text: 'No stream', color: '#5f5c6b', dim: true };
  if (status === 'trying') return { text: 'Checking', color: '#a78bfa', dim: false };
  return null;
}

export function Player() {
  const { id, type } = useParams<{ id: string; type?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as {
    openRoom?: boolean;
    title?: string;
    poster?: string;
    backdrop?: string;
    imdbId?: string;
    server?: string;
    provider?: string;
    providerId?: string;
    mirror?: number;
    progress?: number;
    selectedLanguage?: string;
    language?: string;
    /** Absolute local file path for offline playback (passed from DownloadsPage) */
    localFile?: string;
    /** Downloaded quality label e.g. '480p', '1080p' */
    quality?: string;
    /** Local path to the downloaded subtitle .vtt file */
    subtitlePath?: string;
    subtitleTracks?: Array<{ label: string; lang: string; path: string }>;
    /**
     * Air/release date of exactly what is being played, when the caller already knew it.
     * Lets the release gate answer on the first render instead of waiting for TMDB.
     */
    airDate?: string;
  } | undefined;

  // ── Offline mode: when launched from Downloads page with a local file ──
  const localFile = locationState?.localFile || null;
  const isOfflineMode = !!localFile;

  const { providers, selectedProviderId, selectProvider, init } = useProviderStore();

  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const season = parseInt(searchParams.get('season') || '1', 10);
  const episode = parseInt(searchParams.get('episode') || '1', 10);

  const [movieTitle, setMovieTitle] = useState(locationState?.title || searchParams.get('title') || '');
  const [posterPath, setPosterPath] = useState(locationState?.poster || searchParams.get('poster') || '');
  const [backdropPath, setBackdropPath] = useState(locationState?.backdrop || searchParams.get('backdrop') || '');

  // Read saved history item as fallback for any missing parameters
  const historyItem = useMemo(() => {
    if (!id) return undefined;
    return useHistoryStore.getState().getHistoryItem(id, locationState?.title || movieTitle || undefined);
  }, [id, season, episode, locationState?.title, movieTitle]);

  const epKey = mediaType === 'tv' ? `s${season}e${episode}` : '';

  // Look up saved episode progress:
  // 1. From historyItem.episodes
  // 2. From historyItem top-level if season & episode match
  // 3. From standalone localStorage backup
  const savedEpisodeData = useMemo(() => {
    if (!id) return null;
    if (mediaType === 'tv') {
      if (epKey && historyItem?.episodes?.[epKey]) {
        return historyItem.episodes[epKey];
      }
      if (historyItem?.seasonNumber === season && historyItem?.episodeNumber === episode && (historyItem.progress > 0 || historyItem.duration > 0)) {
        return { progress: historyItem.progress, duration: historyItem.duration, lastWatchedAt: historyItem.lastWatchedAt };
      }
      try {
        const stored = localStorage.getItem(`watch_prog_${id}_${epKey}`);
        if (stored) return JSON.parse(stored);
      } catch (e) {}
      return null;
    } else {
      if (historyItem && (historyItem.progress > 0 || historyItem.duration > 0)) {
        return { progress: historyItem.progress, duration: historyItem.duration, lastWatchedAt: historyItem.lastWatchedAt };
      }
      try {
        const stored = localStorage.getItem(`watch_prog_${id}_movie`);
        if (stored) return JSON.parse(stored);
      } catch (e) {}
      return null;
    }
  }, [historyItem, mediaType, epKey, season, episode, id]);

  const isMatchingHistory = !!savedEpisodeData;

  // Progress (seconds) handed over from another device via continuity transfer or watch history
  const queryProgress = searchParams.get('progress');
  const stateProgress = locationState?.progress;
  const parsedQueryProgress =
    queryProgress !== null && queryProgress !== '' ? parseInt(queryProgress, 10) : NaN;
  const parsedStateProgress =
    stateProgress !== undefined && stateProgress !== null ? parseInt(String(stateProgress), 10) : NaN;
  const savedFinished =
    !!savedEpisodeData &&
    savedEpisodeData.duration > 0 &&
    savedEpisodeData.progress / savedEpisodeData.duration >= 0.95;
  const resumeProgress =
    Number.isFinite(parsedQueryProgress) && parsedQueryProgress >= 0
      ? parsedQueryProgress
      : Number.isFinite(parsedStateProgress) && parsedStateProgress > 0
      ? parsedStateProgress
      : parsedStateProgress === 0 && savedFinished
      ? 0
      : savedEpisodeData && savedEpisodeData.progress > 0 && !savedFinished
      ? Math.floor(savedEpisodeData.progress)
      : 0;

  // Provider (server) handed over from another device or watch history
  const resumeProvider = searchParams.get('provider') || locationState?.provider || historyItem?.selectedProvider;
  const rawResumeProviderId =
    searchParams.get('providerId') ||
    searchParams.get('server') ||
    locationState?.providerId ||
    locationState?.server ||
    historyItem?.selectedProviderId;
  // A server the app no longer offers (VaPlayer) must not be requested from an old history entry
  // or shared link; fall back to the normal default instead.
  const resumeProviderId = rawResumeProviderId ? normalizeServer(rawResumeProviderId) : rawResumeProviderId;
  const resumeProviderIndex =
    searchParams.get('providerIndex') ||
    (historyItem?.selectedProviderIndex !== undefined ? String(historyItem.selectedProviderIndex) : null);

  const rawMirror = searchParams.get('mirror') ?? locationState?.mirror;
  const resumeMirror =
    rawMirror !== undefined && rawMirror !== null && rawMirror !== ''
      ? parseInt(String(rawMirror), 10)
      : isMatchingHistory && historyItem?.selectedMirror !== undefined
      ? historyItem.selectedMirror
      : 0;

  const currentMirrorRef = useRef(resumeMirror >= 0 ? resumeMirror : 0);

  // Audio language handed over from query params, state, or watch history
  const resumeLanguage =
    searchParams.get('lang') ||
    searchParams.get('language') ||
    locationState?.selectedLanguage ||
    locationState?.language ||
    historyItem?.selectedLanguage ||
    '';

  // Immediate provider lookup (resolves requested server on render 1)
  const requestedProviderKey = resumeProviderId || resumeProvider;
  const reqLower = requestedProviderKey ? String(requestedProviderKey).toLowerCase() : '';
  const provider =
    providers.find(p => p.id === selectedProviderId) ||
    (reqLower
      ? providers.find(
          p => (p.id && p.id.toLowerCase() === reqLower) ||
               (p.name && p.name.toLowerCase() === reqLower)
        )
      : undefined) ||
    providers[0];

  const [showProviders, setShowProviders] = useState(false);
  // Opened from the title page's Watch Party button: show the new room's code right away.
  const [showRoom, setShowRoom] = useState(() => !!locationState?.openRoom && !!useWatchPartyStore.getState().roomId);
  const [segments, setSegments] = useState<Segments>([]);

  // Providers are addressed by TMDB id. A title opened by IMDb id used to send tmdbId=0, and every
  // TMDB-based server then answered with nothing (VidRock returned empty urls, Viduki 500), so the
  // race rejected servers that do have the title. Resolve the real id once and use it everywhere.
  const [resolvedTmdbId, setResolvedTmdbId] = useState(0);
  const tmdbIdPromiseRef = useRef<Promise<number>>(Promise.resolve(0));
  useEffect(() => {
    const isImdbId = typeof id === 'string' && id.startsWith('tt');
    if (!isImdbId) {
      const n = Number(id) || 0;
      setResolvedTmdbId(n);
      tmdbIdPromiseRef.current = Promise.resolve(n);
      return;
    }
    setResolvedTmdbId(0);
    tmdbIdPromiseRef.current = findTmdbByImdbId(id as string)
      .then(r => {
        const n = r?.tmdbId || 0;
        setResolvedTmdbId(n);
        if (n) console.warn(`[Player] Resolved ${id} -> TMDB ${n}`);
        return n;
      })
      .catch(() => 0);
  }, [id]);
  // ─── Release gate ───────────────────────────────────────────────────────
  // The player is reachable without passing the details screen (deep link, next-episode,
  // a watch-party guest following the host), so the "is it out yet?" check lives here too.
  // It never blocks the start of a search: searching is the expensive path only when the
  // title IS out, and waiting for an extra TMDB round trip on every play would cost more
  // than the rare wasted race. The date is taken from the caller when it is already known,
  // otherwise it arrives a moment later and stops the race then.
  const [unreleasedDate, setUnreleasedDate] = useState<string | null>(
    isUnreleased(locationState?.airDate) ? (locationState?.airDate as string) : null,
  );
  const notYetOut = !!unreleasedDate;

  const [showSeasons, setShowSeasons] = useState(false);
  const [showEpisodes, setShowEpisodes] = useState(false);

  // Season/episode metadata from TMDB (TV only)
  const [totalSeasons, setTotalSeasons] = useState(1);
  const [episodeCount, setEpisodeCount] = useState(20);

  useEffect(() => { init(); }, [init]);

  // Continuity — cross-device playback transfer
  const continuityLinked = useContinuityStore(s => s.isLinked);
  const startBroadcasting = useContinuityStore(s => s.startBroadcasting);
  const updateBroadcast = useContinuityStore(s => s.updateBroadcast);
  const stopBroadcasting = useContinuityStore(s => s.stopBroadcasting);
  const playbackTakenOver = useContinuityStore(s => s.playbackTakenOver);
  const takenOverByName = useContinuityStore(s => s.takenOverByName);
  const clearTakenOver = useContinuityStore(s => s.clearTakenOver);

  // A fresh player screen always starts "not taken over" — clear any stale
  // flag from a previous supersede so re-entering (e.g. pulling playback back
  // via the banner) doesn't immediately show the overlay.
  useEffect(() => { clearTakenOver(); }, [clearTakenOver]);

  // Fullscreen management at root player level so switching servers,
  // seasons, episodes, or creating rooms doesn't exit fullscreen mode.
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(!!document.fullscreenElement);
  const shouldBeFullscreenRef = useRef(false);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      const el = playerContainerRef.current || document.documentElement;
      el.requestFullscreen()
        .then(() => {
          shouldBeFullscreenRef.current = true;
          setIsFullscreen(true);
        })
        .catch((err) => {
          console.warn('Failed to enter fullscreen:', err);
        });
    } else {
      shouldBeFullscreenRef.current = false;
      document.exitFullscreen()
        .then(() => {
          setIsFullscreen(false);
        })
        .catch((err) => {
          console.warn('Failed to exit fullscreen:', err);
        });
    }
  }, []);

  const handleBack = useCallback(() => {
    shouldBeFullscreenRef.current = false;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    navigate(-1);
  }, [navigate]);

  useEffect(() => {
    const onFsChange = () => {
      const isFs = !!document.fullscreenElement;
      setIsFullscreen(isFs);
      if (!isFs) {
        shouldBeFullscreenRef.current = false;
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // When another device takes over, show the "Now playing on X" notice briefly,
  // then auto-return to the previous screen so the user isn't stranded here.
  useEffect(() => {
    if (!playbackTakenOver) return;
    const t = setTimeout(() => handleBack(), 3500);
    return () => clearTimeout(t);
  }, [playbackTakenOver, handleBack]);

  // ─── Resume on the primary device's server (Bug B) / Watch History ─────────────────────
  // Arriving via a continuity takeover or watch history: preselect the provider
  // the user was using — match by ID or name, fall back to the provider index.
  // The server saved for this title/episode (history / URL). It wins over the globally "selected" server
  // (which is just whatever was used last time for anything) when the search starts.
  const resumeMatch = useMemo(() => {
    if (!reqLower) return null;
    return providers.find(
      p => p.id !== 'vidking' && ((p.id && p.id.toLowerCase() === reqLower) || (p.name && p.name.toLowerCase() === reqLower))
    ) || null;
  }, [providers, reqLower]);
  const resumeMatchRef = useRef(resumeMatch);
  resumeMatchRef.current = resumeMatch;
  const isMatchingHistoryRef = useRef(isMatchingHistory);
  isMatchingHistoryRef.current = isMatchingHistory;
  // The title/episode the saved server was last resolved for (see the effect below).
  const hasRestoredProvider = useRef<string | null>(null);
  const userManuallySelectedRef = useRef(false);
  useEffect(() => {
    if (providers.length === 0) return;
    // Resolved ONCE per title/episode, when it opens (before anyone can pick a server by hand).
    // It used to be a boolean that the title-change reset also cleared on first open, so when the
    // search then chose a different server this ran again, switched back to the saved one and
    // started a second search over a stream that was already playing.
    const titleKey = [id, mediaType, season, episode].join('|');
    if (hasRestoredProvider.current === titleKey) return;
    hasRestoredProvider.current = titleKey;
    const targetKey = resumeProviderId || resumeProvider;
    if (targetKey) {
      const targetLower = String(targetKey).toLowerCase();
      const match = providers.find(
        p => (p.id && p.id.toLowerCase() === targetLower) ||
             (p.name && p.name.toLowerCase() === targetLower)
      );
      if (match) {
        if (selectedProviderId !== match.id) {
          selectProvider(match.id);
        }
        return;
      }
    }
    if (resumeProviderIndex !== null && resumeProviderIndex !== undefined) {
      const idx = parseInt(resumeProviderIndex, 10);
      if (!Number.isNaN(idx) && providers[idx]) {
        if (selectedProviderId !== providers[idx].id) {
          selectProvider(providers[idx].id);
        }
        return;
      }
    }
  }, [providers, resumeProvider, resumeProviderId, resumeProviderIndex, selectProvider, selectedProviderId, id, mediaType, season, episode]);

  useEffect(() => {
    if (locationState?.title && !movieTitle) setMovieTitle(locationState.title);
    if (locationState?.poster && !posterPath) setPosterPath(locationState.poster);
    if (locationState?.backdrop && !backdropPath) setBackdropPath(locationState.backdrop);
  }, [locationState, movieTitle, posterPath, backdropPath]);

  // ─── Universal Stream Extraction & Auto-Failover State ───
  const [streamUrls, setStreamUrls] = useState<string[]>([]);
  const [languages, setLanguages] = useState<Array<{ language: string; url: string; headers?: Record<string, string> }>>([]);
  const [selectedLanguage, setSelectedLanguage] = useState<string>(() => resumeLanguage || '');
  const selectedLanguageRef = useRef<string>(resumeLanguage || '');
  const [subtitles, setSubtitles] = useState<Array<{ label?: string; lang?: string; file?: string; url?: string; fps?: number; release?: string }>>([]);
  const [isExtracting, setIsExtracting] = useState(true);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [fallbackToIframe, setFallbackToIframe] = useState(false);

  // Keep ref in sync with state
  useEffect(() => {
    if (selectedLanguage) {
      selectedLanguageRef.current = selectedLanguage;
    }
  }, [selectedLanguage]);

  // Synchronize resumeLanguage if history loads/changes
  useEffect(() => {
    if (resumeLanguage && !selectedLanguageRef.current) {
      selectedLanguageRef.current = resumeLanguage;
      setSelectedLanguage(resumeLanguage);
    }
  }, [resumeLanguage]);

  const handleLanguageChange = useCallback((lang: string) => {
    if (!lang) return;
    console.info(`[Player] Selected audio language: ${lang}`);
    setSelectedLanguage(lang);
    selectedLanguageRef.current = lang;
    if (id) {
      useHistoryStore.getState().updateItem(String(id), { selectedLanguage: lang });
    }
    // Broadcast language change to all watch party guests
    if (wpStoreRef.current.roomId && wpStoreRef.current.isHost) {
      wpStoreRef.current.updateRoomState({ language: lang });
    }
  }, [id]);

  // Auto-failover across servers and mirrors
  const triedProvidersRef = useRef<Set<string>>(new Set());
  const isAutoFailoverRef = useRef<boolean>(true);
  const loadStreamLockRef = useRef<string | null>(null);        // what a single-server load is working on
  const [allServersFailed, setAllServersFailed] = useState(false);
  // Parallel server search: per-server status + progress, and run/caching bookkeeping.
  const [serverStatus, setServerStatus] = useState<Record<string, ServerStatus>>({});
  const [raceProgress, setRaceProgress] = useState<{ done: number; total: number } | null>(null);
  const stickyUsedRef = useRef(false);            // saved-server-first applies to the first race per title/episode only
  const raceIdRef = useRef(0);                    // bumps to invalidate stale/cancelled races
  const raceRunningRef = useRef(false);
  const resultCacheRef = useRef<Map<string, any>>(new Map());   // providerId -> extracted result
  const qualityRef = useRef<Map<string, StreamQuality>>(new Map()); // providerId -> MEASURED quality
  // Read inside the race's async workers, so it must be a ref rather than a captured value.
  const streamPreference = usePlayerPreferencesStore(s => s.streamPreference);
  const streamPreferenceRef = useRef(streamPreference);
  streamPreferenceRef.current = streamPreference;
  const appliedProviderRef = useRef<string | null>(null);       // provider whose stream is applied
  // Synchronous mirror of serverStatus so async race/failover code reads current values.
  const serverStatusRef = useRef<Record<string, ServerStatus>>({});
  const writeStatuses = useCallback((next: Record<string, ServerStatus>) => {
    serverStatusRef.current = next;
    setServerStatus(next);
  }, []);
  const setStatus = useCallback((pid: string, st: ServerStatus) => {
    if (serverStatusRef.current[pid] === st) return;
    serverStatusRef.current = { ...serverStatusRef.current, [pid]: st };
    setServerStatus(serverStatusRef.current);
  }, []);
  // Playback failover: servers whose stream played badly (each is tried at most once per title).
  const playbackFailedRef = useRef<Set<string>>(new Set());
  const waitingFailoverRef = useRef(false);
  const advanceFailoverRef = useRef<() => void>(() => {});
  // Id of the native extraction run currently in flight (race or failover). Everything started
  // under it is aborted together; closures compare against it to know they were superseded.
  const nativeRunRef = useRef<string | null>(null);
  const newNativeRunId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  // Stops losers/in-flight extraction (hidden windows, WebViews, requests). Servers that were
  // still 'trying' go back to 'queued' (not 'failed') so a later failover can start them.
  const titleKeyRef = useRef('');                                // startServerRace's closure is not rebuilt per episode
  titleKeyRef.current = prefetchKey(mediaType, id as string, season, episode);
  const adoptedSearchRef = useRef<PrefetchEntry | null>(null);   // title-page / next-episode search this race reads from
  const abortInFlight = useCallback((resetStatuses = true) => {
    const adoptedRun = adoptedSearchRef.current?.runId;
    if (adoptedSearchRef.current) { adoptedSearchRef.current.release(); adoptedSearchRef.current = null; }
    const run = nativeRunRef.current;
    if (!run) return;
    nativeRunRef.current = null;
    if (run !== adoptedRun) cancelStreamRun(run);   // an adopted search cancels itself when released
    if (resetStatuses) {
      const st = serverStatusRef.current;
      if (Object.values(st).some(v => v === 'trying')) {
        const next: Record<string, ServerStatus> = {};
        Object.keys(st).forEach(k => { next[k] = st[k] === 'trying' ? 'queued' : st[k]; });
        writeStatuses(next);
      }
    }
  }, [writeStatuses]);
  const cancelRace = useCallback(() => {
    raceIdRef.current++;
    raceRunningRef.current = false;
    abortInFlight();
    setRaceProgress(null);
  }, [abortInFlight]);
  useEffect(() => () => { raceIdRef.current++; abortInFlight(false); }, [abortInFlight]);

  // Reset iframe fallback on title, episode, or provider changes
  useEffect(() => {
    setFallbackToIframe(false);
  }, [id, mediaType, season, episode, selectedProviderId]);

  // Reset auto-failover tracking when media changes
  useEffect(() => {
    triedProvidersRef.current.clear();
    stickyUsedRef.current = false;     // new title/episode: saved server goes first again
    setAllServersFailed(false);
    isAutoFailoverRef.current = true;
    // New title/episode: drop any in-flight race, cached results and server statuses
    raceIdRef.current++;
    raceRunningRef.current = false;
    abortInFlight(false);
    resultCacheRef.current.clear();
    qualityRef.current.clear();
    appliedProviderRef.current = null;
    playbackFailedRef.current.clear();
    waitingFailoverRef.current = false;
    writeStatuses({});
    setRaceProgress(null);
    
    // The chosen server lives in a GLOBAL store and these refs live for the life of this screen,
    // but React Router reuses this component across titles, so both used to leak: the server that
    // won for the LAST title was put first for every title opened afterwards (and, if it had been
    // picked by hand, held a working server back for the full grace). A manual pick and a restore
    // belong to the title they were made on, so clear them whenever the title/episode changes.
    userManuallySelectedRef.current = false;
    // The selection itself is NOT reset to providers[0] here: the server that last played stays
    // selected and leads the next title's search as a head start (see loadStream). Resetting it
    // (added after v1.0.56) made every fresh title search from cold, which was slower and often
    // landed on a different server than the one that had been working.
  }, [id, mediaType, season, episode]);

  const tryNextProvider = useCallback(() => {
    if (!provider) return;
    triedProvidersRef.current.add(provider.id);

    // Look for next enabled provider that hasn't been tried yet
    const next = providers.find(
      p => p.enabled && !triedProvidersRef.current.has(p.id) && p.id !== 'vidking'
    );

    if (next) {
      console.info(`[AutoFailover] Auto-switching from ${provider.name} to ${next.name}`);
      // Small delay to prevent rapid-fire cycling when multiple servers fail instantly
      setTimeout(() => selectProvider(next.id), 500);
    } else {
      console.warn('[AutoFailover] All servers and mirrors exhausted');
      setAllServersFailed(true);
      setIsExtracting(false);
      setExtractError(null);
    }
  }, [provider, providers, selectProvider]);

  const handleRetryAllServers = useCallback(() => {
    triedProvidersRef.current.clear();
    stickyUsedRef.current = true;      // retry-all means a full search, not the saved server alone
    cancelRace();
    resultCacheRef.current.clear();
    qualityRef.current.clear();
    appliedProviderRef.current = null;
    playbackFailedRef.current.clear();
    waitingFailoverRef.current = false;
    writeStatuses({});
    setAllServersFailed(false);
    isAutoFailoverRef.current = true;
    if (providers.length > 0) {
      selectProvider(providers[0].id);
    }
  }, [providers, selectProvider, cancelRace, writeStatuses]);

  // Applies an extraction result to the player state (shared by the single-server and
  // parallel-race paths). Recreated each render; reached via applyResultRef.
  const applyStreamResult = (res: any, fromProviderId: string) => {
    setStreamUrls(res.streamUrls);
    const extractedLangs = res.languages || [];
    setLanguages(extractedLangs);

    // Priority for language selection:
    // 1. User's active/resumed language (matched case-insensitively in extracted languages)
    // 2. Extractor's reported default selectedLanguage
    // 3. First available extracted language
    const preferredLang =
      selectedLanguageRef.current ||
      resumeLanguage ||
      (id ? useHistoryStore.getState().getHistoryItem(id, locationState?.title)?.selectedLanguage : undefined);

    let chosenLang = '';
    if (preferredLang && extractedLangs.length > 0) {
      const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
      const pref = norm(preferredLang);
      // The exact track first, then the same language under another studio's name ("Russian (SET Russia)").
      const match = extractedLangs.find((l: any) => norm(l?.language) === pref)
        || extractedLangs.find((l: any) => norm(l?.language).split(' (')[0] === pref.split(' (')[0]);
      if (match) {
        chosenLang = match.language;
      }
    }

    if (!chosenLang) {
      // A language this server does not have must not be kept: the player reloaded for ever looking for it.
      chosenLang = res.selectedLanguage || extractedLangs[0]?.language || (preferredLang ? String(preferredLang) : '');
    }

    setSelectedLanguage(chosenLang);
    if (chosenLang) {
      selectedLanguageRef.current = chosenLang;
      if (id) {
        useHistoryStore.getState().updateItem(String(id), { selectedLanguage: chosenLang });
      }
    }

    setSubtitles(res.subtitles || []);
    appliedProviderRef.current = fromProviderId;
    setIsExtracting(false);
    setExtractError(null);
  };
  const applyResultRef = useRef(applyStreamResult);
  applyResultRef.current = applyStreamResult;

  // Builds the extraction request for one provider (same params the single-server path uses).
  const extractFor = async (p: any, runId?: string, priority?: number) => {
    const template = mediaType === 'tv' ? (p.tvUrl || p.movieUrl) : p.movieUrl;
    const isImdb = typeof id === 'string' && id.startsWith('tt');
    const effectiveTmdbId = isImdb ? (await tmdbIdPromiseRef.current) : (Number(id) || 0);
    const passedImdbId = locationState?.imdbId || searchParams.get('imdbId') || (isImdb ? id : undefined);
    const embedUrl = buildEmbedUrl(template, { tmdbId: effectiveTmdbId, imdbId: passedImdbId, season, episode });
    return fetchProviderStream({
      providerId: p.id,
      tmdbId: effectiveTmdbId,
      type: mediaType,
      season,
      episode,
      embedUrl,
      imdbId: passedImdbId,
      runId,
      priority,        // 0 = highest (preferred/resume first, then list order); natives queue by it
    });
  };
  const extractForRef = useRef(extractFor);
  extractForRef.current = extractFor;
  const selectedIdRef = useRef<string | undefined>(undefined);
  selectedIdRef.current = provider?.id;

  /**
   * Parallel server search. Up to PARALLEL_SERVER_LIMIT servers are extracted at once (queue in
   * priority order: the saved/selected server first, then list order) and every extraction is
   * PROBED natively - a stream only counts once it is really playable, so servers that return
   * URLs on dead hosts can no longer win. The winner is the highest-priority server that passed:
   * a lower-priority one that passes first waits up to RACE_GRACE_MS (RACE_MAX_WAIT_MS overall)
   * for better servers, so the server that used to play for a title is not overtaken by a
   * faster but worse one. On a win, in-flight losers are cancelled natively.
   */
  const startServerRace = useCallback((preferredId?: string, stickyResume = false, preferredIsExplicit = false) => {
    if (raceRunningRef.current) return;
    // Servers whose stream already failed to PLAY for this title are not offered again.
    const list = providers.filter(p => p.enabled && p.id !== 'vidking' && !playbackFailedRef.current.has(p.id));
    if (list.length === 0) {
      setAllServersFailed(true);
      setIsExtracting(false);
      return;
    }
    const runId = ++raceIdRef.current;
    // A search started before the player opened (title page) or while the previous episode neared
    // its end is ADOPTED: its per-server results feed this same race, nothing is extracted twice.
    abortInFlight(false);                          // never leave an older run behind
    const adopted = adoptPrefetch(titleKeyRef.current);
    const nativeRunId = adopted ? adopted.runId : newNativeRunId('race');
    adoptedSearchRef.current = adopted;
    nativeRunRef.current = nativeRunId;
    if (adopted) console.warn(`[ParallelSearch] adopting the search started ${Date.now() - adopted.startedAt}ms ago (${adopted.done}/${adopted.total} servers already answered)`);
    // 'quality': the servers that carry the better encodes go first as a block, so the race only
    // reaches the rest if none of them has the title at all.
    if (streamPreferenceRef.current === 'quality') {
      const rank = (p: any) => {
        const i = QUALITY_FIRST_SERVERS.indexOf(p.id);
        return i < 0 ? QUALITY_FIRST_SERVERS.length : i;
      };
      list.sort((a, b) => rank(a) - rank(b));
    }
    const ordered = preferredId
      ? [...list.filter(p => p.id === preferredId), ...list.filter(p => p.id !== preferredId)]
      : list;
    const total = ordered.length;
    const stale = () => raceIdRef.current !== runId || nativeRunRef.current !== nativeRunId;
    const t0 = Date.now();

    raceRunningRef.current = true;
    loadStreamLockRef.current = null;              // the search takes over from any single-server load
    // Nothing is on screen from here on. Without this, a server that had played before and won again
    // was taken for already loaded, and the page stayed on "Playing from X" for good.
    appliedProviderRef.current = null;
    setStreamUrls([]);
    setLanguages([]);
    setSubtitles([]);
    setIsExtracting(true);
    setExtractError(null);
    const init: Record<string, ServerStatus> = {};
    ordered.forEach(p => { init[p.id] = 'queued'; });
    writeStatuses(init);
    setRaceProgress({ done: 0, total });

    // Resume: the server that played this title/episode last time is tried ON ITS OWN first; the other
    // servers only start if it fails (or takes more than RESUME_SOLO_MS). No re-checking all servers.
    let resolveFirst: () => void = () => {};
    const firstSettled: Promise<void> = stickyResume && total > 1
      ? Promise.race([new Promise<void>(r => { resolveFirst = r; }), new Promise<void>(r => setTimeout(r, RESUME_SOLO_MS))])
      : Promise.resolve();

    let checked = 0;                               // servers fully resolved (extracted + probed)
    let chosen = false;
    let next = 0;
    let firstPassAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    const passed = new Map<string, any>();         // probe-passed results by provider id
    // The probe runs in the main process with plain HTTP, so it cannot always reach what the player
    // can (token/session-bound CDNs). A server that extracted real streams but failed the probe is
    // kept here and used when nothing passes, instead of declaring every server dead.
    const unproven = new Map<string, any>();
    const unresolved = (pid: string) => {
      const st = serverStatusRef.current[pid];
      return st === 'queued' || st === 'trying';
    };

    const choose = (idx: number, why: string) => {
      if (chosen || stale()) return;
      chosen = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
      const p = ordered[idx];
      const res = passed.get(p.id);
      raceRunningRef.current = false;
      setRaceProgress(null);
      console.warn(`[ParallelSearch] chose ${p.name} (priority ${idx + 1}/${total}) after ${Date.now() - t0}ms: ${why}`);
      passed.forEach((r, pid) => resultCacheRef.current.set(pid, r));
      abortInFlight();                             // stop losers; their 'trying' -> 'queued'
      if (selectedIdRef.current === p.id) {
        applyResultRef.current(res, p.id);
      } else {
        selectProvider(p.id);                      // loadStream consumes the cached result
      }
    };

    /**
     * The search is over and nothing passed the probe. Rather than give up, hand the player the
     * highest-priority server that did return streams and let its own mirror failover decide
     * (pre-parallel behaviour); with nothing extracted at all, show the recovery screen.
     */
    const settle = (why: string) => {
      if (chosen || stale()) return;
      const fallbackIdx = ordered.findIndex(q => unproven.has(q.id));
      if (fallbackIdx >= 0) {
        const q = ordered[fallbackIdx];
        passed.set(q.id, unproven.get(q.id));
        setStatus(q.id, 'ok');
        choose(fallbackIdx, `${why}; using the best extracted stream`);
        return;
      }
      if (timer) { clearTimeout(timer); timer = null; }
      if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
      raceRunningRef.current = false;
      setRaceProgress(null);
      console.warn(`[ParallelSearch] ${why}`);
      ordered.forEach(p => { if (unresolved(p.id)) setStatus(p.id, 'failed'); });
      abortInFlight();                             // nothing outstanding is worth waiting for now
      setAllServersFailed(true);
      setIsExtracting(false);
      setExtractError(null);
    };

    // Nothing below can run if a server never answers at all, so the whole search is also bounded.
    hardTimer = setTimeout(() => {
      hardTimer = null;
      if (chosen || stale()) return;
      if (passed.size > 0) { evaluate(); return; }
      settle(`search timed out after ${Math.round(RACE_HARD_DEADLINE_MS / 1000)}s (${checked}/${total} servers answered)`);
    }, RACE_HARD_DEADLINE_MS);

    // Pick the best probe-passed server now, or wait (bounded) for higher-priority ones.
    const evaluate = () => {
      if (chosen || stale() || passed.size === 0) return;

      // 'speed': the first stream that plays is the answer. Nothing is held back for a server
      // that might turn out to look slightly better.
      if (streamPreferenceRef.current === 'speed') {
        let firstIdx = -1;
        ordered.forEach((p, i) => { if (firstIdx < 0 && passed.has(p.id)) firstIdx = i; });
        if (firstIdx >= 0) { choose(firstIdx, 'first playable server (speed preference)'); return; }
      }

      let best = -1;
      ordered.forEach((p, i) => { if (best < 0 && passed.has(p.id)) best = i; });

      // 'balanced': once more than one server has passed, prefer the one that MEASURABLY delivers
      // the most data per pixel rather than the one that merely got there first. Servers whose
      // quality could not be measured keep their list position and are never pushed below a
      // measured one on the strength of a number they never reported.
      if (streamPreferenceRef.current === 'balanced' && passed.size > 1) {
        let bestScore = -1, bestQualityIdx = -1;
        ordered.forEach((p, i) => {
          if (!passed.has(p.id)) return;
          const q = qualityRef.current.get(p.id);
          if (!q || !q.plausible || !(q.height > 0)) return;   // 0x0: a dead mirror, not a measurement
          if (q.bitrate > bestScore) { bestScore = q.bitrate; bestQualityIdx = i; }
        });
        if (bestQualityIdx >= 0 && bestQualityIdx !== best) {
          const q = qualityRef.current.get(ordered[bestQualityIdx].id)!;
          choose(bestQualityIdx, `best measured quality (${(q.bitrate / 1e6).toFixed(1)} Mbps, ${q.height}p)`);
          return;
        }
      }

      const betterPending = ordered.slice(0, best).some(p => unresolved(p.id));
      if (!betterPending) { choose(best, 'highest-priority server that works'); return; }
      const now = Date.now();
      // Hold a working stream back only as long as what is still pending ahead of it deserves:
      // the user's own saved/selected server (ordered[0]) gets the full grace, bare list order
      // gets a short one.
      const waitingForChosenServer =
        preferredIsExplicit && !!preferredId && best > 0 && unresolved(ordered[0].id);
      const graceMs = waitingForChosenServer ? RACE_GRACE_MS : RACE_LIST_GRACE_MS;
      const deadline = Math.min((firstPassAt ?? now) + graceMs, t0 + RACE_MAX_WAIT_MS);
      if (now >= deadline) {
        choose(best, waitingForChosenServer
          ? 'grace expired waiting for the selected server'
          : 'grace expired waiting for higher-priority servers');
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; evaluate(); }, deadline - now);
    };

    const runOne = async (p: any, idx: number) => {
      setStatus(p.id, 'trying');
      const tExtract = Date.now();
      const pre = adopted?.outcome(p.id);          // already searched (or being searched) before this race
      let res: any;
      if (!pre) {
        try {
          res = await extractForRef.current(p, nativeRunId, idx);
        } catch (e: any) {
          res = { success: false, error: e?.message || 'Stream extraction error' };
        }
      }
      const preOut = pre ? await pre : undefined;
      if (chosen || stale()) return;
      if (preOut) res = preOut.res;
      const extractMs = preOut ? preOut.extractMs : Date.now() - tExtract;
      let ok = preOut ? preOut.ok : !!(res && res.success && res.streamUrls && res.streamUrls.length > 0);
      let probeMs = preOut ? preOut.probeMs : 0;
      let why = preOut ? preOut.why : (ok ? '' : (res?.error || 'no stream'));
      if (preOut?.unproven) unproven.set(p.id, res);
      if (ok && !preOut) {
        const pr = await probeStream(res, p.id === 'vidzee' ? 9000 : undefined);   // VidZee's first segment takes 6.5-7.5 s
        probeMs = pr.ms;
        if (!pr.ok) { ok = false; why = `probe failed: ${pr.reason || 'unreachable'}`; unproven.set(p.id, res); }
        else applyProbeOrder(res, pr);
      }
      if (chosen || stale()) return;
      checked++;
      setRaceProgress({ done: checked, total });
      setStatus(p.id, ok ? 'ok' : 'failed');
      console.info(`[ParallelSearch] ${p.name} (#${idx + 1}) extract ${extractMs}ms probe ${probeMs}ms -> ${ok ? 'PLAYABLE' : 'rejected (' + why + ')'}`);
      if (ok) {
        passed.set(p.id, res);
        if (firstPassAt === null) firstPassAt = Date.now();
        evaluate();
        // 'balanced' ranks winners by what they really deliver, so measure in the background and
        // re-evaluate when the number lands. This runs AFTER evaluate() and never blocks it: if a
        // decision is already due, quality simply does not get a vote. 'speed' never measures at
        // all, and 'quality' has already expressed its preference through the server order.
        if (streamPreferenceRef.current === 'balanced' && !chosen) {
          measureStreamQuality(res).then((q) => {
            if (!q || chosen || stale()) return;
            qualityRef.current.set(p.id, q);
            console.info(`[ParallelSearch] ${p.name} measured ${(q.bitrate / 1e6).toFixed(2)} Mbps at ${q.width}x${q.height} (bpp ${q.bpp.toFixed(3)}${q.plausible ? '' : ', OVERSTATED'})`);
            evaluate();
          }).catch(() => {});
        }
        return;
      }
      if (passed.size > 0) { evaluate(); return; }   // a rejected higher-priority server may unblock the best one
      if (checked >= total) settle('All servers exhausted');
    };

    const worker = async () => {
      while (!chosen && !stale()) {
        const idx = next++;
        if (idx >= total) return;
        if (idx > 0) await firstSettled;           // sticky resume: wait for the saved server
        if (chosen || stale()) return;
        await runOne(ordered[idx], idx);
        if (idx === 0) resolveFirst();
      }
    };
    Array.from({ length: Math.min(PARALLEL_SERVER_LIMIT, total) }, () => worker());
  }, [providers, selectProvider, setStatus, writeStatuses, abortInFlight]);

  const loadStream = useCallback(async () => {
    if (!id || !provider) return;
    // One load per server and title. A pick of ANOTHER server replaces a load still under way; it
    // used to be ignored until the first one had finished.
    const loadKey = [provider.id, mediaType, id, season, episode].join('|');
    if (loadStreamLockRef.current === loadKey) return;

    // Auto-failover mode: search servers in parallel instead of one after another.
    // (Watch-party guests follow the host's server, so they keep the sequential path.)
    const isWpGuest = wpStoreRef.current.roomId !== null && !wpStoreRef.current.isHost;
    if (isAutoFailoverRef.current && !isWpGuest) {
      const cached = resultCacheRef.current.get(provider.id);
      if (cached) {
        if (appliedProviderRef.current !== provider.id) {
          applyResultRef.current(cached, provider.id);
        }
        return;
      }
      if (!raceRunningRef.current) {
        const saved = !userManuallySelectedRef.current ? resumeMatchRef.current : null;
        // The solo try (RESUME_SOLO_MS) is only for a server saved for THIS episode/movie. A show's
        // server saved from another episode still goes first, but everything else starts with it:
        // waiting on it alone cost 13 s when it failed slowly on the next episode.
        const sticky = !!saved && isMatchingHistoryRef.current && !stickyUsedRef.current;
        stickyUsedRef.current = true;
        // Order of preference: this title's own saved server, then a server picked by hand this
        // playback, then `provider.id`, the server that last played (as v1.0.56 did). That last
        // one is only a head start: it is tried first and wins at once if it plays, but it is NOT
        // sticky (no solo wait) and NOT explicit (short list grace), so a server lacking this title
        // fails fast and the race carries on. Dropping it made every fresh title search from cold.
        const preferredId = saved
          ? saved.id
          : provider.id !== 'vidking'
            ? provider.id
            : undefined;
        // Did anyone actually ASK for this server, or is it just providers[0]? Only a resume match
        // or a manual pick is worth making a proven-working server wait (see RACE_GRACE_MS).
        const preferredIsExplicit = !!saved || userManuallySelectedRef.current;
        startServerRace(preferredId, sticky, preferredIsExplicit);
      }
      return;
    }

    loadStreamLockRef.current = loadKey;
    const replaced = () => loadStreamLockRef.current !== loadKey;

    /**
     * A hand-picked server failing is not the end of the road. Only ONE server was ever checked in
     * that case, so dropping the viewer on the "could not extract" screen hides the ten servers that
     * were never tried. Fall back into the parallel search instead; the error screen is only right
     * once the race itself has exhausted every server (`allServersFailed`).
     */
    const fallbackToParallelSearch = (message: string) => {
      const remaining = providers.filter(p => p.enabled && p.id !== 'vidking' && p.id !== provider.id);
      if (remaining.length === 0) {
        setExtractError(message);
        setIsExtracting(false);
        return;
      }
      console.warn(`[Player] ${provider.name} failed after a manual pick — searching the remaining servers`);
      isAutoFailoverRef.current = true;       // back to auto mode so the race owns the decision
      userManuallySelectedRef.current = false; // their pick is dead; do not keep privileging it
      setExtractError(null);
      setIsExtracting(true);
      startServerRace(undefined, false, false);
    };

    try {
      appliedProviderRef.current = null;
      setStreamUrls([]);
      setLanguages([]);
      setSubtitles([]);
      setIsExtracting(true);
      setExtractError(null);
      setStatus(provider.id, 'trying');

      if (provider.id === 'vidking') {
        if (isAutoFailoverRef.current) {
          tryNextProvider();
        } else {
          fallbackToParallelSearch(`Server ${provider.name} is currently unavailable.`);
        }
        return;
      }

      const template = mediaType === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
      const isImdb = typeof id === 'string' && id.startsWith('tt');
      const effectiveTmdbId = isImdb ? (await tmdbIdPromiseRef.current) : (Number(id) || 0);
      const passedImdbId = locationState?.imdbId || searchParams.get('imdbId') || (isImdb ? id : undefined);
      const embedUrl = buildEmbedUrl(template, { tmdbId: effectiveTmdbId, imdbId: passedImdbId, season, episode });

      const res = await fetchProviderStream({
        providerId: provider.id,
        tmdbId: effectiveTmdbId,
        type: mediaType,
        season,
        episode,
        embedUrl,
        imdbId: passedImdbId,
      });
      if (replaced()) return;

      if (res.success && res.streamUrls && res.streamUrls.length > 0) {
        // A hand-picked server skipped the playability check, so a dead link (placeholder image
        // instead of video, 403/502 on its files) was only noticed after the player's own timeouts.
        // Only definite verdicts send it away; a timeout or network error still goes to the player,
        // because some servers only answer the player itself.
        if (!isAutoFailoverRef.current) {
          const pr = await probeStream(res, provider.id === 'vidzee' ? 9000 : undefined);
          if (replaced()) return;
          if (!pr.ok && /placeholder|HTTP [45]\d\d|HTML|web page|empty|no segments|not a playlist/i.test(pr.reason || '')) {
            console.warn(`[Player] ${provider.name} returned a dead stream (${pr.reason}) after a manual pick`);
            setStatus(provider.id, 'failed');
            playbackFailedRef.current.add(provider.id);
            fallbackToParallelSearch(`${provider.name} has no working stream (${pr.reason}).`);
            return;
          }
          if (pr.ok) applyProbeOrder(res, pr);
        }
        setStatus(provider.id, 'ok');
        applyResultRef.current(res, provider.id);
      } else {
        console.warn(`[Player] Extraction failed for ${provider.name}:`, res.error);
        setStatus(provider.id, 'failed');
        if (isAutoFailoverRef.current) {
          tryNextProvider();
        } else {
          fallbackToParallelSearch(res.error || `Failed to extract stream from ${provider.name}.`);
        }
      }
    } catch (e: any) {
      if (replaced()) return;
      console.warn(`[Player] Extraction error for ${provider.name}:`, e);
      setStatus(provider.id, 'failed');
      if (isAutoFailoverRef.current) {
        tryNextProvider();
      } else {
        fallbackToParallelSearch(e.message || 'Stream extraction error');
      }
    } finally {
      if (!replaced()) loadStreamLockRef.current = null;
    }
  }, [id, mediaType, season, episode, provider, providers, tryNextProvider, startServerRace, setStatus]);

  /**
   * `downloads` gets a new array identity on every progress tick of every download, so subscribing
   * to it re-rendered the whole player several times a second during a batch download — and in
   * offline mode re-ran the effect below, which handed setStreamUrls a fresh array literal and so
   * rebuilt the video source: the episode you were watching visibly refreshed while later episodes
   * were being written. Nothing here cares about progress, only about which downloads are finished,
   * so subscribe to a signature of the completed set and read the array itself non-reactively — a
   * completion changes the signature, which re-renders and re-reads it.
   */
  const completedKey = useDownloadStore(s =>
    s.downloads.map(d => (d.status === 'completed' ? d.key : '')).join('|'),
  );
  const allDownloads = useDownloadStore.getState().downloads;

  // In offline mode: serve the local file directly + load downloaded language & local subtitles
  useEffect(() => {
    if (!isOfflineMode || !localFile) return;
    // Convert local path to a file:// URL that the video element can use
    const fileUrl = localFile.startsWith('file://') ? localFile : `file://${localFile}`;
    // Keep the previous array when the file has not changed: a new literal is a new identity, which
    // reaches CustomVideoPlayer as a new activeStreamUrl and rebuilds the video source mid-playback.
    setStreamUrls(prev => (prev.length === 1 && prev[0] === fileUrl ? prev : [fileUrl]));
    setIsExtracting(false);
    setExtractError(null);

    const dlMatch = allDownloads.find(d =>
      d.status === 'completed' &&
      ((d.localPath && d.localPath === localFile) ||
        (String(d.tmdbId) === String(id) &&
          d.media_type === mediaType &&
          (mediaType === 'movie' || (d.season === season && d.episode === episode))))
    );
    const offlineLang = locationState?.selectedLanguage || locationState?.language || dlMatch?.language || '';
    if (offlineLang) {
      setLanguages([{ language: offlineLang, url: fileUrl }]);
      setSelectedLanguage(offlineLang);
      selectedLanguageRef.current = offlineLang;
    } else {
      setLanguages([]);
    }

    // Load local subtitle file if provided
    const tracks = locationState?.subtitleTracks;
    const subPath = locationState?.subtitlePath;
    if (tracks && tracks.length > 0) {
      // Every track saved with the download; the player's subtitle menu switches between them.
      setSubtitles(tracks.map((t) => ({
        label: t.label,
        lang: t.lang || 'en',
        url: /^(https?:|file:)/i.test(t.path) ? t.path : `file://${t.path}`,
      })));
    } else if (subPath) {
      // A remote url (older downloads stored only that) must stay as-is; prefixing it with
      // file:// produced "file://https://…", which neither fetch nor the main process can open.
      const subUrl = /^(https?:|file:)/i.test(subPath) ? subPath : `file://${subPath}`;
      setSubtitles([{ label: 'Subtitles', lang: 'en', url: subUrl }]);
    } else {
      setSubtitles([]);
    }
  }, [isOfflineMode, localFile, locationState?.subtitlePath, locationState?.subtitleTracks, locationState?.selectedLanguage, locationState?.language, completedKey, id, mediaType, season, episode]);

  useEffect(() => {
    if (isOfflineMode) return; // skip online extraction for offline content
    if (notYetOut) return;     // not aired yet: nothing to find, so nothing is searched
    if (!fallbackToIframe && !allServersFailed) {
      loadStream();
    }
  }, [loadStream, fallbackToIframe, allServersFailed, isOfflineMode, notYetOut]);

  // The gate can answer after a race has already begun (deep link with no date passed in).
  // Drop that race the moment the date says the episode is not out.
  useEffect(() => {
    if (!notYetOut) return;
    cancelRace();
    setIsExtracting(false);
    setExtractError(null);
    setFallbackToIframe(false);
  }, [notYetOut, cancelRace]);

  // Live playback position captured from the embedded player's postMessage
  // events. Seeded with the transferred progress so a takeover chain
  // (phone → laptop → phone) never loses the position.
  const progressRef = useRef(resumeProgress > 0 ? resumeProgress : 0);
  const durationRef = useRef(0);
  const lastBroadcastTimeRef = useRef(0);
  const lastBroadcastProgressRef = useRef(0);

  // Reset captured position when the media / episode changes
  useEffect(() => {
    progressRef.current = resumeProgress > 0 ? resumeProgress : 0;
    durationRef.current = savedEpisodeData?.duration && savedEpisodeData.duration > 0 ? savedEpisodeData.duration : 0;
    lastBroadcastTimeRef.current = 0;
    lastBroadcastProgressRef.current = resumeProgress > 0 ? resumeProgress : 0;
  }, [id, mediaType, season, episode, resumeProgress, savedEpisodeData]);

  // ─── Watch Party sync ──────────────────────────────────────────────────
  const wpStore = useWatchPartyStore();
  const isWPActive = wpStore.roomId !== null;
  const wpStoreRef = useRef(wpStore);
  const lastHostSyncRef = useRef(0);
  // Party media id: TMDB number, or the IMDb string as-is (Number('tt123') would be NaN)
  const partyMediaId: number | string = typeof id === 'string' && id.startsWith('tt') ? id : Number(id);
  wpStoreRef.current = wpStore;

  // Host: push playback state to the room on mount and every 2s
  useEffect(() => {
    if (!isWPActive || !wpStore.isHost) return;

    wpStore.updateRoomState({
      tmdbId: partyMediaId,
      mediaType,
      season,
      episode,
      server: selectedProviderId,
      timestamp: progressRef.current,
    });

    const interval = setInterval(() => {
      wpStoreRef.current.updateRoomState({
        timestamp: progressRef.current,
      });
    }, 2_000);

    return () => clearInterval(interval);
  }, [isWPActive, wpStore.isHost, id, mediaType, season, episode, selectedProviderId]);

  // Guest: follow host media, season, episode, and server changes immediately
  useEffect(() => {
    if (!isWPActive || wpStore.isHost) return;
    if (!wpStore.tmdbId) return;

    // Media change (host switched to another movie/series)
    if (String(wpStore.tmdbId) !== String(id) || (wpStore.mediaType && wpStore.mediaType !== mediaType)) {
      const targetType = wpStore.mediaType || 'movie';
      const targetId = wpStore.tmdbId;
      const targetSeason = wpStore.season || 1;
      const targetEpisode = wpStore.episode || 1;
      const t = Math.floor(wpStore.timestamp || 0);
      console.info(`[WatchParty] Host switched media -> guest navigating to ${targetType} ${targetId}`);
      navigate(
        `/play/${targetType}/${targetId}${targetType === 'tv' ? `?season=${targetSeason}&episode=${targetEpisode}` : ''}${t > 0 ? `${targetType === 'tv' ? '&' : '?'}progress=${t}` : ''}`,
        { replace: true }
      );
      return;
    }

    // Season or episode change (TV show)
    if (mediaType === 'tv' && (wpStore.season !== season || wpStore.episode !== episode)) {
      const t = Math.floor(wpStore.timestamp || 0);
      console.info(`[WatchParty] Host switched episode -> guest navigating to S${wpStore.season} E${wpStore.episode}`);
      navigate(`/play/tv/${id}?season=${wpStore.season}&episode=${wpStore.episode}${t > 0 ? `&progress=${t}` : ''}`, { replace: true });
      return;
    }

    // Server change
    if (wpStore.server && wpStore.server !== selectedProviderId) {
      console.info(`[WatchParty] Host switched server to ${wpStore.server} -> guest following`);
      selectProvider(wpStore.server);
    }

    // Language change
    if (wpStore.language && wpStore.language !== selectedLanguageRef.current) {
      console.info(`[WatchParty] Host switched language to ${wpStore.language} -> guest following`);
      handleLanguageChange(wpStore.language);
    }
  }, [
    isWPActive,
    wpStore.isHost,
    wpStore.tmdbId,
    wpStore.mediaType,
    wpStore.season,
    wpStore.episode,
    wpStore.server,
    wpStore.language,
    id,
    mediaType,
    season,
    episode,
    selectedProviderId,
    navigate,
    selectProvider,
    handleLanguageChange,
  ]);

  // IMDb ids ('tt…') must stay strings: Number('tt0903747') is NaN and made the lookup fail,
  // which left the season list at "Season 1" for shows opened via IMDb.
  // Captions, independent of the winning server. Sniffer-based providers return no subtitle tracks
  // of their own, so a title with 20+ available tracks could end up with an empty captions list.
  // When a stream is playing and nothing came with it, ask the native layer directly.
  const subsAskedRef = useRef('');
  useEffect(() => {
    if (isOfflineMode || subtitles.length > 0 || streamUrls.length === 0) return;
    const key = `${id}:${mediaType}:${season}:${episode}`;
    if (subsAskedRef.current === key) return;
    subsAskedRef.current = key;
    let live = true;
    (async () => {
      const isImdbId = typeof id === 'string' && id.startsWith('tt');
      const subs = await fetchSubtitlesForTitle({
        tmdbId: isImdbId ? await tmdbIdPromiseRef.current : (Number(id) || 0),
        imdbId: locationState?.imdbId || searchParams.get('imdbId') || (isImdbId ? (id as string) : undefined),
        type: mediaType === 'tv' ? 'tv' : 'movie',
        season,
        episode,
      });
      if (!live || subs.length === 0) return;
      console.warn(`[Player] Loaded ${subs.length} subtitle track(s) independently of the server`);
      setSubtitles(prev => (prev.length > 0 ? prev : subs));
    })();
    return () => { live = false; };
  }, [id, mediaType, season, episode, subtitles.length, streamUrls.length, isOfflineMode]);

  // Intro / credits markers (desktop only). Missing data is normal: no markers, no buttons.
  useEffect(() => {
    if (!PROJECTOR_UI || isOfflineMode) { setSegments([]); return; }
    let live = true;
    setSegments([]);
    fetchSegments({ id: partyMediaId, mediaType: mediaType === 'tv' ? 'tv' : 'movie', season, episode }).then(r => { if (live) setSegments(r); });
    return () => { live = false; };
  }, [partyMediaId, mediaType, season, episode, isOfflineMode]);

  const detailsId: number | string = typeof id === 'string' && id.startsWith('tt') ? id : Number(id);

  // Fetch show metadata to know how many seasons/episodes exist
  useEffect(() => {
    if (mediaType !== 'tv' || !id) return;
    fetchMovieDetails(detailsId, 'tv').then(data => {
      if (!data) return;
      setTotalSeasons(data.number_of_seasons ?? 1);
      const seasonData = data.seasons?.find((s: any) => s.season_number === season);
      setEpisodeCount(seasonData?.episode_count ?? 20);
    });
  }, [id, mediaType, season]);

  // Release gate: confirm the air/release date of exactly this episode or film. Offline playback
  // is never gated — a downloaded file in hand beats whatever TMDB says about dates.
  useEffect(() => {
    if (!id || isOfflineMode) { setUnreleasedDate(null); return; }
    let live = true;
    const seed = isUnreleased(locationState?.airDate) ? (locationState?.airDate as string) : null;
    setUnreleasedDate(seed);

    const lookup = mediaType === 'tv'
      ? fetchSeasonDetails(detailsId, season).then((d: any) =>
          d?.episodes?.find((e: any) => e.episode_number === episode)?.air_date as string | undefined)
      : fetchMovieDetails(detailsId, 'movie').then((d: any) => d?.release_date as string | undefined);

    lookup
      .then(date => { if (live) setUnreleasedDate(isUnreleased(date) ? (date as string) : null); })
      .catch(() => { /* unknown date never blocks playback */ });

    return () => { live = false; };
  }, [id, detailsId, mediaType, season, episode, isOfflineMode, locationState?.airDate]);

  // ─── Continuity heartbeat ──────────────────────────────────────────────
  // Fetch metadata and broadcast playback state to linked devices.
  useEffect(() => {
    if (!id) return;
    // The title is what lets watch history save at all (see the history effect below), so a
    // failed lookup must not leave it blank: regional titles TMDB does not carry, or a flaky
    // network at the moment playback opens, used to mean the title never reached Continue
    // Watching. Retry a few times, and never overwrite a title we already have with an empty one.
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      fetchMovieDetails(detailsId, mediaType).then(data => {
        if (!live) return;
        if (!data) {
          if (n < 4) timer = setTimeout(() => attempt(n + 1), 2500 * (n + 1));
          return;
        }
        const t = data.title || data.name;
        if (t) setMovieTitle(t);
        const poster = data.poster_path || data.backdrop_path;
        if (poster) setPosterPath(poster);
        if (data.backdrop_path) setBackdropPath(data.backdrop_path);
      }).catch(() => {
        if (live && n < 4) timer = setTimeout(() => attempt(n + 1), 2500 * (n + 1));
      });
    };
    attempt(0);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [id, mediaType]);


  // ─── Watch party: quality sync (host → guests) ────────────────────────
  const preferredQuality = usePlayerPreferencesStore(s => s.preferredQuality);
  useEffect(() => {
    if (isWPActive && wpStoreRef.current.isHost && wpStoreRef.current.quality !== preferredQuality) {
      wpStoreRef.current.updateRoomState({ quality: preferredQuality });
    }
  }, [isWPActive, preferredQuality]);
  useEffect(() => {
    if (!isWPActive || wpStore.isHost || wpStore.quality == null) return;
    const q = wpStore.quality === 'auto' ? 'auto' : Number(wpStore.quality);
    if (q !== usePlayerPreferencesStore.getState().preferredQuality) {
      usePlayerPreferencesStore.getState().setPreferredQuality(q as any);
    }
  }, [isWPActive, wpStore.isHost, wpStore.quality]);

  // ─── Watch history (localStorage only) ─────────────────────────────────
  // Save progress + selected server every 5s and on unmount so the History
  // tab can resume exactly where playback stopped.
  const addToHistory = useHistoryStore(s => s.addToHistory);
  useEffect(() => {
    // Fall back to the title already on file (or passed in), so an episode whose metadata lookup
    // is slow or failed still records its progress instead of vanishing from history.
    if (!id) return;
    const titleForHistory = movieTitle
      || locationState?.title
      || useHistoryStore.getState().getHistoryItem(id)?.title
      || '';
    if (!titleForHistory) return;

    const save = () => {
      const curProg = Math.floor(progressRef.current);
      const curDur = Math.floor(durationRef.current);
      const finalProg = curProg > 0 ? curProg : resumeProgress;
      const finalDur = curDur > 0 ? curDur : (savedEpisodeData?.duration || 0);

      // Save to standalone localStorage for unbreakable persistence per episode
      if (finalProg > 0 || finalDur > 0) {
        try {
          const lKey = mediaType === 'tv' ? `watch_prog_${id}_${epKey}` : `watch_prog_${id}_movie`;
          localStorage.setItem(lKey, JSON.stringify({ progress: finalProg, duration: finalDur, lastWatchedAt: Date.now() }));
        } catch (e) {}
      }

      addToHistory({
        id: String(id),
        type: mediaType,
        title: titleForHistory,
        thumbnail: posterPath || locationState?.poster || '',
        backdrop: backdropPath || undefined,
        progress: finalProg,
        duration: finalDur,
        seasonNumber: mediaType === 'tv' ? season : undefined,
        episodeNumber: mediaType === 'tv' ? episode : undefined,
        selectedProvider: isOfflineMode ? historyItem?.selectedProvider : provider?.name,
        selectedProviderId: isOfflineMode ? historyItem?.selectedProviderId : (provider?.id || selectedProviderId),
        selectedProviderIndex: isOfflineMode ? historyItem?.selectedProviderIndex : providers.findIndex(p => p.id === (provider?.id || selectedProviderId)),
        selectedMirror: isOfflineMode ? historyItem?.selectedMirror : currentMirrorRef.current,
        selectedLanguage: (selectedLanguageRef.current || selectedLanguage || historyItem?.selectedLanguage) || undefined,
      });
    };

    save(); // record immediately (so even instant exits appear in history)
    const interval = setInterval(save, 5_000);
    return () => {
      clearInterval(interval);
      save(); // final position on unmount / episode change
    };
  }, [id, mediaType, season, episode, movieTitle, posterPath, selectedProviderId, provider, providers, resumeProgress, selectedLanguage, epKey, savedEpisodeData]);

  // ── Offline season/episode data from download store ───────────────────────
  // When in offline mode, only show seasons/episodes that have been downloaded
  const offlineSeasonEpisodes = useMemo(() => {
    if (!isOfflineMode || mediaType !== 'tv') return null;
    // Group completed downloads for this title by season
    const map = new Map<number, number[]>();
    for (const dl of allDownloads) {
      if (
        dl.status === 'completed' &&
        dl.localPath &&
        dl.media_type === 'tv' &&
        String(dl.tmdbId) === String(id) &&
        dl.season != null &&
        dl.episode != null
      ) {
        if (!map.has(dl.season)) map.set(dl.season, []);
        map.get(dl.season)!.push(dl.episode);
      }
    }
    // Sort season numbers and episodes within each season
    const sorted = new Map(
      Array.from(map.entries())
        .sort(([a], [b]) => a - b)
        .map(([s, eps]) => [s, eps.sort((a, b) => a - b)])
    );
    return sorted;
  }, [isOfflineMode, completedKey, id, mediaType]);

  // Download quality label for offline pill
  const offlineQuality = useMemo(() => {
    if (!isOfflineMode) return null;
    const dl = allDownloads.find(d =>
      d.status === 'completed' &&
      String(d.tmdbId) === String(id) &&
      (mediaType === 'movie' || (d.season === season && d.episode === episode))
    );
    return dl?.quality || locationState?.quality || null;
  }, [isOfflineMode, completedKey, id, mediaType, season, episode, locationState?.quality]);

  // Navigate to a different downloaded episode, carrying localFile in state
  const gotoOfflineEpisode = useCallback((s: number, ep: number) => {
    const dl = allDownloads.find(d =>
      d.status === 'completed' &&
      d.localPath &&
      d.media_type === 'tv' &&
      String(d.tmdbId) === String(id) &&
      d.season === s &&
      d.episode === ep
    );
    if (!dl?.localPath) return;
    navigate(`/play/tv/${id}?season=${s}&episode=${ep}`, {
      replace: true,
      state: {
        ...locationState,
        localFile: dl.localPath,
        quality: dl.quality,
        selectedLanguage: dl.language,
        language: dl.language,
        subtitlePath: dl.subtitleLocalPath || dl.subtitleUrl,
        subtitleTracks: dl.subtitleTracks,
      },
    });
    setShowSeasons(false);
    setShowEpisodes(false);
  }, [completedKey, id, navigate, locationState]);

  // ─── "Next Episode" overlay (TV only) ──────────────────────────────────
  // Appears during the last minute of an episode. Provider-agnostic: driven
  // by the captured progress/duration postMessage events, not any specific
  // player API. Hidden if the provider never reports a duration.
  const [showNextEp, setShowNextEp] = useState(false);
  // In offline mode: only show Next Ep if the next episode is actually downloaded
  const hasNextEpisode = useMemo(() => {
    if (mediaType !== 'tv') return false;
    if (!isOfflineMode) return episode < episodeCount || season < totalSeasons;
    if (!offlineSeasonEpisodes) return false;
    // Check if next episode in same season is downloaded
    const eps = offlineSeasonEpisodes.get(season) || [];
    if (eps.includes(episode + 1)) return true;
    // Check if first episode of next season is downloaded
    const nextSeasonEps = offlineSeasonEpisodes.get(season + 1) || [];
    return nextSeasonEps.length > 0;
  }, [mediaType, isOfflineMode, episode, episodeCount, season, totalSeasons, offlineSeasonEpisodes]);
  useEffect(() => {
    if (mediaType !== 'tv') return;
    setShowNextEp(false);
    const check = setInterval(() => {
      const dur = durationRef.current;
      const prog = progressRef.current;
      // Need a sane duration (>2min guards against bogus/placeholder values)
      const inLastMinute = dur > 120 && prog > 0 && dur - prog <= 60 && dur - prog > 0;
      setShowNextEp(inLastMinute);
    }, 1_000);
    return () => clearInterval(check);
  }, [id, mediaType, season, episode]);

  const gotoNextEpisode = useCallback(() => {
    const navState = { title: movieTitle, poster: posterPath, backdrop: backdropPath };
    if (episode < episodeCount) {
      const nextEp = episode + 1;
      if (isWPActive && wpStore.isHost) {
        wpStore.updateRoomState({ season, episode: nextEp, timestamp: 0 });
      }
      navigate(`/play/tv/${id}?season=${season}&episode=${nextEp}`, { replace: true, state: navState });
    } else if (season < totalSeasons) {
      const nextSeason = season + 1;
      if (isWPActive && wpStore.isHost) {
        wpStore.updateRoomState({ season: nextSeason, episode: 1, timestamp: 0 });
      }
      navigate(`/play/tv/${id}?season=${nextSeason}&episode=1`, { replace: true, state: navState });
    }
  }, [movieTitle, posterPath, backdropPath, episode, episodeCount, isWPActive, wpStore, season, totalSeasons, navigate, id]);

  // ─── Next-episode prep ─────────────────────────────────────────────────
  // Near the end of an episode (3 min out, or where the credits begin if that comes first) the NEXT
  // episode is searched quietly in the background: the server that is playing now first, and only if
  // it fails, every server. The result waits as a prefetch entry that the next episode's race adopts
  // (Next Episode button and auto-next alike), so no new search starts when it begins.
  const nextEpTarget = useMemo(() => {
    if (mediaType !== 'tv' || isOfflineMode) return null;
    if (episode < episodeCount) return { s: season, e: episode + 1 };
    if (season < totalSeasons) return { s: season + 1, e: 1 };
    return null;
  }, [mediaType, isOfflineMode, season, episode, episodeCount, totalSeasons]);
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const nextPrepKeyRef = useRef<string | null>(null);
  const resolvedTmdbIdRef = useRef(0);
  resolvedTmdbIdRef.current = resolvedTmdbId;
  useEffect(() => {
    // Whatever was prepared for another title/episode than this one is dropped (this one's own
    // entry, if any, is waiting to be adopted by the race).
    cancelAllPrefetchExcept(prefetchKey(mediaType, id as string, season, episode));
    nextPrepKeyRef.current = null;
  }, [id, mediaType, season, episode]);
  useEffect(() => {
    if (!nextEpTarget || !prefetchEnabled()) return;
    const nextKey = prefetchKey('tv', id as string, nextEpTarget.s, nextEpTarget.e);
    const t = setInterval(() => {
      if (nextPrepKeyRef.current) return;
      const dur = durationRef.current;
      const prog = progressRef.current;
      if (!(dur > 120 && prog > 0)) return;
      const credits = segmentsRef.current.find(x => x.kind === 'credits' && x.start > dur * 0.6);
      if (!(dur - prog <= 180 || (credits && prog >= credits.start))) return;
      const tmdbId = Number(id) || resolvedTmdbIdRef.current;
      if (!tmdbId) return;
      const cur = appliedProviderRef.current;
      const entry = startPrefetch({
        mediaType: 'tv', tmdbId, season: nextEpTarget.s, episode: nextEpTarget.e,
        imdbId: locationState?.imdbId || searchParams.get('imdbId') || undefined,
        providers,
        preferredId: cur && !playbackFailedRef.current.has(cur) ? cur : undefined,
        solo: !!cur, firstOnly: true,
      });
      if (entry) { nextPrepKeyRef.current = nextKey; console.warn(`[NextEpisodePrep] checking S${nextEpTarget.s}E${nextEpTarget.e} (${Math.round(dur - prog)}s left, server ${cur || 'any'})`); }
    }, 2_000);
    return () => clearInterval(t);
  }, [id, nextEpTarget, providers]);
  // Leaving the player drops a next-episode search nobody adopted.
  useEffect(() => () => {
    if (nextPrepKeyRef.current) { cancelAllPrefetchExcept(); nextPrepKeyRef.current = null; }
  }, []);

  useEffect(() => {
    if (!continuityLinked || !movieTitle || !provider) return;

    const provIndex = providers.findIndex(p => p.id === selectedProviderId);

    startBroadcasting({
      tmdbId: Number(id),
      mediaType,
      title: movieTitle,
      thumbnail: posterPath,
      season: mediaType === 'tv' ? season : undefined,
      episode: mediaType === 'tv' ? episode : undefined,
      provider: provider.name,
      providerIndex: provIndex !== -1 ? provIndex : undefined,
      progress: progressRef.current,
      duration: durationRef.current,
      language: selectedLanguageRef.current || selectedLanguage || undefined,
      mirror: currentMirrorRef.current,
    });

    // Fallback broadcast interval (every 3s)
    const continuityInterval = setInterval(() => {
      updateBroadcast({
        progress: progressRef.current,
        duration: durationRef.current,
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
        isPlaying: true,
        language: selectedLanguageRef.current || selectedLanguage || undefined,
        mirror: currentMirrorRef.current,
      });
    }, 3_000);

    return () => {
      clearInterval(continuityInterval);
      // Flush final progress immediately before stopping broadcast
      updateBroadcast({
        progress: progressRef.current,
        duration: durationRef.current,
        isPlaying: false,
        language: selectedLanguageRef.current || selectedLanguage || undefined,
        mirror: currentMirrorRef.current,
      }, true);
      stopBroadcasting();
    };
  }, [continuityLinked, movieTitle, id, mediaType, season, episode, selectedProviderId, selectedLanguage]);

  if (!isOfflineMode && !provider) return <div className="page-content">No provider available</div>;
  // In offline mode we don't need a provider object, but we still need a safe reference for non-offline UI paths
  const safeProvider = provider || providers[0] || { id: 'offline', name: 'Offline', movieUrl: '', tvUrl: '', enabled: true };

  const template = mediaType === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
  const isImdb = typeof id === 'string' && id.startsWith('tt');
  const effectiveTmdbId = isImdb ? resolvedTmdbId : (Number(id) || 0);
  const passedImdbId = locationState?.imdbId || searchParams.get('imdbId') || (isImdb ? id : undefined);
  let url = buildEmbedUrl(template, { tmdbId: effectiveTmdbId, imdbId: passedImdbId, season, episode });
  // Resume from a continuity transfer — append all common resume aliases
  if (resumeProgress > 5) {
    const sep = url.includes('?') ? '&' : '?';
    url += `${sep}startAt=${resumeProgress}&resumeAt=${resumeProgress}&progress=${resumeProgress}&t=${resumeProgress}&time=${resumeProgress}`;
  }

  // Navigate to the same route with updated season/episode params — remounts iframe
  const gotoEpisode = (s: number, ep: number) => {
    const navState = { title: movieTitle, poster: posterPath };
    if (isWPActive && wpStore.isHost) {
      wpStore.updateRoomState({ season: s, episode: ep, timestamp: 0 });
    }
    navigate(`/play/tv/${id}?season=${s}&episode=${ep}`, { replace: true, state: navState });
    setShowSeasons(false);
    setShowEpisodes(false);
  };

  const isCustomPlayerActive =
    !fallbackToIframe &&
    streamUrls.length > 0 &&
    !isExtracting;

  // ── Stable callbacks for CustomVideoPlayer to prevent infinite re-render loops ──
  // These MUST be useCallback-wrapped; inline lambdas cause the onMirrorChange
  // useEffect in CustomVideoPlayer to fire on every render → infinite loop.
  const handleMirrorChange = useCallback((mirrorIdx: number) => {
    currentMirrorRef.current = mirrorIdx;
    if (id) {
      useHistoryStore.getState().updateItem(String(id), { selectedMirror: mirrorIdx });
    }
    if (isWPActive && wpStoreRef.current.isHost) {
      wpStoreRef.current.updateRoomState({ mirror: mirrorIdx, timestamp: progressRef.current });
    }
  }, [id, isWPActive]);

  const handleSeek = useCallback((time: number) => {
    progressRef.current = Math.floor(time);
    if (isWPActive && wpStoreRef.current.isHost) {
      wpStoreRef.current.updateRoomState({ timestamp: Math.floor(time) });
    }
  }, [isWPActive]);

  /**
   * Playback failover. The active server extracted fine but its stream hosts are dead (all
   * mirrors failed). Instead of a fresh sequential search, switch to the next server whose
   * parallel-race result is already cached (priority order, no new extraction); if none is
   * cached yet but others are still queued/trying, wait for them (queued ones are started);
   * only when no candidate remains fall through to the "all servers failed" UI.
   * Each server is used at most once per title/episode/retry, and a server the user picked
   * manually is never auto-switched away from.
   */
  const advanceFailover = () => {
    if (!waitingFailoverRef.current) return;
    const order = providers.filter(p => p.enabled && p.id !== 'vidking');
    const usable = (id: string) => !playbackFailedRef.current.has(id);
    const cand = order.find(p => usable(p.id) && resultCacheRef.current.has(p.id));
    if (cand) {
      waitingFailoverRef.current = false;
      abortInFlight();                 // stop any extraction still running for the failover
      console.info(`[PlaybackFailover] Switching to ${cand.name} (cached, probed result)`);
      setIsExtracting(false);
      if (selectedIdRef.current === cand.id) applyResultRef.current(resultCacheRef.current.get(cand.id), cand.id);
      else selectProvider(cand.id);  // loadStream applies the cached result — no new extraction
      return;
    }
    const st = serverStatusRef.current;
    const pending = order.some(p => usable(p.id) && (st[p.id] === 'queued' || st[p.id] === 'trying'));
    if (pending) {
      setIsExtracting(true);
      setRaceProgress({ done: order.filter(p => st[p.id] === 'ok' || st[p.id] === 'failed').length, total: order.length });
      startQueuedServers();
      return;
    }
    waitingFailoverRef.current = false;
    console.warn('[PlaybackFailover] No working server left');
    setRaceProgress(null);
    setAllServersFailed(true);
    setIsExtracting(false);
    setExtractError(null);
  };
  advanceFailoverRef.current = advanceFailover;

  // Starts extraction for servers still 'queued' (the first race stops launching once it has a
  // winner), up to the same concurrency cap; each completion wakes advanceFailover().
  const startQueuedServers = () => {
    if (!nativeRunRef.current) nativeRunRef.current = newNativeRunId('failover');
    const myRun = nativeRunRef.current;
    const rid = raceIdRef.current;
    const stale = () => raceIdRef.current !== rid || nativeRunRef.current !== myRun;
    const pump = () => {
      if (stale()) return;
      const order = providers.filter(p => p.enabled && p.id !== 'vidking');
      let trying = order.filter(p => serverStatusRef.current[p.id] === 'trying').length;
      for (let oi = 0; oi < order.length; oi++) {
        const p = order[oi];
        if (trying >= PARALLEL_SERVER_LIMIT) break;
        if (serverStatusRef.current[p.id] !== 'queued') continue;
        if (playbackFailedRef.current.has(p.id)) continue;
        trying++;
        setStatus(p.id, 'trying');
        (async () => {
          const tExtract = Date.now();
          let res: any;
          try { res = await extractForRef.current(p, myRun, oi); } catch (e: any) { res = { success: false, error: e?.message }; }
          if (stale()) return;
          let ok = !!(res && res.success && res.streamUrls && res.streamUrls.length > 0);
          let probeMs = 0;
          if (ok) {
            const pr = await probeStream(res, p.id === 'vidzee' ? 9000 : undefined);   // VidZee's first segment takes 6.5-7.5 s
            probeMs = pr.ms;
            if (!pr.ok) ok = false;
            else applyProbeOrder(res, pr);
          }
          if (stale()) return;
          console.info(`[PlaybackFailover] ${p.name} extract ${Date.now() - tExtract - probeMs}ms probe ${probeMs}ms -> ${ok ? 'PLAYABLE' : 'rejected'}`);
          setStatus(p.id, ok ? 'ok' : 'failed');
          if (ok) resultCacheRef.current.set(p.id, res);
          advanceFailoverRef.current();
          pump();
        })();
      }
    };
    pump();
  };

  const handleAllMirrorsFailed = useCallback(() => {
    const isWpGuest = wpStoreRef.current.roomId !== null && !wpStoreRef.current.isHost;
    if (!isAutoFailoverRef.current) {
      if (isWpGuest) return;                       // guests follow the host's server
      // A server picked by hand whose stream cannot be played at all. Staying on it left the viewer
      // on "Trying another server…" that never came, with one mirror and nothing to switch to.
      // Treat it like a hand-picked server whose extraction fails: search the others.
      const failedId = selectedIdRef.current;
      if (!failedId || raceRunningRef.current) return;
      playbackFailedRef.current.add(failedId);
      setStatus(failedId, 'failed');
      console.warn(`[Player] ${failedId} could not be played after a manual pick — searching the other servers`);
      isAutoFailoverRef.current = true;
      userManuallySelectedRef.current = false;
      startServerRace(undefined, false, false);
      return;
    }
    if (isWpGuest) { tryNextProvider(); return; }  // guests keep the sequential behaviour
    const failedId = selectedIdRef.current;
    if (!failedId || playbackFailedRef.current.has(failedId)) return;   // never loop / double-fire
    playbackFailedRef.current.add(failedId);
    setStatus(failedId, 'failed');
    waitingFailoverRef.current = true;
    advanceFailoverRef.current();
  }, [tryNextProvider, setStatus, startServerRace]);

  // Close header menus (season, episode, provider) on Escape key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSeasons || showEpisodes || showProviders || showRoom) {
          e.preventDefault();
          e.stopPropagation();
          setShowSeasons(false);
          setShowEpisodes(false);
          setShowProviders(false);
          setShowRoom(false);
        }
      }
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [showSeasons, showEpisodes, showProviders, showRoom]);

  // Close header menus when clicking outside
  useEffect(() => {
    const handleClickOutside = () => {
      setShowSeasons(false);
      setShowEpisodes(false);
      setShowProviders(false);
    };
    if (showSeasons || showEpisodes || showProviders) {
      window.addEventListener('click', handleClickOutside);
      return () => window.removeEventListener('click', handleClickOutside);
    }
  }, [showSeasons, showEpisodes, showProviders]);

  const headerRightContent = (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 10, WebkitAppRegion: 'no-drag' } as any}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Season picker (TV only) */}
      {mediaType === 'tv' && (
        <div style={{ position: 'relative' }}>
          <button className="player-glass-btn" style={PILL} title={`Season ${season}`} aria-label={`Season ${season}`} onClick={() => { setShowSeasons(v => !v); setShowEpisodes(false); setShowProviders(false); setShowRoom(false); }}>
            S{season} <ChevronDown size={12} />
          </button>
          <AnimatePresence>
            {showSeasons && (
              <motion.div
                ref={menuRefTopRight}
                initial={PROJECTOR_UI ? false : { opacity: 0, y: -8, scale: 0.97 }}
                animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                className="ff-solid-menu"
                style={DROPDOWN}
              >
                {isOfflineMode && offlineSeasonEpisodes
                  ? Array.from(offlineSeasonEpisodes.keys()).map(s => (
                      <button
                        key={s}
                        style={ITEM(s === season)}
                        onClick={() => {
                          const eps = offlineSeasonEpisodes.get(s)!;
                          gotoOfflineEpisode(s, eps[0]);
                        }}
                      >
                        Season {s}
                      </button>
                    ))
                  : Array.from({ length: totalSeasons }, (_, i) => i + 1).map(s => (
                      <button
                        key={s}
                        style={ITEM(s === season)}
                        onClick={() => gotoEpisode(s, 1)}
                      >
                        Season {s}
                      </button>
                    ))
                }
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Episode picker (TV only) */}
      {mediaType === 'tv' && (
        <div style={{ position: 'relative' }}>
          <button className="player-glass-btn" style={PILL} title={`Episode ${episode}`} aria-label={`Episode ${episode}`} onClick={() => { setShowEpisodes(v => !v); setShowSeasons(false); setShowProviders(false); setShowRoom(false); }}>
            E{episode} <ChevronDown size={12} />
          </button>
          <AnimatePresence>
            {showEpisodes && (
              <motion.div
                ref={menuRefTopRight}
                initial={PROJECTOR_UI ? false : { opacity: 0, y: -8, scale: 0.97 }}
                animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                className="ff-solid-menu"
                style={DROPDOWN}
              >
                {isOfflineMode && offlineSeasonEpisodes
                  ? (offlineSeasonEpisodes.get(season) || []).map(ep => (
                      <button
                        key={ep}
                        style={ITEM(ep === episode)}
                        onClick={() => gotoOfflineEpisode(season, ep)}
                      >
                        Episode {ep}
                      </button>
                    ))
                  : Array.from({ length: episodeCount }, (_, i) => i + 1).map(ep => (
                      <button
                        key={ep}
                        style={ITEM(ep === episode)}
                        onClick={() => gotoEpisode(season, ep)}
                      >
                        Episode {ep}
                      </button>
                    ))
                }
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Watch Party Button */}
      {PROJECTOR_UI ? (
        <RoomChip
          open={showRoom}
          onToggle={() => { setShowRoom(v => !v); setShowSeasons(false); setShowEpisodes(false); setShowProviders(false); }}
          onClose={() => setShowRoom(false)}
          onCreate={async () => {
            setShowRoom(true);   // the panel shows the wait, then the code
            const id = await wpStore.createRoom({
              tmdbId: partyMediaId, mediaType, season, episode, server: selectedProviderId, timestamp: progressRef.current
            });
            if (!id) setShowRoom(false);   // the store has already said why
          }}
        />
      ) : (
      <div style={{ position: 'relative' }}>
        {isWPActive ? (
          <button 
            className="player-glass-btn"
            style={{ ...PILL, backgroundColor: 'rgba(239,68,68,0.2)', color: '#f87171', borderColor: 'rgba(239,68,68,0.4)', boxShadow: '0 2px 12px rgba(239,68,68,0.25)' }} 
            onClick={() => wpStore.leaveRoom()}
          >
            <LogOut size={16} /> Leave {wpStore.roomId}
          </button>
        ) : (
          <button 
            className="player-glass-btn player-room-btn"
            style={{
              ...PILL,
              background: 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)',
              color: 'white',
              borderColor: 'rgba(255, 255, 255, 0.25)',
              boxShadow: '0 4px 16px rgba(139, 92, 246, 0.4)',
              fontWeight: 600,
            }}
            onClick={async () => {
              await wpStore.createRoom({
                tmdbId: partyMediaId, mediaType, season, episode, server: selectedProviderId, timestamp: progressRef.current
              });
            }}
          >
            <Users size={16} />
          </button>
        )}
      </div>
      )}

      {/* Server switcher — hidden in offline mode */}
      {!isOfflineMode && (
        <div style={{ position: 'relative' }}>
          <button className="player-glass-btn" style={PILL} title={`Server: ${safeProvider.name}`} aria-label={`Server: ${safeProvider.name}`} onClick={() => { setShowProviders(v => !v); setShowSeasons(false); setShowEpisodes(false); setShowRoom(false); }}>
            <Server size={16} />
          </button>
          <AnimatePresence>
            {showProviders && (
              <motion.div
                ref={menuRefTopRight}
                initial={PROJECTOR_UI ? false : { opacity: 0, y: -8, scale: 0.97 }}
                animate={PROJECTOR_UI ? undefined : { opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                className="ff-solid-menu server-menu"
                style={DROPDOWN}
              >
                {providers.map(p => {
                  const { name, tag } = splitProviderName(p.name);
                  const active = p.id === selectedProviderId;
                  return (
                  <button
                    key={p.id}
                    className="server-item"
                    aria-current={active || undefined}
                    ref={active ? revealOnOpen : undefined}
                    style={{ ...ITEM(active), backgroundImage: 'none' }}
                    onClick={() => {
                      userManuallySelectedRef.current = true;
                      isAutoFailoverRef.current = false;
                      cancelRace();
                      triedProvidersRef.current.clear();
                      setAllServersFailed(false);
                      selectProvider(p.id);
                      // Picking the server that is already selected changes no state, so nothing
                      // would load it: with the race just cancelled the player sat on "Starting X"
                      // for good. Start it directly.
                      if (p.id === selectedProviderId) { loadStreamLockRef.current = null; void loadStream(); }
                      setShowProviders(false);
                      if (isWPActive && wpStore.isHost) {
                        wpStore.updateRoomState({ server: p.id, mirror: 0, timestamp: progressRef.current });
                      }
                    }}
                  >
                    <span className="server-item-tick">{active && <Check size={15} strokeWidth={3} />}</span>
                    <span className="server-item-name">{name}</span>
                    <span className="server-item-tag">{tag && `(${tag})`}</span>
                    <span className="server-item-state"><ServerStatusIcon status={serverStatus[p.id]} /></span>
                  </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Offline indicator — shown instead of server switcher, styled like other pills */}
      {isOfflineMode && (
        <div
          style={{
            ...PILL,
            cursor: 'default',
          }}
        >
          <HardDrive size={16} />
          {offlineQuality || 'Offline'}
        </div>
      )}
    </div>
  );

  const closeAll = () => {
    setShowProviders(false);
    setShowSeasons(false);
    setShowEpisodes(false);
  };

  return (
    <motion.div
      ref={playerContainerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      style={{ width: '100%', height: '100vh', backgroundColor: 'black', position: 'relative' }}
      onClick={closeAll}
    >
      <div
        className="titlebar-drag-region"
        style={{
          background: 'transparent',
          height: 32,
          pointerEvents: isCustomPlayerActive ? 'none' : 'auto',
        }}
      />

      {/* Voice / video chat for watch party rooms */}
      <CallPanel />

      {/* ── Top bar (rendered for iFrames or during extraction) ── */}
      {!isCustomPlayerActive && (
        <div
          className={PROJECTOR_UI ? 'player-ui-projector' : undefined}
          style={{
            position: 'absolute', top: PROJECTOR_UI ? 18 : 40, left: 0, right: 0,
            padding: PROJECTOR_UI ? '12px 28px' : '16px 24px', zIndex: 20,
            background: PROJECTOR_UI ? 'none' : 'linear-gradient(to bottom, rgba(0,0,0,0.85), transparent)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* Left: back + current info */}
          <div style={{ display: 'flex', alignItems: 'center', gap: PROJECTOR_UI ? 14 : 16 }}>
            <button
              onClick={handleBack}
              title="Back"
              aria-label="Back"
              className={PROJECTOR_UI ? 'player-icon-btn' : undefined}
              style={PROJECTOR_UI
                ? ({ WebkitAppRegion: 'no-drag' } as any)
                : ({ background: 'transparent', border: 'none', color: 'white', cursor: 'pointer', WebkitAppRegion: 'no-drag' } as any)}
            >
              <ArrowLeft size={PROJECTOR_UI ? 16 : 32} />
            </button>
            <span className={PROJECTOR_UI ? 'player-title' : undefined} style={{ fontSize: 17, fontWeight: 500 }}>
              {mediaType === 'tv' ? `S${season}:E${episode}` : ''} — {isOfflineMode ? movieTitle : safeProvider.name}
            </span>
            {isOfflineMode && (
              <span style={{
                fontSize: 11, fontWeight: 600, padding: '3px 8px',
                background: 'rgba(34,197,94,0.18)', border: '1px solid rgba(34,197,94,0.35)',
                borderRadius: 20, color: '#4ade80', letterSpacing: '0.04em',
              }}>
                OFFLINE
              </span>
            )}
          </div>

          {headerRightContent}
        </div>
      )}

      {/* ── Not out yet ── Reached by deep link, next-episode or a watch-party follow. No
          server is searched (see the release gate above); the date is the whole answer. */}
      {notYetOut && !playbackTakenOver && (
        <div
          style={{
            width: '100%', height: '100%',
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            gap: 14, padding: 32, textAlign: 'center',
          }}
          onClick={e => e.stopPropagation()}
        >
          <CalendarClock size={44} style={{ color: 'var(--accent, #8b5cf6)' }} />
          <div style={{ fontSize: 20, fontWeight: 600, color: '#f3f1fa' }}>
            {mediaType === 'tv' ? `S${season}:E${episode} hasn't aired yet` : `${movieTitle || 'This film'} isn't out yet`}
          </div>
          <div style={{ fontSize: 15, color: '#b9b4c7' }}>
            {mediaType === 'tv' ? 'Airs on ' : 'Releases on '}
            <strong style={{ color: '#f3f1fa', fontWeight: 600 }}>{formatReleaseDate(unreleasedDate)}</strong>
            {releaseCountdown(unreleasedDate) ? ` · ${releaseCountdown(unreleasedDate)}` : ''}
          </div>
          <button
            onClick={handleBack}
            style={{
              marginTop: 10, display: 'flex', alignItems: 'center', gap: 7,
              background: 'transparent', color: '#c9c5d6',
              border: '1px solid rgba(255,255,255,0.14)', borderRadius: 10,
              padding: '10px 16px', fontSize: 13, fontWeight: 500,
              cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <ArrowLeft size={14} /> Back
          </button>
        </div>
      )}

      {/* In-app Player for all providers vs. iFrame fallback */}
      {!notYetOut && !playbackTakenOver && (
        !fallbackToIframe ? (
          allServersFailed ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#000',
                padding: 24,
                overflowY: 'auto',
              }}
            >
              <style>{`
                .rec-act, .rec-row { transition: background-color .15s ease, border-color .15s ease; }
                .rec-act:hover { background-color: var(--rec-act-hover) !important; }
                .rec-row:hover { background-color: rgba(255,255,255,0.055) !important; }
                .rec-act:focus-visible, .rec-row:focus-visible {
                  outline: 2px solid #a78bfa; outline-offset: 2px;
                }
                @media (prefers-reduced-motion: reduce) {
                  .rec-act, .rec-row { transition: none; }
                }
              `}</style>
              <div className="rec-panel" style={{ width: '100%', maxWidth: 420 }}>
              <h2 style={{ margin: 0, fontSize: 19, fontWeight: 600, color: '#f5f3ff', letterSpacing: '-0.01em' }}>
                {`No server has this ${mediaType === 'tv' ? 'episode' : 'movie'}`}
              </h2>
              <p style={{ margin: '8px 0 0', fontSize: 13.5, lineHeight: 1.55, color: '#8e8a9b', maxWidth: '46ch' }}>
                Every server and mirror was checked. They sometimes come back, so a retry is worth a try.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
                <button
                  className="rec-act"
                  onClick={handleRetryAllServers}
                  style={{
                    ['--rec-act-hover' as any]: '#7c4ddb',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    background: 'var(--accent, #8b5cf6)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 10,
                    padding: '10px 16px',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <RefreshCw size={14} /> Check all servers
                </button>
                <button
                  className="rec-act"
                  onClick={handleBack}
                  style={{
                    ['--rec-act-hover' as any]: 'rgba(255,255,255,0.09)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    background: 'transparent',
                    color: '#c9c5d6',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: 10,
                    padding: '10px 16px',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
              </div>

              {/* Any single server can still be forced by hand, with what the race found beside it. */}
              <div style={{ marginTop: 26, borderTop: '1px solid rgba(255,255,255,0.10)', paddingTop: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500, color: '#6f6b7d', marginBottom: 6 }}>
                  Try one server on its own
                </div>
                <div className="rec-list">
                {providers
                  .filter((p) => p.enabled && p.id !== 'vidking')
                  .map((p) => {
                    const { name, tag } = splitProviderName(p.name);
                    const state = serverStateLabel(serverStatus[p.id]);
                    return (
                      <button
                        key={p.id}
                        className="rec-row"
                        onClick={() => {
                          userManuallySelectedRef.current = true;
                          isAutoFailoverRef.current = false;
                          cancelRace();
                          triedProvidersRef.current.clear();
                          setAllServersFailed(false);
                          selectProvider(p.id);
                        }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          width: '100%', textAlign: 'left',
                          background: 'transparent', border: 'none',
                          borderRadius: 8, padding: '9px 10px',
                          cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        <span style={{ fontSize: 13.5, fontWeight: 500, color: state?.dim ? '#8a8697' : '#e8e5f2' }}>{name}</span>
                        {tag && <span style={{ fontSize: 11.5, color: '#6f6b7d' }}>{tag}</span>}
                        {state && (
                          <span style={{ marginLeft: 'auto', fontSize: 11.5, color: state.color }}>
                            {state.text}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              </div>
            </div>
          ) : PROJECTOR_UI && streamUrls.length === 0 && !extractError && (raceProgress || Object.values(serverStatus).includes('ok')) ? (
            // Desktop: the parallel server search as a live list (the TV keeps the plain overlay below).
            <ServerSearchScreen
              servers={providers.filter(p => p.enabled && p.id !== 'vidking').map(p => ({ id: p.id, name: p.name }))}
              status={serverStatus}
              progress={raceProgress}
              preferredId={resumeMatch?.id ?? null}
              winnerId={!raceProgress && serverStatus[provider.id] === 'ok' ? provider.id : null}
            />
          ) : isExtracting || (streamUrls.length === 0 && !extractError) ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 14,
                backgroundColor: '#000',
              }}
            >
              {/*
                * Deliberately NOT a spinner. The buffering indicator during playback is already a
                * ring, so reusing one here makes "finding a stream" and "the video is catching up"
                * look like the same event. A travelling bar reads as progress toward starting,
                * and the wording says which server is being looked at rather than naming the
                * internal step ("extracting") that means nothing to the person waiting.
                */}
              <style>{`
                @keyframes sweep { 0% { left: -38%; } 100% { left: 100%; } }
                .srch-bar::after {
                  content: ''; position: absolute; top: 0; bottom: 0; width: 38%;
                  border-radius: 2px; background: var(--accent, #8b5cf6);
                  animation: sweep 1.15s cubic-bezier(.45,.05,.55,.95) infinite;
                }
                @media (prefers-reduced-motion: reduce) {
                  .srch-bar::after { animation: none; left: 0; width: 100%; opacity: .5; }
                }
              `}</style>
              <div style={{ width: '100%', maxWidth: 420, padding: '0 24px' }}>
                <div style={{ fontSize: 14.5, fontWeight: 500, color: '#e8e5f2' }}>
                  {raceProgress
                    ? 'Finding a server'
                    : isAutoFailoverRef.current && triedProvidersRef.current.size > 0
                      ? `Trying ${splitProviderName(provider.name).name}`
                      : `Starting ${splitProviderName(provider.name).name}`}
                </div>
                <div style={{ fontSize: 12.5, color: '#6f6b7d', marginTop: 4, minHeight: 16 }}>
                  {raceProgress ? `${raceProgress.done} of ${raceProgress.total} checked` : ''}
                </div>
                <div
                  className="srch-bar"
                  style={{
                    position: 'relative', overflow: 'hidden',
                    height: 3, borderRadius: 2, marginTop: 14,
                    background: 'rgba(255,255,255,0.09)',
                  }}
                />
              </div>
            </div>
          ) : streamUrls.length > 0 ? (
            <CustomVideoPlayer
              key={`player-${provider.id}-${id}-${mediaType}-${season}-${episode}`}
              streamUrls={streamUrls}
              languages={languages}
              selectedLanguage={selectedLanguage}
              onLanguageChange={handleLanguageChange}
              providerId={isOfflineMode ? 'offline' : provider.id}
              providerName={isOfflineMode ? 'Offline' : provider.name}
              title={`${movieTitle}${mediaType === 'tv' ? ` — S${season}:E${episode}` : ''}`}
              cleanTitle={movieTitle}
              mediaType={mediaType}
              season={season}
              episode={episode}
              posterUrl={posterPath ? (posterPath.startsWith('http') ? posterPath : `https://image.tmdb.org/t/p/w500${posterPath}`) : undefined}
              subtitles={subtitles}
              segments={segments}
              onBack={handleBack}
              headerRight={headerRightContent}
              isExternalMenuOpen={showSeasons || showEpisodes || showProviders || showRoom}
              fixedQualityLabel={isOfflineMode ? offlineQuality : null}
              onCloseExternalMenus={() => {
                setShowSeasons(false);
                setShowEpisodes(false);
                setShowProviders(false);
                setShowRoom(false);
              }}
              // Switching server, audio language or mirror empties `streamUrls` for a moment, which
              // unmounts the player below and destroys the position it was holding. Remounting with
              // the mount-time `resumeProgress` therefore restarted the title from the beginning (or
              // from the old resume point). `progressRef` tracks the LIVE playhead and is reset to 0
              // on every title/episode change, so it is the right thing to come back to: the switch
              // lands where the viewer actually was, while a genuinely new episode still starts at 0.
              initialTime={(isWPActive && !wpStore.isHost && wpStore.timestamp > 0)
                ? wpStore.timestamp
                : (progressRef.current > 0 ? progressRef.current : (resumeProgress > 0 ? resumeProgress : 0))}
              initialMirror={resumeMirror >= 0 ? resumeMirror : 0}
              autoPlay={isWPActive && !wpStore.isHost ? (wpStore.isPlaying ?? false) : true}
              targetIsPlaying={isWPActive && !wpStore.isHost ? wpStore.isPlaying : undefined}
              targetTimestamp={isWPActive && !wpStore.isHost ? wpStore.timestamp : undefined}
              targetMirrorIndex={isWPActive && !wpStore.isHost ? (wpStore.mirror ?? 0) : undefined}
              hasNextEpisode={hasNextEpisode}
              onNextEpisode={gotoNextEpisode}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              onAllMirrorsFailed={handleAllMirrorsFailed}
              onMirrorChange={handleMirrorChange}
              onSeek={handleSeek}
              onTimeUpdate={(cur, dur) => {
                if (cur > 0) {
                  isAutoFailoverRef.current = false;
                  if (nativeRunRef.current) abortInFlight();   // playing: stop any leftover searching
                }
                progressRef.current = Math.floor(cur);
                durationRef.current = Math.floor(dur);

                // Continuity live update — push to LAN immediately (1.5s throttle or instant on seek)
                if (continuityLinked) {
                  const now = Date.now();
                  const timeDiff = Math.abs(cur - lastBroadcastProgressRef.current);
                  if (now - lastBroadcastTimeRef.current >= 1500 || timeDiff >= 3) {
                    lastBroadcastTimeRef.current = now;
                    lastBroadcastProgressRef.current = cur;
                    updateBroadcast({
                      progress: Math.floor(cur),
                      duration: Math.floor(dur),
                      isPlaying: true,
                    }, timeDiff >= 3);
                  }
                }

                // Host heartbeat: keep guests' clocks aligned while playing. Never touches
                // isPlaying here — a trailing timeupdate after pause must not un-pause guests.
                if (isWPActive && wpStoreRef.current.isHost && wpStoreRef.current.isPlaying) {
                  const now = Date.now();
                  if (now - lastHostSyncRef.current >= 2000) {
                    lastHostSyncRef.current = now;
                    wpStoreRef.current.updateRoomState({ timestamp: cur });
                  }
                }
              }}
              onPlay={() => {
                isAutoFailoverRef.current = false;
                if (nativeRunRef.current) abortInFlight();
                if (continuityLinked) {
                  updateBroadcast({
                    progress: progressRef.current,
                    duration: durationRef.current,
                    isPlaying: true,
                  }, true);
                }
                if (isWPActive && wpStore.isHost) {
                  wpStore.updateRoomState({ timestamp: progressRef.current, isPlaying: true });
                }
              }}
              onPause={() => {
                if (continuityLinked) {
                  updateBroadcast({
                    progress: progressRef.current,
                    duration: durationRef.current,
                    isPlaying: false,
                  }, true);
                }
                if (isWPActive && wpStore.isHost) {
                  wpStore.updateRoomState({ timestamp: progressRef.current, isPlaying: false });
                }
              }}
              onEnded={() => {
                if (continuityLinked) {
                  updateBroadcast({
                    progress: progressRef.current,
                    duration: durationRef.current,
                    isPlaying: false,
                  }, true);
                }
                if (mediaType === 'tv' && hasNextEpisode) {
                  gotoNextEpisode();
                }
              }}
            />
          ) : (
            /*
             * Stream recovery. Losing one server is routine and recoverable, so this screen is a
             * decision point, not an alarm: no warning iconography, no system vocabulary, and the
             * list of other servers — the actual choice on offer — is the thing that carries weight.
             * Everything is set on one left rail; the old centred pill wrap read as broken because
             * eleven ragged centred buttons have no edge for the eye to follow.
             */
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#000',
                padding: 24,
                overflowY: 'auto',
              }}
            >
              <style>{`
                .rec-act, .rec-row { transition: background-color .15s ease, border-color .15s ease; }
                .rec-act:hover { background-color: var(--rec-act-hover) !important; }
                .rec-row:hover { background-color: rgba(255,255,255,0.055) !important; }
                .rec-act:focus-visible, .rec-row:focus-visible {
                  outline: 2px solid #a78bfa; outline-offset: 2px;
                }
                @media (prefers-reduced-motion: reduce) {
                  .rec-act, .rec-row { transition: none; }
                }
              `}</style>

              <div className="rec-panel" style={{ width: '100%', maxWidth: 420 }}>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 600, color: '#f5f3ff', letterSpacing: '-0.01em' }}>
                  No stream from {splitProviderName(provider.name).name}
                </h2>
                <p style={{ margin: '8px 0 0', fontSize: 13.5, lineHeight: 1.55, color: '#8e8a9b', maxWidth: '46ch' }}>
                  {extractError
                    ? `${extractError} Choose another server below, or try this one again.`
                    : 'Choose another server below, or try this one again.'}
                </p>

                {provider.id !== 'vidking' && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
                    <button
                      className="rec-act"
                      onClick={() => loadStream()}
                      style={{
                        ['--rec-act-hover' as any]: '#7c4ddb',
                        display: 'flex', alignItems: 'center', gap: 7,
                        background: 'var(--accent, #8b5cf6)', color: '#fff',
                        border: 'none', borderRadius: 10, padding: '10px 16px',
                        fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      <RefreshCw size={14} /> Try {splitProviderName(provider.name).name} again
                    </button>
                    <button
                      className="rec-act"
                      onClick={() => setFallbackToIframe(true)}
                      style={{
                        ['--rec-act-hover' as any]: 'rgba(255,255,255,0.09)',
                        background: 'transparent', color: '#c9c5d6',
                        border: '1px solid rgba(255,255,255,0.14)', borderRadius: 10,
                        padding: '10px 16px', fontSize: 13, fontWeight: 500,
                        cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      Open in web player
                    </button>
                  </div>
                )}

                <div style={{ marginTop: 26, borderTop: '1px solid rgba(255,255,255,0.10)', paddingTop: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 500, color: '#6f6b7d', marginBottom: 6 }}>
                    Other servers
                  </div>
                  <div className="rec-list">
                  {providers
                    .filter((p) => p.enabled && p.id !== provider.id && p.id !== 'vidking')
                    .map((p) => {
                      const { name, tag } = splitProviderName(p.name);
                      const state = serverStateLabel(serverStatus[p.id]);
                      return (
                        <button
                          key={p.id}
                          className="rec-row"
                          onClick={() => {
                            userManuallySelectedRef.current = true;
                            isAutoFailoverRef.current = false;
                            cancelRace();
                            triedProvidersRef.current.clear();
                            setAllServersFailed(false);
                            selectProvider(p.id);
                          }}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            width: '100%', textAlign: 'left',
                            background: 'transparent', border: 'none',
                            borderRadius: 8, padding: '9px 10px',
                            cursor: 'pointer', fontFamily: 'inherit',
                          }}
                        >
                          <span style={{ fontSize: 13.5, fontWeight: 500, color: state?.dim ? '#8a8697' : '#e8e5f2' }}>{name}</span>
                          {tag && (
                            <span style={{ fontSize: 11.5, color: '#6f6b7d' }}>{tag}</span>
                          )}
                          {state && (
                            <span style={{ marginLeft: 'auto', fontSize: 11.5, color: state.color }}>
                              {state.text}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )
        ) : (
          /* Webview / iFrame fallback */
          <iframe
            key={url}
            src={url}
            style={{ width: '100%', height: '100%', border: 'none' }}
            allowFullScreen
          />
        )
      )}

      {/* ── Superseded overlay — another device took over playback (Bug A) ── */}
      {playbackTakenOver && (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute', inset: 0, zIndex: 60,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: 18, background: 'rgba(8, 8, 14, 0.96)', textAlign: 'center', padding: 24,
          }}
        >
          <MonitorSmartphone size={48} color="var(--accent)" />
          <div style={{ fontSize: 20, fontWeight: 700, color: 'white' }}>
            Now playing on {takenOverByName || 'another device'}
          </div>
          <div style={{ fontSize: 14, color: 'var(--text-secondary)', maxWidth: 360 }}>
            Playback moved to another device. Returning you back…
          </div>
          <button
            onClick={handleBack}
            style={{
              display: 'flex', alignItems: 'center', gap: 8,
              background: 'var(--accent)', color: 'white', border: 'none',
              borderRadius: 24, padding: '12px 24px', fontSize: 15, fontWeight: 700, cursor: 'pointer',
            }}
          >
            <ArrowLeft size={18} /> Back
          </button>
        </div>
      )}

      {/* ── "Next Episode" overlay — last minute of a TV episode ── */}
      <AnimatePresence>
        {showNextEp && hasNextEpisode && (
          <motion.button
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: 'spring', damping: 20, stiffness: 200 }}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={e => { e.stopPropagation(); gotoNextEpisode(); }}
            style={{
              position: 'absolute',
              bottom: 96,
              right: 32,
              zIndex: 20,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '12px 22px',
              borderRadius: 24,
              border: '1px solid rgba(255,255,255,0.25)',
              background: 'rgba(15, 15, 25, 0.92)',
              color: 'white',
              fontSize: 15,
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 8px 28px rgba(0,0,0,0.6)',
              WebkitAppRegion: 'no-drag',
            } as any}
          >
            <SkipForward size={18} fill="white" />
            Next Episode
            <span style={{ fontWeight: 500, color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>
              {episode < episodeCount ? `S${season}:E${episode + 1}` : `S${season + 1}:E1`}
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
