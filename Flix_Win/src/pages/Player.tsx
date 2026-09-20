import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, MonitorSmartphone, Server, SkipForward, Tv2, Users, LogOut, Loader2, AlertTriangle, RefreshCw } from 'lucide-react';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { fetchMovieDetails } from '../api/tmdb';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from '../store/providerStore';
import { useContinuityStore } from '../store/continuityStore';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useHistoryStore } from '../store/historyStore';
import { fetchProviderStream } from '../api/streamApi';
import { CustomVideoPlayer } from '../components/player/CustomVideoPlayer';

const PILL: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8,
  background: 'rgba(255,255,255,0.1)',
  padding: '8px 16px', borderRadius: 20,
  border: '1px solid rgba(255,255,255,0.2)',
  color: 'white', cursor: 'pointer', fontSize: 14, fontWeight: 500,
  whiteSpace: 'nowrap',
};

const DROPDOWN: React.CSSProperties = {
  position: 'absolute', top: 50, right: 0,
  background: 'rgba(15,15,20,0.98)',
  borderRadius: 12, padding: 8,
  border: '1px solid rgba(255,255,255,0.12)',
  minWidth: 160, maxHeight: 300, overflowY: 'auto',
  zIndex: 100,
};

const ITEM = (active: boolean): React.CSSProperties => ({
  display: 'block', width: '100%', padding: '10px 14px',
  textAlign: 'left', borderRadius: 8, border: 'none', cursor: 'pointer',
  fontSize: 14, fontWeight: active ? 700 : 400,
  background: active ? 'rgba(139,92,246,0.25)' : 'transparent',
  color: active ? 'var(--accent)' : 'white',
});

