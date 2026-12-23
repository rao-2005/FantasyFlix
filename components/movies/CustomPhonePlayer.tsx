import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Dimensions,
  useWindowDimensions,
  Platform,
  ActivityIndicator,
  Modal,
  PanResponder,
  GestureResponderEvent,
  BackHandler,
} from 'react-native';
import WebView, { WebViewMessageEvent } from 'react-native-webview';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path, G } from 'react-native-svg';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInUp,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  Easing,
  useReducedMotion,
} from 'react-native-reanimated';
import { SubtitleCue, SubtitleTrack, parseSubtitles, fetchSubtitleContent, resolvePlayerBaseUrl } from '../../api/streamExtraction';
import { HLS_JS_SOURCE } from '../../constants/hlsScript';
import { canonAudioLang } from '../../utils/hlsDownload';
import { audioTrackLabel } from '../../utils/audioTrackLabel';
import {
  describeSubtitle, findSubtitle, getTitleSettings, levelForHeight, useTitleSettingsStore, type TitleSettings,
} from '../../store/titleSettingsStore';
import * as FileSystem from 'expo-file-system/legacy';
import { PlayerPanel, PanelIcon, type PanelKind } from './PlayerPanels';
import { PlayerGestureLayer } from './PlayerGestures';
import type { Segment, Segments } from '../../api/segmentsApi';
import { usePlayerPreferencesStore } from '../../store/playerPreferencesStore';

// Portrait dimensions whatever the orientation at load (see VideoPlayer's PLAYER_HEIGHT).
const _win = Dimensions.get('window');
const SCREEN_WIDTH = Math.min(_win.width, _win.height);
const SCREEN_HEIGHT = Math.max(_win.width, _win.height);

/**
 * ±10 ring: a thin open circle with a small chevron head at the top, pointing the way it seeks.
 * Drawn rather than taken from an icon font so the stroke weight matches the play ring.
 * The arc runs clockwise from 12 o'clock to 10 o'clock (r=11 around 16,16); "back" is its mirror.
 */
function SeekRing({ dir, size = 38, color }: { dir: 'back' | 'fwd'; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <G transform={dir === 'back' ? 'translate(32,0) scale(-1,1)' : undefined}>
        <Path d="M16 5 A11 11 0 1 1 6.47 10.5" stroke={color} strokeWidth={2} strokeLinecap="round" fill="none" />
        <Path d="M12.6 1.9 L16.4 5 L12.6 8.1" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </G>
    </Svg>
  );
}
export const DEFAULT_PLAYER_HEIGHT = Math.round(SCREEN_WIDTH * (9 / 16));

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** One shared empty list: a new one per render would restart the subtitle effects each time. */
const NO_SUBTITLES: SubtitleTrack[] = [];

export interface AvailableLanguageItem {
  label: string;
  type: 'stream' | 'hls';
  url?: string;
  trackId?: number;
}

/** Scrub-preview frame size: 16:9, and the same 192x108 the page renders. */
const PREVIEW_W = 128;
const PREVIEW_H = 72;

export interface CustomPhonePlayerProps {
  streamUrls: string[];
  title: string;
  cleanTitle?: string;
  posterPath?: string;
  initialTime?: number;
  subtitles?: SubtitleTrack[];
  mediaType?: 'movie' | 'tv';
  season?: number;
  episode?: number;
  totalSeasons?: number;
  totalEpisodes?: number;
  accentColor?: string;
  isDark?: boolean;
  providerId?: string;
  embedUrl?: string;
  onBack?: () => void;
  onNextEpisode?: () => void;
  hasNextEpisode?: boolean;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (time: number) => void;
  onMirrorChange?: (index: number) => void;
  onAllMirrorsFailed?: () => void;
  onFullscreenChange?: (isFullscreen: boolean) => void;
  initialFullscreen?: boolean;
  // Watch Party props
  isWPActive?: boolean;
  isWPHost?: boolean;
  targetIsPlaying?: boolean;
  targetTimestamp?: number;
  targetMirrorIndex?: number;
  autoPlay?: boolean;
  // Multi-Language props
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
  onLanguageChange?: (language: string) => void;
  /**
   * Intro / recap / credits / preview timestamps for this title, from `api/segmentsApi.ts`.
   * Empty or absent simply means no skip button, which is the common case.
   */
  segments?: Segments;
  /** Streams are files on this phone (a download) rather than web addresses. */
  offline?: boolean;
  /** Where this title's player settings are remembered (see titleSettingsStore). */
  settingsKey?: string;
  /** Shows a close button in the top bar; for screens that are nothing but the player. */
  onClose?: () => void;
}

/**
 * A page loaded from a string may not read local files, so for downloads the same page is saved
 * next to them and opened from there. Written once per run: the folder's path can change between
 * app updates on iOS, and the page itself changes with the app.
 */
const OFFLINE_DIR = `${FileSystem.documentDirectory}Downloads/`;
let offlinePage: Promise<string> | null = null;
function prepareOfflinePage(): Promise<string> {
  offlinePage ??= (async () => {
    const uri = `${OFFLINE_DIR}.player.html`;
    await FileSystem.makeDirectoryAsync(OFFLINE_DIR, { intermediates: true }).catch(() => {});
    await FileSystem.writeAsStringAsync(uri, PLAYER_HTML);
    return uri;
  })().catch((e) => { offlinePage = null; throw e; });
  return offlinePage;
}

const PLAYER_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; margin: 0; padding: 0; background: #000; overflow: hidden; }
    #video { width: 100%; height: 100%; object-fit: contain; background: #000; display: block; }
  </style>
  <script>
    // Reading a local file reports status 0 even when it worked; hls.js only accepts 2xx.
    (function() {
      var proto = XMLHttpRequest.prototype;
      var open = proto.open;
      var status = Object.getOwnPropertyDescriptor(proto, 'status');
      proto.open = function(method, u) {
        this.__local = String(u).indexOf('file:') === 0;
        return open.apply(this, arguments);
      };
      Object.defineProperty(proto, 'status', {
        configurable: true,
        get: function() {
          var s = status.get.call(this);
          if (s !== 0 || !this.__local || this.readyState !== 4) return s;
          var r = this.response;
          return r && (r.byteLength || r.length) ? 200 : 404;
        }
      });
    })();
    ${HLS_JS_SOURCE}
    if (typeof Hls !== 'undefined') {
      window.Hls = Hls;
    }
    window.onerror = function(msg, url, line, col) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'JS_ERROR',
          msg: String(msg),
          line: line,
          col: col
        }));
      }
    };
  </script>
