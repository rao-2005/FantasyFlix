import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  AppState,
} from 'react-native';
import Animated from 'react-native-reanimated';
import WebView from 'react-native-webview';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Image } from 'expo-image';

import { fetchAnilistId } from '../../api/anilist';
import { isImdbId } from '../../api/imdb';
import { fetchMalId } from '../../api/mal';
import { fetchMovieDetails, fetchSeasonDetails, getImageUrl } from '../../api/tmdb';
import { isUnreleased, formatReleaseDate, releaseCountdown } from '../../utils/releaseGate';
import { ProviderConfig, buildEmbedUrl } from '../../constants/providers';

const AnimatedExpoImage: any = Animated.createAnimatedComponent(Image);
import { Theme } from '../../constants/theme';
import { useHistoryStore } from '../../store/historyStore';
import { loadProgress, saveProgress, useProviderStore } from '../../store/providerStore';
import { buildDownloadKey } from '../../store/downloadStore';
import { completedDownload, offlineSource } from '../../store/downloadService';
import { titleSettingsKey } from '../../store/titleSettingsStore';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { useContinuityStore } from '../../store/continuityStore';
import { AppDialog } from '../ui/AppDialog';
import { AnimatedBottomSheet } from '../ui/AnimatedBottomSheet';
import { useTheme } from '../../constants/ThemeContext';
import { CustomPhonePlayer } from './CustomPhonePlayer';
import {
  getTmdbId,
  extractVaPlayerStream,
  extractVidRockStream,
  extractVidLinkStream,
  extractVidukiStream,
  getVidukiWasmExtractorScript, VIDUKI_BRIDGE_PAGE,
  fetchSubtitlesForTitle,
  ExtractedStreamData,
  SubtitleTrack,
} from '../../api/streamExtraction';
import { RACEABLE_SERVERS, type ServerStatus } from '../../api/serverRace';
import {
  startServerSearch, getServerSearch, cancelServerSearches, pickSearchLeader,
  sniffServer, vidoraServer, vidukiBridgeServer, type SearchSession,
} from '../../api/serverSearch';
import { probeStream, applyProbeOrder } from '../../api/streamProbe';
import { SearchProgressBar } from './SearchProgressBar';
import { HiddenWebJobsHost, cancelWebJobsByTag } from './HiddenWebJobs';
import { MUTE_MEDIA_JS, SILENT_WEBVIEW_PROPS } from '../../constants/snifferScripts';
import { fetchSegments, type Segments } from '../../api/segmentsApi';

// The inline player is only shown in portrait, so size it from the screen's SHORT side. Reading
// `width` alone broke whenever this module loaded while the phone was landscape (a launch or a
// reload during fullscreen): the inline frame kept the landscape width and overflowed the screen.
const _win = Dimensions.get('window');
const SCREEN_WIDTH = Math.min(_win.width, _win.height);
export const PLAYER_HEIGHT = Math.round(SCREEN_WIDTH * (9 / 16));

/**
 * Injected into the WebView so we can relay postMessage events that
 * come from the embedded iframe (same-origin restriction is bypassed
 * because the WebView page itself listens at the top window level).
 */
const INJECTED_JS = `
  (function() {
    // 1. Relay messages from iframes (existing logic)
    function relay(event) {
      try {
        window.ReactNativeWebView.postMessage(
          typeof event.data === 'string' ? event.data : JSON.stringify(event.data)
        );
      } catch(_) {}
    }
    window.addEventListener('message', relay);
    document.addEventListener('message', relay);

    // Add SYNC_COMMAND listener for Watch Party sync
    window.addEventListener('message', function(e) {
      try {
        const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (data && data.type === 'SYNC_COMMAND') {
          const vids = document.querySelectorAll('video');
          vids.forEach(v => {
            if (data.action === 'seek' && typeof data.time === 'number') {
              if (Math.abs(v.currentTime - data.time) > 2) v.currentTime = data.time;
            } else if (data.action === 'play') {
              v.play();
            } else if (data.action === 'pause') {
              v.pause();
            }
          });
        }
      } catch(_) {}
    });

    // 2. Aggressive Ad/Popup Blocking
    window.open = function() { console.log('Blocked window.open'); return null; };
    window.alert = function() { return true; };
    window.confirm = function() { return true; };
    
    // Prevent redirecting the top window
    window.onbeforeunload = null;

    // 3. Inject Ad-Blocking CSS
    // NOTE: We intentionally do NOT target div[style*="z-index: 2147483647"] here
    // because many players (e.g. VidKing) render their control overlays at that z-index.
    const style = document.createElement('style');
    style.innerHTML = \`
      #popunder, .ad, .ads, [id*="popunder"], [class*="popunder"],
      .overlay-ads, #overlay-ads, [id*="overlay-ads"],
      iframe[src*="ads"], iframe[src*="googleads"] { 
        display: none !important; 
        pointer-events: none !important;
        visibility: hidden !important;
        width: 0 !important;
        height: 0 !important;
      }
      body { overflow: hidden !important; } /* Prevent scrolling away from player */
    \`;
    document.head.appendChild(style);

    // 4. Repeatedly scrub for new ad elements (MutationObserver could be overkill, simple interval for now)
    setInterval(() => {
      document.querySelectorAll('a[target="_blank"]').forEach(a => a.target = "_self");
    }, 1000);
  })();
  true;
`;
const INJECTED_JS_MINIMAL = `
  (function() {
    function relay(event) {
      try {
        window.ReactNativeWebView.postMessage(
          typeof event.data === 'string' ? event.data : JSON.stringify(event.data)
        );
      } catch(_) {}
    }
    window.addEventListener('message', relay);
    document.addEventListener('message', relay);

    // Add SYNC_COMMAND listener for Watch Party sync
    window.addEventListener('message', function(e) {
      try {
        const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (data && data.type === 'SYNC_COMMAND') {
          const vids = document.querySelectorAll('video');
          vids.forEach(v => {
            if (data.action === 'seek' && typeof data.time === 'number') {
              if (Math.abs(v.currentTime - data.time) > 2) v.currentTime = data.time;
            } else if (data.action === 'play') {
              v.play();
            } else if (data.action === 'pause') {
              v.pause();
            }
          });
        }
      } catch(_) {}
    });
  })();
  true;
`;

/**
 * Detects when the embedded player enters/exits fullscreen and relays it to RN
 * so we can force landscape orientation. Runs in ALL frames (the <video> lives
 * inside the provider iframe), which works because injectedJavaScriptForMainFrameOnly
 * is false, so window.ReactNativeWebView is available in every frame.
 * Covers both the HTML5 Fullscreen API (Android + most players) and the iOS
 * native <video> fullscreen events (which fire on the element and don't bubble).
 */
const FULLSCREEN_JS = `
  (function() {
    var lastFs = null;
    function post(v) {
      if (v === lastFs) return;
      lastFs = v;
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'FULLSCREEN', value: v }));
      } catch(_) {}
    }
    function isDocFs() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement ||
                document.mozFullScreenElement || document.msFullscreenElement ||
                document.webkitIsFullScreen);
    }
    function onChange() { post(isDocFs()); }
    document.addEventListener('fullscreenchange', onChange, true);
    document.addEventListener('webkitfullscreenchange', onChange, true);
    document.addEventListener('mozfullscreenchange', onChange, true);
    document.addEventListener('MSFullscreenChange', onChange, true);

    // iOS native <video> fullscreen fires on the element and does not bubble.
    function bindVideo(v) {
      if (v.__fsBound) return;
      v.__fsBound = true;
      v.addEventListener('webkitbeginfullscreen', function(){ post(true); });
      v.addEventListener('webkitendfullscreen', function(){ post(false); });
    }
    function scan() {
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) bindVideo(vids[i]);
    }
    scan();
    setInterval(scan, 1500);
  })();
  true;
`;

const SNIFFER_INJECTED_JS = `
  (function() {
    function post(data) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(data));
        }
      } catch(e) {}
    }

    window.alert = function() {};
    window.confirm = function() { return true; };
    window.prompt = function() { return null; };
    window.open = function() { return null; };

    function checkUrl(url) {
      if (!url || typeof url !== 'string') return;
      var isAudioOnly = url.indexOf('/audio/') !== -1 || url.indexOf('audio.m3u8') !== -1 ||
                        url.indexOf('_audio') !== -1 || url.indexOf('-audio') !== -1 ||
                        url.indexOf('/audios/') !== -1 || url.indexOf('track/audio') !== -1 ||
                        url.indexOf('.aac') !== -1 || url.indexOf('.m4a') !== -1 ||
                        url.indexOf('rendition/audio') !== -1;
      if (isAudioOnly) return;

      var isM3u8 = (url.indexOf('.m3u8') !== -1 || url.indexOf('/playlist/') !== -1) &&
                   url.indexOf('.ts') === -1 && url.indexOf('.m4s') === -1 &&
                   url.indexOf('.html') === -1 && url.indexOf('.js') === -1 &&
                   url.indexOf('.css') === -1 && url.indexOf('demo') === -1;
      var isMp4 = url.indexOf('.mp4') !== -1 && url.indexOf('init.mp4') === -1 &&
                  url.indexOf('/segment') === -1 && url.indexOf('/hls/') === -1 && url.indexOf('demo') === -1;
      if (isM3u8 || isMp4) {
        post({ type: 'STREAM_FOUND', url: url });
      }
      if ((url.indexOf('.vtt') !== -1 || url.indexOf('.srt') !== -1) && url.indexOf('wyzie') === -1) {
        post({ type: 'SUBTITLE_FOUND', url: url });
      }
    }

    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function(input, init) {
        try {
          var u = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          checkUrl(u);
        } catch(e) {}
        return origFetch.apply(this, arguments);
      };
    }

    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url) {
      try { checkUrl(url); } catch(e) {}
      return origOpen.apply(this, arguments);
    };

    setInterval(function() {
      try {
        if (window.currentStreams && typeof window.currentStreams === 'object') {
          for (var k in window.currentStreams) {
            var v = window.currentStreams[k];
            if (typeof v === 'string' && v.indexOf('http') === 0 && k !== 'source' && k !== 'isHls') {
              checkUrl(v);
            }
          }
        }
        var vid = document.getElementById('vid') || document.querySelector('video');
        if (vid && vid.src && vid.src.indexOf('http') === 0 && vid.src.indexOf('blob:') !== 0) {
          checkUrl(vid.src);
        }
        var vids = document.querySelectorAll('video');
        vids.forEach(function(v) {
          v.muted = true;
          v.play().catch(function() {});
        });
        var playBtns = document.querySelectorAll('.play-btn, .vjs-big-play-button, .jw-display-icon-container, [aria-label*="Play" i]');
        playBtns.forEach(function(b) {
          if (b.id !== 'download-btn' && b.id !== 'loading-skip-btn' && b.id !== 'skip-intro-btn') {
            try { b.click(); } catch(e) {}
          }
        });
      } catch(e) {}
    }, 400);
  })();
  true;
`;

interface Season {
  season_number: number;
  episode_count: number;
  name: string;
}

interface VideoPlayerProps {
  /** TMDB id, or an IMDb "tt…" id for a title TMDB does not carry (regional releases). */
  tmdbId: number | string;
  imdbId?: string;
  mediaType: 'movie' | 'tv';
  /** Flag for anime content to use specialized streaming links */
  isAnime?: boolean;
  /** Pass movie.seasons from TMDB response (TV only) */
  seasons?: Season[];
  isDark: boolean;
  accentColor: string;
  title: string;
  posterPath: string;
  initialSeason?: number;
  initialEpisode?: number;
  /** Progress (seconds) from another device via continuity transfer */
  resumeProgress?: number;
  /** Provider NAME from another device via continuity transfer (Bug B — resume on the same server) */
  resumeProvider?: string;
  /** Provider index fallback from another device via continuity transfer */
  resumeProviderIndex?: number;
  isFullscreen?: boolean;
  onFullscreenChange?: (isFullscreen: boolean) => void;
  /**
   * Air/release date of exactly what is being played, when the caller already knew it.
   * Lets the release gate answer on the first render instead of waiting for TMDB.
   */
  airDate?: string;
}

