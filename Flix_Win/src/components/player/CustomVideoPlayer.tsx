import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Settings,
  Layers,
  Loader2,
  AlertTriangle,
  RefreshCw,
  ArrowLeft,
  Subtitles,
  Check,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { fetchSubtitleContent } from '../../api/streamApi';
import { usePlayerPreferencesStore } from '../../store/playerPreferencesStore';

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
  title?: string;
  posterUrl?: string;
  initialTime?: number;
  thumbnailsUrl?: string;
  subtitles?: Array<{ label?: string; lang?: string; file?: string; url?: string }>;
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
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  streamUrls,
  title,
  posterUrl,
  initialTime = 0,
  subtitles = [],
  onBack,
  headerRight,
  onTimeUpdate,
  onPlay,
  onPause,
  onEnded,
  onNextEpisode,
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
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const progressHoverRef = useRef<HTMLDivElement>(null);

  // Stream mirror selection - always start at Mirror 1 (index 0)
  const [currentStreamIndex, setCurrentStreamIndex] = useState(0);
  const activeStreamUrl = streamUrls[currentStreamIndex] || streamUrls[0];

  useEffect(() => {
    setCurrentStreamIndex(0);
  }, [streamUrls]);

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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Persistent user preferences (retained across episodes, seasons, servers)
  const { playbackSpeed, preferredQuality, setPlaybackSpeed, setPreferredQuality } = usePlayerPreferencesStore();
  const [, setActiveHlsLevel] = useState<number>(-1);

  // Keep video playback rate in sync with persistent playbackSpeed
  useEffect(() => {
    if (videoRef.current && videoRef.current.playbackRate !== playbackSpeed) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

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

  // Controls overlay visibility
  const [showControls, setShowControls] = useState(true);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Menu toggles
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showServerMenu, setShowServerMenu] = useState(false);
  const [showSubtitlesMenu, setShowSubtitlesMenu] = useState(false);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1);
  const [subtitleSearch, setSubtitleSearch] = useState('');

  // Subtitle cue parsing & active caption state
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const cuesRef = useRef<SubtitleCue[]>([]);
  cuesRef.current = cues;
  const [activeCaption, setActiveCaption] = useState<string | null>(null);
  const [trackBlobUrl, setTrackBlobUrl] = useState<string | null>(null);

  // Auto-select first English subtitle when available
  useEffect(() => {
    if (subtitles && subtitles.length > 0 && selectedSubtitle === -1) {
      const engIdx = subtitles.findIndex((s) => s.label?.toLowerCase().includes('english'));
      if (engIdx >= 0) {
        setSelectedSubtitle(engIdx);
      }
    }
  }, [subtitles]);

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

      const parsed = parseSubtitles(rawText);
      setCues(parsed);

      try {
        const vttBlobUrl = convertToWebVttBlobUrl(rawText);
        setTrackBlobUrl(vttBlobUrl);
      } catch (err) {
        console.warn('[Subtitles] Failed to build WebVTT blob:', err);
      }

      // Check current time immediately
      if (videoRef.current) {
        const t = videoRef.current.currentTime;
        const match = parsed.find((c) => t >= c.start && t <= c.end);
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

  // Double-tap and keyboard seek visual indicators with automatic fade-out
  const [seekFeedback, setSeekFeedback] = useState<{ side: 'left' | 'right'; id: number } | null>(null);
  const seekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerSeekFeedback = useCallback((side: 'left' | 'right') => {
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    setSeekFeedback({ side, id: Date.now() });
    seekTimerRef.current = setTimeout(() => {
      setSeekFeedback(null);
    }, 650);
  }, []);

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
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
    const mediaTitle = title && title.trim().length > 0 ? title : 'FantasyFlix';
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

  // Reset controls timer
  const triggerControls = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
        setShowSettingsMenu(false);
        setShowServerMenu(false);
        setShowSubtitlesMenu(false);
      }
    }, 2800);
  }, []);

  const initialTimeRef = useRef(initialTime);
  const networkRetryCountRef = useRef(0);
  const mirrorStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearMirrorStallTimer = useCallback(() => {
    if (mirrorStallTimerRef.current) {
      clearTimeout(mirrorStallTimerRef.current);
      mirrorStallTimerRef.current = null;
    }
  }, []);

  // Initialize playback (HLS or Native MP4)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStreamUrl) return;

    setIsLoading(true);
    setErrorMessage(null);
    clearMirrorStallTimer();

    // 9s stall guard for dead/hanging mirrors that never emit errors
    mirrorStallTimerRef.current = setTimeout(() => {
      if (videoRef.current && (videoRef.current.currentTime === 0 || videoRef.current.paused)) {
        console.warn(`[CustomVideoPlayer] Mirror ${currentStreamIndex + 1} timed out loading, failing over...`);
        if (streamUrls.length > currentStreamIndex + 1) {
          setCurrentStreamIndex((prev) => prev + 1);
        } else {
          setIsLoading(false);
          setErrorMessage('All stream mirrors timed out on this server.');
          onAllMirrorsFailed?.();
        }
      }
    }, 9000);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls =
      activeStreamUrl.includes('.m3u8') ||
      activeStreamUrl.includes('/playlist/') ||
      activeStreamUrl.includes('/pl/') ||
      activeStreamUrl.includes('/hls/');

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        fragLoadingMaxRetry: 4,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;

      hls.loadSource(activeStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        clearMirrorStallTimer();
        setIsLoading(false);
        networkRetryCountRef.current = 0;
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
          }
        }

        if (video) {
          video.playbackRate = playbackSpeed;
        }

        if (initialTimeRef.current > 0) {
          video.currentTime = initialTimeRef.current;
          initialTimeRef.current = 0;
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
      });

      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        if (data.details && Number.isFinite(data.details.totalduration) && data.details.totalduration > 0) {
          setDuration(data.details.totalduration);
          if (videoRef.current) {
            syncMediaPosition(videoRef.current.currentTime, data.details.totalduration, videoRef.current.playbackRate);
          }
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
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
                if (streamUrls.length > currentStreamIndex + 1) {
                  console.info('[HLS] Switching to next stream mirror after network failure');
                  setCurrentStreamIndex((prev) => prev + 1);
                } else {
                  setIsLoading(false);
                  setErrorMessage('Playback error on this stream. Please try selecting another server.');
                  onAllMirrorsFailed?.();
                }
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              console.warn('[HLS] Media error encountered, attempting recovery');
              hls.recoverMediaError();
              break;
            default:
              console.error('[HLS] Fatal unrecoverable error:', data);
              hls.destroy();
              if (streamUrls.length > currentStreamIndex + 1) {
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
        if (video) {
          video.playbackRate = playbackSpeed;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            setDuration(video.duration);
            syncMediaPosition(video.currentTime, video.duration, video.playbackRate);
          }
        }
        if (initialTimeRef.current > 0) {
          video.currentTime = initialTimeRef.current;
          initialTimeRef.current = 0;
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

      const onError = () => {
        clearMirrorStallTimer();
        console.warn('[Video] Playback error on:', activeStreamUrl);
        if (streamUrls.length > currentStreamIndex + 1) {
          console.info('[Video] Switching to next stream mirror');
          setCurrentStreamIndex((prev) => prev + 1);
        } else {
          setIsLoading(false);
          setErrorMessage('Playback error on this stream. Please try selecting another server.');
          onAllMirrorsFailed?.();
        }
      };

      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('error', onError);

      // Extract quality levels if multiple MP4 resolutions are present
      const mappedQualities: Array<{ height: number; level: number }> = [];
      streamUrls.forEach((u, idx) => {
        const m = u.match(/(1080|720|480|360)/);
        const h = m ? parseInt(m[1], 10) : 1080 - idx * 360;
        mappedQualities.push({ height: h, level: idx });
      });
      if (mappedQualities.length > 1) {
        setQualities(mappedQualities);
        if (preferredQuality !== 'auto') {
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
  }, [activeStreamUrl, streamUrls, currentStreamIndex]);

  // Video event handlers
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    if (isLoading && video.currentTime > 0) {
      setIsLoading(false);
    }
    const cur = video.currentTime;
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

    // Sync active caption from parsed cues
    if (cuesRef.current.length > 0) {
      const match = cuesRef.current.find((c) => cur >= c.start && cur <= c.end);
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
    triggerControls();
  };

  const changeVolume = (val: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(1, val));
    video.volume = clamped;
    setVolume(clamped);
    if (clamped === 0) {
      setIsMuted(true);
      video.muted = true;
    } else if (isMuted) {
      setIsMuted(false);
      video.muted = false;
    }
    triggerControls();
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
    const onKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing in an input
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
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
          changeVolume(volume + 0.05);
          break;
        case 'arrowdown':
          e.preventDefault();
          changeVolume(volume - 0.05);
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [volume, isMuted, isPlaying]);

  // Double-click to seek left / right, single click center to play/pause
  const handleVideoClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.player-controls')) return;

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
      togglePlay();
    }
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferPercent = duration > 0 ? (buffered / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={triggerControls}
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
            if (vid.playbackRate !== playbackSpeed) {
              vid.playbackRate = playbackSpeed;
            }
            if (Number.isFinite(vid.duration) && vid.duration > 0) {
              setDuration(vid.duration);
              syncMediaPosition(vid.currentTime, vid.duration, vid.playbackRate);
            }
          }
        }}
        onPlay={() => {
          const vid = videoRef.current;
          if (vid && vid.playbackRate !== playbackSpeed) {
            vid.playbackRate = playbackSpeed;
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
        onWaiting={() => setIsLoading(true)}
        onPlaying={() => {
          setIsLoading(false);
          if (videoRef.current) {
            syncMediaPosition(videoRef.current.currentTime, videoRef.current.duration, videoRef.current.playbackRate);
          }
        }}
        onCanPlay={() => {
          setIsLoading(false);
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
                  fontSize: '1.24rem',
                  fontWeight: 600,
                  lineHeight: 1.42,
                  padding: '6px 14px',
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
          font-size: 1.18rem !important;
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
              background: 'rgba(0,0,0,0.4)',
              zIndex: 15,
              pointerEvents: 'none',
            }}
          >
            <Loader2 className="animate-spin" size={48} color="var(--accent, #8b5cf6)" />
            <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)', fontWeight: 500 }}>
              Buffering stream…
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ERROR DISPLAY ── */}
      {errorMessage && (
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
                setCurrentStreamIndex((prev) => (prev + 1) % Math.max(1, streamUrls.length));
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
        {seekFeedback && (
          <motion.div
            key={seekFeedback.id}
            initial={{ opacity: 0, scale: 0.65 }}
            animate={{ opacity: 1, scale: 1 }}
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
              backdropFilter: 'blur(8px)',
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
        )}
      </AnimatePresence>

      {/* ── OVERLAY CONTROLS ── */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="player-controls"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              background:
                'linear-gradient(to bottom, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0) 25%, rgba(0,0,0,0) 65%, rgba(0,0,0,0.85) 100%)',
              padding: isFullscreen ? '24px 28px' : '52px 28px 24px 28px',
              zIndex: 10,
              pointerEvents: 'auto',
            }}
          >
            {/* Top Bar (Back Button, Title, Server Mirrors & Header Right Controls) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                paddingTop: isFullscreen ? 4 : 8,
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
                      transition: 'all 0.15s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.22)';
                      e.currentTarget.style.transform = 'scale(1.03)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.12)';
                      e.currentTarget.style.transform = 'scale(1)';
                    }}
                  >
                    <ArrowLeft size={18} />
                    <span>Back</span>
                  </button>
                )}
                <div style={{ color: '#fff', fontSize: 16, fontWeight: 600, textShadow: '0 2px 4px rgba(0,0,0,0.7)' }}>
                  {title}
                </div>
              </div>

              {/* Right: Server selector pill + Header Right controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {streamUrls.length > 1 && (
                  <div style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setShowServerMenu((v) => !v);
                        setShowSettingsMenu(false);
                        setShowSubtitlesMenu(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        background: 'rgba(255,255,255,0.12)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        padding: '8px 16px',
                        borderRadius: 20,
                        color: '#fff',
                        fontSize: 14,
                        fontWeight: 500,
                        cursor: 'pointer',
                        backdropFilter: 'blur(8px)',
                      }}
                    >
                      <Layers size={14} /> Mirror {currentStreamIndex + 1}
                    </button>

                    <AnimatePresence>
                      {showServerMenu && (
                        <motion.div
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          style={{
                            position: 'absolute',
                            top: 44,
                            right: 0,
                            background: 'rgba(18,18,24,0.98)',
                            border: '1px solid rgba(255,255,255,0.15)',
                            borderRadius: 12,
                            padding: 6,
                            minWidth: 140,
                            zIndex: 50,
                            boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
                          }}
                        >
                          {streamUrls.map((_, idx) => (
                            <button
                              key={idx}
                              onClick={() => {
                                setCurrentStreamIndex(idx);
                                setShowServerMenu(false);
                                onMirrorChange?.(idx);
                              }}
                              style={{
                                display: 'block',
                                width: '100%',
                                padding: '8px 12px',
                                textAlign: 'left',
                                background: currentStreamIndex === idx ? 'rgba(139,92,246,0.2)' : 'transparent',
                                color: currentStreamIndex === idx ? 'var(--accent, #8b5cf6)' : '#fff',
                                border: 'none',
                                borderRadius: 6,
                                fontSize: 13,
                                fontWeight: currentStreamIndex === idx ? 600 : 400,
                                cursor: 'pointer',
                              }}
                            >
                              Mirror {idx + 1} {currentStreamIndex === idx ? '✓' : ''}
                            </button>
                          ))}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}

                {headerRight}
              </div>
            </div>

            {/* Bottom Bar: Timeline + Controls */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Timeline Scrubber */}
              <div
                ref={progressHoverRef}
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
              </div>

              {/* Control Buttons Row */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                {/* Left controls: Play, Skip, Volume, Time */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <button
                    onClick={togglePlay}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    {isPlaying ? <Pause size={24} /> : <Play size={24} />}
                  </button>

                  <button
                    onClick={() => seek(-10)}
                    title="Rewind 10s (J)"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'rgba(255,255,255,0.85)',
                      cursor: 'pointer',
                    }}
                  >
                    <RotateCcw size={20} />
                  </button>

                  <button
                    onClick={() => seek(10)}
                    title="Forward 10s (L)"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'rgba(255,255,255,0.85)',
                      cursor: 'pointer',
                    }}
                  >
                    <RotateCw size={20} />
                  </button>

                  {/* Volume group */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      onClick={toggleMute}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'rgba(255,255,255,0.85)',
                        cursor: 'pointer',
                      }}
                    >
                      {isMuted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
                    </button>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.02"
                      value={isMuted ? 0 : volume}
                      onChange={(e) => changeVolume(parseFloat(e.target.value))}
                      style={{
                        width: 70,
                        cursor: 'pointer',
                        accentColor: 'var(--accent, #8b5cf6)',
                      }}
                    />
                  </div>

                  {/* Time display */}
                  <div style={{ color: '#fff', fontSize: 13, fontWeight: 500 }}>
                    <span>{formatTime(currentTime)}</span>
                    <span style={{ margin: '0 4px', opacity: 0.5 }}>/</span>
                    <span style={{ opacity: 0.8 }}>{formatTime(duration)}</span>
                  </div>
                </div>

                {/* Right controls: Next Episode, Quality/Speed settings, Fullscreen */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  {hasNextEpisode && onNextEpisode && (
                    <button
                      onClick={onNextEpisode}
                      style={{
                        background: 'rgba(255,255,255,0.12)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        borderRadius: 16,
                        padding: '6px 14px',
                        color: '#fff',
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      Next Ep ➔
                    </button>
                  )}

                  {/* Subtitles (CC) Button & Menu */}
                  {subtitles && subtitles.length > 0 && (
                    <div style={{ position: 'relative' }}>
                      <button
                        onClick={() => {
                          setShowSubtitlesMenu((v) => !v);
                          setShowSettingsMenu(false);
                          setShowServerMenu(false);
                        }}
                        title="Subtitles / Closed Captions"
                        style={{
                          background: selectedSubtitle >= 0 ? 'rgba(139,92,246,0.3)' : 'none',
                          border: selectedSubtitle >= 0 ? '1px solid var(--accent, #8b5cf6)' : 'none',
                          borderRadius: 6,
                          padding: '3px 6px',
                          color: selectedSubtitle >= 0 ? 'var(--accent, #8b5cf6)' : 'rgba(255,255,255,0.85)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <Subtitles size={20} />
                      </button>

                      <AnimatePresence>
                        {showSubtitlesMenu && (
                          <motion.div
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 8 }}
                            style={{
                              position: 'absolute',
                              bottom: 40,
                              right: 0,
                              background: 'rgba(18,18,24,0.98)',
                              border: '1px solid rgba(255,255,255,0.15)',
                              borderRadius: 12,
                              padding: 12,
                              minWidth: 230,
                              zIndex: 50,
                              boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
                            }}
                          >
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: 'rgba(255,255,255,0.4)',
                                marginBottom: 8,
                                letterSpacing: '0.05em',
                              }}
                            >
                              SUBTITLES ({subtitles.length})
                            </div>

                            {/* Quick Search for 6+ languages */}
                            {subtitles.length > 6 && (
                              <input
                                type="text"
                                placeholder="Search language..."
                                value={subtitleSearch}
                                onChange={(e) => setSubtitleSearch(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  width: '100%',
                                  padding: '6px 10px',
                                  fontSize: 12,
                                  borderRadius: 6,
                                  border: '1px solid rgba(255,255,255,0.15)',
                                  background: 'rgba(255,255,255,0.06)',
                                  color: '#fff',
                                  marginBottom: 8,
                                  outline: 'none',
                                }}
                              />
                            )}

                            <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                              {/* Off option */}
                              <button
                                onClick={() => {
                                  setSelectedSubtitle(-1);
                                  setShowSubtitlesMenu(false);
                                }}
                                style={{
                                  padding: '7px 10px',
                                  fontSize: 12,
                                  textAlign: 'left',
                                  borderRadius: 6,
                                  border: 'none',
                                  background: selectedSubtitle === -1 ? 'rgba(139,92,246,0.2)' : 'transparent',
                                  color: selectedSubtitle === -1 ? 'var(--accent, #8b5cf6)' : '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                }}
                              >
                                <span>Off</span>
                                {selectedSubtitle === -1 && <Check size={14} />}
                              </button>

                              {/* Track options */}
                              {subtitles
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
                                      setSelectedSubtitle(idx);
                                      setShowSubtitlesMenu(false);
                                    }}
                                    style={{
                                      padding: '7px 10px',
                                      fontSize: 12,
                                      textAlign: 'left',
                                      borderRadius: 6,
                                      border: 'none',
                                      background: selectedSubtitle === idx ? 'rgba(139,92,246,0.2)' : 'transparent',
                                      color: selectedSubtitle === idx ? 'var(--accent, #8b5cf6)' : '#fff',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                    }}
                                  >
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>
                                      {sub.label || `Track ${idx + 1}`}
                                    </span>
                                    {selectedSubtitle === idx && <Check size={14} />}
                                  </button>
                                ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Settings dropdown (Speed & Quality) */}
                  <div style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setShowSettingsMenu((v) => !v);
                        setShowServerMenu(false);
                        setShowSubtitlesMenu(false);
                      }}
                      title="Settings"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'rgba(255,255,255,0.85)',
                        cursor: 'pointer',
                      }}
                    >
                      <Settings size={20} />
                    </button>

                    <AnimatePresence>
                      {showSettingsMenu && (
                        <motion.div
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 8 }}
                          style={{
                            position: 'absolute',
                            bottom: 40,
                            right: 0,
                            background: 'rgba(18,18,24,0.98)',
                            border: '1px solid rgba(255,255,255,0.15)',
                            borderRadius: 12,
                            padding: 12,
                            minWidth: 180,
                            zIndex: 50,
                            boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
                          }}
                        >
                          {/* Speed Header */}
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.4)', marginBottom: 6 }}>
                            SPEED
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 12 }}>
                            {SPEED_OPTIONS.map((spd) => (
                              <button
                                key={spd}
                                onClick={() => {
                                  if (videoRef.current) {
                                    videoRef.current.playbackRate = spd;
                                  }
                                  setPlaybackSpeed(spd);
                                }}
                                style={{
                                  padding: '4px 8px',
                                  fontSize: 12,
                                  borderRadius: 6,
                                  border: 'none',
                                  background: playbackSpeed === spd ? 'var(--accent, #8b5cf6)' : 'rgba(255,255,255,0.08)',
                                  color: '#fff',
                                  cursor: 'pointer',
                                }}
                              >
                                {spd}x
                              </button>
                            ))}
                          </div>

                          {/* Quality Header */}
                          {qualities.length > 0 && (
                            <>
                              <div style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.4)', marginBottom: 6 }}>
                                QUALITY
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                <button
                                  onClick={() => {
                                    if (hlsRef.current) hlsRef.current.currentLevel = -1;
                                    setPreferredQuality('auto');
                                    setShowSettingsMenu(false);
                                  }}
                                  style={{
                                    padding: '6px 8px',
                                    fontSize: 12,
                                    textAlign: 'left',
                                    borderRadius: 6,
                                    border: 'none',
                                    background: preferredQuality === 'auto' ? 'rgba(139,92,246,0.2)' : 'transparent',
                                    color: preferredQuality === 'auto' ? 'var(--accent, #8b5cf6)' : '#fff',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Auto {preferredQuality === 'auto' ? '✓' : ''}
                                </button>
                                {qualities.map((q) => {
                                  const isSelected =
                                    preferredQuality !== 'auto' &&
                                    (preferredQuality === q.height ||
                                      (hlsRef.current && hlsRef.current.currentLevel === q.level));
                                  return (
                                    <button
                                      key={`${q.height}-${q.level}`}
                                      onClick={() => {
                                        if (hlsRef.current) {
                                          hlsRef.current.currentLevel = q.level;
                                        } else if (streamUrls[q.level]) {
                                          if (videoRef.current) {
                                            initialTimeRef.current = videoRef.current.currentTime;
                                          }
                                          setCurrentStreamIndex(q.level);
                                        }
                                        setPreferredQuality(q.height);
                                        setShowSettingsMenu(false);
                                      }}
                                      style={{
                                        padding: '6px 8px',
                                        fontSize: 12,
                                        textAlign: 'left',
                                        borderRadius: 6,
                                        border: 'none',
                                        background: isSelected ? 'rgba(139,92,246,0.2)' : 'transparent',
                                        color: isSelected ? 'var(--accent, #8b5cf6)' : '#fff',
                                        cursor: 'pointer',
                                      }}
                                    >
                                      {q.height}p {isSelected ? '✓' : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Fullscreen Button */}
                  <button
                    onClick={toggleFullscreen}
                    title="Fullscreen (F)"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'rgba(255,255,255,0.85)',
                      cursor: 'pointer',
                    }}
                  >
                    {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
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