</head>
<body>
  <video id="video" playsinline webkit-playsinline disableRemotePlayback x-webkit-airplay="allow" preload="auto"></video>
  <!-- Scrub preview: a second, muted, lowest-quality copy of the same stream, kept off-screen. It
       seeks to the scrubbed moment and one frame is painted into the canvas, which is handed to the
       app as a small JPEG. Never visible itself. -->
  <video id="pv" playsinline webkit-playsinline muted preload="auto" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px"></video>
  <canvas id="pvc" width="192" height="108" style="position:absolute;left:-9999px;top:-9999px;pointer-events:none"></canvas>
  <script>
    (function() {
      var video = document.getElementById('video');
      var hls = null;
      // The picture's real size, for zoom-to-fill (how far a pinch may scale before it fills).
      var postSize = function() {
        if (video.videoWidth && video.videoHeight) post({ type: 'VIDEO_SIZE', w: video.videoWidth, h: video.videoHeight });
      };
      video.addEventListener('loadedmetadata', function() { postSize(); });
      video.addEventListener('resize', function() { postSize(); });
      var activeUrl = '';
      var netRetries = 0;
      var post = function(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      };

      function playNative(u, st, ap) {
        // hakunaymatata (VidStuck, VidNest, VidLink mp4s) answers 429 to any Referer, and the media
        // element sends the page's. A runtime no-referrer meta applies to the requests made after it.
        var rm = document.getElementById('fx-referrer');
        if (/hakunaymatata/.test(u)) {
          if (!rm) { rm = document.createElement('meta'); rm.id = 'fx-referrer'; rm.name = 'referrer'; document.head.appendChild(rm); }
          rm.content = 'no-referrer';
        } else if (rm) { rm.remove(); }
        video.src = u;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        video.load();
        var onMeta = function() {
          video.removeEventListener('loadedmetadata', onMeta);
          post({ type: 'MANIFEST_PARSED', levels: [] });
          if (video.audioTracks && video.audioTracks.length > 0) {
            var nativeTracks = [];
            for (var i = 0; i < video.audioTracks.length; i++) {
              var at = video.audioTracks[i];
              nativeTracks.push({
                id: i,
                name: at.label || at.language || ('Audio ' + (i + 1)),
                lang: at.language || ''
              });
            }
            post({ type: 'AUDIO_TRACKS_UPDATED', audioTracks: nativeTracks });
          }
          if (st && st > 0) {
            try { video.currentTime = st; } catch(e){}
          }
          if (ap) {
            video.play().then(function() {
              post({ type: 'PLAYING' });
            }).catch(function(e) {
              post({ type: 'PLAY_ERROR', message: e.message });
            });
          }
        };
        video.addEventListener('loadedmetadata', onMeta);
        var onCanPlay = function() {
          video.removeEventListener('canplay', onCanPlay);
          post({ type: 'PLAYING' });
          if (ap && video.paused) {
            video.play().catch(function(){});
          }
        };
        video.addEventListener('canplay', onCanPlay);
      }

      function initPlayer(url, startTime, autoPlay) {
        post({ type: 'INIT_PLAYER', url: url, hasHls: !!window.Hls });
        if (activeUrl === url && (hls || video.src)) {
          if (startTime && Math.abs(video.currentTime - startTime) > 2) {
            video.currentTime = startTime;
          }
          if (autoPlay && video.paused) {
            video.play().catch(function(){});
          }
          return;
        }

        activeUrl = url;
        netRetries = 0;
        if (hls) {
          try { hls.destroy(); } catch(e){}
          hls = null;
        }

        var isHls = url.indexOf('.m3u8') !== -1 || url.indexOf('/playlist/') !== -1 || (!url.includes('.mp4') && !url.includes('.mkv'));

        if (isHls && window.Hls && Hls.isSupported()) {
          hls = new Hls({
            enableWorker: false,
            lowLatencyMode: false,
            backBufferLength: 60,
            fragLoadingMaxRetry: 6,
            manifestLoadingMaxRetry: 6,
            levelLoadingMaxRetry: 6,
            startPosition: (startTime && startTime > 0) ? startTime : -1,
            xhrSetup: function(xhr, u) {
              xhr.withCredentials = false;
            }
          });

          hls.loadSource(url);
          hls.attachMedia(video);

          function extractAudioTracks() {
            if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
              var tracks = hls.audioTracks.map(function(t, idx) {
                return {
                  // hls.audioTrack is set by INDEX into hls.audioTracks. t.id is the track's id
                  // across every audio group, so with grouped renditions (Vidora's) it pointed past
                  // the list: the setter then selected nothing and the video played silently.
                  id: idx,
                  name: t.name || t.lang || ('Track ' + (idx + 1)),
                  lang: t.lang || ''
                };
              });
              post({ type: 'AUDIO_TRACKS_UPDATED', audioTracks: tracks, currentTrack: hls.audioTrack });
            }
          }

          hls.on(Hls.Events.MANIFEST_PARSED, function(event, data) {
            netRetries = 0;
            var levels = (data.levels || []).map(function(lvl, idx) {
              return { height: lvl.height, level: idx };
            });
            post({ type: 'MANIFEST_PARSED', levels: levels });
            extractAudioTracks();

            if (startTime && startTime > 0) {
              video.currentTime = startTime;
            }
            if (autoPlay) {
              video.play().catch(function(e) {
                post({ type: 'PLAY_ERROR', message: e.message });
              });
            }
          });

          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, function(event, data) {
            extractAudioTracks();
          });

          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, function(event, data) {
            post({ type: 'AUDIO_TRACK_SWITCHED', id: data.id });
          });

          hls.on(Hls.Events.LEVEL_SWITCHED, function(event, data) {
            post({ type: 'LEVEL_SWITCHED', level: data.level });
          });

          hls.on(Hls.Events.ERROR, function(event, data) {
            var errorUrl = (data.frag && data.frag.url) || (data.context && data.context.url) || '';
            var respCode = data.response && data.response.code;
            post({
              type: 'HLS_EVENT',
              details: data.details,
              fatal: !!data.fatal,
              errType: data.type,
              url: errorUrl,
              responseCode: respCode
            });
            if (data.fatal) {
              switch (data.type) {
                case Hls.ErrorTypes.NETWORK_ERROR:
                  if (netRetries < 3) {
                    netRetries++;
                    hls.startLoad();
                  } else {
                    netRetries = 0;
                    post({ type: 'FATAL_NETWORK_ERROR', details: data.details, url: errorUrl });
                  }
                  break;
                case Hls.ErrorTypes.MEDIA_ERROR:
                  hls.recoverMediaError();
                  break;
                default:
                  try { hls.destroy(); } catch(e){}
                  hls = null;
                  post({ type: 'FATAL_ERROR', details: data.details, url: errorUrl });
                  break;
              }
            }
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl') || url.indexOf('.mp4') !== -1) {
          playNative(url, startTime, autoPlay);
        }
      }

      // Video element events
      video.addEventListener('timeupdate', function() {
        var bufEnd = 0;
        if (video.buffered.length > 0) {
          bufEnd = video.buffered.end(video.buffered.length - 1);
        }
        post({
          type: 'TIME_UPDATE',
          currentTime: video.currentTime,
          duration: video.duration || 0,
          buffered: bufEnd
        });
      });

      video.addEventListener('play', function() { post({ type: 'PLAY' }); });
      video.addEventListener('pause', function() { post({ type: 'PAUSE' }); });
      video.addEventListener('waiting', function() { post({ type: 'WAITING' }); });
      video.addEventListener('playing', function() { post({ type: 'PLAYING' }); });
      video.addEventListener('canplay', function() { post({ type: 'PLAYING' }); });
      video.addEventListener('loadeddata', function() { post({ type: 'PLAYING' }); });
      video.addEventListener('ended', function() { post({ type: 'ENDED' }); });
      video.addEventListener('error', function() {
        var err = video.error;
        if (!hls) {
          post({
            type: 'FATAL_ERROR',
            details: err ? ('Video element error code: ' + err.code) : 'Video element error'
          });
        }
      });

      window.__player = {
        load: function(url, startTime, autoPlay) {
          initPlayer(url, startTime, autoPlay);
        },
        play: function() { video.play().catch(function(){}); },
        pause: function() { video.pause(); },
        seek: function(time) {
          if (typeof time === 'number' && !isNaN(time)) {
            var wasPlaying = !video.paused;
            video.currentTime = Math.max(0, time);
            if (wasPlaying) {
              video.play().catch(function(){});
            }
          }
        },
        destroy: function() {
          if (hls) {
            try { hls.destroy(); } catch(e){}
            hls = null;
          }
          try {
            video.pause();
            video.removeAttribute('src');
            video.load();
          } catch(e){}
        },
        setRate: function(rate) { video.playbackRate = rate; },
        setLevel: function(level) {
          if (hls) hls.currentLevel = level;
        },
        // In-player volume. Android honours it; iOS keeps media volume read-only (system volume).
        setVolume: function(v) {
          try { video.volume = Math.max(0, Math.min(1, v)); } catch (e) {}
        },
        /**
         * Scrub preview, in three calls: previewOpen() warms a hidden decoder, previewAt(t) asks
         * for one frame, previewClose() frees it.
         *
         * Warming matters: building the decoder costs a manifest fetch, a fragment fetch and a
         * decode, so doing it on the first scrub made the first thumbnail arrive seconds late,
         * which is the whole complaint. previewOpen() is called as soon as the controls appear,
         * long before a finger lands on the timeline.
         *
         * Frames leave as data URLs. Where the stream plays through hls.js the pixels come from
         * MSE and the canvas is readable; a natively-played stream (iOS falls back to that) taints
         * the canvas, toDataURL throws, and the app is told once to show the time alone.
         */
        previewOpen: function() { preview.open(); },
        previewAt: function(t) { preview.at(t); },
        previewClose: function() { preview.close(); },
        setAudioTrack: function(trackId) {
          if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
            if (trackId < 0 || trackId >= hls.audioTracks.length) return;   // never select "no audio"
            if (hls.audioTrack !== trackId) hls.audioTrack = trackId;
          } else if (video.audioTracks && video.audioTracks[trackId]) {
            for (var i = 0; i < video.audioTracks.length; i++) {
              video.audioTracks[i].enabled = (i === trackId);
            }
          }
        }
      };

      // ─── Scrub preview ────────────────────────────────────────────────────
      var preview = (function() {
        var pv = document.getElementById('pv');
        var cv = document.getElementById('pvc');
        var ctx = cv.getContext('2d');
        var phls = null;
        var ready = false;
        var dead = false;          // canvas not readable, or the copy would not load
        var wanted = -1;           // the moment asked for most recently
        var inflight = -1;         // the moment being decoded now
        var openedFor = '';

        function fail(why) {
          if (dead) return;
          dead = true;
          close();
          post({ type: 'PREVIEW_UNAVAILABLE', reason: String(why || '') });
        }

        function grab() {
          try {
            ctx.drawImage(pv, 0, 0, cv.width, cv.height);
            // 0.5 keeps one frame near 6 KB, which crosses the bridge without a stutter.
            var uri = cv.toDataURL('image/jpeg', 0.5);
            post({ type: 'PREVIEW_FRAME', time: inflight, uri: uri });
          } catch (e) {
            fail(e && e.message);                 // tainted canvas (native HLS playback)
            return;
          }
          var done = inflight;
          inflight = -1;
          if (wanted >= 0 && wanted !== done) seek(wanted);
        }

        function seek(t) {
          if (dead || !ready) return;
          inflight = t;
          try { pv.currentTime = Math.max(0, t); } catch (e) { fail(e && e.message); }
        }

        function open() {
          if (dead || phls || !activeUrl) return;
          if (openedFor === activeUrl && ready) return;
          openedFor = activeUrl;
          pv.addEventListener('seeked', grab);
          pv.addEventListener('error', function() { fail('preview video error'); });
          var isHls = activeUrl.indexOf('.m3u8') !== -1 || activeUrl.indexOf('/playlist/') !== -1;
          if (isHls && window.Hls && Hls.isSupported()) {
            phls = new Hls({
              enableWorker: false,
              lowLatencyMode: false,
              startLevel: 0,              // smallest rendition: the frame is 192px wide
              maxBufferLength: 4,
              maxMaxBufferLength: 8,
              backBufferLength: 0,
              fragLoadingMaxRetry: 1,
              manifestLoadingMaxRetry: 1,
              levelLoadingMaxRetry: 1,
              xhrSetup: function(xhr) { xhr.withCredentials = false; }
            });
            phls.on(Hls.Events.MANIFEST_PARSED, function() {
              if (!phls) return;
              phls.currentLevel = 0;
              ready = true;
              post({ type: 'PREVIEW_READY' });
              if (wanted >= 0) seek(wanted);
            });
            phls.on(Hls.Events.ERROR, function(_e, data) { if (data && data.fatal) fail('hls ' + data.details); });
            phls.loadSource(activeUrl);
            phls.attachMedia(pv);
          } else {
            pv.addEventListener('loadedmetadata', function() {
              ready = true;
              post({ type: 'PREVIEW_READY' });
              if (wanted >= 0) seek(wanted);
            }, { once: true });
            pv.src = activeUrl;
            pv.load();
          }
        }

        function at(t) {
          if (dead) return;
          if (typeof t !== 'number' || isNaN(t)) return;
          wanted = t;
          if (!phls && !pv.src) open();
          if (inflight < 0) seek(t);        // idle: go straight there, no waiting
        }

        function close() {
          wanted = -1;
          inflight = -1;
          ready = false;
          openedFor = '';
          if (phls) { try { phls.destroy(); } catch (e) {} phls = null; }
          try {
            pv.removeEventListener('seeked', grab);
            pv.removeAttribute('src');
            pv.load();
          } catch (e) {}
        }

        return { open: open, at: at, close: close };
      })();

      function notifyReady() {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          post({ type: 'PLAYER_READY' });
        } else {
          setTimeout(notifyReady, 60);
        }
      }
      notifyReady();
    })();
  </script>