export function Player() {
  const { id, type } = useParams<{ id: string; type?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as { title?: string; poster?: string } | undefined;
  const { providers, selectedProviderId, selectProvider, init } = useProviderStore();
  const provider = providers.find(p => p.id === selectedProviderId) || providers[0];

  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const season = parseInt(searchParams.get('season') || '1', 10);
  const episode = parseInt(searchParams.get('episode') || '1', 10);
  // Progress (seconds) handed over from another device via continuity transfer
  const resumeProgress = parseInt(searchParams.get('progress') || '0', 10);
  // Provider (server) handed over from another device — resume on the SAME
  // server the primary was using (Bug B). Name is the stable cross-device key.
  const resumeProvider = searchParams.get('provider');
  const resumeProviderIndex = searchParams.get('providerIndex');

  const [showProviders, setShowProviders] = useState(false);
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

  // ─── Resume on the primary device's server (Bug B) ─────────────────────
  // Arriving via a continuity takeover: preselect the provider the other
  // device was using — match by name (stable across devices), fall back to
  // the provider index. Runs once, after providers have loaded.
  const hasRestoredProvider = useRef(false);
  useEffect(() => {
    if (hasRestoredProvider.current || providers.length === 0) return;
    if (resumeProvider) {
      const match = providers.find(p => p.name === resumeProvider);
      if (match) { selectProvider(match.id); hasRestoredProvider.current = true; return; }
    }
    if (resumeProviderIndex !== null) {
      const idx = parseInt(resumeProviderIndex, 10);
      if (!Number.isNaN(idx) && providers[idx]) { selectProvider(providers[idx].id); hasRestoredProvider.current = true; return; }
    }
    if (resumeProvider || resumeProviderIndex !== null) hasRestoredProvider.current = true;
  }, [providers, resumeProvider, resumeProviderIndex, selectProvider]);

  const [movieTitle, setMovieTitle] = useState(locationState?.title || searchParams.get('title') || '');
  const [posterPath, setPosterPath] = useState(locationState?.poster || searchParams.get('poster') || '');

  useEffect(() => {
    if (locationState?.title && !movieTitle) setMovieTitle(locationState.title);
    if (locationState?.poster && !posterPath) setPosterPath(locationState.poster);
  }, [locationState]);

  // ─── Universal Stream Extraction & Auto-Failover State ───
  const [streamUrls, setStreamUrls] = useState<string[]>([]);
  const [subtitles, setSubtitles] = useState<Array<{ label?: string; lang?: string; file?: string; url?: string }>>([]);
  const [isExtracting, setIsExtracting] = useState(true);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [fallbackToIframe, setFallbackToIframe] = useState(false);

  // Auto-failover across servers and mirrors
  const triedProvidersRef = useRef<Set<string>>(new Set());
  const isAutoFailoverRef = useRef<boolean>(true);
  const [allServersFailed, setAllServersFailed] = useState(false);

  // Reset iframe fallback on title, episode, or provider changes
  useEffect(() => {
    setFallbackToIframe(false);
  }, [id, mediaType, season, episode, selectedProviderId]);

  // Reset auto-failover tracking when media changes
  useEffect(() => {
    triedProvidersRef.current.clear();
    setAllServersFailed(false);
    isAutoFailoverRef.current = true;
    if (providers.length > 0 && providers[0].id !== selectedProviderId) {
      selectProvider(providers[0].id);
    }
  }, [id, mediaType, season, episode]);

  const tryNextProvider = useCallback(() => {
    if (!provider) return;
    triedProvidersRef.current.add(provider.id);

    // Look for next enabled provider that hasn't been tried yet
    const next = providers.find(
      p => p.enabled && !triedProvidersRef.current.has(p.id) && p.id !== 'vidking' && p.id !== 'videasy'
    );

    if (next) {
      console.info(`[AutoFailover] Auto-switching from ${provider.name} to ${next.name}`);
      selectProvider(next.id);
    } else {
      console.warn('[AutoFailover] All servers and mirrors exhausted');
      setAllServersFailed(true);
      setIsExtracting(false);
      setExtractError(null);
    }
  }, [provider, providers, selectProvider]);

  const handleRetryAllServers = useCallback(() => {
    triedProvidersRef.current.clear();
    setAllServersFailed(false);
    isAutoFailoverRef.current = true;
    if (providers.length > 0) {
      selectProvider(providers[0].id);
    }
  }, [providers, selectProvider]);

  const loadStream = useCallback(async () => {
    if (!id || !provider) return;
    setStreamUrls([]);
    setSubtitles([]);
    setIsExtracting(true);
    setExtractError(null);

    if (provider.id === 'vidking' || provider.id === 'videasy') {
      if (isAutoFailoverRef.current) {
        tryNextProvider();
      } else {
        setIsExtracting(false);
        setExtractError(`Server ${provider.name} is currently unavailable.`);
      }
      return;
    }

    const template = mediaType === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
    const embedUrl = buildEmbedUrl(template, { tmdbId: Number(id), season, episode });

    try {
      const res = await fetchProviderStream({
        providerId: provider.id,
        tmdbId: Number(id),
        type: mediaType,
        season,
        episode,
        embedUrl,
      });

      if (res.success && res.streamUrls && res.streamUrls.length > 0) {
        setStreamUrls(res.streamUrls);
        setSubtitles(res.subtitles || []);
        setIsExtracting(false);
      } else {
        console.warn(`[Player] Extraction failed for ${provider.name}:`, res.error);
        if (isAutoFailoverRef.current) {
          tryNextProvider();
        } else {
          setExtractError(res.error || `Failed to extract stream from ${provider.name}.`);
          setIsExtracting(false);
        }
      }
    } catch (e: any) {
      console.warn(`[Player] Extraction error for ${provider.name}:`, e);
      if (isAutoFailoverRef.current) {
        tryNextProvider();
      } else {
        setExtractError(e.message || 'Stream extraction error');
        setIsExtracting(false);
      }
    }
  }, [id, mediaType, season, episode, provider, tryNextProvider]);

  useEffect(() => {
    if (!fallbackToIframe && !allServersFailed) {
      loadStream();
    }
  }, [loadStream, fallbackToIframe, allServersFailed]);

  // Live playback position captured from the embedded player's postMessage
  // events. Seeded with the transferred progress so a takeover chain
  // (phone → laptop → phone) never loses the position.
  const progressRef = useRef(resumeProgress);
  const durationRef = useRef(0);
  const lastBroadcastTimeRef = useRef(0);
  const lastBroadcastProgressRef = useRef(0);

  // Reset captured position when the media / episode changes
  useEffect(() => {
    progressRef.current = resumeProgress;
    durationRef.current = 0;
    lastBroadcastTimeRef.current = 0;
    lastBroadcastProgressRef.current = resumeProgress;
  }, [id, mediaType, season, episode]);

  // ─── Watch Party sync ──────────────────────────────────────────────────
  const wpStore = useWatchPartyStore();
  const isWPActive = wpStore.roomId !== null && wpStore.tmdbId === Number(id);
  // Refs so intervals/handlers read fresh values without re-subscribing
  const wpActiveRef = useRef(isWPActive);
  const wpStoreRef = useRef(wpStore);
  wpActiveRef.current = isWPActive;
  wpStoreRef.current = wpStore;
  // Guest seek-detection state (mirrors mobile VideoPlayer logic)
  const prevRemoteTimestampRef = useRef(0);
  const prevRemoteUpdatedAtRef = useRef(0);
  const lastBumpRef = useRef(0);

  // Guest: seed sync state on mount so the first poll isn't mistaken for a
  // host seek (prev refs start at 0 → any timestamp looks like a huge jump)
  useEffect(() => {
    if (isWPActive && !wpStoreRef.current.isHost) {
      prevRemoteTimestampRef.current = wpStoreRef.current.timestamp;
      prevRemoteUpdatedAtRef.current = wpStoreRef.current.lastUpdatedAt;
      lastBumpRef.current = Date.now();
    }
  }, [id, season, episode, isWPActive]);

  // Host: push playback state to the room every 5s
  useEffect(() => {
    if (!isWPActive || !wpStore.isHost) return;

    // Announce current media immediately (guests navigate off this)
    wpStore.updateRoomState({
      tmdbId: Number(id),
      mediaType,
      season,
      episode,
      timestamp: progressRef.current,
      isPlaying: true,
    });

    const interval = setInterval(() => {
      wpStoreRef.current.updateRoomState({
        timestamp: progressRef.current,
        isPlaying: true,
      });
    }, 5_000);

    return () => clearInterval(interval);
  }, [isWPActive, wpStore.isHost, id, mediaType, season, episode]);

  // Guest: follow host's season/episode changes and seeks
  useEffect(() => {
    if (!isWPActive || wpStore.isHost) return;

    // Season/episode change → navigate (remounts iframe at host position)
    if (mediaType === 'tv' && (wpStore.season !== season || wpStore.episode !== episode)) {
      const t = Math.floor(wpStore.timestamp);
      lastBumpRef.current = Date.now();
      navigate(`/play/tv/${id}?season=${wpStore.season}&episode=${wpStore.episode}${t > 0 ? `&progress=${t}` : ''}`, { replace: true });
      return;
    }

    if (wpStore.server && wpStore.server !== selectedProviderId) {
      selectProvider(wpStore.server);
    }

    // Seek detection: remote timestamp jumped much more than wall-clock elapsed
    const prevTs = prevRemoteTimestampRef.current;
    const prevAt = prevRemoteUpdatedAtRef.current;
    const remoteJump = Math.abs(wpStore.timestamp - prevTs);
    const wallClockElapsed = prevAt > 0 ? (wpStore.lastUpdatedAt - prevAt) / 1000 : 999;
    prevRemoteTimestampRef.current = wpStore.timestamp;
    prevRemoteUpdatedAtRef.current = wpStore.lastUpdatedAt;

    const isHostSeek = remoteJump > 8 && remoteJump > wallClockElapsed * 2;

    // 15s cooldown after each reload so the player has time to load
    if (lastBumpRef.current > 0 && Date.now() - lastBumpRef.current < 15_000) {
      progressRef.current = wpStore.timestamp;
      return;
    }

    if (isHostSeek && wpStore.timestamp > 0) {
      const t = Math.floor(wpStore.timestamp);
      lastBumpRef.current = Date.now();
      const params = new URLSearchParams();
      if (mediaType === 'tv') { params.set('season', String(season)); params.set('episode', String(episode)); }
      params.set('progress', String(t));
      navigate(`/play/${mediaType}/${id}?${params.toString()}`, { replace: true });
    } else {
      progressRef.current = wpStore.timestamp;
    }
  }, [wpStore.season, wpStore.episode, wpStore.timestamp, wpStore.lastUpdatedAt, isWPActive, wpStore.isHost]);

  // ─── Capture progress events from the embedded player iframe ──────────
  // Providers postMessage progress updates to the top window (same events
  // the mobile app relays through its WebView bridge).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;

        // vaplayer.ru → PLAYER_EVENT { player_status, player_progress }
        // vidnest.fun → PLAYER_EVENT { event: 'timeupdate', currentTime, duration }
        if (data?.type === 'PLAYER_EVENT') {
          const { player_status, player_progress, event: ev, currentTime, duration } = data.data ?? {};
          if (duration) durationRef.current = duration;
          
          if (player_status === 'playing') {
            if (player_progress !== undefined) progressRef.current = player_progress;
            const wp = wpStoreRef.current;
            if (wpActiveRef.current && wp.isHost) {
              if (!wp.isPlaying || Math.abs(wp.timestamp - (player_progress ?? 0)) > 5) {
                wp.updateRoomState({ timestamp: player_progress ?? progressRef.current, isPlaying: true });
              }
            }
          } else if (player_status === 'paused' || player_status === 'idle') {
            const wp = wpStoreRef.current;
            if (wpActiveRef.current && wp.isHost && wp.isPlaying) {
              wp.updateRoomState({ timestamp: player_progress || progressRef.current, isPlaying: false });
            }
          }

          if (ev === 'timeupdate') {
            if (currentTime !== undefined) progressRef.current = currentTime;
            const wp = wpStoreRef.current;
            if (wpActiveRef.current && wp.isHost) {
              if (!wp.isPlaying || Math.abs(wp.timestamp - (currentTime ?? 0)) > 5) {
                wp.updateRoomState({ timestamp: currentTime ?? progressRef.current, isPlaying: true });
              }
            }
          } else if (ev === 'pause') {
            const wp = wpStoreRef.current;
            if (wpActiveRef.current && wp.isHost && wp.isPlaying) {
              wp.updateRoomState({ timestamp: currentTime || progressRef.current, isPlaying: false });
            }
          }
        }

        // vidnest.fun → MEDIA_DATA (watched seconds fallback)
        if (data?.type === 'MEDIA_DATA' && id) {
          const entry = data.data?.[String(id)];
          if (entry) {
            const watched =
              entry.progress?.watched ??
              entry.show_progress?.[`s${season}e${episode}`]?.progress?.watched;
            if (watched) progressRef.current = watched;
          }
        }
      } catch {
        // Non-JSON or unrelated message — ignore
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id, season, episode]);

  // Fetch show metadata to know how many seasons/episodes exist
  useEffect(() => {
    if (mediaType !== 'tv' || !id) return;
    fetchMovieDetails(Number(id), 'tv').then(data => {
      if (!data) return;
      setTotalSeasons(data.number_of_seasons ?? 1);
      const seasonData = data.seasons?.find((s: any) => s.season_number === season);
      setEpisodeCount(seasonData?.episode_count ?? 20);
    });
  }, [id, mediaType, season]);

  // ─── Continuity heartbeat ──────────────────────────────────────────────
  // Fetch metadata and broadcast playback state to linked devices.
  useEffect(() => {
    if (!id) return;
    fetchMovieDetails(Number(id), mediaType).then(data => {
      if (!data) return;
      setMovieTitle(data.title || data.name || '');
      setPosterPath(data.poster_path || data.backdrop_path || '');
    });
  }, [id, mediaType]);


  // ─── Watch history (localStorage only) ─────────────────────────────────
  // Save progress + selected server every 5s and on unmount so the History
  // tab can resume exactly where playback stopped.
  const addToHistory = useHistoryStore(s => s.addToHistory);
  useEffect(() => {
    if (!id || !movieTitle) return;

    const save = () => {
      addToHistory({
        id: String(id),
        type: mediaType,
        title: movieTitle,
        thumbnail: posterPath,
        progress: Math.floor(progressRef.current),
        duration: Math.floor(durationRef.current),
        seasonNumber: mediaType === 'tv' ? season : undefined,
        episodeNumber: mediaType === 'tv' ? episode : undefined,
        selectedProvider: provider?.name,
        selectedProviderIndex: providers.findIndex(p => p.id === selectedProviderId),
      });
    };

    save(); // record immediately (so even instant exits appear in history)
    const interval = setInterval(save, 5_000);
    return () => {
      clearInterval(interval);
      save(); // final position on unmount / episode change
    };
  }, [id, mediaType, season, episode, movieTitle, posterPath, selectedProviderId]);

  // ─── "Next Episode" overlay (TV only) ──────────────────────────────────
  // Appears during the last minute of an episode. Provider-agnostic: driven
  // by the captured progress/duration postMessage events, not any specific
  // player API. Hidden if the provider never reports a duration.
  const [showNextEp, setShowNextEp] = useState(false);
  const hasNextEpisode = mediaType === 'tv' && (episode < episodeCount || season < totalSeasons);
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

  const gotoNextEpisode = () => {
    const navState = { title: movieTitle, poster: posterPath };
    if (episode < episodeCount) {
      navigate(`/play/tv/${id}?season=${season}&episode=${episode + 1}`, { replace: true, state: navState });
    } else if (season < totalSeasons) {
      navigate(`/play/tv/${id}?season=${season + 1}&episode=1`, { replace: true, state: navState });
    }
  };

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
    });

    // Fallback broadcast interval (every 3s)
    const continuityInterval = setInterval(() => {
      updateBroadcast({
        progress: progressRef.current,
        duration: durationRef.current,
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
        isPlaying: true,
      });
    }, 3_000);

    return () => {
      clearInterval(continuityInterval);
      // Flush final progress immediately before stopping broadcast
      updateBroadcast({
        progress: progressRef.current,
        duration: durationRef.current,
        isPlaying: false,
      }, true);
      stopBroadcasting();
    };
  }, [continuityLinked, movieTitle, id, mediaType, season, episode, selectedProviderId]);

  if (!provider) return <div className="page-content">No provider available</div>;

  const template = mediaType === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
  let url = buildEmbedUrl(template, { tmdbId: Number(id), season, episode });
  // Resume from a continuity transfer — append all common resume aliases
  if (resumeProgress > 5) {
    const sep = url.includes('?') ? '&' : '?';
    url += `${sep}startAt=${resumeProgress}&resumeAt=${resumeProgress}&progress=${resumeProgress}&t=${resumeProgress}&time=${resumeProgress}`;
  }

  // Navigate to the same route with updated season/episode params — remounts iframe
  const gotoEpisode = (s: number, ep: number) => {
    const navState = { title: movieTitle, poster: posterPath };
    navigate(`/play/tv/${id}?season=${s}&episode=${ep}`, { replace: true, state: navState });
    setShowSeasons(false);
    setShowEpisodes(false);
  };

  const isCustomPlayerActive =
    !fallbackToIframe &&
    streamUrls.length > 0 &&
    !isExtracting;

  const headerRightContent = (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 10, WebkitAppRegion: 'no-drag' } as any}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Season picker (TV only) */}
      {mediaType === 'tv' && (
        <div style={{ position: 'relative' }}>
          <button style={PILL} onClick={() => { setShowSeasons(v => !v); setShowEpisodes(false); setShowProviders(false); }}>
            <Tv2 size={16} /> Season {season} <ChevronDown size={14} />
          </button>
          <AnimatePresence>
            {showSeasons && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                style={DROPDOWN}
              >
                {Array.from({ length: totalSeasons }, (_, i) => i + 1).map(s => (
                  <button
                    key={s}
                    style={ITEM(s === season)}
                    onClick={() => gotoEpisode(s, 1)}
                  >
                    Season {s}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Episode picker (TV only) */}
      {mediaType === 'tv' && (
        <div style={{ position: 'relative' }}>
          <button style={PILL} onClick={() => { setShowEpisodes(v => !v); setShowSeasons(false); setShowProviders(false); }}>
            Episode {episode} <ChevronDown size={14} />
          </button>
          <AnimatePresence>
            {showEpisodes && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                style={DROPDOWN}
              >
                {Array.from({ length: episodeCount }, (_, i) => i + 1).map(ep => (
                  <button
                    key={ep}
                    style={ITEM(ep === episode)}
                    onClick={() => gotoEpisode(season, ep)}
                  >
                    Episode {ep}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Watch Party Button */}
      <div style={{ position: 'relative' }}>
        {isWPActive ? (
          <button 
            style={{ ...PILL, backgroundColor: 'rgba(255,59,48,0.15)', color: '#FF3B30', borderColor: 'transparent' }} 
            onClick={() => wpStore.leaveRoom()}
          >
            <LogOut size={16} /> Leave {wpStore.roomId}
          </button>
        ) : (
          <button 
            style={{ ...PILL, backgroundColor: 'var(--accent)', color: 'white', borderColor: 'transparent' }}
            onClick={async () => {
              await wpStore.createRoom({
                tmdbId: Number(id), mediaType, season, episode, server: selectedProviderId, timestamp: progressRef.current
              });
            }}
          >
            <Users size={16} /> Create Room
          </button>
        )}
      </div>

      {/* Server switcher */}
      <div style={{ position: 'relative' }}>
        <button style={PILL} onClick={() => { setShowProviders(v => !v); setShowSeasons(false); setShowEpisodes(false); }}>
          <Server size={16} /> Server: {provider.name}
        </button>
        <AnimatePresence>
          {showProviders && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              style={DROPDOWN}
            >
              {providers.map(p => (
                <button
                  key={p.id}
                  style={ITEM(p.id === selectedProviderId)}
                  onClick={() => {
                    isAutoFailoverRef.current = false;
                    setAllServersFailed(false);
                    selectProvider(p.id);
                    setShowProviders(false);
                    if (isWPActive && wpStore.isHost) {
                      wpStore.updateRoomState({ server: p.id });
                    }
                  }}
                >
                  {p.icon ? `${p.icon} ` : ''}{p.name}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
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

      {/* ── Top bar (rendered for iFrames or during extraction) ── */}
      {!isCustomPlayerActive && (
        <div
          style={{
            position: 'absolute', top: 40, left: 0, right: 0,
            padding: '16px 24px', zIndex: 20,
            background: 'linear-gradient(to bottom, rgba(0,0,0,0.85), transparent)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* Left: back + current info */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <button
              onClick={handleBack}
              style={{ background: 'transparent', border: 'none', color: 'white', cursor: 'pointer', WebkitAppRegion: 'no-drag' } as any}
            >
              <ArrowLeft size={32} />
            </button>
            <span style={{ fontSize: 17, fontWeight: 500 }}>
              {mediaType === 'tv' ? `S${season}:E${episode}` : ''} — {provider.name}
            </span>
          </div>

          {headerRightContent}
        </div>
      )}

      {/* In-app Player for all providers vs. iFrame fallback */}
      {!playbackTakenOver && (
        !fallbackToIframe ? (
          allServersFailed ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 16,
                backgroundColor: '#000',
                padding: 24,
                textAlign: 'center',
              }}
            >
              <AlertTriangle size={48} color="#ef4444" />
              <div style={{ fontSize: 18, color: '#fff', fontWeight: 600, maxWidth: 520 }}>
                {`Sorry, this ${mediaType === 'tv' ? 'series / episode' : 'movie'} is not available on any servers.`}
              </div>
              <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.6)', maxWidth: 460 }}>
                All available servers and mirrors were automatically tested.
              </div>
              <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
                <button
                  onClick={handleRetryAllServers}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'var(--accent, #8b5cf6)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 20,
                    padding: '10px 22px',
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={15} /> Retry All Servers
                </button>
                <button
                  onClick={handleBack}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'rgba(255,255,255,0.12)',
                    color: '#fff',
                    border: '1px solid rgba(255,255,255,0.2)',
                    borderRadius: 20,
                    padding: '10px 20px',
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={15} /> Back
                </button>
              </div>

              {/* Quick switch to a specific provider manually if desired */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', maxWidth: 480, marginTop: 14 }}>
                {providers
                  .filter((p) => p.enabled && p.id !== 'vidking' && p.id !== 'videasy')
                  .map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        isAutoFailoverRef.current = false;
                        setAllServersFailed(false);
                        selectProvider(p.id);
                      }}
                      style={{
                        padding: '7px 16px',
                        borderRadius: 16,
                        border: '1px solid rgba(255,255,255,0.2)',
                        background: 'rgba(255,255,255,0.08)',
                        color: '#fff',
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{p.icon || '🎬'}</span> Try {p.name} manually
                    </button>
                  ))}
              </div>
            </div>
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
              <Loader2 className="animate-spin" size={44} color="var(--accent, #8b5cf6)" />
              <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14, fontWeight: 500 }}>
                {isAutoFailoverRef.current && triedProvidersRef.current.size > 0
                  ? `Checking server ${triedProvidersRef.current.size + 1} (${provider.name})…`
                  : `Extracting stream from ${provider.name}…`}
              </span>
            </div>
          ) : streamUrls.length > 0 ? (
            <CustomVideoPlayer
              key={`player-${provider.id}-${id}-${mediaType}-${season}-${episode}`}
              streamUrls={streamUrls}
              title={`${movieTitle}${mediaType === 'tv' ? ` — S${season}:E${episode}` : ''}`}
              cleanTitle={movieTitle}
              mediaType={mediaType}
              season={season}
              episode={episode}
              posterUrl={posterPath ? (posterPath.startsWith('http') ? posterPath : `https://image.tmdb.org/t/p/w500${posterPath}`) : undefined}
              subtitles={subtitles}
              onBack={handleBack}
              headerRight={headerRightContent}
              initialTime={resumeProgress > 5 ? resumeProgress : progressRef.current}
              hasNextEpisode={hasNextEpisode}
              onNextEpisode={gotoNextEpisode}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              onAllMirrorsFailed={() => {
                if (isAutoFailoverRef.current) {
                  tryNextProvider();
                }
              }}
              onTimeUpdate={(cur, dur) => {
                if (cur > 0) {
                  isAutoFailoverRef.current = false;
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

                if (isWPActive && wpStore.isHost) {
                  if (!wpStore.isPlaying || Math.abs(wpStore.timestamp - cur) > 5) {
                    wpStore.updateRoomState({ timestamp: cur, isPlaying: true });
                  }
                }
              }}
              onPlay={() => {
                isAutoFailoverRef.current = false;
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
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 16,
                backgroundColor: '#000',
                padding: 24,
                textAlign: 'center',
              }}
            >
              <AlertTriangle size={48} color="#ef4444" />
              <div style={{ fontSize: 16, color: '#fff', fontWeight: 600 }}>
                {extractError || `Could not load stream from ${provider.name}`}
              </div>
              {provider.id !== 'vidking' && (
                <div style={{ display: 'flex', gap: 12 }}>
                  <button
                    onClick={() => loadStream()}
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
                    <RefreshCw size={15} /> Retry Extraction
                  </button>
                  <button
                    onClick={() => {
                      setFallbackToIframe(true);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'rgba(255,255,255,0.12)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.2)',
                      borderRadius: 20,
                      padding: '10px 20px',
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Use Webview / iFrame
                  </button>
                </div>
              )}

              {/* Quick switch to another working provider */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', maxWidth: 460, marginTop: 8 }}>
                {providers
                  .filter((p) => p.enabled && p.id !== provider.id && p.id !== 'vidking')
                  .map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        isAutoFailoverRef.current = false;
                        setAllServersFailed(false);
                        selectProvider(p.id);
                      }}
                      style={{
                        padding: '7px 16px',
                        borderRadius: 16,
                        border: '1px solid rgba(255,255,255,0.2)',
                        background: 'rgba(255,255,255,0.08)',
                        color: '#fff',
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{p.icon || '🎬'}</span> Switch to {p.name}
                    </button>
                  ))}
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
