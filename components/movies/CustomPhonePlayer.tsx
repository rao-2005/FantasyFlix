import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Dimensions,
  Platform,
  ActivityIndicator,
  Modal,
  FlatList,
  TextInput,
  PanResponder,
  GestureResponderEvent,
  BackHandler,
} from 'react-native';
import WebView, { WebViewMessageEvent } from 'react-native-webview';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { SubtitleCue, SubtitleTrack, parseSubtitles, fetchSubtitleContent, resolvePlayerBaseUrl } from '../../api/streamExtraction';
import { HLS_JS_SOURCE } from '../../constants/hlsScript';
import { AnimatedBottomSheet } from '../ui/AnimatedBottomSheet';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
export const DEFAULT_PLAYER_HEIGHT = Math.round(SCREEN_WIDTH * (9 / 16));

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export interface AvailableLanguageItem {
  label: string;
  type: 'stream' | 'hls';
  url?: string;
  trackId?: number;
}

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
  <script>
    (function() {
      var video = document.getElementById('video');
      var hls = null;
      var activeUrl = '';
      var netRetries = 0;
      var post = function(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      };

      function playNative(u, st, ap) {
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
                  id: t.id !== undefined ? t.id : idx,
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
        setAudioTrack: function(trackId) {
          if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
            hls.audioTrack = trackId;
          } else if (video.audioTracks && video.audioTracks[trackId]) {
            for (var i = 0; i < video.audioTracks.length; i++) {
              video.audioTracks[i].enabled = (i === trackId);
            }
          }
        }
      };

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
  subtitles = [],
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
  isWPActive = false,
  isWPHost = false,
  targetIsPlaying,
  targetTimestamp,
  targetMirrorIndex,
  autoPlay = true,
  languages,
  selectedLanguage,
  onLanguageChange,
}: CustomPhonePlayerProps) {
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const isWebViewReadyRef = useRef(false);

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

  const [currentLanguage, setCurrentLanguage] = useState<string>(() => {
    if (selectedLanguage) return selectedLanguage;
    if (languages && languages.length > 0) {
      return (languages.find(l => l.language?.toLowerCase() === 'english')?.language) || languages[0].language;
    }
    return '';
  });

  useEffect(() => {
    if (selectedLanguage) {
      setCurrentLanguage(selectedLanguage);
    } else if (availableLanguages.length > 0) {
      setCurrentLanguage((curr: string) => {
        if (curr && availableLanguages.some((l: AvailableLanguageItem) => l.label.toLowerCase() === curr.toLowerCase())) {
          return curr;
        }
        const eng = availableLanguages.find((l: AvailableLanguageItem) => l.label.toLowerCase() === 'english');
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
  const [currentMirrorIndex, setCurrentMirrorIndex] = useState(0);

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

  // UI Visibility & Gestures
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const [seekBadge, setSeekBadge] = useState<{ side: 'left' | 'right'; id: number } | null>(null);
  const seekBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Settings: Quality, Speed, Subtitles
  const [qualities, setQualities] = useState<Array<{ height: number; level: number }>>([]);
  const [selectedQuality, setSelectedQuality] = useState<number | 'auto'>('auto');
  const [selectedSpeed, setSelectedSpeed] = useState<number>(1);
  const [selectedSubtitleIndex, setSelectedSubtitleIndex] = useState<number>(-1);
  const [subCues, setSubCues] = useState<SubtitleCue[]>([]);
  const [activeSubtitleText, setActiveSubtitleText] = useState<string | null>(null);
  const [subtitleSearch, setSubtitleSearch] = useState('');

  // Drawers / Bottom Sheets
  const [showSubtitlesSheet, setShowSubtitlesSheet] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<'speed' | 'quality' | 'mirror' | 'language'>('language');

  const handleSelectLanguage = useCallback((langItem: AvailableLanguageItem | string) => {
    const label = typeof langItem === 'string' ? langItem : langItem.label;
    if (label.toLowerCase() === currentLanguage.toLowerCase()) {
      setShowSettingsSheet(false);
      return;
    }

    setCurrentLanguage(label);

    // 1. Check if it is an internal HLS audio track
    const hlsTrack = hlsAudioTracks.find(
      t => (t.name || '').toLowerCase() === label.toLowerCase() ||
           (t.lang || '').toLowerCase() === label.toLowerCase()
    );
    if (hlsTrack) {
      webViewRef.current?.injectJavaScript(`window.__player?.setAudioTrack(${hlsTrack.id}); true;`);
      onLanguageChange?.(label);
      setShowSettingsSheet(false);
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
    setShowSettingsSheet(false);
  }, [currentLanguage, hlsAudioTracks, languages, onLanguageChange]);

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
      if (isFullscreen) {
        toggleFullscreen();
        return true;
      }
      return false;
    });
    return () => backHandler.remove();
  }, [isFullscreen, toggleFullscreen]);

  // Clean up orientation when unmounting
  useEffect(() => {
    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, []);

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

    if (seekBadgeTimerRef.current) clearTimeout(seekBadgeTimerRef.current);
    setSeekBadge({ side, id: Date.now() });
    seekBadgeTimerRef.current = setTimeout(() => setSeekBadge(null), 700);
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
      window.__player?.load('${activeStreamUrl}', ${startT}, ${autoPlay});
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

  // Subtitle auto-select first English track
  useEffect(() => {
    if (subtitles && subtitles.length > 0 && selectedSubtitleIndex === -1) {
      const engIdx = subtitles.findIndex(s => s.label?.toLowerCase().includes('english'));
      if (engIdx >= 0) {
        setSelectedSubtitleIndex(engIdx);
      }
    }
  }, [subtitles, selectedSubtitleIndex]);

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
    const match = subCues.find(c => currentTime >= c.start && currentTime <= c.end);
    setActiveSubtitleText(match ? match.text : null);
  }, [currentTime, subCues]);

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
          }
          break;
        case 'AUDIO_TRACKS_UPDATED':
          if (Array.isArray(data.audioTracks) && data.audioTracks.length > 0) {
            setHlsAudioTracks(data.audioTracks);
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
      },
      onPanResponderMove: (evt) => {
        const target = calculateScrubTimeRef.current(evt);
        scrubValueRef.current = target;
        setScrubValue(target);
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
      },
      onPanResponderTerminate: () => {
        isScrubbingRef.current = false;
        setIsScrubbing(false);
        resetControlsTimer();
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
      <View style={styles.videoEngine} pointerEvents="none">
        <WebView
          ref={webViewRef}
          source={{ html: PLAYER_HTML, baseUrl: playerBaseUrl }}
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
        />
      </View>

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
          />
          <Pressable
            style={styles.touchZone}
            pointerEvents="auto"
            onPress={() => handleTouchZone('right')}
          />
        </View>
      </View>

      {/* Seek Badge Ripple (Rewind / Fast-Forward 10s) */}
      {seekBadge && (
        <View
          style={[
            styles.seekBadgeContainer,
            seekBadge.side === 'left' ? styles.seekBadgeLeft : styles.seekBadgeRight,
          ]}
          pointerEvents="none"
        >
          <View style={styles.seekBadgeCircle}>
            <Ionicons
              name={seekBadge.side === 'left' ? 'play-back' : 'play-forward'}
              size={24}
              color="#FFF"
            />
            <Text style={styles.seekBadgeText}>{seekBadge.side === 'left' ? '-10s' : '+10s'}</Text>
          </View>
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
            <Text style={styles.subtitleText}>{activeSubtitleText}</Text>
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
          />

          {/* Top Bar */}
          <View
            style={[
              styles.topBar,
              {
                paddingTop: isFullscreen ? (Platform.OS === 'ios' ? insets.top || 14 : 12) : 10,
                paddingHorizontal: isFullscreen ? 24 : 14,
              },
            ]}
          >
            <View style={styles.titleArea}>
              <Text style={styles.titleText} numberOfLines={1}>
                {cleanTitle || title}
              </Text>
              {mediaType === 'tv' && (
                <Text style={styles.epSubText}>
                  Season {season} • Episode {episode}
                </Text>
              )}
            </View>

            {/* Mirror Pill */}
            <TouchableOpacity
              style={[styles.glassPill, { borderColor: 'rgba(255,255,255,0.2)' }]}
              onPress={() => {
                setActiveSettingsTab('mirror');
                setShowSettingsSheet(true);
              }}
            >
              <Ionicons name="layers-outline" size={14} color="#FFF" />
              <Text style={styles.pillText}>Mirror {currentMirrorIndex + 1}</Text>
            </TouchableOpacity>

            {/* Settings Gear */}
            <TouchableOpacity
              style={styles.circleBtn}
              onPress={() => {
                if (languages && languages.length > 0 && activeSettingsTab !== 'mirror' && activeSettingsTab !== 'quality' && activeSettingsTab !== 'speed') {
                  setActiveSettingsTab('language');
                } else if (!languages || languages.length === 0) {
                  if (activeSettingsTab === 'language') setActiveSettingsTab('speed');
                }
                setShowSettingsSheet(true);
              }}
            >
              <Ionicons name="settings-outline" size={19} color="#FFF" />
            </TouchableOpacity>
          </View>

          {/* Center Play / Pause / Skip Buttons */}
          <View style={styles.centerControls} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.seekActionBtn}
              onPress={() => triggerSeek(-10)}
              activeOpacity={0.7}
            >
              <Ionicons name="play-back" size={28} color="#FFF" />
              <Text style={styles.seekActionText}>10</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.bigPlayBtn, { backgroundColor: accentColor }]}
              onPress={() => {
                if (isPlaying) {
                  webViewRef.current?.injectJavaScript(`window.__player?.pause(); true;`);
                } else {
                  webViewRef.current?.injectJavaScript(`window.__player?.play(); true;`);
                }
                resetControlsTimer();
              }}
              activeOpacity={0.8}
            >
              <Ionicons name={isPlaying ? 'pause' : 'play'} size={32} color="#FFF" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.seekActionBtn}
              onPress={() => triggerSeek(10)}
              activeOpacity={0.7}
            >
              <Ionicons name="play-forward" size={28} color="#FFF" />
              <Text style={styles.seekActionText}>10</Text>
            </TouchableOpacity>
          </View>

          {/* Bottom Bar: Scrubber + Extra Actions */}
          <View
            style={[
              styles.bottomBar,
              {
                paddingBottom: isFullscreen ? (Platform.OS === 'ios' ? insets.bottom || 16 : 14) : 10,
                paddingHorizontal: isFullscreen ? 24 : 14,
              },
            ]}
          >
            {/* Scrubber Row */}
            <View style={styles.scrubberRow}>
              <Text style={styles.timeText}>{formatTime(isScrubbing ? scrubValue : currentTime)}</Text>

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
                <View style={styles.sliderTrack} pointerEvents="none">
                  {/* Buffer progress */}
                  <View style={[styles.sliderBuffered, { width: `${Math.min(100, bufferedProgress)}%` }]} />
                  {/* Active progress */}
                  <View
                    style={[
                      styles.sliderActive,
                      { width: `${Math.min(100, activeProgress)}%`, backgroundColor: accentColor },
                    ]}
                  />
                </View>
                {/* Thumb Knob */}
                <View
                  style={[
                    styles.sliderThumb,
                    {
                      left: `${Math.max(0, Math.min(97, activeProgress))}%`,
                      backgroundColor: accentColor,
                    },
                  ]}
                  pointerEvents="none"
                />
              </View>

              <Text style={styles.timeText}>{formatTime(duration)}</Text>
            </View>

            {/* Quick Actions Row */}
            <View style={styles.actionsRow}>
              {/* Subtitles Button */}
              <TouchableOpacity
                style={[
                  styles.bottomActionBtn,
                  selectedSubtitleIndex >= 0 && { backgroundColor: `${accentColor}33` },
                ]}
                onPress={() => setShowSubtitlesSheet(true)}
              >
                <Ionicons
                  name="chatbox-ellipses-outline"
                  size={18}
                  color={selectedSubtitleIndex >= 0 ? accentColor : '#FFF'}
                />
                <Text
                  style={[
                    styles.bottomActionText,
                    selectedSubtitleIndex >= 0 && { color: accentColor },
                  ]}
                >
                  {selectedSubtitleIndex >= 0 ? subtitles[selectedSubtitleIndex]?.lang?.toUpperCase() : 'CC'}
                </Text>
              </TouchableOpacity>

              {/* Next Episode Button */}
              {hasNextEpisode && onNextEpisode && (
                <TouchableOpacity style={styles.bottomActionBtn} onPress={onNextEpisode}>
                  <Text style={[styles.bottomActionText, { color: '#FFF' }]}>Next Ep</Text>
                  <Ionicons name="play-skip-forward" size={15} color="#FFF" />
                </TouchableOpacity>
              )}

              <View style={{ flex: 1 }} />

              {/* Fullscreen Toggle */}
              <TouchableOpacity
                style={styles.bottomActionBtn}
                onPress={toggleFullscreen}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              >
                <Ionicons name={isFullscreen ? 'contract' : 'expand'} size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {/* ── SETTINGS BOTTOM SHEET ── */}
      <AnimatedBottomSheet
        visible={showSettingsSheet}
        onClose={() => setShowSettingsSheet(false)}
        title="Playback Settings"
      >
        <View style={styles.sheetContent}>
          {/* Tab Bar */}
          <View style={styles.tabRow}>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeSettingsTab === 'language' && [styles.activeTabBtn, { borderColor: accentColor }],
              ]}
              onPress={() => setActiveSettingsTab('language')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeSettingsTab === 'language' && { color: accentColor, fontWeight: '700' },
                ]}
              >
                Language
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeSettingsTab === 'mirror' && [styles.activeTabBtn, { borderColor: accentColor }],
              ]}
              onPress={() => setActiveSettingsTab('mirror')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeSettingsTab === 'mirror' && { color: accentColor, fontWeight: '700' },
                ]}
              >
                Mirrors
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeSettingsTab === 'speed' && [styles.activeTabBtn, { borderColor: accentColor }],
              ]}
              onPress={() => setActiveSettingsTab('speed')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeSettingsTab === 'speed' && { color: accentColor, fontWeight: '700' },
                ]}
              >
                Speed ({selectedSpeed}x)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeSettingsTab === 'quality' && [styles.activeTabBtn, { borderColor: accentColor }],
              ]}
              onPress={() => setActiveSettingsTab('quality')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeSettingsTab === 'quality' && { color: accentColor, fontWeight: '700' },
                ]}
              >
                Quality
              </Text>
            </TouchableOpacity>
          </View>

          {/* Languages Tab */}
          {activeSettingsTab === 'language' && (
            <View style={styles.optionsList}>
              {availableLanguages.length > 0 ? (
                availableLanguages.map((item: AvailableLanguageItem, idx: number) => {
                  const isCur = item.label.toLowerCase() === currentLanguage.toLowerCase();
                  return (
                    <TouchableOpacity
                      key={`${item.label}-${idx}`}
                      style={[styles.sheetOption, isCur && { backgroundColor: `${accentColor}20` }]}
                      onPress={() => handleSelectLanguage(item)}
                    >
                      <Ionicons name="globe-outline" size={18} color={isCur ? accentColor : '#FFF'} />
                      <Text style={[styles.sheetOptionText, isCur && { color: accentColor, fontWeight: '700' }]}>
                        {item.label}
                      </Text>
                      {isCur && <Ionicons name="checkmark" size={18} color={accentColor} />}
                    </TouchableOpacity>
                  );
                })
              ) : (
                <View style={{ paddingVertical: 10, paddingHorizontal: 4 }}>
                  <TouchableOpacity
                    style={[styles.sheetOption, { backgroundColor: `${accentColor}20` }]}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="volume-high-outline" size={18} color={accentColor} />
                    <Text style={[styles.sheetOptionText, { color: accentColor, fontWeight: '700' }]}>
                      {currentLanguage || 'Default (Original Audio)'}
                    </Text>
                    <Ionicons name="checkmark" size={18} color={accentColor} />
                  </TouchableOpacity>
                  <Text style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12, marginTop: 12, lineHeight: 18 }}>
                    Playing default audio track. For multi-language dubs, switch to Viduki or FilmU from the server list below.
                  </Text>
                </View>
              )}
            </View>
          )}

          {/* Mirrors Tab */}
          {activeSettingsTab === 'mirror' && (
            <View style={styles.optionsList}>
              {streamUrls.map((_, idx) => {
                const isCur = idx === currentMirrorIndex;
                return (
                  <TouchableOpacity
                    key={idx}
                    style={[styles.sheetOption, isCur && { backgroundColor: `${accentColor}20` }]}
                    onPress={() => {
                      setCurrentMirrorIndex(idx);
                      onMirrorChange?.(idx);
                      setShowSettingsSheet(false);
                    }}
                  >
                    <Ionicons name="server-outline" size={18} color={isCur ? accentColor : '#FFF'} />
                    <Text style={[styles.sheetOptionText, isCur && { color: accentColor, fontWeight: '700' }]}>
                      Mirror {idx + 1}
                    </Text>
                    {isCur && <Ionicons name="checkmark" size={18} color={accentColor} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Speed Tab */}
          {activeSettingsTab === 'speed' && (
            <View style={styles.optionsList}>
              {SPEED_OPTIONS.map(s => {
                const isCur = selectedSpeed === s;
                return (
                  <TouchableOpacity
                    key={s}
                    style={[styles.sheetOption, isCur && { backgroundColor: `${accentColor}20` }]}
                    onPress={() => {
                      setSelectedSpeed(s);
                      webViewRef.current?.injectJavaScript(`window.__player?.setRate(${s}); true;`);
                      setShowSettingsSheet(false);
                    }}
                  >
                    <Text style={[styles.sheetOptionText, isCur && { color: accentColor, fontWeight: '700' }]}>
                      {s === 1 ? '1.0x (Normal)' : `${s}x`}
                    </Text>
                    {isCur && <Ionicons name="checkmark" size={18} color={accentColor} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Quality Tab */}
          {activeSettingsTab === 'quality' && (
            <View style={styles.optionsList}>
              <TouchableOpacity
                style={[styles.sheetOption, selectedQuality === 'auto' && { backgroundColor: `${accentColor}20` }]}
                onPress={() => {
                  setSelectedQuality('auto');
                  webViewRef.current?.injectJavaScript(`window.__player?.setLevel(-1); true;`);
                  setShowSettingsSheet(false);
                }}
              >
                <Text
                  style={[
                    styles.sheetOptionText,
                    selectedQuality === 'auto' && { color: accentColor, fontWeight: '700' },
                  ]}
                >
                  Auto (Adaptive)
                </Text>
                {selectedQuality === 'auto' && <Ionicons name="checkmark" size={18} color={accentColor} />}
              </TouchableOpacity>

              {qualities.map(q => {
                const isCur = selectedQuality === q.level;
                return (
                  <TouchableOpacity
                    key={q.level}
                    style={[styles.sheetOption, isCur && { backgroundColor: `${accentColor}20` }]}
                    onPress={() => {
                      setSelectedQuality(q.level);
                      webViewRef.current?.injectJavaScript(`window.__player?.setLevel(${q.level}); true;`);
                      setShowSettingsSheet(false);
                    }}
                  >
                    <Text style={[styles.sheetOptionText, isCur && { color: accentColor, fontWeight: '700' }]}>
                      {q.height}p
                    </Text>
                    {isCur && <Ionicons name="checkmark" size={18} color={accentColor} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>
      </AnimatedBottomSheet>

      {/* ── SUBTITLES BOTTOM SHEET ── */}
      <AnimatedBottomSheet
        visible={showSubtitlesSheet}
        onClose={() => setShowSubtitlesSheet(false)}
        title="Subtitles / Captions"
      >
        <View style={styles.sheetContent}>
          {subtitles.length > 5 && (
            <View style={styles.searchBox}>
              <Ionicons name="search" size={16} color="rgba(255,255,255,0.4)" />
              <TextInput
                style={styles.searchInput}
                placeholder="Search languages…"
                placeholderTextColor="rgba(255,255,255,0.4)"
                value={subtitleSearch}
                onChangeText={setSubtitleSearch}
              />
            </View>
          )}

          <TouchableOpacity
            style={[styles.sheetOption, selectedSubtitleIndex === -1 && { backgroundColor: `${accentColor}20` }]}
            onPress={() => {
              setSelectedSubtitleIndex(-1);
              setShowSubtitlesSheet(false);
            }}
          >
            <Ionicons name="close-circle-outline" size={18} color={selectedSubtitleIndex === -1 ? accentColor : '#FFF'} />
            <Text
              style={[
                styles.sheetOptionText,
                selectedSubtitleIndex === -1 && { color: accentColor, fontWeight: '700' },
              ]}
            >
              Off
            </Text>
            {selectedSubtitleIndex === -1 && <Ionicons name="checkmark" size={18} color={accentColor} />}
          </TouchableOpacity>

          <FlatList
            data={filteredSubtitles}
            keyExtractor={(_, i) => String(i)}
            style={{ maxHeight: 280 }}
            showsVerticalScrollIndicator={false}
            renderItem={({ item, index }) => {
              const isCur = selectedSubtitleIndex === index;
              return (
                <TouchableOpacity
                  style={[styles.sheetOption, isCur && { backgroundColor: `${accentColor}20` }]}
                  onPress={() => {
                    setSelectedSubtitleIndex(index);
                    setShowSubtitlesSheet(false);
                  }}
                >
                  <Ionicons name="chatbubble-outline" size={16} color={isCur ? accentColor : '#FFF'} />
                  <Text style={[styles.sheetOptionText, isCur && { color: accentColor, fontWeight: '700' }]}>
                    {item.label}
                  </Text>
                  {isCur && <Ionicons name="checkmark" size={18} color={accentColor} />}
                </TouchableOpacity>
              );
            }}
          />
        </View>
      </AnimatedBottomSheet>
    </View>
  );
}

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
  seekBadgeContainer: {
    position: 'absolute',
    top: '40%',
    zIndex: 100,
  },
  seekBadgeLeft: {
    left: '15%',
  },
  seekBadgeRight: {
    right: '15%',
  },
  seekBadgeCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  seekBadgeText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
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
    backgroundColor: 'rgba(0,0,0,0.38)',
    zIndex: 100,
    elevation: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleArea: {
    flex: 1,
  },
  titleText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  epSubText: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 11,
    fontWeight: '500',
  },
  glassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.5)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '600',
  },
  centerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 36,
  },
  bigPlayBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 4,
  },
  seekActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  seekActionText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: '700',
    marginTop: -2,
  },
  bottomBar: {
    gap: 8,
  },
  scrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  timeText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sliderContainer: {
    flex: 1,
    height: 38,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderTrack: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderRadius: 2,
    overflow: 'hidden',
    position: 'relative',
  },
  sliderBuffered: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255,255,255,0.4)',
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
    top: 12,
    borderWidth: 2,
    borderColor: '#FFF',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bottomActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  bottomActionText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '600',
  },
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