</body>
</html>
`;

export function CustomPhonePlayer({
  streamUrls,
  title,
  cleanTitle,
  posterPath,
  initialTime = 0,
  subtitles = NO_SUBTITLES,
  mediaType = 'movie',
  season = 1,
  episode = 1,
  accentColor = '#8b5cf6',
  isDark = true,
  providerId,
  embedUrl,
  onBack,
  onNextEpisode,
  hasNextEpisode = false,
  onTimeUpdate,
  onPlay,
  onPause,
  onSeek,
  onMirrorChange,
  onAllMirrorsFailed,
  onFullscreenChange,
  initialFullscreen = false,
  isWPActive = false,
  isWPHost = false,
  targetIsPlaying,
  targetTimestamp,
  targetMirrorIndex,
  autoPlay = true,
  languages,
  selectedLanguage,
  onLanguageChange,
  segments,
  offline = false,
  settingsKey,
  onClose,
}: CustomPhonePlayerProps) {
  // What the viewer chose for this title before. Read once: from here on this player is the one
  // changing it. A watch-party guest follows the host, so nothing is restored or stored there.
  const savedRef = useRef<TitleSettings | null>(null);
  if (!savedRef.current) savedRef.current = isWPActive && !isWPHost ? {} : { ...getTitleSettings(settingsKey) };
  const saved = savedRef.current;
  const remember = useCallback((patch: TitleSettings) => {
    Object.assign(savedRef.current!, patch);
    if (settingsKey && !(isWPActive && !isWPHost)) useTitleSettingsStore.getState().remember(settingsKey, patch);
  }, [settingsKey, isWPActive, isWPHost]);

  const [offlinePageUri, setOfflinePageUri] = useState<string | null>(null);
  useEffect(() => {
    if (!offline) return;
    let live = true;
    prepareOfflinePage()
      .then((uri) => { if (live) setOfflinePageUri(uri); })
      .catch((e) => {
        console.warn('[CustomPhonePlayer] Could not prepare the offline page:', e?.message ?? e);
        if (live) onAllMirrorsFailed?.();
      });
    return () => { live = false; };
  }, [offline]); // eslint-disable-line react-hooks/exhaustive-deps

  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const isWebViewReadyRef = useRef(false);

  // ─── Skip intro / recap / credits ─────────────────────────────────────────
  // Desktop shows a skip button driven by TheIntroDB timestamps; this is the same feature with a
  // touch-sized target. 'off' hides it, 'button' offers it, 'auto' skips without being asked.
  const skipMode = usePlayerPreferencesStore(st => st.skipMode);
  const autoSkippedRef = useRef<Set<string>>(new Set());
  const segList: Segments = skipMode === 'off' ? [] : (segments || []);

  // Multi-Language & Audio Track state
  const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang?: string }>>([]);

  // Combines server-provided multi-language streams + stream-embedded HLS audio tracks
  const availableLanguages = useMemo<AvailableLanguageItem[]>(() => {
    const list: AvailableLanguageItem[] = [];
    const seen = new Set<string>();

    if (languages && languages.length > 0) {
      for (const item of languages) {
        if (item.language && !seen.has(item.language.toLowerCase())) {
          seen.add(item.language.toLowerCase());
          list.push({ label: item.language, type: 'stream', url: item.url });
        }
      }
    }

    if (hlsAudioTracks && hlsAudioTracks.length > 0) {
      for (const track of hlsAudioTracks) {
        if (track.name && !seen.has(track.name.toLowerCase())) {
          seen.add(track.name.toLowerCase());
          list.push({ label: track.name, type: 'hls', trackId: track.id });
        }
      }
    }

    return list;
  }, [languages, hlsAudioTracks]);

  const findLanguage = (list: string[]) => {
    const want = canonAudioLang(saved.language);
    return want
      ? list.find(l => l.toLowerCase() === saved.language!.toLowerCase()) ?? list.find(l => canonAudioLang(l) === want)
      : undefined;
  };
  const [currentLanguage, setCurrentLanguage] = useState<string>(() => {
    const remembered = findLanguage((languages ?? []).map(l => l.language));
    if (remembered) return remembered;
    if (selectedLanguage) return selectedLanguage;
    if (languages && languages.length > 0) {
      return (languages.find(l => canonAudioLang(l.language) === 'english')?.language) || languages[0].language;
    }
    return '';
  });

  useEffect(() => {
    const remembered = findLanguage(availableLanguages.map(l => l.label));
    if (remembered) {
      setCurrentLanguage(remembered);
    } else if (selectedLanguage) {
      setCurrentLanguage(selectedLanguage);
    } else if (availableLanguages.length > 0) {
      setCurrentLanguage((curr: string) => {
        if (curr && availableLanguages.some((l: AvailableLanguageItem) => l.label.toLowerCase() === curr.toLowerCase())) {
          return curr;
        }
        const eng = availableLanguages.find((l: AvailableLanguageItem) => canonAudioLang(l.label) === 'english');
        return eng ? eng.label : availableLanguages[0].label;
      });
    }
  }, [selectedLanguage, availableLanguages]);

  // Keep HLS audioTrack in sync with currentLanguage
  useEffect(() => {
    if (!currentLanguage || hlsAudioTracks.length === 0) return;
    const match = hlsAudioTracks.find(
      t => (t.name || '').toLowerCase() === currentLanguage.toLowerCase() ||
           (t.lang || '').toLowerCase() === currentLanguage.toLowerCase()
    );
    if (match) {
      webViewRef.current?.injectJavaScript(`window.__player?.setAudioTrack(${match.id}); true;`);
    }
  }, [currentLanguage, hlsAudioTracks]);

  // Playback & mirror state
  const [currentMirrorIndex, setCurrentMirrorIndex] = useState(() => {
    const m = saved.mirror;
    return m && !offline && m.providerId === providerId && m.index < streamUrls.length ? m.index : 0;
  });

  const activeLangStream = React.useMemo(() => {
    if (languages && languages.length > 0) {
      return languages.find(l => l.language.toLowerCase() === currentLanguage.toLowerCase()) || languages[0];
    }
    return null;
  }, [languages, currentLanguage]);

  const activeStreamUrl =
    currentMirrorIndex > 0
      ? (streamUrls[currentMirrorIndex] || activeLangStream?.url || streamUrls[0] || '')
      : (activeLangStream?.url || streamUrls[currentMirrorIndex] || streamUrls[0] || '');

  const playerBaseUrl = React.useMemo(() => {
    return resolvePlayerBaseUrl(providerId, activeStreamUrl, embedUrl);
  }, [providerId, activeStreamUrl, embedUrl]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const currentTimeRef = useRef(0);
  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  const [duration, setDuration] = useState(0);
  const durationRef = useRef(0);
  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  const isScrubbingRef = useRef(false);
  const scrubValueRef = useRef(0);
  const [buffered, setBuffered] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Which segment the playhead is inside, if any. A credits segment that runs to the end has
  // `end: null`, so it is clamped to the duration rather than treated as zero-length.
  const segEnd = useCallback(
    (g: Segment) => (g.end == null ? duration : Math.min(g.end, duration || g.end)),
    [duration]
  );
  const activeSeg: Segment | undefined =
    duration > 0
      ? segList.find(g => currentTime >= g.start && currentTime < segEnd(g) - 0.5)
      : undefined;

  const doSkip = useCallback((g: Segment) => {
    const target = g.end == null ? duration : Math.min(g.end, duration || g.end);
    if (!Number.isFinite(target) || target <= 0) return;
    webViewRef.current?.injectJavaScript(`window.__player?.seek(${target}); true;`);
    setCurrentTime(target);
    onSeek?.(target);
  }, [duration, onSeek]);

  // Reset the "already skipped" set when the title changes, so the same intro is not re-skipped
  // after a seek backwards but a new episode's is.
  useEffect(() => { autoSkippedRef.current = new Set(); }, [segments]);

  useEffect(() => {
    if (skipMode !== 'auto' || !activeSeg || currentTime < activeSeg.start) return;
    const key = `${activeSeg.kind}:${activeSeg.start}`;
    if (autoSkippedRef.current.has(key)) return;
    autoSkippedRef.current.add(key);
    doSkip(activeSeg);
  }, [skipMode, activeSeg, currentTime, doSkip]);

  const SEG_LABEL: Record<Segment['kind'], string> = {
    intro: 'Skip Intro',
    recap: 'Skip Recap',
    credits: 'Skip Credits',
    preview: 'Skip Preview',
  };


  // UI Visibility & Gestures
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(initialFullscreen);

  // "Next episode" is offered only when it is useful: once the credits start, or in the last 40s
  // when the title has no credits marker. It takes the place of "Skip Credits", which would only
  // jump to the end of the same episode. A permanent Next button in the bar was easy to hit by
  // accident and crowded the controls.
  const nearEnd = !!(hasNextEpisode && onNextEpisode && duration > 120 &&
    (activeSeg?.kind === 'credits' || duration - currentTime <= 40));
  const floatAction: { label: string; onPress: () => void; icon: 'play-skip-forward' } | null = nearEnd
    ? { label: 'Next episode', onPress: () => onNextEpisode?.(), icon: 'play-skip-forward' }
    : activeSeg && skipMode === 'button'
      ? { label: SEG_LABEL[activeSeg.kind], onPress: () => doSkip(activeSeg), icon: 'play-skip-forward' }
      : null;

  // If we mount in fullscreen (e.g. next episode while in landscape), lock orientation immediately
  useEffect(() => {
    if (initialFullscreen) {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    }
  }, []);
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);

  // Projector motion. Transform + opacity only, each answers an action, nothing loops.
  // Reduced-motion users get the static layout.
  const reduceMotion = useReducedMotion();
  const ringScale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);
  const playPress = useSharedValue(1);
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));
  const playPressStyle = useAnimatedStyle(() => ({ transform: [{ scale: playPress.value }] }));
  // ±10: the circular-arrow glyph turns one full revolution in its own direction on each press.
  // That spin is the only seek feedback; there is no separate preview badge.
  const backSpin = useSharedValue(0);
  const fwdSpin = useSharedValue(0);
  const backSpinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${backSpin.value}deg` }] }));
  const fwdSpinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${fwdSpin.value}deg` }] }));
  // Target angles are counted in whole turns, never read back off the live value: an interrupted
  // withTiming leaves a fractional angle, and adding 360 to that is what left the glyph parked
  // sideways/upside-down after rapid taps. Each press re-targets turns*360, so it always settles
  // with the arrowhead back at the top.
  const backTurns = useRef(0);
  const fwdTurns = useRef(0);
  const spinSeek = (side: 'left' | 'right') => {
    if (reduceMotion) return;
    const v = side === 'left' ? backSpin : fwdSpin;
    const turns = side === 'left' ? backTurns : fwdTurns;
    turns.current += side === 'left' ? -1 : 1;
    v.value = withTiming(turns.current * 360, { duration: 420, easing: Easing.out(Easing.cubic) });
  };
  const pulseRing = () => {
    if (reduceMotion) return;
    ringScale.value = 1;
    ringOpacity.value = 0.6;
    ringScale.value = withTiming(1.6, { duration: 500, easing: Easing.out(Easing.quad) });
    ringOpacity.value = withTiming(0, { duration: 500, easing: Easing.out(Easing.quad) });
  };
  const pressIn = () => { if (!reduceMotion) playPress.value = withTiming(0.94, { duration: 90 }); };
  const pressOut = () => { if (!reduceMotion) playPress.value = withSequence(withTiming(1.03, { duration: 110 }), withTiming(1, { duration: 120 })); };
  // Reanimated naming: FadeInUp starts above (translateY -25), FadeInDown starts below.
  // Desktop drops the top bar 12px and raises the bottom bar 14px.
  const enterTop = reduceMotion ? undefined : FadeInUp.duration(260).easing(Easing.out(Easing.cubic))
    .withInitialValues({ opacity: 0, transform: [{ translateY: -12 }] });
  const enterBottom = reduceMotion ? undefined : FadeInDown.duration(280).delay(20).easing(Easing.out(Easing.cubic))
    .withInitialValues({ opacity: 0, transform: [{ translateY: 14 }] });
  const enterCenter = reduceMotion ? undefined : FadeIn.duration(220).delay(60);

  // Settings: Quality, Speed, Subtitles
  const [qualities, setQualities] = useState<Array<{ height: number; level: number }>>([]);
  const [selectedQuality, setSelectedQuality] = useState<number | 'auto'>('auto');
  const [selectedSpeed, setSelectedSpeed] = useState<number>(saved.speed ?? 1);
  const [selectedSubtitleIndex, setSelectedSubtitleIndex] = useState<number>(-1);
  const [subCues, setSubCues] = useState<SubtitleCue[]>([]);
  const [activeSubtitleText, setActiveSubtitleText] = useState<string | null>(null);
  const [subtitleSearch, setSubtitleSearch] = useState('');
  // Subtitle timing in seconds (positive = later). Per session, like desktop: resets per stream.
  const [subtitleOffset, setSubtitleOffset] = useState(0);
  const changeSubtitleOffset = useCallback((v: number) => {
    setSubtitleOffset(Math.max(-10, Math.min(10, Math.round(v * 10) / 10)));
  }, []);

  // Drawers / Bottom Sheets
  // One panel at a time. Controls hide while it is open (it covers them) and come back after.
  const [panel, setPanel] = useState<PanelKind | null>(null);

  // Fullscreen gestures: zoom-to-fill and volume (see PlayerGestures.tsx).
  const win = useWindowDimensions();
  const [videoSize, setVideoSize] = useState<{ w: number; h: number } | null>(null);
  const zoom = useSharedValue(1);
  const zoomStyle = useAnimatedStyle(() => ({ transform: [{ scale: zoom.value }] }));
  const subtitleSize = usePlayerPreferencesStore(st => st.subtitleSize) ?? 100;
  const [volume, setVolume] = useState(1);
  // What the Quality control reads out: the picked level, or Auto.
  const qualityLabel = selectedQuality === 'auto'
    ? 'Auto'
    : `${qualities.find(q => q.level === selectedQuality)?.height ?? ''}p`;

  const handleSelectLanguage = useCallback((langItem: AvailableLanguageItem | string) => {
    const label = typeof langItem === 'string' ? langItem : langItem.label;
    if (label.toLowerCase() === currentLanguage.toLowerCase()) {
      setPanel(null);
      return;
    }

    setCurrentLanguage(label);
    remember({ language: label });

    // 1. Check if it is an internal HLS audio track
    const hlsTrack = hlsAudioTracks.find(
      t => (t.name || '').toLowerCase() === label.toLowerCase() ||
           (t.lang || '').toLowerCase() === label.toLowerCase()
    );
    if (hlsTrack) {
      webViewRef.current?.injectJavaScript(`window.__player?.setAudioTrack(${hlsTrack.id}); true;`);
      onLanguageChange?.(label);
      setPanel(null);
      return;
    }

    // 2. Check if target language uses a separate stream URL
    const target = languages?.find(l => l.language.toLowerCase() === label.toLowerCase());
    if (target && target.url) {
      const savedTime = currentTimeRef.current;
      webViewRef.current?.injectJavaScript(`
        (function() {
          var v = document.getElementById('video');
          if (window.Hls && window.Hls.isSupported()) {
            if (window.__hlsInstance) {
              window.__hlsInstance.loadSource(${JSON.stringify(target.url)});
              window.__hlsInstance.startLoad(${savedTime});
            }
          }
          if (v) {
            v.src = ${JSON.stringify(target.url)};
            v.currentTime = ${savedTime};
            v.play().catch(function(){});
          }
        })();
        true;
      `);
      onLanguageChange?.(label);
    }
    setPanel(null);
  }, [currentLanguage, hlsAudioTracks, languages, onLanguageChange, remember]);

  // Stalling detection timer
  const mirrorStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Autohide controls after 4.2s of inactivity
  const clearControlsTimer = useCallback(() => {
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
  }, []);

  const resetControlsTimer = useCallback(() => {
    clearControlsTimer();
    controlsTimeoutRef.current = setTimeout(() => {
      setShowControls(false);
    }, 4200);
  }, [clearControlsTimer]);

  useEffect(() => {
    resetControlsTimer();
    return () => clearControlsTimer();
  }, [resetControlsTimer, clearControlsTimer]);

  const openPanel = useCallback((kind: PanelKind) => {
    clearControlsTimer();
    setShowControls(false);
    setPanel(kind);
  }, [clearControlsTimer]);
  const closePanel = useCallback(() => {
    setPanel(null);
    setShowControls(true);
    resetControlsTimer();
  }, [resetControlsTimer]);

  // Handle Fullscreen toggle
  const toggleFullscreen = useCallback(async () => {
    const next = !isFullscreen;
    console.log('[CustomPhonePlayer] toggleFullscreen called, next:', next);
    setIsFullscreen(next);
    onFullscreenChange?.(next);
    try {
      if (next) {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
      } else {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
      }
    } catch (e) {
      console.warn('[CustomPhonePlayer] ScreenOrientation lock error:', e);
    }
  }, [isFullscreen, onFullscreenChange]);

  // Handle hardware back on Android in fullscreen
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (panel) {
        closePanel();
        return true;
      }
      if (isFullscreen) {
        toggleFullscreen();
        return true;
      }
      return false;
    });
    return () => backHandler.remove();
  }, [isFullscreen, toggleFullscreen, panel, closePanel]);

  // No portrait restore on unmount: an episode change remounts this player while still
  // fullscreen. VideoPlayer restores portrait when the viewer actually leaves.

  // Format seconds to mm:ss or hh:mm:ss
  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '00:00';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    const mm = m < 10 ? `0${m}` : `${m}`;
    const ss = s < 10 ? `0${s}` : `${s}`;
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  // Trigger seek with visual animation
  const triggerSeek = (delta: number) => {
    const side = delta < 0 ? 'left' : 'right';
    const nextTime = Math.max(0, Math.min(duration || Infinity, currentTime + delta));
    webViewRef.current?.injectJavaScript(`window.__player?.seek(${nextTime}); true;`);
    setCurrentTime(nextTime);
    onSeek?.(nextTime);

    spinSeek(side);
    resetControlsTimer();
  };

  // Failover to next mirror
  const failoverToNextMirror = useCallback(() => {
    if (mirrorStallTimerRef.current) clearTimeout(mirrorStallTimerRef.current);

    if (streamUrls.length > currentMirrorIndex + 1) {
      const next = currentMirrorIndex + 1;
      console.info(`[CustomPhonePlayer] Failing over to Mirror ${next + 1}`);
      setCurrentMirrorIndex(next);
      onMirrorChange?.(next);
    } else {
      console.warn(`[CustomPhonePlayer] All stream mirrors failed on ${providerId || 'server'}`);
      webViewRef.current?.injectJavaScript(`
        if (window.__player) window.__player.destroy();
        true;
      `);
      setIsLoading(false);
      setErrorMessage('All stream mirrors failed for this title.');
      onAllMirrorsFailed?.();
    }
  }, [currentMirrorIndex, streamUrls, onMirrorChange, onAllMirrorsFailed]);

  // Load stream in WebView
  const loadActiveStream = useCallback(() => {
    console.log('[CustomPhonePlayer] loadActiveStream called. activeStreamUrl:', activeStreamUrl, 'isReady:', isWebViewReadyRef.current);
    if (!activeStreamUrl || !isWebViewReadyRef.current) return;

    setIsLoading(true);
    setErrorMessage(null);

    // 14s stall guard for dead/hanging CDN links
    if (mirrorStallTimerRef.current) clearTimeout(mirrorStallTimerRef.current);
    mirrorStallTimerRef.current = setTimeout(() => {
      console.warn('[CustomPhonePlayer] Stream load stall timeout (14s)');
      failoverToNextMirror();
    }, 14000);

    const startT = currentTimeRef.current > 0 ? currentTimeRef.current : initialTime;
    // Set the CDN referer so HLS.js xhrSetup can inject the correct Referer header
    // This prevents 403/timeout on segment requests from CDNs like VaPlayer's origin
    const referer = playerBaseUrl || 'https://nextgencloudfabric.com';
    webViewRef.current?.injectJavaScript(`
      window.__playerReferer = '${referer}/';
      window.__player?.load(${JSON.stringify(activeStreamUrl)}, ${startT}, ${autoPlay});
      true;
    `);
  }, [activeStreamUrl, initialTime, autoPlay, failoverToNextMirror]);

  useEffect(() => {
    loadActiveStream();
  }, [activeStreamUrl]);

  // Clean up player on unmount
  useEffect(() => {
    return () => {
      if (mirrorStallTimerRef.current) clearTimeout(mirrorStallTimerRef.current);
      webViewRef.current?.injectJavaScript(`
        if (window.__player) {
          window.__player.pause();
          window.__player.destroy();
        }
        true;
      `);
    };
  }, []);

  // Subtitles: what was chosen for this title before (including Off), else English. Runs per
  // track list, not per selection, so turning subtitles off stays off.
  useEffect(() => {
    setSelectedSubtitleIndex(findSubtitle(subtitles, savedRef.current!.subtitle, canonAudioLang));
  }, [subtitles]);

  // Load selected subtitle cues
  useEffect(() => {
    let cancelled = false;
    if (selectedSubtitleIndex < 0 || !subtitles[selectedSubtitleIndex]) {
      setSubCues([]);
      setActiveSubtitleText(null);
      return;
    }

    const sub = subtitles[selectedSubtitleIndex];
    fetchSubtitleContent(sub.url).then(raw => {
      if (cancelled || !raw) return;
      const parsed = parseSubtitles(raw);
      setSubCues(parsed);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedSubtitleIndex, subtitles]);

  // Update active subtitle cue on currentTime change
  useEffect(() => {
    if (subCues.length === 0) {
      if (activeSubtitleText) setActiveSubtitleText(null);
      return;
    }
    const t = currentTime - subtitleOffset;
    const match = subCues.find(c => t >= c.start && t <= c.end);
    setActiveSubtitleText(match ? match.text : null);
  }, [currentTime, subCues, subtitleOffset]);

  // Watch Party Guest Sync
  useEffect(() => {
    if (targetIsPlaying === undefined) return;
    if (targetIsPlaying && !isPlaying) {
      webViewRef.current?.injectJavaScript(`window.__player?.play(); true;`);
    } else if (!targetIsPlaying && isPlaying) {
      webViewRef.current?.injectJavaScript(`window.__player?.pause(); true;`);
    }
  }, [targetIsPlaying, isPlaying]);

  useEffect(() => {
    if (targetTimestamp === undefined || targetTimestamp < 0) return;
    if (Math.abs(currentTime - targetTimestamp) > 1.8) {
      webViewRef.current?.injectJavaScript(`window.__player?.seek(${targetTimestamp}); true;`);
      setCurrentTime(targetTimestamp);
    }
  }, [targetTimestamp, currentTime]);

  useEffect(() => {
    if (targetMirrorIndex !== undefined && targetMirrorIndex !== currentMirrorIndex) {
      if (streamUrls[targetMirrorIndex]) {
        setCurrentMirrorIndex(targetMirrorIndex);
      }
    }
  }, [targetMirrorIndex, currentMirrorIndex, streamUrls]);

  // Handle messages from WebView Hls player
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      switch (data.type) {
        case 'VIDEO_SIZE':
          if (data.w > 0 && data.h > 0) setVideoSize({ w: data.w, h: data.h });
          break;
        case 'PLAYER_READY':
          console.log('[CustomPhonePlayer] WebView sent PLAYER_READY');
          isWebViewReadyRef.current = true;
          loadActiveStream();
          break;
        case 'INIT_PLAYER':
          console.log('[CustomPhonePlayer] Engine received URL:', data.url, 'Hls available:', data.hasHls);
          break;
        case 'JS_ERROR':
          console.error('[CustomPhonePlayer] WebView JS error:', data.msg, 'line:', data.line, 'col:', data.col);
          break;
        case 'MANIFEST_PARSED':
          if (mirrorStallTimerRef.current) clearTimeout(mirrorStallTimerRef.current);
          setIsLoading(false);
          if (Array.isArray(data.levels) && data.levels.length > 0) {
            const unique = data.levels.filter(
              (v: any, i: number, a: any[]) => a.findIndex((t: any) => t.height === v.height) === i
            );
            setQualities(unique);
            // Levels are numbered per stream, so the remembered height is looked up in this one.
            // Nothing is stored here: a stream without that height must not change the choice.
            const want = savedRef.current!.quality;
            const level = typeof want === 'number' ? levelForHeight(unique, want) : null;
            setSelectedQuality(level ?? 'auto');
            if (level !== null) webViewRef.current?.injectJavaScript(`window.__player?.setLevel(${level}); true;`);
          }
          // Loading a stream puts the rate back to 1.
          if (selectedSpeed !== 1) webViewRef.current?.injectJavaScript(`window.__player?.setRate(${selectedSpeed}); true;`);
          break;
        case 'PREVIEW_FRAME': {
          previewInflightRef.current = false;
          if (typeof data.time === 'number' && typeof data.uri === 'string') {
            const cache = previewCacheRef.current;
            cache.set(data.time, data.uri);
            if (cache.size > PREVIEW_CACHE_MAX) {
              const oldest = cache.keys().next().value;
              if (oldest !== undefined) cache.delete(oldest);
            }
            // Only paint it if the finger is still on (or near) the moment it was asked for.
            if (isScrubbingRef.current && Math.abs(bucketOf(scrubValueRef.current) - data.time) < 1) {
              setPreviewUri(data.uri);
            }
          }
          break;
        }
        case 'PREVIEW_READY':
          previewOpenedRef.current = true;
          // Decoder warm: whatever moment is under the finger right now can be fetched at once.
          if (isScrubbingRef.current) requestPreviewRef.current(scrubValueRef.current);
          break;
        case 'PREVIEW_UNAVAILABLE':
          // Natively-played stream: the frame cannot be read out, so the box shows the time only.
          console.info('[CustomPhonePlayer] Scrub previews unavailable:', data.reason);
          setPreviewOff(true);
          setPreviewUri(null);
          break;
        case 'AUDIO_TRACKS_UPDATED':
          if (Array.isArray(data.audioTracks) && data.audioTracks.length > 0) {
            // Labelled as on desktop ("Russian (SET Russia)"), so several dubs of a language stay apart.
            setHlsAudioTracks(data.audioTracks.map((t: any) => ({ ...t, name: audioTrackLabel(t.name, t.lang) || t.name })));
          }
          break;
        case 'TIME_UPDATE':
          if (mirrorStallTimerRef.current) clearTimeout(mirrorStallTimerRef.current);
          setIsLoading(false);
          if (!isScrubbingRef.current) {
            setCurrentTime(data.currentTime || 0);
            currentTimeRef.current = data.currentTime || 0;
            if (data.duration && data.duration > 0) {
              setDuration(data.duration);
              durationRef.current = data.duration;
            }
            if (data.buffered) setBuffered(data.buffered);
            onTimeUpdate?.(data.currentTime, data.duration || duration);
          }
          break;
        case 'PLAY':
          setIsPlaying(true);
          setIsLoading(false);
          onPlay?.();
          break;
        case 'PAUSE':
          setIsPlaying(false);
          onPause?.();
          break;
        case 'WAITING':
          if (!isScrubbingRef.current) {
            setIsLoading(true);
          }
          break;
        case 'PLAYING':
          setIsLoading(false);
          break;
        case 'HLS_EVENT':
          if (data.fatal) {
            console.warn('[CustomPhonePlayer] Fatal HLS error:', data.details, data.url ? `URL: ${data.url}` : '', data.responseCode ? `(status: ${data.responseCode})` : '');
          }
          break;
        case 'PLAY_ERROR':
          console.warn('[CustomPhonePlayer] Play error from engine:', data.message);
          break;
        case 'FATAL_NETWORK_ERROR':
        case 'FATAL_ERROR':
          console.warn('[CustomPhonePlayer] Fatal error from player engine:', data.details, data.url ? `URL: ${data.url}` : '');
          failoverToNextMirror();
          break;
      }
    } catch {}
  };

  // Tap handler (detects single tap for controls, double tap for -10s / +10s seek)
  const handleTouchZone = (side: 'left' | 'right') => {
    console.log('[CustomPhonePlayer] handleTouchZone pressed on side:', side);
    const now = Date.now();
    const last = lastTapRef.current;

    if (last && now - last.time < 320 && last.side === side) {
      // Double tap!
      lastTapRef.current = null;
      triggerSeek(side === 'left' ? -10 : 10);
    } else {
      lastTapRef.current = { time: now, side };
      setTimeout(() => {
        if (lastTapRef.current?.time === now) {
          // Single tap confirmed -> toggle controls
          lastTapRef.current = null;
          setShowControls(prev => {
            console.log('[CustomPhonePlayer] Toggling showControls from', prev, 'to', !prev);
            if (!prev) resetControlsTimer();
            else clearControlsTimer();
            return !prev;
          });
        }
      }, 330);
    }
  };

  // Touch and hold anywhere that is not a control: 2x until the finger lifts.
  const holdingRef = useRef(false);
  const [holding, setHolding] = useState(false);
  const startHold = () => {
    if (isWPActive && !isWPHost) return; // a guest changing rate would drift from the host
    holdingRef.current = true;
    setHolding(true);
    // The controls must not auto-hide mid-hold: that would unmount the pressed surface and
    // lose the release.
    clearControlsTimer();
    webViewRef.current?.injectJavaScript(`window.__player?.setRate(2); true;`);
  };
  const endHold = () => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    setHolding(false);
    if (showControls) resetControlsTimer();
    webViewRef.current?.injectJavaScript(`window.__player?.setRate(${selectedSpeed}); true;`);
  };
  const holdProps = { onLongPress: startHold, onPressOut: endHold, delayLongPress: 350 };

  // ─── Scrub preview ─────────────────────────────────────────────────────────
  // A small frame from the moment under the finger. Frames are produced in the player page (a
  // hidden, lowest-quality copy of the same stream) and arrive as JPEG data URLs.
  //
  // Instant is the whole point, so: the hidden decoder is warmed as soon as the controls show,
  // moments are bucketed and cached, and while a new bucket loads the nearest cached frame stays
  // on screen instead of a blank box.
  const PREVIEW_BUCKET_S = 10;
  const PREVIEW_CACHE_MAX = 40;
  const previewCacheRef = useRef<Map<number, string>>(new Map());
  const previewInflightRef = useRef(false);
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [previewOff, setPreviewOff] = useState(false);     // the page said it cannot make frames
  const previewOpenedRef = useRef(false);
  const previewCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bucketOf = (t: number) => Math.max(0, Math.round(t / PREVIEW_BUCKET_S) * PREVIEW_BUCKET_S);

  /** Nearest cached frame within a couple of buckets, so the box is never empty while loading. */
  const nearestCachedPreview = (bucket: number): string | null => {
    const cache = previewCacheRef.current;
    const exact = cache.get(bucket);
    if (exact) return exact;
    for (let step = 1; step <= 2; step++) {
      const before = cache.get(bucket - step * PREVIEW_BUCKET_S);
      if (before) return before;
      const after = cache.get(bucket + step * PREVIEW_BUCKET_S);
      if (after) return after;
    }
    return null;
  };

  // The warm-up can land before the page has defined its player bridge (the injected call is then
  // a no-op), so "opened" only counts once the page answers PREVIEW_READY; until then another
  // attempt is allowed every second.
  const previewOpenAtRef = useRef(0);
  const openPreview = useCallback(() => {
    if (previewOff || previewOpenedRef.current) return;
    const now = Date.now();
    if (now - previewOpenAtRef.current < 1000) return;
    previewOpenAtRef.current = now;
    webViewRef.current?.injectJavaScript(`window.__player?.previewOpen(); true;`);
  }, [previewOff]);

  const requestPreview = useCallback((time: number) => {
    if (previewOff) return;
    const bucket = bucketOf(time);
    const cached = nearestCachedPreview(bucket);
    if (cached) setPreviewUri(cached);
    if (previewCacheRef.current.has(bucket)) return;      // exact frame already shown
    openPreview();
    previewInflightRef.current = true;
    webViewRef.current?.injectJavaScript(`window.__player?.previewAt(${bucket}); true;`);
  }, [openPreview, previewOff]);

  // Warm the decoder while the controls are up: by the time a finger reaches the timeline the
  // first frame is a seek away rather than a whole manifest-and-fragment round trip.
  useEffect(() => {
    if (!showControls || previewOff || !activeStreamUrl) return;
    const t = setTimeout(openPreview, 250);
    const retry = setInterval(() => {
      if (previewOpenedRef.current) clearInterval(retry);
      else openPreview();
    }, 1200);
    return () => { clearTimeout(t); clearInterval(retry); };
  }, [showControls, previewOff, openPreview, activeStreamUrl]);

  // A new stream invalidates every frame.
  useEffect(() => {
    previewCacheRef.current.clear();
    previewInflightRef.current = false;
    previewOpenedRef.current = false;
    setPreviewUri(null);
    setPreviewOff(false);
  }, [activeStreamUrl]);

  useEffect(() => () => {
    if (previewCloseTimerRef.current) clearTimeout(previewCloseTimerRef.current);
  }, []);

  // The PanResponder is built once, so it reaches these through refs.
  const requestPreviewRef = useRef(requestPreview);
  requestPreviewRef.current = requestPreview;
  const closePreviewSoonRef = useRef<() => void>(() => {});
  closePreviewSoonRef.current = () => {
    if (previewCloseTimerRef.current) clearTimeout(previewCloseTimerRef.current);
    // Held briefly: scrubbing twice in a row is common, and rebuilding the decoder is the slow
    // part. The cached frames outlive it either way.
    previewCloseTimerRef.current = setTimeout(() => {
      previewOpenedRef.current = false;
      previewOpenAtRef.current = 0;
      previewInflightRef.current = false;
      webViewRef.current?.injectJavaScript(`window.__player?.previewClose(); true;`);
    }, 8000);
  };

  // Scrubber touch drag handler
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const trackLayoutRef = useRef<{ pageX: number; width: number }>({ pageX: 0, width: 1 });
  const sliderContainerRef = useRef<View>(null);

  const calculateScrubTimeRef = useRef<(evt: GestureResponderEvent) => number>(() => 0);
  calculateScrubTimeRef.current = (evt: GestureResponderEvent) => {
    const { width: trackWidth, pageX: trackLeft } = trackLayoutRef.current;
    if (!trackWidth || trackWidth <= 0) return 0;
    const pageX = evt.nativeEvent.pageX;
    const touchX = trackLeft > 0
      ? Math.max(0, Math.min(trackWidth, pageX - trackLeft))
      : Math.max(0, Math.min(trackWidth, evt.nativeEvent.locationX));
    const ratio = touchX / trackWidth;
    const dur = durationRef.current > 0 ? durationRef.current : 0;
    return Math.round(ratio * dur);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        isScrubbingRef.current = true;
        setIsScrubbing(true);
        if (previewCloseTimerRef.current) {
          clearTimeout(previewCloseTimerRef.current);
          previewCloseTimerRef.current = null;
        }
        clearControlsTimer();
        sliderContainerRef.current?.measureInWindow((x, _y, width) => {
          if (width > 0) {
            trackLayoutRef.current = { pageX: x, width };
          }
        });
        const target = calculateScrubTimeRef.current(evt);
        console.log('[CustomPhonePlayer] Scrubber grant, target:', target, 'dur:', durationRef.current);
        scrubValueRef.current = target;
        setScrubValue(target);
        requestPreviewRef.current(target);
      },
      onPanResponderMove: (evt) => {
        const target = calculateScrubTimeRef.current(evt);
        scrubValueRef.current = target;
        setScrubValue(target);
        requestPreviewRef.current(target);
      },
      onPanResponderRelease: () => {
        const finalTime = scrubValueRef.current;
        console.log('[CustomPhonePlayer] Scrubber released, seeking to:', finalTime);
        isScrubbingRef.current = false;
        setIsScrubbing(false);
        webViewRef.current?.injectJavaScript(`window.__player?.seek(${finalTime}); true;`);
        setCurrentTime(finalTime);
        currentTimeRef.current = finalTime;
        onSeek?.(finalTime);
        resetControlsTimer();
        closePreviewSoonRef.current();
      },
      onPanResponderTerminate: () => {
        isScrubbingRef.current = false;
        setIsScrubbing(false);
        resetControlsTimer();
        closePreviewSoonRef.current();
      },
    })
  ).current;

  // Subtitle filter
  const filteredSubtitles = subtitles.filter(s =>
    s.label.toLowerCase().includes(subtitleSearch.toLowerCase())
  );

  const activeProgress = isScrubbing ? (scrubValue / (duration || 1)) * 100 : (currentTime / (duration || 1)) * 100;
  const bufferedProgress = (buffered / (duration || 1)) * 100;

  return (
    <View
      style={[
        styles.root,
        isFullscreen ? styles.fullscreenRoot : styles.inlineRoot,
      ]}
    >
      <StatusBar hidden={isFullscreen} />

      {/* WebView Video Engine */}
      <PlayerGestureLayer
        enabled={isFullscreen && !panel}
        fullscreen={isFullscreen}
        width={win.width}
        height={win.height}
        videoSize={videoSize}
        zoom={zoom}
        volume={volume}
        accentColor={accentColor}
        onVolume={(v) => {
          setVolume(v);
          webViewRef.current?.injectJavaScript(`window.__player?.setVolume(${v.toFixed(3)}); true;`);
        }}
      >
      <Animated.View style={[styles.videoEngine, zoomStyle]} pointerEvents="none">
        {(!offline || offlinePageUri) && <WebView
          ref={webViewRef}
          source={offline ? { uri: offlinePageUri! } : { html: PLAYER_HTML, baseUrl: playerBaseUrl }}
          allowingReadAccessToURL={offline ? OFFLINE_DIR : undefined}
          style={StyleSheet.absoluteFillObject}
          allowsInlineMediaPlayback={true}
          mediaPlaybackRequiresUserAction={false}
          allowsFullscreenVideo={false}
          allowsAirPlayForMediaPlayback={false}
          scrollEnabled={false}
          bounces={false}
          onMessage={handleMessage}
          onLoadEnd={() => {
            isWebViewReadyRef.current = true;
            loadActiveStream();
          }}
          originWhitelist={['*']}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          androidLayerType="hardware"
          allowUniversalAccessFromFileURLs={true}
          allowFileAccessFromFileURLs={true}
          allowFileAccess={true}
          mixedContentMode="always"
          javaScriptCanOpenWindowsAutomatically={false}
          userAgent={
            Platform.OS === 'ios'
              ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
              : 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
          }
        />}
      </Animated.View>

      {/* Double-tap Seek Zones (Transparent Overlays) */}
      <View
        style={[
          StyleSheet.absoluteFillObject,
          { zIndex: 10 },
          showControls ? { top: 70, bottom: 120 } : null,
        ]}
        pointerEvents={showControls ? 'none' : 'box-none'}
      >
        <View style={styles.touchGrid} pointerEvents={showControls ? 'none' : 'box-none'}>
          <Pressable
            style={styles.touchZone}
            pointerEvents="auto"
            onPress={() => handleTouchZone('left')}
            {...holdProps}
          />
          <Pressable
            style={styles.touchZone}
            pointerEvents="auto"
            onPress={() => handleTouchZone('right')}
            {...holdProps}
          />
        </View>
      </View>

      {/* Skip Intro / Recap / Credits — phone-sized target, and deliberately shown even while the
          controls are hidden: it is only on screen for a few seconds, and making the viewer tap
          once to reveal the controls first would waste most of that window. */}
      {/* Inline with the controls up, the frame is too short for a floating button: it landed on
          the +10 control. It moves into the top bar then (below), and floats everywhere else. */}
      {floatAction && (isFullscreen || !showControls) && !panel && (
        <View
          style={[
            styles.skipSegWrap,
            {
              bottom: showControls ? (isFullscreen ? 104 : 86) : (isFullscreen ? 36 : 26),
              right: isFullscreen ? 24 : 14,
            },
          ]}
          pointerEvents="box-none"
        >
          <TouchableOpacity
            style={styles.skipSegBtn}
            onPress={floatAction.onPress}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.85}
          >
            <Text style={styles.skipSegText}>{floatAction.label}</Text>
            <Ionicons name="play-skip-forward" size={15} color="#FFF" />
          </TouchableOpacity>
        </View>
      )}

      {/* Active Subtitle Overlay */}
      {activeSubtitleText && (
        <View
          style={[
            styles.subtitleContainer,
            { bottom: showControls ? (isFullscreen ? 88 : 72) : 22 },
          ]}
          pointerEvents="none"
        >
          <View style={styles.subtitlePill}>
            {/* Subtitle size from Player options (50–200%); fullscreen starts from a larger base. */}
            <Text
              style={[
                styles.subtitleText,
                {
                  fontSize: (isFullscreen ? 19 : 15) * (subtitleSize / 100),
                  lineHeight: (isFullscreen ? 25 : 20) * (subtitleSize / 100),
                },
              ]}
            >
              {activeSubtitleText}
            </Text>
          </View>
        </View>
      )}

      {/* Loading Spinner */}
      {isLoading && (
        <View style={styles.centerOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color={accentColor} />
          <Text style={styles.loadingText}>
            {currentTimeRef.current > 0 || durationRef.current > 0
              ? 'Buffering…'
              : (streamUrls.length > 1 ? `Loading Mirror ${currentMirrorIndex + 1}…` : 'Buffering…')}
          </Text>
        </View>
      )}

      {/* Error Overlay */}
      {errorMessage && (
        <View style={styles.errorOverlay}>
          <Ionicons name="alert-circle" size={44} color="#FF3B30" />
          <Text style={styles.errorTitle}>Playback Stalled</Text>
          <Text style={styles.errorSub}>{errorMessage}</Text>
          <TouchableOpacity
            style={[styles.retryBtn, { borderColor: accentColor }]}
            onPress={() => {
              setErrorMessage(null);
              setCurrentMirrorIndex(0);
              loadActiveStream();
            }}
          >
            <Ionicons name="refresh" size={16} color={accentColor} />
            <Text style={[styles.retryText, { color: accentColor }]}>Retry Stream</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── ON-SCREEN CONTROLS OVERLAY ── */}
      {showControls && (
        <View style={styles.controlsLayer} pointerEvents="box-none">
          {/* Background tap-to-dismiss surface */}
          <Pressable
            style={StyleSheet.absoluteFillObject}
            onPress={() => setShowControls(false)}
            {...holdProps}
          />

          {/* Top Bar */}
          {/* Projector scrim: dense behind the top and bottom bars, clear through the middle so
              the picture stays visible. Purely visual: taps fall through to the dismiss surface. */}
          <LinearGradient
            pointerEvents="none"
            style={StyleSheet.absoluteFillObject}
            colors={[
              'rgba(7,6,12,0.82)',
              'rgba(7,6,12,0.45)',
              'rgba(7,6,12,0.12)',
              'rgba(7,6,12,0.12)',
              'rgba(7,6,12,0.55)',
              'rgba(7,6,12,0.9)',
            ]}
            locations={[0, 0.2, 0.4, 0.58, 0.8, 1]}
          />

          <Animated.View
            entering={enterTop}
            style={[
              styles.topBar,
              {
                paddingTop: isFullscreen ? (Platform.OS === 'ios' ? insets.top || 14 : 12) : 6,
                paddingHorizontal: isFullscreen ? Math.max(20, insets.left) : 10,
              },
            ]}
          >
            {onClose && (
              <TouchableOpacity style={styles.iconBtn} activeOpacity={0.6} accessibilityLabel="Close player" onPress={onClose}>
                <Ionicons name="chevron-back" size={26} color={PJ.text} />
              </TouchableOpacity>
            )}
            <View style={styles.titleArea}>
              <Text style={[styles.titleText, isFullscreen && styles.titleTextFs]} numberOfLines={1}>
                {cleanTitle || title}
              </Text>
              {mediaType === 'tv' && (
                <Text style={styles.epSubText}>
                  S{season} · E{episode}
                </Text>
              )}
            </View>

            {floatAction && !isFullscreen && (
              <TouchableOpacity
                style={styles.skipSegBtnTop}
                onPress={floatAction.onPress}
                activeOpacity={0.85}
                accessibilityLabel={floatAction.label}
              >
                <Text style={styles.skipSegText}>{floatAction.label}</Text>
                <Ionicons name="play-skip-forward" size={14} color="#FFF" />
              </TouchableOpacity>
            )}

            {/* The rarely-touched options (skip mode, subtitle size, audio-label fix) live behind one
                control. Everything changed mid-film is a labelled button in the bottom bar. */}
            <TouchableOpacity
              style={styles.iconBtn}
              activeOpacity={0.6}
              accessibilityLabel="Player options"
              onPress={() => openPanel('more')}
            >
              {PanelIcon.more(PJ.text, 22)}
            </TouchableOpacity>
          </Animated.View>

          {/* Center transport. Desktop puts play/±10 in the bottom bar for the mouse; on a phone
              they sit in the middle where the thumbs already are, and stay large. */}
          <Animated.View entering={enterCenter} style={[styles.centerControls, isFullscreen && styles.centerControlsFs]} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.seekActionBtn}
              onPress={() => triggerSeek(-10)}
              activeOpacity={0.6}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Rewind 10 seconds"
            >
              <Animated.View style={[styles.seekGlyphWrap, backSpinStyle]}>
                <SeekRing dir="back" color={PJ.text} size={isFullscreen ? 44 : 40} />
              </Animated.View>
              <View style={styles.seekNumWrap} pointerEvents="none">
                <Text style={styles.seekActionText}>10</Text>
              </View>
            </TouchableOpacity>

            {/* The one bold element: a ring in the accent colour around play/pause. A dark fill
                behind the glyph keeps it legible over bright scenes, since there is no hover. */}
            <Pressable
              onPressIn={pressIn}
              onPressOut={pressOut}
              onPress={() => {
                if (isPlaying) {
                  webViewRef.current?.injectJavaScript(`window.__player?.pause(); true;`);
                } else {
                  webViewRef.current?.injectJavaScript(`window.__player?.play(); true;`);
                }
                pulseRing();
                resetControlsTimer();
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            >
              <Animated.View style={[styles.bigPlayBtn, isFullscreen && styles.bigPlayBtnFs, { borderColor: accentColor }, playPressStyle]}>
                <Animated.View pointerEvents="none" style={[styles.playRing, { borderColor: accentColor }, ringStyle]} />
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={isFullscreen ? 34 : 30}
                  color={PJ.text}
                  style={!isPlaying ? { marginLeft: 3 } : undefined}
                />
              </Animated.View>
            </Pressable>

            <TouchableOpacity
              style={styles.seekActionBtn}
              onPress={() => triggerSeek(10)}
              activeOpacity={0.6}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Forward 10 seconds"
            >
              <Animated.View style={[styles.seekGlyphWrap, fwdSpinStyle]}>
                <SeekRing dir="fwd" color={PJ.text} size={isFullscreen ? 44 : 40} />
              </Animated.View>
              <View style={styles.seekNumWrap} pointerEvents="none">
                <Text style={styles.seekActionText}>10</Text>
              </View>
            </TouchableOpacity>
          </Animated.View>

          {/* Bottom Bar: Scrubber + Extra Actions */}
          <Animated.View
            entering={enterBottom}
            style={[
              styles.bottomBar,
              {
                paddingBottom: isFullscreen ? (Platform.OS === 'ios' ? insets.bottom || 14 : 12) : 4,
                paddingHorizontal: isFullscreen ? Math.max(20, insets.left) : 10,
              },
            ]}
          >
            {/* Scrub preview: the frame at the moment under the finger, pinned above the thumb.
                Shown only while scrubbing; falls back to the time alone when the player page
                cannot read frames out of the stream. */}
            {isScrubbing && duration > 0 && (
              <View pointerEvents="none" style={styles.previewLayer}>
                <View
                  style={[
                    styles.previewBubble,
                    {
                      left: Math.max(
                        0,
                        Math.min(
                          (trackLayoutRef.current.width || 1) - PREVIEW_W,
                          ((scrubValue / duration) * (trackLayoutRef.current.width || 1)) - PREVIEW_W / 2,
                        ),
                      ),
                    },
                  ]}
                >
                  {!previewOff && (
                    <View style={styles.previewFrame}>
                      {previewUri ? (
                        <Image
                          source={{ uri: previewUri }}
                          style={styles.previewImage}
                          contentFit="cover"
                          cachePolicy="memory"
                          transition={0}
                        />
                      ) : (
                        <View style={styles.previewPlaceholder} />
                      )}
                    </View>
                  )}
                  <Text style={styles.previewTime}>{formatTime(scrubValue)}</Text>
                </View>
              </View>
            )}

            {/* Scrubber Row */}
            <View style={styles.scrubberRow}>
              {/* Progress Slider Track */}
              <View
                ref={sliderContainerRef}
                style={styles.sliderContainer}
                hitSlop={{ top: 15, bottom: 15, left: 10, right: 10 }}
                onLayout={e => {
                  trackLayoutRef.current.width = e.nativeEvent.layout.width;
                  sliderContainerRef.current?.measureInWindow((x, _y, width) => {
                    if (width > 0) {
                      trackLayoutRef.current = { pageX: x, width };
                    }
                  });
                }}
                {...panResponder.panHandlers}
              >
                <View style={[styles.sliderTrack, isScrubbing && styles.sliderTrackActive]} pointerEvents="none">
                  {/* Buffer progress */}
                  <View style={[styles.sliderBuffered, { width: `${Math.min(100, bufferedProgress)}%` }]} />
                  {/* Intro / recap / credits markers, so the scrubber shows WHERE they are and
                      the viewer can aim past them instead of hunting. */}
                  {duration > 0 && segList.map((g, i) => {
                    const left = (g.start / duration) * 100;
                    const width = ((segEnd(g) - g.start) / duration) * 100;
                    if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return null;
                    return (
                      <View
                        key={`${g.kind}-${g.start}-${i}`}
                        style={[
                          styles.sliderSegment,
                          { left: `${Math.max(0, Math.min(100, left))}%`, width: `${Math.min(100 - left, width)}%` },
                        ]}
                      />
                    );
                  })}
                  {/* Active progress */}
                  <View
                    style={[
                      styles.sliderActive,
                      { width: `${Math.min(100, activeProgress)}%`, backgroundColor: accentColor },
                    ]}
                  />
                </View>
                {/* Thumb: always visible on touch (there is no hover to reveal it), and it grows
                    under the finger while dragging. Centred on the playhead, not left-aligned. */}
                <View
                  style={[
                    styles.sliderThumb,
                    isScrubbing && styles.sliderThumbActive,
                    {
                      left: `${Math.max(0, Math.min(100, activeProgress))}%`,
                      backgroundColor: PJ.text,
                    },
                  ]}
                  pointerEvents="none"
                />
              </View>
            </View>

            {/* Quick Actions Row: time on the left, as on desktop, then the touch actions */}
            <View style={styles.actionsRow}>
              <Text style={styles.timeText}>
                {formatTime(isScrubbing ? scrubValue : currentTime)}
                <Text style={styles.timeTextMuted}>  /  {formatTime(duration)}</Text>
              </Text>

              <View style={{ flex: 1 }} />

              {/* One tap each to the panels people change while watching. Fullscreen has the width for
                  labels (what Netflix and Prime do); the inline frame keeps the same buttons as icons. */}
              <TouchableOpacity
                style={[styles.barBtn, isFullscreen && styles.barBtnFs]}
                activeOpacity={0.6}
                accessibilityLabel={`Playback speed, ${selectedSpeed}x`}
                onPress={() => openPanel('speed')}
              >
                <Text style={[styles.speedLabel, selectedSpeed !== 1 && { color: accentColor }]}>{selectedSpeed}x</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.barBtn, isFullscreen && styles.barBtnFs]}
                activeOpacity={0.6}
                accessibilityLabel="Audio and subtitles"
                onPress={() => openPanel('audiosubs')}
              >
                {PanelIcon.audiosubs(selectedSubtitleIndex >= 0 ? accentColor : PJ.text, 22)}
                {isFullscreen ? (
                  <Text style={styles.barLabel} numberOfLines={1}>
                    {(currentLanguage || 'Audio')} · {selectedSubtitleIndex >= 0 ? (subtitles[selectedSubtitleIndex]?.lang?.toUpperCase() || 'CC') : 'Off'}
                  </Text>
                ) : null}
              </TouchableOpacity>

              {/* A download has the one quality it was saved in. */}
              {!offline && (
              <TouchableOpacity
                style={[styles.barBtn, isFullscreen && styles.barBtnFs]}
                activeOpacity={0.6}
                accessibilityLabel={`Video quality, ${qualityLabel}`}
                onPress={() => openPanel('quality')}
              >
                {PanelIcon.quality(selectedQuality === 'auto' ? PJ.text : accentColor, 22)}
                {isFullscreen ? (
                  <Text style={styles.barLabel} numberOfLines={1}>
                    {qualityLabel}{streamUrls.length > 1 ? ` · M${currentMirrorIndex + 1}` : ''}
                  </Text>
                ) : null}
              </TouchableOpacity>
              )}


              {/* Fullscreen Toggle */}
              <TouchableOpacity
                style={styles.iconBtn}
                activeOpacity={0.6}
                accessibilityLabel={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                onPress={toggleFullscreen}
              >
                <MaterialCommunityIcons name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} size={26} color={PJ.text} />
              </TouchableOpacity>
            </View>
          </Animated.View>
        </View>
      )}

      {holding && (
        <View pointerEvents="none" style={styles.holdBadge}>
          <Text style={styles.holdBadgeText}>2x speed</Text>
        </View>
      )}

      {/* ── PANELS ── one per job, opened straight from its control (see PlayerPanels.tsx) */}
      <PlayerPanel
        panel={panel}
        onClose={closePanel}
        fullscreen={isFullscreen}
        offline={offline}
        accentColor={accentColor}
        providerId={providerId}
        availableLanguages={availableLanguages}
        currentLanguage={currentLanguage}
        onSelectLanguage={(item) => { handleSelectLanguage(item); closePanel(); }}
        subtitles={subtitles}
        selectedSubtitleIndex={selectedSubtitleIndex}
        subtitleOffset={subtitleOffset}
        onSubtitleOffsetChange={changeSubtitleOffset}
        onSelectSubtitle={(index) => { setSelectedSubtitleIndex(index); remember({ subtitle: describeSubtitle(subtitles, index) }); closePanel(); }}
        selectedSpeed={selectedSpeed}
        onSelectSpeed={(sp) => {
          setSelectedSpeed(sp);
          remember({ speed: sp });
          webViewRef.current?.injectJavaScript(`window.__player?.setRate(${sp}); true;`);
          closePanel();
        }}
        streamUrls={streamUrls}
        currentMirrorIndex={currentMirrorIndex}
        onSelectMirror={(idx) => {
          setCurrentMirrorIndex(idx);
          if (providerId) remember({ mirror: { providerId, index: idx } });
          onMirrorChange?.(idx);
          closePanel();
        }}
        qualities={qualities}
        selectedQuality={selectedQuality}
        onSelectQuality={(level) => {
          setSelectedQuality(level);
          const height = qualities.find(q => q.level === level)?.height;
          if (level === 'auto' || height) remember({ quality: level === 'auto' ? 'auto' : height });
          webViewRef.current?.injectJavaScript(`window.__player?.setLevel(${level === 'auto' ? -1 : level}); true;`);
          closePanel();
        }}
      />
      </PlayerGestureLayer>
    </View>
  );
}

// Projector neutrals (desktop --pj-*). The accent stays the theme's `accentColor` prop.
const PJ = { surface: '#14101F', line: 'rgba(243,241,250,0.14)', text: '#F3F1FA', muted: '#8D88A3' };

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#000',
    overflow: 'hidden',
  },
  inlineRoot: {
    width: '100%',
    height: '100%',
  },
  fullscreenRoot: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    zIndex: 99999,
  },
  videoEngine: {
    flex: 1,
    backgroundColor: '#000',
  },
  touchGrid: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
  },
  touchZone: {
    flex: 1,
    height: '100%',
    backgroundColor: 'transparent',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    gap: 12,
  },
  loadingText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 3,
  },
  errorOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#08090E',
    gap: 8,
    paddingHorizontal: 24,
  },
  errorTitle: {
    color: '#FFF',
    fontSize: 17,
    fontWeight: '700',
    marginTop: 4,
  },
  errorSub: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 8,
    marginTop: 10,
  },
  retryText: {
    fontSize: 14,
    fontWeight: '700',
  },

  sliderSegment: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.55)',
  },
  skipSegWrap: {
    position: 'absolute',
    // Above controlsLayer (zIndex 100, elevation 20), or its dismiss surface eats the tap.
    zIndex: 110,
    elevation: 21,
  },
  skipSegBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    // 44pt tall so it clears the minimum touch target on both platforms.
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: 'rgba(20,16,31,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(243,241,250,0.2)',
  },
  skipSegBtnTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(20,16,31,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(243,241,250,0.2)',
  },
  skipSegText: {
    color: '#F3F1FA',
    fontSize: 14.5,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.1,
  },
  subtitleContainer: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 90,
  },
  subtitlePill: {
    backgroundColor: 'rgba(0,0,0,0.78)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    maxWidth: '90%',
  },
  subtitleText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 20,
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowRadius: 4,
  },
  controlsLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    zIndex: 100,
    elevation: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  // Flat glyph buttons: no fill, 44pt target (desktop's 40px is a mouse size).
  iconBtn: {
    minWidth: 44,
    height: 44,
    borderRadius: 22,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconBtnWide: { paddingHorizontal: 8 },
  ccLang: { fontSize: 12.5, fontFamily: 'Inter-Bold', letterSpacing: 0.3 },
  titleArea: {
    flex: 1,
  },
  titleText: {
    color: '#F3F1FA',
    fontSize: 15,
    fontFamily: 'Inter-Bold',
    letterSpacing: -0.15,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 3,
  },
  titleTextFs: { fontSize: 18 },
  epSubText: {
    color: '#8D88A3',
    fontSize: 12,
    fontFamily: 'Inter-Medium',
    marginTop: 1,
  },
  flatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
  },
  pillText: {
    color: '#F3F1FA',
    fontSize: 13.5,
    fontFamily: 'Inter-Bold',
    letterSpacing: 0.1,
  },
  centerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 44,
  },
  centerControlsFs: { gap: 72 },
  // Desktop: 56px ring on a faint fill. Phone keeps a 64pt target and a darker fill, since a
  // thin ring alone is hard to see at arm's length over a bright frame.
  bigPlayBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1.5,
    backgroundColor: 'rgba(20,16,31,0.62)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  bigPlayBtnFs: { width: 72, height: 72, borderRadius: 36 },
  playRing: {
    position: 'absolute',
    top: -1.5,
    left: -1.5,
    right: -1.5,
    bottom: -1.5,
    borderRadius: 999,
    borderWidth: 1.5,
    opacity: 0,
  },
  seekActionBtn: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekGlyphWrap: { alignItems: 'center', justifyContent: 'center' },
  // The "10" sits inside the circular arrow, as on most phone players.
  // The number stays still while only the ring turns.
  seekNumWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  seekActionText: {
    color: '#F3F1FA',
    fontSize: 12,
    fontFamily: 'Inter-Bold',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    marginTop: 1,
  },
  bottomBar: {
    gap: 0,
  },
  scrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeText: {
    color: '#F3F1FA',
    fontSize: 12.5,
    fontFamily: 'Inter-Medium',
    fontVariant: ['tabular-nums'],
    paddingLeft: 4,
  },
  timeTextMuted: { color: '#8D88A3' },
  // Hairline track with a 44pt hit area around it.
  previewLayer: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 86,
    height: PREVIEW_H + 24,
  },
  previewBubble: {
    position: 'absolute',
    bottom: 0,
    width: PREVIEW_W,
    alignItems: 'center',
  },
  previewFrame: {
    width: PREVIEW_W,
    height: PREVIEW_H,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.85)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  previewImage: { width: '100%', height: '100%' },
  previewPlaceholder: { width: '100%', height: '100%', backgroundColor: 'rgba(255,255,255,0.08)' },
  previewTime: {
    marginTop: 4,
    color: '#fff',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowRadius: 3,
  },
  sliderContainer: {
    flex: 1,
    height: 44,
    justifyContent: 'center',
    position: 'relative',
    marginHorizontal: 4,
  },
  sliderTrack: {
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderRadius: 2,
    overflow: 'hidden',
    position: 'relative',
  },
  sliderTrackActive: { height: 6, borderRadius: 3 },
  sliderBuffered: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255,255,255,0.32)',
  },
  sliderActive: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  sliderThumb: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    top: 15,
    marginLeft: -7,
  },
  sliderThumbActive: { width: 22, height: 22, borderRadius: 11, top: 11, marginLeft: -11 },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: -6,
  },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    marginRight: 4,
  },
  nextBtnText: { color: '#F3F1FA', fontSize: 13, fontFamily: 'Inter-Bold' },
  // Bar buttons: 44pt targets; in fullscreen they carry a label beside the icon.
  barBtn: { minWidth: 44, height: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  barBtnFs: { paddingHorizontal: 12 },
  barLabel: { color: '#F3F1FA', fontSize: 13.5, fontFamily: 'Inter-Bold', maxWidth: 150 },
  holdBadge: { position: 'absolute', top: 14, alignSelf: 'center', zIndex: 200, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, backgroundColor: 'rgba(20,16,31,0.86)' },
  holdBadgeText: { color: '#F3F1FA', fontSize: 13, fontFamily: 'Inter-Bold' },
  speedLabel: { color: '#F3F1FA', fontSize: 15, fontFamily: 'Inter-Bold', fontVariant: ['tabular-nums'] },


  sheetContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  tabRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
  },
  activeTabBtn: {
    borderBottomWidth: 2,
    borderColor: '#8b5cf6',
  },
  tabText: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12.5,
    textAlign: 'center',
  },
  optionsList: {
    gap: 4,
  },
  sheetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  sheetOptionText: {
    color: '#FFF',
    fontSize: 14,
    flex: 1,
    marginLeft: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 38,
    marginBottom: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    color: '#FFF',
    fontSize: 13,
  },
});