export function VideoPlayer({
  tmdbId: titleId,
  imdbId: imdbIdProp,
  mediaType,
  isAnime,
  seasons,
  isDark,
  accentColor,
  title,
  posterPath,
  initialSeason,
  initialEpisode,
  resumeProgress: resumeProgressProp,
  resumeProvider,
  resumeProviderIndex,
  isFullscreen: isFullscreenProp,
  onFullscreenChange,
  airDate: airDateProp,
}: VideoPlayerProps) {
  const providers = useProviderStore(s => s.providers);
  const selectedId = useProviderStore(s => s.selectedProviderId);
  const selectProvider = useProviderStore(s => s.selectProvider);
  const initProviders = useProviderStore(s => s.init);
  const addToHistory = useHistoryStore(s => s.addToHistory);
  const getHistoryItem = useHistoryStore(s => s.getHistoryItem);
  const historyList = useHistoryStore(s => s.history);

  // Continuity — cross-device "continue watching here"
  const continuityLinked = useContinuityStore(s => s.isLinked);
  const startBroadcasting = useContinuityStore(s => s.startBroadcasting);
  const updateBroadcast = useContinuityStore(s => s.updateBroadcast);
  const stopBroadcasting = useContinuityStore(s => s.stopBroadcasting);
  const playbackTakenOver = useContinuityStore(s => s.playbackTakenOver);
  const takenOverByName = useContinuityStore(s => s.takenOverByName);
  const clearTakenOver = useContinuityStore(s => s.clearTakenOver);

  const router = useRouter();

  // ─── Two ids, one title ───────────────────────────────────────────────────
  // `titleId` is this title's identity, and it may be an IMDb "tt…" id: a regional release that
  // TMDB has no record of is described by Cinemeta and keyed that way. History, download keys and
  // the watch-party room all use it, so they stay unique per title.
  //
  // Servers, though, are addressed by TMDB id. `tmdbId` below is that numeric id — resolved once
  // from the IMDb id (cached for the session, shared with every server in the race) and 0 when
  // TMDB genuinely has nothing, in which case buildEmbedUrl falls back to the IMDb id. Nothing is
  // searched until it has been resolved, or a race would go out as `/movie/0` and every
  // TMDB-addressed server would answer with nothing.
  const imdbId = imdbIdProp || (isImdbId(titleId) ? String(titleId) : undefined);
  const [tmdbId, setTmdbId] = useState<number>(() => (isImdbId(titleId) ? 0 : Number(titleId) || 0));
  const [idReady, setIdReady] = useState(() => !isImdbId(titleId));
  useEffect(() => {
    if (!isImdbId(titleId)) {
      setTmdbId(Number(titleId) || 0);
      setIdReady(true);
      return;
    }
    let live = true;
    setIdReady(false);
    getTmdbId(String(titleId), mediaType)
      .then(found => {
        if (!live) return;
        setTmdbId(found);
        if (found) console.info(`[Player] Resolved ${titleId} -> TMDB ${found}`);
        else console.warn(`[Player] ${titleId} has no TMDB record; servers get its IMDb id instead`);
      })
      .catch(() => {})
      .finally(() => { if (live) setIdReady(true); });
    return () => { live = false; };
  }, [titleId, mediaType]);

  const [season, setSeason] = useState(initialSeason || 1);
  const [episode, setEpisode] = useState(initialEpisode || 1);
  const [seasonData, setSeasonData] = useState<any>(null);
  /**
   * Release gate — see utils/releaseGate.ts. Holds the air/release date when it is still in the
   * future, null otherwise. Nothing is searched while it is set: no server can have a file for an
   * episode that has not aired, so the race could only burn the usage budget and end on a generic
   * "no stream found", which reads as a broken app rather than "come back on the 11th".
   */
  const [unreleasedDate, setUnreleasedDate] = useState<string | null>(null);

  // ─── Downloads come first ─────────────────────────────────────────────────
  // A downloaded movie or episode always plays from the phone: no server is searched and no
  // network is needed. Decided once per title/episode, so a download that finishes while the same
  // episode is streaming does not cut into it.
  const mediaKey = `${titleId}:${mediaType}:${season}:${episode}`;
  const downloaded = useMemo(
    () => completedDownload(buildDownloadKey({ tmdbId: titleId, mediaType, season, episode })),
    [titleId, mediaType, season, episode],
  );
  const [offline, setOffline] = useState<{ key: string; source: { uri: string; subtitles: SubtitleTrack[] } | null } | null>(null);
  useEffect(() => {
    if (!downloaded) return;
    let live = true;
    // A row whose files are gone gives null, and the title streams as usual.
    offlineSource(downloaded)
      .catch(() => null)
      .then((source) => { if (live) setOffline({ key: mediaKey, source }); });
    return () => { live = false; };
  }, [downloaded, mediaKey]);
  const offlineSrc = offline?.key === mediaKey ? offline.source : null;
  /** Playing from the phone, or still opening the files. */
  const isOffline = !!downloaded && (offline?.key !== mediaKey || !!offlineSrc);
  /** The title/episode whose saved position has been read; a local file opens faster than that. */
  const [resumeKey, setResumeKey] = useState<string | null>(null);

  const notReleased = !!unreleasedDate && !isOffline;
  const [isLoading, setIsLoading] = useState(true);
  const [isCustomPlayerFullscreen, setIsCustomPlayerFullscreen] = useState(false);
  const isFs = isFullscreenProp || isCustomPlayerFullscreen;

  // Watch Party states
  const wpStore = useWatchPartyStore();
  const isWPActive = wpStore.roomId !== null && String(wpStore.tmdbId) === String(titleId);

  const webViewRef = useRef<any>(null);
  const localProgressRef = useRef<number>(0);
  const durationRef = useRef<number>(0);
  const lastBumpRef = useRef<number>(0); // Cooldown to prevent reload loops
  const prevRemoteTimestampRef = useRef<number>(0); // Track previous host timestamp to detect seeks
  const prevRemoteUpdatedAtRef = useRef<number>(0); // Track when the previous update came

  // Keep fresh refs for watch party state so handleMessage never goes stale
  const wpActiveRef = useRef(isWPActive);
  const wpStoreRef = useRef(wpStore);
  wpActiveRef.current = isWPActive;
  wpStoreRef.current = wpStore;

  const [hasError, setHasError] = useState(false);
  const [playerKey, setPlayerKey] = useState(0);
  const [resumeAt, setResumeAt] = useState(0);

  const bump = useCallback(() => {
    setIsLoading(true);
    setHasError(false);
    setPlayerKey(k => k + 1);
  }, []);

  // Fallback to clear loading overlay if postMessage/onLoadEnd fail (e.g., Vidrock)
  useEffect(() => {
    if (isLoading) {
      const timer = setTimeout(() => {
        setIsLoading(false);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [isLoading]);

  const [malId, setMalId] = useState<number | null>(null);
  const [anilistId, setAnilistId] = useState<number | null>(null);



  // Fetch remote provider config on mount and every 5 minutes
  useEffect(() => {
    initProviders();
    const interval = setInterval(() => {
      initProviders();
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [initProviders]);

  const saveCurrentProgress = useCallback(() => {
    const prog = localProgressRef.current;
    if (prog >= 1) {
      saveProgress(titleId, season, episode, prog);
      const provIndex = providers.findIndex(p => p.id === selectedId);
      const provName = providers[provIndex]?.name;
      addToHistory({
        id: String(titleId),
        type: mediaType,
        title,
        thumbnail: posterPath,
        progress: prog,
        duration: durationRef.current || 0,
        seasonNumber: season,
        episodeNumber: episode,
        // No server is involved when the file is on the phone; keep the one streamed from last.
        selectedProvider: isOffline ? undefined : provName,
        selectedProviderIndex: isOffline || provIndex === -1 ? undefined : provIndex,
      });
    }
  }, [tmdbId, mediaType, title, posterPath, season, episode, selectedId, providers, isOffline]);

  const saveCurrentProgressRef = useRef(saveCurrentProgress);
  useEffect(() => {
    saveCurrentProgressRef.current = saveCurrentProgress;
  }, [saveCurrentProgress]);

  // Restore saved progress whenever season / episode changes
  // For WP guests: ALWAYS use host timestamp, never local saved progress
  useEffect(() => {
    if (isWPActive && !wpStore.isHost) {
      // Guest: use host's timestamp, ignoring any locally saved progress
      setResumeAt(wpStore.timestamp);
      localProgressRef.current = wpStore.timestamp;
      prevRemoteTimestampRef.current = wpStore.timestamp;
      prevRemoteUpdatedAtRef.current = wpStore.lastUpdatedAt;
      setResumeKey(mediaKey);
    } else if (resumeProgressProp && resumeProgressProp > 0) {
      // Cross-device transfer: use the progress from the remote device
      setResumeAt(resumeProgressProp);
      localProgressRef.current = resumeProgressProp;
      // Also save it locally so it persists
      saveProgress(titleId, season, episode, resumeProgressProp);
      setResumeKey(mediaKey);
    } else {
      loadProgress(titleId, season, episode).then((val) => {
        // Fall back to unified watch history (covers progress saved while watching offline
        // or under a different id for the same title)
        if (!(val > 0)) {
          const h = getHistoryItem(titleId, title);
          const rec = mediaType === 'tv'
            ? (h?.episodes?.[`s${season}e${episode}`]
                ?? (h?.seasonNumber === season && h?.episodeNumber === episode ? h : undefined))
            : h;
          if (rec && rec.progress > 5 && !(rec.duration > 0 && rec.progress / rec.duration >= 0.95)) val = rec.progress;
        }
        setResumeAt(val);
        localProgressRef.current = val;
        setResumeKey(mediaKey);
        saveCurrentProgressRef.current(); // Save immediately on episode/season switch
      });
    }
  }, [tmdbId, season, episode, isWPActive, wpStore.isHost]);

  const prevProvRef = useRef(selectedId);
  useEffect(() => {
    if (prevProvRef.current !== selectedId) {
      saveCurrentProgressRef.current(); // Save immediately on provider switch
      prevProvRef.current = selectedId;
    }
  }, [selectedId]);

  // Clear any stale supersede flag on mount (see markTakenOver / stopBroadcasting guard).
  // Done as a mount effect (not in the Back handler) so unmount cleanup still sees the flag.
  useEffect(() => { clearTakenOver(); }, [clearTakenOver]);

  // When another device takes over, show the "Now playing on X" notice briefly,
  // then auto-return to the previous screen (home/search) so the user isn't stranded.
  useEffect(() => {
    if (!playbackTakenOver) return;
    const t = setTimeout(() => {
      if (router.canGoBack()) router.back();
    }, 3500);
    return () => clearTimeout(t);
  }, [playbackTakenOver, router]);

  // Pre-select provider on mount.
  // Priority: takeover transfer param (resumeProvider by name, then resumeProviderIndex),
  // then the current title's history item.
  const hasRestoredProvider = useRef(false);
  useEffect(() => {
    if (hasRestoredProvider.current || providers.length === 0) return;

    if (resumeProvider) {
      const match = providers.find(p => p.name === resumeProvider);
      if (match) { selectProvider(match.id); hasRestoredProvider.current = true; return; }
    }
    if (resumeProviderIndex !== undefined && providers[resumeProviderIndex]) {
      selectProvider(providers[resumeProviderIndex].id);
      hasRestoredProvider.current = true;
      return;
    }

    const item = getHistoryItem(titleId);
    if (item && item.selectedProvider) {
      const match = providers.find(p => p.name === item.selectedProvider);
      if (match) {
        selectProvider(match.id);
        // Desktop tries the server a title last played on by itself first. A direct server gets
        // that through the race's sticky resume; a sniffer-only one cannot join the race, so it is
        // played as if picked by hand, with the race's winner kept as its fallback.
        if (!RACEABLE_SERVERS.includes(match.id as any)) manualPickRef.current = true;
      } else if (item.selectedProviderIndex !== undefined && providers[item.selectedProviderIndex]) {
        selectProvider(providers[item.selectedProviderIndex].id);
      }
    }
    hasRestoredProvider.current = true;
  }, [providers, tmdbId, getHistoryItem, selectProvider, resumeProvider, resumeProviderIndex]);

  // ─── Skip intro / credits timestamps ──────────────────────────────────────
  // TheIntroDB, looked up per title (and per episode for TV). Misses come back as an empty list,
  // which simply means no skip button, so a failure here never blocks playback.
  const [segments, setSegments] = useState<Segments>([]);
  useEffect(() => {
    let cancelled = false;
    setSegments([]);
    const lookupId = imdbId || tmdbId;
    if (!lookupId) return;
    fetchSegments({
      id: lookupId,
      mediaType,
      season: mediaType === 'tv' ? season : undefined,
      episode: mediaType === 'tv' ? episode : undefined,
    })
      .then(segs => { if (!cancelled) setSegments(segs); })
      .catch(() => { /* no data for this title: no skip button */ });
    return () => { cancelled = true; };
  }, [tmdbId, imdbId, mediaType, season, episode]);

  // Fetch TV season data
  useEffect(() => {
    if (mediaType === 'tv') {
      fetchSeasonDetails(tmdbId, season).then(data => {
        if (data) setSeasonData(data);
      });
    }
  }, [mediaType, tmdbId, season]);

  /**
   * Release gate. The date is taken from the caller when it already knew it (details screen), so
   * the usual case decides on the first render; otherwise TMDB answers a moment later and the
   * race is dropped then. An unknown or missing date never blocks: TMDB omits the field for
   * plenty of released catalogue items, and refusing to play those is far worse than one wasted
   * search. Offline playback is never gated either — a downloaded file beats any date.
   */
  useEffect(() => {
    let live = true;
    setUnreleasedDate(isUnreleased(airDateProp) ? (airDateProp as string) : null);

    const lookup: Promise<string | undefined> = mediaType === 'tv'
      ? fetchSeasonDetails(tmdbId, season).then((d: any) =>
          d?.episodes?.find((e: any) => e.episode_number === episode)?.air_date)
      : fetchMovieDetails(tmdbId, 'movie').then((d: any) => d?.release_date);

    lookup
      .then(date => { if (live) setUnreleasedDate(isUnreleased(date) ? (date as string) : null); })
      .catch(() => { /* unknown date never blocks playback */ });

    return () => { live = false; };
  }, [tmdbId, mediaType, season, episode, airDateProp]);

  // Sync Watch Party Guest State — detect host seeks vs normal playback
  useEffect(() => {
    if (isWPActive && !wpStore.isHost) {
      // Handle season/episode/server changes immediately (these are intentional host actions)
      let needsReload = false;
      if (wpStore.season !== season) { setSeason(wpStore.season); needsReload = true; }
      if (wpStore.episode !== episode) { setEpisode(wpStore.episode); needsReload = true; }
      if (wpStore.server && wpStore.server !== selectedId) {
        selectProvider(wpStore.server);
        needsReload = true;
      }

      if (needsReload) {
        // Season/episode/server change → always reload immediately, reset cooldown
        setResumeAt(wpStore.timestamp);
        localProgressRef.current = wpStore.timestamp;
        prevRemoteTimestampRef.current = wpStore.timestamp;
        prevRemoteUpdatedAtRef.current = wpStore.lastUpdatedAt;
        lastBumpRef.current = Date.now();
        bump();
        return;
      }

      // --- Detect if host did an intentional seek (skip 10s, scrub, etc.) ---
      // Compare how much the remote timestamp jumped vs how much wall-clock time passed.
      // Normal playback: timestamp advances ~1s per 1s of wall-clock. 
      // A seek: timestamp jumps by 10+ seconds but wall-clock only advanced ~5s.
      const prevTs = prevRemoteTimestampRef.current;
      const prevAt = prevRemoteUpdatedAtRef.current;
      const remoteJump = Math.abs(wpStore.timestamp - prevTs);
      const wallClockElapsed = prevAt > 0 ? (wpStore.lastUpdatedAt - prevAt) / 1000 : 999;
      
      // Update refs for next comparison
      prevRemoteTimestampRef.current = wpStore.timestamp;
      prevRemoteUpdatedAtRef.current = wpStore.lastUpdatedAt;

      // If the remote timestamp jumped much more than wall-clock time, host seeked
      const isHostSeek = remoteJump > 8 && (remoteJump > wallClockElapsed * 2);

      // Enforce 15-second cooldown after each bump to let the player load
      const timeSinceLastBump = Date.now() - lastBumpRef.current;
      if (lastBumpRef.current > 0 && timeSinceLastBump < 15000) {
        // Still in cooldown — just silently track host position
        localProgressRef.current = wpStore.timestamp;
        return;
      }

      if (isHostSeek && wpStore.timestamp > 0) {
        // Host seeked! Inject JS to seek dynamically
        webViewRef.current?.injectJavaScript(`
          try {
            const msg = JSON.stringify({ type: 'SYNC_COMMAND', action: 'seek', time: ${wpStore.timestamp} });
            window.postMessage(msg, '*');
            const frames = document.querySelectorAll('iframe');
            for(let i=0; i<frames.length; i++) {
              frames[i].contentWindow.postMessage(msg, '*');
            }
          } catch(e){}
          true;
        `);
        setResumeAt(wpStore.timestamp);
        localProgressRef.current = wpStore.timestamp;
      } else {
        // Normal playback — just track silently, both players stay in sync naturally
        localProgressRef.current = wpStore.timestamp;
      }
    }
  }, [wpStore.season, wpStore.episode, wpStore.server, wpStore.timestamp, wpStore.isPlaying, wpStore.lastUpdatedAt, isWPActive, wpStore.isHost]);

  // Sync Guest play/pause state
  useEffect(() => {
    if (isWPActive && !wpStore.isHost) {
      webViewRef.current?.injectJavaScript(`
        try {
          const msg = JSON.stringify({ type: 'SYNC_COMMAND', action: '${wpStore.isPlaying ? 'play' : 'pause'}' });
          window.postMessage(msg, '*');
          const frames = document.querySelectorAll('iframe');
          for(let i=0; i<frames.length; i++) {
            frames[i].contentWindow.postMessage(msg, '*');
          }
        } catch(e){}
        true;
      `);
    }
  }, [wpStore.isPlaying, isWPActive, wpStore.isHost]);

  // When this is anime, fetch whichever ID types the enabled providers need.
  // We inspect ALL enabled providers so switching providers mid-session is instant.
  useEffect(() => {
    if (!isAnime || !title) return;

    const needsMal = providers.some(p => p.animeUrl && p.animeIdType === 'mal');
    const needsAnilist = providers.some(p => p.animeUrl && p.animeIdType === 'anilist');
    // If animeIdType is absent / 'tmdb' we skip external lookups for that provider.
    const hasMalProvider = needsMal || providers.some(p => p.animeUrl && !p.animeIdType);

    const fetches: Promise<void>[] = [];

    if (hasMalProvider) {
      fetches.push(
        fetchMalId(title).then(id => { if (id) setMalId(id); })
      );
    }
    if (needsAnilist) {
      fetches.push(
        fetchAnilistId(title).then(id => { if (id) setAnilistId(id); })
      );
    }

    Promise.all(fetches).catch(() => { });
  }, [isAnime, title, providers]);

  // ─── Derived values ────────────────────────────────────────────────────────
  const selectedProvider: ProviderConfig | undefined =
    providers.find(p => p.id === selectedId) ?? providers[0];

  const tvSeasons = seasons?.filter(s => s.season_number > 0) ?? [];
  const maxSeasons = tvSeasons.length || 9;
  const currentSObj = tvSeasons.find(s => s.season_number === season);
  const maxEpisodes = currentSObj?.episode_count ?? 99;

  const seasonOptions = tvSeasons.length > 0
    ? tvSeasons.map(s => ({ label: `Season ${s.season_number}`, value: s.season_number }))
    : Array.from({ length: maxSeasons }).map((_, i) => ({ label: `Season ${i + 1}`, value: i + 1 }));

  const episodeOptions = Array.from({ length: maxEpisodes }).map((_, i) => {
    const epNum = i + 1;
    const epData = seasonData?.episodes?.find((e: any) => e.episode_number === epNum);
    let label = `Episode ${epNum}`;
    if (epData) {
      if (epData.name && !epData.name.toLowerCase().startsWith('episode')) {
        label += ` - ${epData.name}`;
      }
      if (epData.air_date) {
        const parts = epData.air_date.split('-');
        if (parts.length === 3) {
          label += ` (${parts[2]}-${parts[1]}-${parts[0]})`;
        } else {
          label += ` (${epData.air_date})`;
        }
      }
    }
    // An episode that has not aired can never have progress, and saying so in the list stops the
    // trip to a dead player.
    if (isUnreleased(epData?.air_date)) {
      return { label: `${label}  · not out yet`, value: epNum };
    }
    const hItem = historyList.find(h => h.type === mediaType && (String(h.id) === String(titleId) || h.aliases?.includes(String(titleId)) || h.title === title));
    const rec = hItem?.episodes?.[`s${season}e${epNum}`]
      ?? (hItem?.seasonNumber === season && hItem?.episodeNumber === epNum ? hItem : undefined);
    if (rec && rec.progress > 0) {
      const done = rec.duration > 0 && rec.progress / rec.duration >= 0.95;
      const isLast = hItem?.seasonNumber === season && hItem?.episodeNumber === epNum;
      label += done ? '  ✓ Watched' : isLast ? `  ▶ Continue ${Math.max(1, Math.floor(rec.progress / 60))}m` : `  ${Math.max(1, Math.floor(rec.progress / 60))}m watched`;
    }
    return { label, value: epNum };
  });

  const embedUrl = React.useMemo(() => {
    if (!selectedProvider) return '';
    const template = (isAnime && selectedProvider.animeUrl)
      ? selectedProvider.animeUrl
      : mediaType === 'tv'
        ? selectedProvider.tvUrl
        : selectedProvider.movieUrl;

    let url = buildEmbedUrl(template, { tmdbId, imdbId, malId, anilistId, season, episode });

    // Append resume position using all common aliases used by embed providers
    if (resumeAt > 5) {
      const t = Math.floor(resumeAt);
      const sep = url.includes('?') ? '&' : '?';
      url += `${sep}startAt=${t}&resumeAt=${t}&progress=${t}&t=${t}&time=${t}`;
    }
    return url;
  }, [selectedProvider, mediaType, tmdbId, imdbId, season, episode, resumeAt]);

  // ─── Universal Stream Extraction & Sniffer (Mobile) ─────────────────────
  const [extractedStreamData, setExtractedStreamData] = useState<ExtractedStreamData | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [fallbackToWebPlayer, setFallbackToWebPlayer] = useState(false);

  // ─── Parallel server search ───────────────────────────────────────────────
  // Extract every direct-API server at once and probe each result, then play the highest-priority
  // one that is really reachable. See `api/serverRace.ts` for why and for the grace rules.
  //
  // The winner's result is cached so the extraction effect below plays it without extracting
  // again, and the losers' results are cached too, so switching server by hand is instant.
  const raceCacheRef = useRef<Map<string, ExtractedStreamData>>(new Map());
  const raceKeyRef = useRef<string | null>(null);
  const raceIdRef = useRef(0);
  const [raceStatuses, setRaceStatuses] = useState<Record<string, ServerStatus>>({});
  const [raceProgress, setRaceProgress] = useState<{ done: number; total: number } | null>(null);
  const [raceExhausted, setRaceExhausted] = useState(false);
  // Which title/episode the race has finished for, and what it chose. While this does not match
  // `raceKey` the race is still deciding, and (as on desktop) nothing else may extract: the old
  // per-server path used to run beside the race on whatever server happened to be selected, so two
  // searches fought over the player and the screen flipped between them.
  const [raceResult, setRaceResult] = useState<{ key: string; winner?: string } | null>(null);
  /** The viewer chose the current server themselves (or it is the sniffer-only server this title
   *  last played on). That server is extracted on its own and the race may not replace it. */
  const manualPickRef = useRef(false);
  /** Sniffer-only servers already tried for this title after the race found nothing. */
  const triedSequentialRef = useRef<Set<string>>(new Set());

  // A watch-party guest must play whatever the host picked, so it never races.
  const isWPGuest = isWPActive && !wpStore.isHost;
  const raceKey = `${titleId}:${mediaType}:${season}:${episode}`;
  // Derived in render, not set by an effect, so a new episode counts as pending on its very first
  // render and the extraction effect cannot slip one sequential attempt in before the race starts.
  const racePending = raceResult?.key !== raceKey;
  const autoModeEarly = () => !manualPickRef.current && !isWPGuest;
  const pillScrollRef = useRef<ScrollView>(null);
  const pillXRef = useRef<Record<string, number>>({});
  // Keep the playing server's pill in view: the search can choose one that is scrolled off-screen.
  useEffect(() => {
    if (racePending) return;
    const x = pillXRef.current[selectedId];
    if (x !== undefined) pillScrollRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [selectedId, racePending]);
  // New title/episode: a pick made for the previous one does not carry over.
  const manualKeyRef = useRef(raceKey);
  if (manualKeyRef.current !== raceKey) {
    manualKeyRef.current = raceKey;
    manualPickRef.current = false;
  }

  // Read through refs inside the effect. The provider store hands back a NEW array on every
  // refresh, so depending on `providers` directly re-ran this effect, and its cleanup then
  // invalidated the race that was still in flight — while the raceKey guard stopped a new one
  // from starting. The result was a race that silently never finished. Only a genuine change of
  // title/episode may cancel a run now.
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const providersReady = providers.length > 0;

  // Everything this player opens in a hidden page carries one tag, so leaving tears it all down.
  const playerTagRef = useRef(`player-${Math.random().toString(36).slice(2, 8)}`);
  const searchTarget = { tmdbId, imdbId, type: mediaType, season, episode } as const;
  /** Servers whose stream failed to PLAY for this title/episode; later searches skip them. */
  const failedServersRef = useRef<Set<string>>(new Set());
  const failedKeyRef = useRef(raceKey);
  if (failedKeyRef.current !== raceKey) {
    failedKeyRef.current = raceKey;
    failedServersRef.current = new Set();
  }
  /** Bumped to run the search again (a hand-picked server turned out dead). */
  const [searchEpoch, setSearchEpoch] = useState(0);
  const restartSearch = useCallback(() => {
    getServerSearch(raceKey)?.cancel();
    raceKeyRef.current = null;
    raceCacheRef.current = new Map();
    setRaceResult(null);
    setSearchEpoch(e => e + 1);
  }, [raceKey]);

  // Extractors that need a real browser page. Results use the same shape as the HTTP extractors.
  const providerList_vidora = () => providersRef.current.find(p => p.id === 'vidora');
  const extractInWebView = {
    sniff: (provider?: ProviderConfig, timeoutMs = 14000) => sniffServer(provider, searchTarget, timeoutMs, playerTagRef.current),
    vidora: () => vidoraServer(providerList_vidora(), searchTarget, playerTagRef.current),
    viduki: () => vidukiBridgeServer(searchTarget, playerTagRef.current),
  };

  useEffect(() => {
    if (!providersReady || fallbackToWebPlayer || isWPGuest) return;
    if (isOffline) return;                            // already on the phone
    if (notReleased) return;                          // not aired yet: nothing to find
    if (!idReady) return;                             // a "tt…" title: wait for its TMDB id
    if (raceKeyRef.current === raceKey) return;       // already raced this title/episode

    const providerList = providersRef.current;
    const eligible = providerList.filter(p => p.enabled && RACEABLE_SERVERS.includes(p.id as any) && !failedServersRef.current.has(p.id));
    if (eligible.length === 0) {
      console.warn('[ParallelSearch] no eligible direct-API servers; using the sequential path');
      setRaceStatuses({});
      setRaceProgress(null);
      setRaceExhausted(true);
      setRaceResult({ key: raceKey, winner: undefined });
      return;
    }

    raceKeyRef.current = raceKey;
    raceCacheRef.current.clear();
    triedSequentialRef.current.clear();
    setRaceExhausted(false);

    const runId = ++raceIdRef.current;
    const stale = () => raceIdRef.current !== runId;
    // A search left over for another title/episode (a next-episode check nobody used) is dropped.
    cancelServerSearches(raceKey);

    // The server saved for this title leads (solo only if saved for this exact episode); without
    // one, the server that played last leads as a head start.
    const leader = pickSearchLeader({
      providers: providerList,
      history: getHistoryItem(titleId),
      type: mediaType, season, episode,
      lastPlayedId: selectedIdRef.current,
    });
    // The details screen (or the previous episode) may already be searching or have finished:
    // adopt that instead of starting over.
    const session = getServerSearch(raceKey) ?? startServerSearch({
      key: raceKey,
      target: searchTarget,
      providers: providerList,
      preferredId: leader.preferredId,
      stickyResume: leader.stickyResume,
      preferredIsExplicit: leader.preferredIsExplicit,
      exclude: failedServersRef.current,
    });

    let handled = false;
    let unsub: (() => void) | null = null;
    const sync = (s: SearchSession) => {
      if (stale() || handled) { unsub?.(); return; }
      setRaceStatuses(s.statuses);
      setRaceProgress(s.progress);
      if (s.cancelled && !s.outcome) { unsub?.(); return; }
      const outcome = s.outcome;
      if (!outcome) return;
      handled = true;
      unsub?.();
      raceCacheRef.current = outcome.cache;
      if (!outcome.providerId) {
        // No direct server has it. The sequential sniffer path is still untried, so this is not
        // the end of the road — it just means the race cannot help with this title.
        setRaceExhausted(true);
        setRaceResult({ key: raceKey, winner: undefined });
        return;
      }
      setRaceResult({ key: raceKey, winner: outcome.providerId });
      // A server the viewer picked by hand keeps playing; the winner is cached for a failover.
      if (!manualPickRef.current && outcome.providerId !== selectedIdRef.current) {
        selectProvider(outcome.providerId);
      }
    };
    unsub = session.subscribe(sync);
    sync(session);
    // No cleanup that cancels the run: a re-render must not abandon a search that is still going.
    // A new title/episode bumps `raceKey`, and the branch above invalidates the previous run.
  }, [raceKey, searchEpoch, providersReady, fallbackToWebPlayer, isWPGuest, notReleased, isOffline, idReady, tmdbId, mediaType, season, episode, imdbId, getHistoryItem, selectProvider]);

  // Leaving the player for good: no search (this one or a next-episode check) and no hidden page
  // may outlive it.
  useEffect(() => () => {
    raceIdRef.current++;
    cancelServerSearches();
    cancelWebJobsByTag(playerTagRef.current);
  }, []);

  // The gate can answer after a race has already begun (the date was not passed in). Drop that
  // race, and every hidden page it opened, the moment the date says the episode is not out.
  useEffect(() => {
    if (!notReleased) return;
    raceIdRef.current++;
    raceKeyRef.current = null;
    cancelServerSearches();
    cancelWebJobsByTag(playerTagRef.current);
    setRaceProgress(null);
    setRaceStatuses({});
    // No WebView will load, so nothing would ever clear the "Loading player…" overlay.
    setIsLoading(false);
  }, [notReleased]);


  // Hidden background sniffer state for iframe-based providers (CineSrc, FilmU, etc.)
  const [isSniffing, setIsSniffing] = useState(false);
  const [sniffingUrl, setSniffingUrl] = useState<string | null>(null);
  const snifferTimeoutRef = useRef<any>(null);
  const snifferWebViewRef = useRef<WebView>(null);
  const capturedStreamsRef = useRef<string[]>([]);
  const capturedSubsRef = useRef<SubtitleTrack[]>([]);
  const snifferDoneRef = useRef<boolean>(false);
  /** Which server the running sniffer belongs to; see finishSniffer. */
  const snifferProviderRef = useRef<string | undefined>(undefined);
  /** The selected server, readable from callbacks that outlive the render that made them. */
  const selectedProviderIdRef = useRef<string | undefined>(undefined);
  selectedProviderIdRef.current = selectedProvider?.id;

  // Viduki WASM Bridge state for Hermes React Native
  const [vidukiExtractorParams, setVidukiExtractorParams] = useState<{
    tmdbId: number | string;
    imdbId?: string;
    type: 'movie' | 'tv';
    season?: number;
    episode?: number;
  } | null>(null);
  const vidukiTimeoutRef = useRef<any>(null);
  const vidukiWebViewRef = useRef<WebView>(null);

  // Reset fallback if user intentionally switches provider, season, or episode
  useEffect(() => {
    setFallbackToWebPlayer(false);
    setVidukiExtractorParams(null);
    if (vidukiTimeoutRef.current) clearTimeout(vidukiTimeoutRef.current);
  }, [selectedId, season, episode]);

  const tryNextProvider = useCallback(() => {
    if (!selectedProvider || providers.length <= 1) return;
    const currentIndex = providers.findIndex(p => p.id === selectedProvider.id);
    const nextIndex = (currentIndex + 1) % providers.length;
    if (providers[nextIndex] && providers[nextIndex].id !== selectedProvider.id) {
      selectProvider(providers[nextIndex].id);
    }
  }, [selectedProvider, providers, selectProvider]);

  const finishSniffer = useCallback(async (urls: string[], subs: SubtitleTrack[]) => {
    if (snifferDoneRef.current) return;
    if (snifferProviderRef.current && snifferProviderRef.current !== selectedProviderIdRef.current) {
      // The selected server changed while this sniffer was running; its result describes a server
      // nobody is watching, and applying it would replace whatever is now playing.
      snifferDoneRef.current = true;
      if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);
      setIsSniffing(false);
      return;
    }
    snifferDoneRef.current = true;
    if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);
    setIsSniffing(false);

    if (urls.length > 0) {
      const fullSubs = await fetchSubtitlesForTitle({
        tmdbId,
        imdbId,
        type: mediaType,
        season,
        episode,
        defaultSubs: subs,
        providerId: selectedProvider?.id,
        embedUrl,
      });

      setExtractedStreamData({
        success: true,
        providerId: selectedProvider?.id || 'provider',
        streamUrls: urls,
        subtitles: fullSubs,
        embedUrl,
      });
      setIsExtracting(false);
    } else {
      setIsExtracting(false);
      setExtractError(`Could not extract direct stream from ${selectedProvider?.name || 'this server'}.`);
    }
  }, [tmdbId, imdbId, mediaType, season, episode, selectedProvider, embedUrl]);

  const startSniffer = useCallback((targetUrl: string) => {
    setIsSniffing(true);
    setSniffingUrl(targetUrl);
    // Remember whose sniffer this is, so a result arriving after the viewer (or the parallel
    // race) has moved to another server is discarded instead of applied to it.
    snifferProviderRef.current = selectedProviderIdRef.current;
    if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);
    snifferTimeoutRef.current = setTimeout(() => {
      if (!snifferDoneRef.current) {
        finishSniffer(capturedStreamsRef.current, capturedSubsRef.current);
      }
    }, 12000);
  }, [finishSniffer]);

  const handleVidukiExtractorMessage = useCallback(async (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data?.type === 'VIDUKI_STEP') { console.info(`[VidukiBridge] ${data.step} at ${data.ms}ms`); return; }
      if (vidukiTimeoutRef.current) clearTimeout(vidukiTimeoutRef.current);
      if (data?.type === 'VIDUKI_SUCCESS' && data.result?.streamUrls?.length > 0) {
        setVidukiExtractorParams(null);
        const fullSubs = await fetchSubtitlesForTitle({
          tmdbId,
          imdbId,
          type: mediaType,
          season,
          episode,
          providerId: 'viduki',
          embedUrl,
        });
        setExtractedStreamData({
          success: true,
          providerId: 'viduki',
          streamUrls: data.result.streamUrls,
          languages: data.result.languages,
          selectedLanguage: data.result.selectedLanguage,
          title: data.result.title,
          subtitles: fullSubs,
          embedUrl,
        });
        setIsExtracting(false);
      } else if (data?.type === 'VIDUKI_ERROR') {
        console.warn('[VidukiExtractor WebView] Error:', data.error);
        setVidukiExtractorParams(null);
        if (embedUrl) {
          startSniffer(embedUrl);
        } else {
          setIsExtracting(false);
          setExtractError(data.error || 'Could not extract direct stream from Viduki');
        }
      }
    } catch (err: any) {
      setVidukiExtractorParams(null);
      if (embedUrl) startSniffer(embedUrl);
    }
  }, [tmdbId, imdbId, mediaType, season, episode, embedUrl, startSniffer]);

  const handleSnifferMessage = useCallback((event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data && data.type === 'STREAM_FOUND' && data.url) {
        if (!capturedStreamsRef.current.includes(data.url)) {
          capturedStreamsRef.current.push(data.url);
          setTimeout(() => {
            if (!snifferDoneRef.current) {
              finishSniffer(capturedStreamsRef.current, capturedSubsRef.current);
            }
          }, 800);
        }
      } else if (data && data.type === 'SUBTITLE_FOUND' && data.url) {
        if (!capturedSubsRef.current.some(s => s.url === data.url)) {
          capturedSubsRef.current.push({ label: 'Subtitles', lang: 'en', url: data.url });
        }
      }
    } catch {}
  }, [finishSniffer]);

  useEffect(() => {
    if (isOffline) {
      snifferDoneRef.current = true;
      if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);
      setSniffingUrl(null);
      setIsSniffing(false);
      setIsExtracting(false);
      setExtractError(null);
      setExtractedStreamData(offlineSrc && resumeKey === mediaKey
        ? {
            success: true,
            providerId: 'offline',
            streamUrls: [offlineSrc.uri],
            subtitles: offlineSrc.subtitles,
            selectedLanguage: downloaded?.language,
          }
        : null);
      return;
    }

    if (!selectedProvider || fallbackToWebPlayer) {
      setExtractedStreamData(null);
      setIsExtracting(false);
      setIsSniffing(false);
      return;
    }

    // Not aired yet: no server can have it, so nothing is extracted or sniffed either. The
    // release overlay tells the viewer when it lands.
    if (notReleased) {
      snifferDoneRef.current = true;
      if (snifferTimeoutRef.current) {
        clearTimeout(snifferTimeoutRef.current);
        snifferTimeoutRef.current = null;
      }
      setSniffingUrl(null);
      setIsSniffing(false);
      setIsExtracting(false);
      setExtractError(null);
      setExtractedStreamData(null);
      return;
    }

    // The parallel race may already have a probed, playable result for this server — either
    // because it won, or because it was a loser the viewer has now selected by hand. Playing it
    // straight from the cache avoids a second extraction of something already proven to work.
    const cached = raceCacheRef.current.get(selectedProvider.id);
    if (cached) {
      // A sniffer started for the PREVIOUS server may still be running: it is driven by component
      // refs and a timeout rather than by this effect, so the effect's own cancellation does not
      // reach it. Left alone it finishes minutes later and overwrites a playing stream with
      // "Stream Extraction Failed" for a server that is no longer selected. Retire it here.
      snifferDoneRef.current = true;
      if (snifferTimeoutRef.current) {
        clearTimeout(snifferTimeoutRef.current);
        snifferTimeoutRef.current = null;
      }
      setSniffingUrl(null);
      setIsSniffing(false);
      setIsExtracting(false);
      setExtractError(null);
      setExtractedStreamData(cached);
      return;
    }

    // Auto mode: the race decides. Until it has finished, show the search and extract nothing.
    const autoMode = autoModeEarly();
    if (autoMode && racePending) {
      snifferDoneRef.current = true;
      if (snifferTimeoutRef.current) {
        clearTimeout(snifferTimeoutRef.current);
        snifferTimeoutRef.current = null;
      }
      setSniffingUrl(null);
      setIsSniffing(false);
      setExtractError(null);
      setExtractedStreamData(null);
      setIsExtracting(true);
      return;
    }
    // The race found nothing on any direct server. Those servers are already known to fail, so
    // move straight on to the sniffer-only servers, one at a time (they share one WebView).
    if (autoMode && RACEABLE_SERVERS.includes(selectedProvider.id as any)) {
      const nextSniffer = providers.find(p =>
        p.enabled && !RACEABLE_SERVERS.includes(p.id as any) && !triedSequentialRef.current.has(p.id));
      if (nextSniffer) {
        console.info(`[ParallelSearch] no direct server has it; trying ${nextSniffer.name}`);
        selectProvider(nextSniffer.id);
        return;
      }
    }
    if (autoMode) triedSequentialRef.current.add(selectedProvider.id);

    let isCancelled = false;
    setIsExtracting(true);
    setExtractError(null);
    setExtractedStreamData(null);
    setIsSniffing(false);
    snifferDoneRef.current = false;
    capturedStreamsRef.current = [];
    capturedSubsRef.current = [];
    if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);

    const providerId = selectedProvider.id;

    // Strategy 1: VaPlayer Direct REST API
    if (providerId === 'vaplayer') {
      extractVaPlayerStream({
        tmdbId,
        type: mediaType,
        season,
        episode,
        imdbId,
      })
        .then(res => {
          if (isCancelled) return;
          setIsExtracting(false);
          if (res.success && res.streamUrls && res.streamUrls.length > 0) {
            setExtractedStreamData(res);
          } else if (embedUrl) {
            startSniffer(embedUrl);
          } else {
            setExtractError(res.error || 'Could not extract direct stream from VaPlayer');
          }
        })
        .catch(err => {
          if (isCancelled) return;
          if (embedUrl) {
            startSniffer(embedUrl);
          } else {
            setIsExtracting(false);
            setExtractError(err.message || 'Stream extraction failed');
          }
        });
      return () => { isCancelled = true; };
    }

    // Strategy 1.5: Viduki Direct API (with WASM WebView Bridge for Hermes)
    if (providerId === 'viduki') {
      if (typeof WebAssembly === 'undefined') {
        setIsExtracting(true);
        setVidukiExtractorParams({ tmdbId, imdbId, type: mediaType, season, episode });
        if (vidukiTimeoutRef.current) clearTimeout(vidukiTimeoutRef.current);
        vidukiTimeoutRef.current = setTimeout(() => {
          if (!isCancelled) {
            console.warn('[VidukiExtractor] WASM bridge timeout (18s), falling back to sniffer');
            setVidukiExtractorParams(null);
            if (embedUrl) startSniffer(embedUrl);
          }
        }, 18000);
        return () => {
          isCancelled = true;
          if (vidukiTimeoutRef.current) clearTimeout(vidukiTimeoutRef.current);
        };
      }

      extractVidukiStream({
        tmdbId,
        type: mediaType,
        season,
        episode,
        imdbId,
      })
        .then(res => {
          if (isCancelled) return;
          if (res.success && res.streamUrls && res.streamUrls.length > 0) {
            setIsExtracting(false);
            setExtractedStreamData(res);
          } else {
            if (!embedUrl) {
              setIsExtracting(false);
              setExtractError(res.error || 'Could not extract direct stream from Viduki');
              return;
            }
            startSniffer(embedUrl);
          }
        })
        .catch(err => {
          if (isCancelled) return;
          if (embedUrl) {
            startSniffer(embedUrl);
          } else {
            setIsExtracting(false);
            setExtractError(err.message || 'Stream extraction failed');
          }
        });
      return () => { isCancelled = true; };
    }

    // VidFast and FilmU (whose player runs only inside a frame, which the hidden page provides):
    // sniffed in a hidden page, as on desktop, and played in the custom player.
    if (providerId === 'vidfast' || providerId === 'filmu') {
      extractInWebView.sniff(selectedProvider).then(res => {
        if (isCancelled) return;
        setIsExtracting(false);
        if (res.success && res.streamUrls?.length) setExtractedStreamData(res);
        else setExtractError(res.error || `Could not extract a stream from ${selectedProvider?.name || 'this server'}`);
      });
      return () => { isCancelled = true; };
    }

    // Strategy 1.7: Vidora Direct API (four parallel backends, multi-language)
    if (providerId === 'vidora') {
      extractInWebView.vidora()
        .then(res => {
          if (isCancelled) return;
          if (res.success && res.streamUrls && res.streamUrls.length > 0) {
            setIsExtracting(false);
            setExtractedStreamData(res);
          } else if (embedUrl) {
            // Vidora's own embedded player remains the fallback: it can still play titles whose
            // direct backends are blocked, which is how this provider behaved before extraction.
            setIsExtracting(false);
            setFallbackToWebPlayer(true);
          } else {
            setIsExtracting(false);
            setExtractError(res.error || 'Could not extract direct stream from Vidora');
          }
        })
        .catch(err => {
          if (isCancelled) return;
          setIsExtracting(false);
          if (embedUrl) setFallbackToWebPlayer(true);
          else setExtractError(err.message || 'Stream extraction failed');
        });
      return () => { isCancelled = true; };
    }

    // Strategy 2: VidRock Direct REST API + AES-256-GCM Decryption
    if (providerId === 'vidrock') {
      extractVidRockStream({
        tmdbId,
        type: mediaType,
        season,
        episode,
        imdbId,
      })
        .then(res => {
          if (isCancelled) return;
          if (res.success && res.streamUrls && res.streamUrls.length > 0) {
            setIsExtracting(false);
            setExtractedStreamData(res);
          } else {
            if (!embedUrl) {
              setIsExtracting(false);
              setExtractError(res.error || 'Could not extract direct stream from VidRock');
              return;
            }
            startSniffer(embedUrl);
          }
        })
        .catch(err => {
          if (isCancelled) return;
          if (embedUrl) {
            startSniffer(embedUrl);
          } else {
            setIsExtracting(false);
            setExtractError(err.message || 'Stream extraction failed');
          }
        });
      return () => { isCancelled = true; };
    }

    // Strategy 3: VidLink Direct REST API
    if (providerId === 'vidlink') {
      extractVidLinkStream({
        tmdbId,
        type: mediaType,
        season,
        episode,
        imdbId,
      })
        .then(res => {
          if (isCancelled) return;
          if (res.success && res.streamUrls && res.streamUrls.length > 0) {
            setIsExtracting(false);
            setExtractedStreamData(res);
          } else {
            if (!embedUrl) {
              setIsExtracting(false);
              setExtractError(res.error || 'Could not extract direct stream from VidLink');
              return;
            }
            startSniffer(embedUrl);
          }
        })
        .catch(err => {
          if (isCancelled) return;
          if (embedUrl) {
            startSniffer(embedUrl);
          } else {
            setIsExtracting(false);
            setExtractError(err.message || 'Stream extraction failed');
          }
        });
      return () => { isCancelled = true; };
    }

    if (embedUrl) {
      startSniffer(embedUrl);
    } else {
      setIsExtracting(false);
      setExtractError('No valid embed URL for this provider.');
    }

    return () => {
      isCancelled = true;
      if (snifferTimeoutRef.current) clearTimeout(snifferTimeoutRef.current);
      if (vidukiTimeoutRef.current) clearTimeout(vidukiTimeoutRef.current);
    };
  }, [selectedProvider?.id, tmdbId, mediaType, season, episode, imdbId, fallbackToWebPlayer, playerKey, embedUrl, racePending, notReleased, isOffline, offlineSrc, resumeKey === mediaKey]);

  // A hand-picked server skipped the search's playability check, so a dead link (a placeholder
  // image instead of video, 403/502 on its files) was only noticed after the player's own
  // timeouts. Check it now: only a DEFINITE verdict sends the search to the other servers; a
  // timeout or network error stays with the player, since some servers only answer the player.
  const probedRef = useRef<ExtractedStreamData | null>(null);
  useEffect(() => {
    const d = extractedStreamData;
    if (!d || !manualPickRef.current || isWPGuest || isOffline || d.providerId === 'offline') return;
    if (raceCacheRef.current.get(d.providerId) === d || probedRef.current === d) return;
    probedRef.current = d;
    let live = true;
    probeStream(d, d.providerId === 'vidzee' ? 9000 : undefined).then(pr => {
      if (!live || !manualPickRef.current || pr.ok) return;
      if (!/placeholder|HTTP [45]\d\d|HTML|web page|empty|no segments|not a playlist/i.test(pr.reason || '')) return;
      console.warn(`[Player] ${d.providerId} returned a dead stream (${pr.reason}) after a manual pick; searching the others`);
      failedServersRef.current.add(d.providerId);
      manualPickRef.current = false;
      setExtractedStreamData(null);
      setExtractError(null);
      restartSearch();
    }).catch(() => {});
    return () => { live = false; };
  }, [extractedStreamData, isWPGuest, isOffline, restartSearch]);

  // ─── Next-episode prep ────────────────────────────────────────────────────
  // Near the end of an episode (the last 3 minutes, or once the credits start when the title has
  // them) the next episode is searched quietly: the server playing now first, the rest only if it
  // fails. The result waits in the search registry, and the next episode's player adopts it, so
  // Next Episode / auto-next starts at once. Leaving the player cancels it with every other search.
  const prepKeyRef = useRef<string | null>(null);
  const prepOwnerRef = useRef(raceKey);
  if (prepOwnerRef.current !== raceKey) { prepOwnerRef.current = raceKey; prepKeyRef.current = null; }
  const prepNextEpisode = useCallback((cur: number, dur: number) => {
    if (mediaType !== 'tv' || !(dur > 120) || isOffline || isWPActive || notReleased || fallbackToWebPlayer) return;
    // Within the season only: whether the next season's first episode has aired is not known here.
    if (episode >= maxEpisodes) return;
    const nextEp = episode + 1;
    const credits = segments.find(sg => sg.kind === 'credits');
    if (!(dur - cur <= 180 || (credits && cur >= credits.start))) return;
    const nextKey = `${titleId}:${mediaType}:${season}:${nextEp}`;
    if (prepKeyRef.current === nextKey) return;
    const aired = seasonData?.episodes?.find((e: any) => e.episode_number === nextEp)?.air_date;
    if (isUnreleased(aired)) return;
    if (completedDownload(buildDownloadKey({ tmdbId: titleId, mediaType, season, episode: nextEp }))) return;
    prepKeyRef.current = nextKey;
    const current = selectedIdRef.current;
    const raceable = RACEABLE_SERVERS.includes(current as any);
    console.info(`[NextEpisodePrep] checking S${season}E${nextEp} (${raceable ? `${current} first` : 'all servers'})`);
    startServerSearch({
      key: nextKey,
      target: { tmdbId, imdbId, type: mediaType, season, episode: nextEp },
      providers: providersRef.current,
      preferredId: raceable ? current : undefined,
      stickyResume: raceable,
      preferredIsExplicit: raceable,
      exclude: failedServersRef.current,
    });
  }, [mediaType, isOffline, isWPActive, notReleased, fallbackToWebPlayer, episode, maxEpisodes, segments, titleId, season, seasonData, tmdbId, imdbId]);

  // A failed server is not the end. After a manual pick, fall back to the race's winner (as desktop
  // falls back into the parallel search). In auto mode after the race found nothing, move on to the
  // next untried sniffer-only server; only when those run out does the error screen stay up.
  useEffect(() => {
    if (!extractError || !selectedProvider || isWPGuest) return;
    if (manualPickRef.current) {
      const winner = raceResult?.key === raceKey ? raceResult.winner : undefined;
      if (winner && winner !== selectedProvider.id) {
        console.warn(`[Player] ${selectedProvider.name} failed after a manual pick; using the search's pick`);
        manualPickRef.current = false;
        selectProvider(winner);
      }
      return;
    }
    if (racePending) return;
    const next = providers.find(p =>
      p.enabled && !RACEABLE_SERVERS.includes(p.id as any) && !triedSequentialRef.current.has(p.id));
    if (next) {
      const t = setTimeout(() => selectProvider(next.id), 400);
      return () => clearTimeout(t);
    }
  }, [extractError, selectedProvider, isWPGuest, raceResult, raceKey, racePending, providers, selectProvider]);

  const isCustomPlayerActive =
    !fallbackToWebPlayer &&
    extractedStreamData?.streamUrls &&
    extractedStreamData.streamUrls.length > 0;

  // Save on interval and AppState changes
  useEffect(() => {
    const interval = setInterval(() => {
      saveCurrentProgress();
    }, 5000);

    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') saveCurrentProgress();
    });

    return () => {
      clearInterval(interval);
      sub.remove();
      saveCurrentProgress(); // Save on unmount / navigate away
    };
  }, [saveCurrentProgress]);

  // ─── Continuity heartbeat ─────────────────────────────────────────────
  // Broadcast playback state so other linked devices see what we're watching.
  // Starts when provider URL is ready, updates with progress, stops on unmount.
  useEffect(() => {
    if (!continuityLinked || !embedUrl) return;

    const provIndex = providers.findIndex(p => p.id === selectedId);
    const provName = providers[provIndex]?.name || '';

    startBroadcasting({
      tmdbId,
      mediaType,
      title,
      thumbnail: posterPath,
      season: mediaType === 'tv' ? season : undefined,
      episode: mediaType === 'tv' ? episode : undefined,
      provider: provName,
      providerIndex: provIndex !== -1 ? provIndex : undefined,
      progress: localProgressRef.current,
      duration: durationRef.current || 0,
    });

    // Update continuity with progress every 3s
    const continuityInterval = setInterval(() => {
      updateBroadcast({
        progress: localProgressRef.current,
        duration: durationRef.current || 0,
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
        isPlaying: true,
      });
    }, 3_000);

    return () => {
      clearInterval(continuityInterval);
      updateBroadcast({
        progress: localProgressRef.current,
        duration: durationRef.current || 0,
        isPlaying: false,
      }, true);
      stopBroadcasting();
    };
  }, [continuityLinked, embedUrl, tmdbId, mediaType, season, episode, selectedId]);

  // ─── Handlers ──────────────────────────────────────────────────────────────

  // Force landscape when the player goes fullscreen, restore portrait on exit.
  const applyFullscreen = useCallback(async (fs: boolean) => {
    try {
      await ScreenOrientation.lockAsync(
        fs
          ? ScreenOrientation.OrientationLock.LANDSCAPE
          : ScreenOrientation.OrientationLock.PORTRAIT_UP
      );
    } catch { /* orientation lock unsupported on this platform */ }
  }, []);

  // Safety: if we unmount (navigate away) while fullscreen, snap back to portrait.
  useEffect(() => {
    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, []);

  // If the next episode ends on an error screen there is no player left to exit fullscreen
  // with, so leave it here.
  useEffect(() => {
    if (!isCustomPlayerFullscreen || !(extractError || hasError || notReleased)) return;
    setIsCustomPlayerFullscreen(false);
    onFullscreenChange?.(false);
    applyFullscreen(false);
  }, [extractError, hasError, notReleased, isCustomPlayerFullscreen, onFullscreenChange, applyFullscreen]);

  const handleMessage = useCallback((event: any) => {
    try {
      const raw = event.nativeEvent.data;
      const data = typeof raw === 'string' ? JSON.parse(raw) : raw;

      // Fullscreen enter/exit from the embedded player → force orientation.
      if (data?.type === 'FULLSCREEN') {
        applyFullscreen(!!data.value);
        return;
      }

      // If we receive ANY valid JSON message from the iframe, it means the player has
      // initialized its JS and is active. Dismiss the loading overlay immediately.
      setIsLoading(false);

      // vaplayer.ru  →  PLAYER_EVENT
      if (data?.type === 'PLAYER_EVENT') {
        const { player_status, player_progress, event: ev, currentTime, duration } = data.data ?? {};

        if (duration) {
          durationRef.current = duration;
        }

        if (player_status === 'playing') {
          if (player_progress !== undefined) {
            localProgressRef.current = player_progress;
          }
          const wp = wpStoreRef.current;
          if (wpActiveRef.current && wp.isHost) {
            if (!wp.isPlaying || Math.abs(wp.timestamp - player_progress) > 5) {
              wp.updateRoomState({ timestamp: player_progress, isPlaying: true });
            }
          }
        } else if (player_status === 'paused' || player_status === 'idle') {
          saveCurrentProgress();
          const wp = wpStoreRef.current;
          if (wpActiveRef.current && wp.isHost && wp.isPlaying) {
            wp.updateRoomState({ timestamp: player_progress || localProgressRef.current, isPlaying: false });
          }
        }
        
        // vidnest.fun sends { type:'PLAYER_EVENT', data:{ event, currentTime, duration } }
        if (ev === 'timeupdate') {
          if (currentTime !== undefined) {
            localProgressRef.current = currentTime;
          }
          const wp = wpStoreRef.current;
          if (wpActiveRef.current && wp.isHost) {
            if (!wp.isPlaying || Math.abs(wp.timestamp - currentTime) > 5) {
              wp.updateRoomState({ timestamp: currentTime, isPlaying: true });
            }
          }
        } else if (ev === 'pause') {
          saveCurrentProgress();
          const wp = wpStoreRef.current;
          if (wpActiveRef.current && wp.isHost && wp.isPlaying) {
            wp.updateRoomState({ timestamp: currentTime || localProgressRef.current, isPlaying: false });
          }
        }
      }

      // vidnest.fun  →  MEDIA_DATA
      if (data?.type === 'MEDIA_DATA') {
        const entry = data.data?.[String(titleId)] ?? data.data?.[String(tmdbId)];
        if (entry) {
          const watched =
            entry.progress?.watched ??
            entry.show_progress?.[`s${season}e${episode}`]?.progress?.watched;
          if (watched) {
            localProgressRef.current = watched;
          }
        }
      }
    } catch { /* non-JSON or unrelated messages */ }
  }, [tmdbId, season, episode, saveCurrentProgress, applyFullscreen]);



  const handleProviderChange = useCallback((id: string) => {
    manualPickRef.current = true;
    selectProvider(id);
    bump();
    if (isWPActive && wpStore.isHost) {
      wpStore.updateRoomState({ server: id });
    }
  }, [selectProvider, bump, isWPActive, wpStore]);

  // ─── Style tokens ──────────────────────────────────────────────────────────
  const textColor = isDark ? '#FFFFFF' : '#0A0A0F';
  const subColor = isDark ? '#A9B1D6' : '#5A5A62';
  const borderColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)';

  // Enable ad-blocking for all providers by default.
  // We disable it for vidking ONLY on iOS because it causes a flickering loop.
  // On Android, standard INJECTED_JS safely blocks ads without breaking controls.
  const isAdBlockEnabled = Platform.OS === 'ios' && selectedProvider?.id === 'vidking' ? false : true;
  
  const useLightInjection =
    (Platform.OS === 'ios' && (selectedProvider?.id === 'vaplayer' || selectedProvider?.id === 'vidrock'));


  // iOS-specific ad-blocking tweaks to prevent blank screens/broken controls
  const iOSInjectedJS = `
    (function() {
      // 1. Relay messages
      function relay(event) {
        try {
          window.ReactNativeWebView.postMessage(
            typeof event.data === 'string' ? event.data : JSON.stringify(event.data)
          );
        } catch(_) {}
      }
      window.addEventListener('message', relay);
      document.addEventListener('message', relay);

      // Add SYNC_COMMAND listener for Watch Party sync
      window.addEventListener('message', function(e) {
        try {
          const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
          if (data && data.type === 'SYNC_COMMAND') {
            const vids = document.querySelectorAll('video');
            vids.forEach(v => {
              if (data.action === 'seek' && typeof data.time === 'number') {
                if (Math.abs(v.currentTime - data.time) > 2) v.currentTime = data.time;
              } else if (data.action === 'play') {
                v.play();
              } else if (data.action === 'pause') {
                v.pause();
              }
            });
          }
        } catch(_) {}
      });

      // 2. Popup blocking only (lighter on iOS — no broad DOM hiding that
      //    tends to nuke player controls / cause blank screens)
      window.open = function() { console.log('Blocked window.open'); return null; };
      window.alert = function() { return true; };

      // Inject CSS - narrow, explicit ad containers ONLY (no wildcard pop/banner)
      const style = document.createElement('style');
      style.innerHTML = \`
        #popunder, .ads, [id*="popunder"], [class*="popunder"],
        [id*="pop-under"], [class*="pop-under"],
        .overlay-ads, #overlay-ads, [id*="overlay-ads"],
        iframe[src*="ads"], iframe[src*="googleads"] {
          display: none !important;
          pointer-events: none !important;
          visibility: hidden !important;
          width: 0 !important;
          height: 0 !important;
          opacity: 0 !important;
        }
      \`;
      document.head.appendChild(style);

      // 3. Neutralize new-tab links (no click interception — that broke
      //    legit player buttons on iOS)
      setInterval(() => {
        document.querySelectorAll('a[target="_blank"]').forEach(a => a.target = "_self");
      }, 2000);
    })();
    true;
  `;


  const userAgent = Platform.OS === 'ios'
    ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
    : "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

  return (
    <View style={isFs ? styles.fullscreenRoot : styles.root}>
      {/* ── Player Frame ── */}
      <View
        style={
          isFs
            ? styles.fullscreenPlayerFrame
            : [styles.playerFrame, { borderColor }]
        }
      >

        {isCustomPlayerActive && extractedStreamData?.streamUrls ? (
          <CustomPhonePlayer
            offline={extractedStreamData.providerId === 'offline'}
            settingsKey={titleSettingsKey(mediaType, tmdbId)}
            streamUrls={extractedStreamData.streamUrls}
            segments={segments}
            languages={extractedStreamData.languages}
            selectedLanguage={extractedStreamData.selectedLanguage}
            onLanguageChange={(lang) => {
              setExtractedStreamData(prev => prev ? ({ ...prev, selectedLanguage: lang }) : null);
            }}
            title={title}
            cleanTitle={title.replace(/\s*—\s*S\d+.*$/, '')}
            posterPath={posterPath}
            initialTime={resumeAt}
            subtitles={extractedStreamData.subtitles || []}
            mediaType={mediaType}
            season={season}
            episode={episode}
            totalSeasons={tvSeasons.length}
            totalEpisodes={maxEpisodes}
            accentColor={accentColor}
            isDark={isDark}
            providerId={extractedStreamData.providerId || selectedProvider?.id}
            embedUrl={embedUrl}
            onBack={() => router.back()}
            onNextEpisode={() => {
              if (episode < maxEpisodes) {
                setEpisode(ep => ep + 1);
                if (isWPActive && wpStore.isHost) {
                  wpStore.updateRoomState({ season, episode: episode + 1, timestamp: 0 });
                }
              } else if (season < tvSeasons.length) {
                setSeason(s => s + 1);
                setEpisode(1);
                if (isWPActive && wpStore.isHost) {
                  wpStore.updateRoomState({ season: season + 1, episode: 1, timestamp: 0 });
                }
              }
            }}
            hasNextEpisode={mediaType === 'tv' && (episode < maxEpisodes || season < tvSeasons.length)}
            onTimeUpdate={(cur, dur) => {
              localProgressRef.current = cur;
              if (dur > 0) durationRef.current = dur;
              prepNextEpisode(cur, dur);
              if (isWPActive && wpStore.isHost) {
                if (!wpStore.isPlaying || Math.abs(wpStore.timestamp - cur) > 5) {
                  wpStore.updateRoomState({ timestamp: cur, isPlaying: true });
                }
              }
            }}
            onPlay={() => {
              if (isWPActive && wpStore.isHost && !wpStore.isPlaying) {
                wpStore.updateRoomState({ isPlaying: true });
              }
            }}
            onPause={() => {
              saveCurrentProgress();
              if (isWPActive && wpStore.isHost && wpStore.isPlaying) {
                wpStore.updateRoomState({ timestamp: localProgressRef.current, isPlaying: false });
              }
            }}
            onSeek={(time) => {
              localProgressRef.current = time;
              if (isWPActive && wpStore.isHost) {
                wpStore.updateRoomState({ timestamp: time });
              }
            }}
            onMirrorChange={(mirrorIdx) => {
              if (isWPActive && wpStore.isHost) {
                wpStore.updateRoomState({ mirror: mirrorIdx });
              }
            }}
            initialFullscreen={isCustomPlayerFullscreen}
            onFullscreenChange={(fs) => {
              setIsCustomPlayerFullscreen(fs);
              onFullscreenChange?.(fs);
            }}
            onAllMirrorsFailed={() => {
              setExtractedStreamData(null);
              if (isOffline) {
                console.warn('[Player] The downloaded file could not be played; streaming instead');
                setOffline({ key: mediaKey, source: null });
                return;
              }
              // This server's stream cannot be played: later searches for this title skip it. A
              // server picked by hand used to sit here on an error with one mirror; it now sends
              // the search out over the others, as an automatic pick does.
              if (selectedProvider && !isWPGuest) {
                failedServersRef.current.add(selectedProvider.id);
                if (manualPickRef.current) {
                  console.warn(`[Player] ${selectedProvider.name} could not be played after a manual pick; searching the other servers`);
                  manualPickRef.current = false;
                  setExtractError(null);
                  restartSearch();
                  return;
                }
              }
              setExtractError(`All stream mirrors failed on ${selectedProvider?.name || 'this server'}.`);
            }}
            isWPActive={isWPActive}
            isWPHost={wpStore.isHost}
            targetIsPlaying={isWPActive && !wpStore.isHost ? wpStore.isPlaying : undefined}
            targetTimestamp={isWPActive && !wpStore.isHost ? wpStore.timestamp : undefined}
            targetMirrorIndex={isWPActive && !wpStore.isHost ? wpStore.mirror : undefined}
            autoPlay={isWPActive && !wpStore.isHost ? wpStore.isPlaying : true}
          />
        ) : isOffline ? (
          <View style={styles.overlay}><ActivityIndicator size="large" color={accentColor} /></View>
        ) : notReleased ? (
          // Not aired yet: no embed is loaded and no server is searched. The date is the answer.
          <View style={styles.overlay}>
            <Ionicons name="calendar-outline" size={44} color={accentColor} />
            <Text style={styles.errTitle}>
              {mediaType === 'tv' ? `S${season}:E${episode} hasn't aired yet` : "Not out yet"}
            </Text>
            <Text style={styles.errSub}>
              {mediaType === 'tv' ? 'Airs on ' : 'Releases on '}
              {formatReleaseDate(unreleasedDate)}
              {releaseCountdown(unreleasedDate) ? ` · ${releaseCountdown(unreleasedDate)}` : ''}
            </Text>
          </View>
        ) : !hasError && embedUrl && !playbackTakenOver ? (
          <WebView
            key={`${playerKey}_${embedUrl}`}
            ref={webViewRef}
            source={{ uri: embedUrl }}
            style={styles.webView}
            injectedJavaScript={
              (useLightInjection
                ? iOSInjectedJS
                : Platform.OS === 'ios'
                  ? (isAdBlockEnabled ? iOSInjectedJS : INJECTED_JS_MINIMAL)
                  : (isAdBlockEnabled ? INJECTED_JS : INJECTED_JS_MINIMAL)
              ) + FULLSCREEN_JS
            }
            onMessage={handleMessage}
            onLoadStart={() => setIsLoading(true)}
            onLoadEnd={() => setIsLoading(false)}
            onError={() => { setIsLoading(false); setHasError(true); }}
            onHttpError={() => { setIsLoading(false); setHasError(true); }}
            allowsFullscreenVideo
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            scrollEnabled={false}
            injectedJavaScriptForMainFrameOnly={false}
            javaScriptCanOpenWindowsAutomatically={!isAdBlockEnabled}
            setSupportMultipleWindows={false}
            onOpenWindow={(event) => {
              if (isAdBlockEnabled) {
                console.log('Blocked onOpenWindow:', event.nativeEvent.targetUrl);
              }
            }}
            onShouldStartLoadWithRequest={(request) => {
              if (!isAdBlockEnabled) return true;
              if (Platform.OS === 'ios') {
                const { url, navigationType } = request;
                
                // Allow the initial embed URL and non-click navigations (standard player bounces)
                if (navigationType === 'other' || url === embedUrl) return true;

                // For clicks, only allow if they stay on the same domain
                if (navigationType === 'click') {
                  try {
                    const targetHost = new URL(url).hostname;
                    const baseHost = new URL(embedUrl).hostname;
                    if (targetHost === baseHost || targetHost.endsWith('.' + baseHost)) {
                      return true;
                    }
                    console.log('[AdBlock] Blocked popup click to:', url);
                    return false;
                  } catch {
                    return false;
                  }
                }

                return true;
              }

              const { url, mainDocumentURL } = request;
              // Only allow the initial embed URL or things on the same domain
              if (!embedUrl) return false;

              try {
                const targetHost = new URL(url).hostname;
                const baseHost = new URL(embedUrl).hostname;

                // Allow the base domain, common CDN domains, or internal blob/data URLs
                const isAllowed =
                  targetHost === baseHost ||
                  targetHost.endsWith(baseHost) ||
                  url.startsWith('blob:') ||
                  url.startsWith('data:') ||
                  url === embedUrl ||
                  url === mainDocumentURL;

                if (!isAllowed) {
                  console.log('[AdBlock] Blocked navigation to:', url);
                }

                return isAllowed;
              } catch {
                return false;
              }
            }}
            // Use platform-specific UA
            userAgent={userAgent}
          />
        ) : null}

        {/* Hidden WebViews for browser-only servers taking part in the parallel race */}
        <HiddenWebJobsHost />

        {/* Hidden Background Stream Sniffer for Embed Providers */}
        {isSniffing && sniffingUrl ? (
          <View
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              opacity: 0.01,
              top: 0,
              left: 0,
              overflow: 'hidden',
              zIndex: -1,
            }}
            pointerEvents="none"
          >
            <WebView
              ref={snifferWebViewRef}
              source={{ uri: sniffingUrl }}
              injectedJavaScriptBeforeContentLoaded={MUTE_MEDIA_JS + SNIFFER_INJECTED_JS}
              {...SILENT_WEBVIEW_PROPS}
              injectedJavaScript={SNIFFER_INJECTED_JS}
              onMessage={handleSnifferMessage}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              userAgent={userAgent}
              onShouldStartLoadWithRequest={(req) => {
                const u = req.url;
                // Filter out non-http URLs (about:srcdoc, blob:, data:, javascript:)
                // to prevent them being passed to Linking.openURL which causes console warnings
                if (!u || !u.startsWith('http')) return true;
                if (u.includes('.m3u8') || u.includes('/playlist/') ||
                    (u.includes('.mp4') && !u.includes('init.mp4') && !u.includes('/segment'))) {
                  const isAudio = u.includes('/audio/') || u.includes('audio.m3u8') ||
                                  u.includes('_audio') || u.includes('-audio') ||
                                  u.includes('/audios/') || u.includes('track/audio') ||
                                  u.includes('.aac') || u.includes('.m4a') ||
                                  u.includes('rendition/audio');
                  if (!isAudio && !capturedStreamsRef.current.includes(u)) {
                    capturedStreamsRef.current.push(u);
                    setTimeout(() => {
                      if (!snifferDoneRef.current) {
                        finishSniffer(capturedStreamsRef.current, capturedSubsRef.current);
                      }
                    }, 800);
                  }
                }
                return true;
              }}
            />
          </View>
        ) : null}

        {/* Viduki WASM Headless Extractor Bridge (runs in WKWebView / Chromium with native WebAssembly) */}
        {vidukiExtractorParams ? (
          <View
            style={{
              position: 'absolute',
              width: 1,
              height: 1,
              opacity: 0.01,
              top: 0,
              left: 0,
              overflow: 'hidden',
              zIndex: -10,
            }}
            pointerEvents="none"
          >
            <WebView
              ref={vidukiWebViewRef}
              source={{ uri: VIDUKI_BRIDGE_PAGE }}
              {...SILENT_WEBVIEW_PROPS}
              injectedJavaScriptBeforeContentLoaded={MUTE_MEDIA_JS}
              injectedJavaScript={getVidukiWasmExtractorScript(vidukiExtractorParams)}
              onMessage={handleVidukiExtractorMessage}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              originWhitelist={['*']}
              allowUniversalAccessFromFileURLs={true}
              allowFileAccessFromFileURLs={true}
              allowFileAccess={true}
              mixedContentMode="always"
            />
          </View>
        ) : null}

        {/* Universal Stream Extracting Overlay */}
        {isExtracting && (
          <View style={styles.overlay} pointerEvents="none">
            {posterPath && (
              <AnimatedExpoImage
                source={{ uri: getImageUrl(posterPath, 'w500') ?? undefined }}
                style={[StyleSheet.absoluteFillObject, { opacity: 0.35 }]}
                contentFit="cover"
                sharedTransitionTag={`poster-${tmdbId}`}
              />
            )}
            <ActivityIndicator size="large" color={accentColor} />
            {racePending && !manualPickRef.current && !isWPGuest && (
              <View style={{ width: 160, marginTop: 14 }}>
                <SearchProgressBar done={raceProgress?.done ?? 0} total={raceProgress?.total ?? 0} color={accentColor} />
              </View>
            )}
            <Text
              style={[
                styles.overlayText,
                {
                  color: 'rgba(255,255,255,0.7)',
                  textShadowColor: 'rgba(0,0,0,0.8)',
                  textShadowRadius: 4,
                  textShadowOffset: { width: 0, height: 1 },
                },
              ]}
            >
              {/* While the race decides no single server is being used, so name none. */}
              {racePending && !manualPickRef.current && !isWPGuest
                ? (raceProgress
                    ? `Finding a stream… ${raceProgress.done}/${raceProgress.total} servers checked`
                    : 'Finding a stream…')
                : `Extracting direct stream from ${selectedProvider?.name || 'server'}…`}
            </Text>
          </View>
        )}

        {/* Stream Extraction Error Overlay */}
        {extractError && !fallbackToWebPlayer && (
          <View style={styles.overlay}>
            <Ionicons name="alert-circle-outline" size={44} color="rgba(255,255,255,0.3)" />
            <Text style={styles.errTitle}>Stream Extraction Failed</Text>
            <Text style={styles.errSub}>{extractError}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                onPress={() => setPlayerKey(k => k + 1)}
                style={[styles.retryBtn, { borderColor: accentColor, marginTop: 0 }]}
                activeOpacity={0.7}
              >
                <Ionicons name="refresh" size={15} color={accentColor} />
                <Text style={[styles.retryText, { color: accentColor }]}>Retry</Text>
              </TouchableOpacity>
              {providers.length > 1 && (
                <TouchableOpacity
                  onPress={tryNextProvider}
                  style={[
                    styles.retryBtn,
                    {
                      borderColor: 'rgba(255,255,255,0.3)',
                      backgroundColor: 'rgba(255,255,255,0.1)',
                      marginTop: 0,
                    },
                  ]}
                  activeOpacity={0.7}
                >
                  <Ionicons name="server-outline" size={15} color="#FFF" />
                  <Text style={[styles.retryText, { color: '#FFF' }]}>Try Next Server</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => setFallbackToWebPlayer(true)}
                style={[
                  styles.retryBtn,
                  {
                    borderColor: 'rgba(255,255,255,0.2)',
                    backgroundColor: 'rgba(255,255,255,0.08)',
                    marginTop: 0,
                  },
                ]}
                activeOpacity={0.7}
              >
                <Ionicons name="globe-outline" size={15} color="#FFF" />
                <Text style={[styles.retryText, { color: '#FFF' }]}>Play in Web Player</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Loading */}
        {isLoading && !isOffline && (
          <View style={styles.overlay} pointerEvents="none">
            {posterPath && (
              <AnimatedExpoImage
                source={{ uri: getImageUrl(posterPath, 'w500') ?? undefined }}
                style={[StyleSheet.absoluteFillObject, { opacity: 0.35 }]}
                contentFit="cover"
                sharedTransitionTag={`poster-${tmdbId}`}
              />
            )}
            <ActivityIndicator size="large" color={accentColor} />
            <Text style={[styles.overlayText, { color: 'rgba(255,255,255,0.5)', textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } }]}>
              Loading player…
            </Text>
          </View>
        )}

        {/* Error */}
        {hasError && (
          <View style={styles.overlay}>
            <Ionicons name="alert-circle-outline" size={44} color="rgba(255,255,255,0.3)" />
            <Text style={styles.errTitle}>{notReleased ? 'Episode Not Released' : 'Player unavailable'}</Text>
            <Text style={styles.errSub}>{notReleased ? 'This episode is not released yet or playing differently. Try a different provider.' : 'Try switching to another provider below'}</Text>
            <TouchableOpacity
              onPress={bump}
              style={[styles.retryBtn, { borderColor: accentColor }]}
              activeOpacity={0.7}
            >
              <Ionicons name="refresh" size={15} color={accentColor} />
              <Text style={[styles.retryText, { color: accentColor }]}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Superseded — another linked device took over playback */}
        {playbackTakenOver && (
          <View style={styles.overlay}>
            <Ionicons name="phone-portrait-outline" size={44} color={accentColor} />
            <Text style={styles.takeoverTitle}>Now playing on {takenOverByName || 'another device'}</Text>
            <Text style={styles.errSub}>Playback moved to another device. Returning you back…</Text>
            <TouchableOpacity
              onPress={() => router.back()}
              style={[styles.retryBtn, { borderColor: accentColor }]}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={15} color={accentColor} />
              <Text style={[styles.retryText, { color: accentColor }]}>Back</Text>
            </TouchableOpacity>
          </View>
        )}

      </View>

      {/* ── Controls Bar ── */}
      {!isFs && (
        <View style={[styles.controlsBar, { borderColor }]}>
          {/* No fill of its own: the bar sits on the screen's blurred backdrop, exactly like the
              details below it. The black came from the player wrapper, not from here. */}

        <View style={styles.wpBar}>
          <Text style={[styles.wpLabel, { color: textColor }]}>Watch Party</Text>
          {isWPActive ? (
            <TouchableOpacity onPress={() => wpStore.leaveRoom()} style={[styles.wpBtn, { backgroundColor: 'rgba(255,59,48,0.15)' }]}>
              <Ionicons name="exit-outline" size={14} color="#FF3B30" />
              <Text style={[styles.wpBtnText, { color: '#FF3B30' }]}>Leave {wpStore.roomId}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={async () => {
              await wpStore.createRoom({
                tmdbId, mediaType, season, episode, server: selectedId, timestamp: resumeAt
              });
            }} style={[styles.wpBtn, { backgroundColor: isDark ? accentColor + '20' : accentColor }]}>
              <Ionicons name="people" size={14} color={isDark ? accentColor : '#FFF'} />
              <Text style={[styles.wpBtnText, { color: isDark ? accentColor : '#FFF' }]}>Create Room</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* TV: Season / Episode pickers */}
        {mediaType === 'tv' && (
          <View style={styles.epRow}>
            <DropdownPicker
              label="Season"
              value={season}
              options={seasonOptions}
              textColor={textColor}
              subColor={subColor}
              accentColor={accentColor}
              onChange={(val) => { 
                setSeason(val); 
                setEpisode(1); 
                bump(); 
                if (isWPActive && wpStore.isHost) wpStore.updateRoomState({ season: val, episode: 1, timestamp: 0 });
              }}
            />
            <View style={[styles.vDivider, { backgroundColor: borderColor }]} />
            <DropdownPicker
              label="Episode"
              value={episode}
              options={episodeOptions}
              textColor={textColor}
              subColor={subColor}
              accentColor={accentColor}
              onChange={(val) => { 
                setEpisode(val); 
                bump(); 
                if (isWPActive && wpStore.isHost) wpStore.updateRoomState({ episode: val, timestamp: 0 });
              }}
            />
          </View>
        )}

        {/* Provider Selector. The pills mirror the parallel search as it runs (desktop shows the same
            states in its server list): checking → spinner, failed → dimmed, works → check. Nothing is
            filled until the search has chosen, so the highlight never points at a server that is not
            what is playing. */}
        {isOffline ? (
          <View style={styles.offlineRow}>
            <Ionicons name="download-outline" size={16} color={subColor} />
            <Text style={[styles.pillText, { color: subColor }]}>Playing from your downloads</Text>
          </View>
        ) : (
        <ScrollView
          ref={pillScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.providerRow}
        >
          {providers.map(p => {
            const searching = racePending && !manualPickRef.current && !isWPGuest;
            const active = !searching && p.id === selectedId;
            const st = raceKeyRef.current === raceKey ? raceStatuses[p.id] : undefined;
            const failed = st === 'failed' && !active;
            return (
              <TouchableOpacity
                key={p.id}
                onLayout={e => { pillXRef.current[p.id] = e.nativeEvent.layout.x; }}
                onPress={() => handleProviderChange(p.id)}
                activeOpacity={0.7}
                accessibilityLabel={`${p.name}${active ? ', playing' : st === 'trying' ? ', checking' : failed ? ', unavailable' : ''}`}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? accentColor : 'transparent',
                    borderColor: active ? accentColor : st === 'trying' ? `${accentColor}99` : borderColor,
                    opacity: failed ? 0.42 : 1,
                  },
                ]}
              >
                {p.icon ? (
                  <Text style={styles.pillIcon}>{p.icon}</Text>
                ) : null}
                <Text style={[styles.pillText, { color: active ? '#FFF' : subColor }]}>
                  {p.name}
                </Text>
                {active ? (
                  <View style={styles.activeDot} />
                ) : st === 'trying' && searching ? (
                  <ActivityIndicator size="small" color={accentColor} style={styles.pillSpinner} />
                ) : st === 'ok' ? (
                  <Ionicons name="checkmark" size={13} color="#34C759" />
                ) : null}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        )}
      </View>
      )}

      {/* Watch Party In-App Dialog */}
      <AppDialog
        config={wpStore.notification ? {
          title: wpStore.notification.title,
          message: wpStore.notification.message,
          icon: wpStore.notification.icon as any,
          iconColor: wpStore.notification.iconColor,
          buttons: [{ text: 'OK', style: 'accent' }],
        } : null}
        onDismiss={() => wpStore.clearNotification()}
      />
    </View>
  );
}

// ─── Sub-component: DropdownPicker ──────────────────────────────────────────

interface DropdownOption {
  label: string;
  value: number;
}

interface DropdownPickerProps {
  label: string;
  value: number;
  options: DropdownOption[];
  textColor: string;
  subColor: string;
  accentColor: string;
  onChange: (val: number) => void;
}

function DropdownPicker({ label, value, options, textColor, subColor, accentColor, onChange }: DropdownPickerProps) {
  const [visible, setVisible] = useState(false);
  const theme = useTheme();
  const buttonLabel = `${label} ${value}`;

  return (
    <>
      <TouchableOpacity
        style={styles.dropdownBtn}
        onPress={() => setVisible(true)}
        activeOpacity={0.7}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.pickerLabel, { color: subColor, fontFamily: theme.typography.fontFamily.bodyBold }]} numberOfLines={1}>{label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.pickerValue, { color: textColor, fontFamily: theme.typography.fontFamily.bodyMedium, flexShrink: 1 }]} numberOfLines={1}>{buttonLabel}</Text>
            <Ionicons name="chevron-down" size={16} color={subColor} style={{ marginLeft: 4, marginTop: Platform.OS === 'ios' ? 1 : 0 }} />
          </View>
        </View>
      </TouchableOpacity>

      <AnimatedBottomSheet
        visible={visible}
        onClose={() => setVisible(false)}
        title={`Select ${label}`}
      >
        <FlatList
          data={options}
          keyExtractor={item => String(item.value)}
          style={styles.modalList}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            const isActive = item.value === value;
            return (
              <TouchableOpacity
                style={[
                  styles.modalOption,
                  { 
                    backgroundColor: isActive ? `${accentColor}1F` : 'transparent',
                    borderColor: isActive ? accentColor : 'transparent',
                    borderWidth: 1,
                  }
                ]}
                onPress={() => {
                  onChange(item.value);
                  setVisible(false);
                }}
              >
                <Text style={[styles.modalOptionText, {
                  color: isActive ? accentColor : theme.colors.textPrimary,
                  fontFamily: isActive ? theme.typography.fontFamily.bodyBold : theme.typography.fontFamily.bodyMedium,
                  flexShrink: 1,
                  marginRight: 8
                }]} numberOfLines={2}>
                  {item.label}
                </Text>
                {isActive && <Ionicons name="checkmark" size={20} color={accentColor} />}
              </TouchableOpacity>
            );
          }}
        />
      </AnimatedBottomSheet>
    </>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  fullscreenRoot: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    backgroundColor: '#000',
    zIndex: 999999,
  },

  // Player
  playerFrame: {
    width: SCREEN_WIDTH,
    height: PLAYER_HEIGHT,
    backgroundColor: '#000',
    overflow: 'hidden',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fullscreenPlayerFrame: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    backgroundColor: '#000',
    zIndex: 999999,
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#08090E',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  overlayText: {
    fontSize: 13,
    fontFamily: Theme.typography.fontFamily.regular,
  },
  errTitle: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 16,
    fontFamily: Theme.typography.fontFamily.bold,
    marginTop: 6,
  },
  takeoverTitle: {
    color: 'white',
    fontSize: 17,
    fontFamily: Theme.typography.fontFamily.bold,
    marginTop: 8,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  errSub: {
    color: 'rgba(255,255,255,0.35)',
    fontSize: 13,
    fontFamily: Theme.typography.fontFamily.regular,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  retryText: {
    fontSize: 14,
    fontFamily: Theme.typography.fontFamily.bold,
  },

  // Controls
  controlsBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    paddingBottom: 12,
  },

  // TV pickers
  wpBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  wpLabel: {
    fontSize: 13,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  wpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  wpBtnText: {
    fontSize: 12,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  epRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 20,
  },
  dropdownBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  pickerLabel: {
    fontSize: 10,
    fontFamily: Theme.typography.fontFamily.bold,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  pickerValue: {
    fontSize: 16,
    fontFamily: Theme.typography.fontFamily.heavy,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: 'rgba(20, 21, 32, 0.95)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: SCREEN_WIDTH * 1.2,
    paddingBottom: 30,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: Theme.typography.fontFamily.bold,
    color: '#FFF',
  },
  modalList: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  modalOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginBottom: 4,
  },
  modalOptionText: {
    fontSize: 16,
  },
  vDivider: {
    width: 1,
    height: 36,
    marginTop: 12,
  },

  // Provider pills
  offlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    minHeight: 34,
  },
  providerRow: {
    paddingHorizontal: 16,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  pillIcon: {
    fontSize: 13,
  },
  pillText: {
    fontSize: 13,
    fontFamily: Theme.typography.fontFamily.bold,
    letterSpacing: 0.2,
  },
  pillSpinner: { transform: [{ scale: 0.7 }], marginLeft: -2, marginRight: -4 },
  activeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255,255,255,0.6)',
    marginLeft: 2,
  },
});

