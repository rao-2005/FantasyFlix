import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useTheme } from '../hooks/useTheme';
import { useProviderStore, saveProgress, loadProgress } from '../stores/providerStore';
import { useHistoryStore } from '../stores/historyStore';
import { fetchSeasonDetails, getImageUrl, fetchMalId, fetchAnilistId } from '../api/tmdb';
import { buildEmbedUrl } from '../constants/providers';
import { BottomSheet } from './BottomSheet';
import { AlertTriangle, RotateCw, ChevronDown, Check } from 'lucide-react';
import Hls from 'hls.js';
import { extractStream } from '../utils/extractors';
export function VideoPlayer({
  tmdbId, imdbId, mediaType, isAnime, seasons, title, posterPath,
  initialSeason, initialEpisode, accentColor,
}) {
  const providers = useProviderStore(s => s.providers);
  const selectedId = useProviderStore(s => s.selectedProviderId);
  const selectProvider = useProviderStore(s => s.selectProvider);
  const initProviders = useProviderStore(s => s.init);
  const addToHistory = useHistoryStore(s => s.addToHistory);
  const getHistoryItem = useHistoryStore(s => s.getHistoryItem);
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  const [season, setSeason] = useState(initialSeason || 1);
  const [episode, setEpisode] = useState(initialEpisode || 1);
  const [seasonData, setSeasonData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [playerKey, setPlayerKey] = useState(0);
  const [resumeAt, setResumeAt] = useState(0);
  const [malId, setMalId] = useState(null);
  const [anilistId, setAnilistId] = useState(null);
  const [streamUrl, setStreamUrl] = useState(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  // Bottom sheet states
  const [showSeasonSheet, setShowSeasonSheet] = useState(false);
  const [showEpisodeSheet, setShowEpisodeSheet] = useState(false);

  const localProgressRef = useRef(0);
  const durationRef = useRef(0);
  const saveIntervalRef = useRef(null);
  // Track current season/episode inside refs so the save callback always has fresh values
  const seasonRef = useRef(season);
  const episodeRef = useRef(episode);
  useEffect(() => { seasonRef.current = season; }, [season]);
  useEffect(() => { episodeRef.current = episode; }, [episode]);

  const bump = useCallback(() => {
    setIsLoading(true);
    setHasError(false);
    setPlayerKey(k => k + 1);
  }, []);

  // Init providers
  useEffect(() => {
    initProviders();
    const interval = setInterval(initProviders, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [initProviders]);

  // Fallback loading timeout
  useEffect(() => {
    if (isLoading) {
      const timer = setTimeout(() => setIsLoading(false), 10000);
      return () => clearTimeout(timer);
    }
  }, [isLoading, playerKey]);

  // Stream Extraction
  useEffect(() => {
    let active = true;
    const fetchStream = async () => {
      if (!selectedId) return;
      
      // Only extract for providers we know
      if (selectedId === 'vidlink' || selectedId === 'primesrc') {
        setIsLoading(true);
        setHasError(false);
        setStreamUrl(null);
        
        try {
          const url = await extractStream(selectedId, tmdbId, season, episode, mediaType === 'tv');
          if (!active) return;
          
          if (url) {
            setStreamUrl(url);
          } else {
            // Failed to extract stream natively, fallback to iframe
            setStreamUrl(null);
          }
        } catch (err) {
          if (!active) return;
          setStreamUrl(null); // Fallback instead of error
        } finally {
          if (active) setIsLoading(false);
        }
      } else {
        // Fallback to iframe for unknown providers
        setStreamUrl(null);
      }
    };
    
    fetchStream();
    return () => { active = false; };
  }, [selectedId, tmdbId, season, episode, mediaType, playerKey]);

  // Attach HLS.js to Native Video
  useEffect(() => {
    if (streamUrl && videoRef.current) {
      const video = videoRef.current;
      
      if (Hls.isSupported()) {
        if (hlsRef.current) hlsRef.current.destroy();
        
        const hls = new Hls({ maxBufferLength: 60 });
        hlsRef.current = hls;
        
        hls.loadSource(streamUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (resumeAt > 0 && video.currentTime === 0) video.currentTime = resumeAt;
          video.play().catch(e => console.log('Autoplay prevented:', e));
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari native HLS
        video.src = streamUrl;
        video.addEventListener('loadedmetadata', () => {
          if (resumeAt > 0 && video.currentTime === 0) video.currentTime = resumeAt;
          video.play().catch(e => console.log('Autoplay prevented:', e));
        }, { once: true });
      }
    }
    
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [streamUrl, resumeAt]);

  // Restore progress
  useEffect(() => {
    const progress = loadProgress(tmdbId, season, episode);
    setResumeAt(progress);
    localProgressRef.current = progress;
  }, [tmdbId, season, episode]);

  // Pre-select provider from history
  useEffect(() => {
    if (providers.length > 0) {
      const item = getHistoryItem(tmdbId);
      if (item?.selectedProvider) {
        const match = providers.find(p => p.name === item.selectedProvider);
        if (match) selectProvider(match.id);
      }
    }
  }, [providers, tmdbId]);

  // Fetch season data for TV
  useEffect(() => {
    if (mediaType === 'tv') {
      fetchSeasonDetails(tmdbId, season).then(data => {
        if (data) setSeasonData(data);
      });
    }
  }, [mediaType, tmdbId, season]);

  // Anime ID lookups
  useEffect(() => {
    if (!isAnime || !title) return;
    const needsMal = providers.some(p => p.animeUrl && (p.animeIdType === 'mal' || !p.animeIdType));
    const needsAnilist = providers.some(p => p.animeUrl && p.animeIdType === 'anilist');
    if (needsMal) fetchMalId(title).then(id => { if (id) setMalId(id); });
    if (needsAnilist) fetchAnilistId(title).then(id => { if (id) setAnilistId(id); });
  }, [isAnime, title, providers]);

  // Save progress periodically — uses refs so it always has the latest season/episode
  const saveCurrentProgress = useCallback(() => {
    const prog = localProgressRef.current;
    const curSeason = seasonRef.current;
    const curEpisode = episodeRef.current;
    if (prog >= 1) {
      saveProgress(tmdbId, curSeason, curEpisode, prog);
      const provIndex = providers.findIndex(p => p.id === selectedId);
      const provName = providers[provIndex]?.name;
      addToHistory({
        id: String(tmdbId), type: mediaType, title,
        thumbnail: posterPath,
        progress: prog,
        duration: durationRef.current || 0,
        seasonNumber: curSeason,
        episodeNumber: curEpisode,
        selectedProvider: provName,
        selectedProviderIndex: provIndex !== -1 ? provIndex : undefined,
      });
    }
  }, [tmdbId, mediaType, title, posterPath, selectedId, providers]);

  useEffect(() => {
    saveIntervalRef.current = setInterval(saveCurrentProgress, 5000);
    return () => {
      clearInterval(saveIntervalRef.current);
      saveCurrentProgress();
    };
  }, [saveCurrentProgress]);

  // Also save when user backgrounds the app or closes the tab
  useEffect(() => {
    const onHide = () => saveCurrentProgress();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
    };
  }, [saveCurrentProgress]);

  // Listen for postMessage progress events from embedded iframe players
  useEffect(() => {
    const handleMessage = (event) => {
      try {
        const raw = event.data;
        if (!raw) return;
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        setIsLoading(false);

        // Standard PLAYER_EVENT envelope used by vidsrc-style embeds
        if (data?.type === 'PLAYER_EVENT') {
          const { player_status, player_progress, event: ev, currentTime, duration } = data.data || {};
          if (typeof duration === 'number' && duration > 0) durationRef.current = duration;
          if (typeof player_progress === 'number') localProgressRef.current = player_progress;
          if (typeof currentTime === 'number') localProgressRef.current = currentTime;
          if (player_status === 'paused' || ev === 'pause') saveCurrentProgress();
        }

        // Some providers send flat progress objects
        if (data?.event === 'timeupdate' || data?.event === 'progress') {
          if (typeof data.currentTime === 'number') localProgressRef.current = data.currentTime;
          if (typeof data.duration === 'number' && data.duration > 0) durationRef.current = data.duration;
        }
        if (data?.event === 'pause' || data?.event === 'ended') saveCurrentProgress();

        // MEDIA_DATA response from providers that echo back stored data
        if (data?.type === 'MEDIA_DATA') {
          const entry = data.data?.[String(tmdbId)];
          if (entry) {
            const watched =
              entry.progress?.watched ??
              entry.show_progress?.[`s${seasonRef.current}e${episodeRef.current}`]?.progress?.watched;
            if (typeof watched === 'number' && watched > 0) localProgressRef.current = watched;
          }
        }
      } catch { /* ignore non-JSON */ }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [tmdbId, saveCurrentProgress]);

  // Build embed URL
  const selectedProvider = providers.find(p => p.id === selectedId) ?? providers[0];
  const rawEmbedUrl = useMemo(() => {
    if (!selectedProvider) return '';
    const template = (isAnime && selectedProvider.animeUrl)
      ? selectedProvider.animeUrl
      : mediaType === 'tv'
        ? selectedProvider.tvUrl
        : selectedProvider.movieUrl;

    let url = buildEmbedUrl(template, { tmdbId, imdbId, malId, anilistId, season, episode });
    if (resumeAt > 5) {
      const t = Math.floor(resumeAt);
      const sep = url.includes('?') ? '&' : '?';
      url += `${sep}t=${t}&startAt=${t}&resumeAt=${t}&progress=${t}`;
    }
    return url;
  }, [selectedProvider, mediaType, tmdbId, imdbId, season, episode, resumeAt, malId, anilistId, isAnime]);

  // Route through our Service Worker proxy — this fetches the provider's HTML,
  // injects ad-blocking JS (same as native app), and serves it same-origin.
  const embedUrl = useMemo(() => {
    if (!rawEmbedUrl) return '';
    if (navigator.serviceWorker?.controller) {
      return `/proxy-player?url=${encodeURIComponent(rawEmbedUrl)}`;
    }
    return rawEmbedUrl;
  }, [rawEmbedUrl]);

  // Season / episode options
  const tvSeasons = (seasons || []).filter(s => s.season_number > 0);
  const currentSObj = tvSeasons.find(s => s.season_number === season);
  const maxEpisodes = currentSObj?.episode_count ?? 99;

  const seasonOptions = tvSeasons.length > 0
    ? tvSeasons.map(s => ({ label: `Season ${s.season_number}`, value: s.season_number }))
    : Array.from({ length: 9 }).map((_, i) => ({ label: `Season ${i + 1}`, value: i + 1 }));

  const episodeOptions = Array.from({ length: maxEpisodes }).map((_, i) => {
    const epNum = i + 1;
    const epData = seasonData?.episodes?.find(e => e.episode_number === epNum);
    let label = `Episode ${epNum}`;
    if (epData?.name && !epData.name.toLowerCase().startsWith('episode')) {
      label += ` - ${epData.name}`;
    }
    if (epData?.air_date) {
      const parts = epData.air_date.split('-');
      if (parts.length === 3) label += ` (${parts[2]}-${parts[1]}-${parts[0]})`;
    }
    return { label, value: epNum };
  });

  const textColor = isDark ? '#FFFFFF' : '#0A0A0F';
  const subColor = isDark ? '#A9B1D6' : '#5A5A62';
  const borderColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)';

  return (
    <div>
      {/* Player Frame */}
      <div className="player-frame">
        {!hasError && streamUrl ? (
          <video
            ref={videoRef}
            controls
            autoPlay
            playsInline
            onTimeUpdate={(e) => {
              localProgressRef.current = e.target.currentTime;
              durationRef.current = e.target.duration || 0;
            }}
            onPause={saveCurrentProgress}
            onEnded={saveCurrentProgress}
            style={{ width: '100%', height: '100%', backgroundColor: '#000', outline: 'none' }}
          />
        ) : !hasError && embedUrl && !streamUrl ? (
          <iframe
            key={`${playerKey}_${embedUrl}`}
            src={embedUrl}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            onLoad={() => setIsLoading(false)}
            onError={() => { setIsLoading(false); setHasError(true); }}
            style={{ width: '100%', height: '100%', border: 'none' }}
          />
        ) : null}

        {/* Loading overlay */}
        {isLoading && (
          <div className="player-overlay">
            {posterPath && (
              <img
                src={getImageUrl(posterPath, 'w500')}
                style={{
                  position: 'absolute', inset: 0,
                  width: '100%', height: '100%',
                  objectFit: 'cover', opacity: 0.35,
                }}
                alt=""
              />
            )}
            <div className="spinner" style={{ color: accentColor }} />
            <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>Loading player…</span>
          </div>
        )}

        {/* Error overlay */}
        {hasError && (
          <div className="player-overlay" style={{ gap: 12 }}>
            <AlertTriangle size={48} style={{ color: theme.colors.accent, opacity: 0.8 }} />
            <span style={{ color: 'rgba(255,255,255,0.75)', fontSize: 16, fontWeight: 700 }}>
              Player unavailable
            </span>
            <span style={{ color: 'rgba(255,255,255,0.35)', fontSize: 13, textAlign: 'center', padding: '0 32px' }}>
              Try switching to another provider below
            </span>
            <button
              onClick={bump}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                marginTop: 14, padding: '10px 22px',
                borderRadius: 20, border: `1.5px solid ${accentColor}`,
                color: accentColor, fontSize: 14, fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              <RotateCw size={14} /> Retry
            </button>
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div style={{ borderBottom: `0.5px solid ${borderColor}`, paddingTop: 10, paddingBottom: 12 }}>
        {/* TV: Season / Episode pickers */}
        {mediaType === 'tv' && (
          <div className="ep-row">
            <div className="ep-picker" onClick={() => setShowSeasonSheet(true)}>
              <div>
                <div className="picker-label" style={{ color: subColor }}>Season</div>
                <div className="picker-value" style={{ color: textColor, display: 'flex', alignItems: 'center' }}>
                  <span>Season {season}</span>
                  <ChevronDown size={14} style={{ marginLeft: 4, opacity: 0.7 }} />
                </div>
              </div>
            </div>
            <div className="ep-divider" style={{ background: borderColor }} />
            <div className="ep-picker" onClick={() => setShowEpisodeSheet(true)}>
              <div>
                <div className="picker-label" style={{ color: subColor }}>Episode</div>
                <div className="picker-value" style={{ color: textColor, display: 'flex', alignItems: 'center' }}>
                  <span>Episode {episode}</span>
                  <ChevronDown size={14} style={{ marginLeft: 4, opacity: 0.7 }} />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Provider pills */}
        <div className="provider-row">
          {providers.map(p => {
            const active = p.id === selectedId;
            return (
              <button
                key={p.id}
                className="provider-pill"
                onClick={() => { selectProvider(p.id); bump(); }}
                style={{
                  background: active ? accentColor : 'transparent',
                  borderColor: active ? accentColor : borderColor,
                  color: active ? '#FFF' : subColor,
                }}
              >
                {p.icon && <span className="pill-icon">{p.icon}</span>}
                {p.name}
                {active && <span className="active-dot" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Season Sheet */}
      <BottomSheet
        visible={showSeasonSheet}
        onClose={() => setShowSeasonSheet(false)}
        title="Select Season"
      >
        {seasonOptions.map(opt => {
          const isActive = opt.value === season;
          return (
            <button
              key={opt.value}
              onClick={() => { setSeason(opt.value); setEpisode(1); bump(); setShowSeasonSheet(false); }}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                width: '100%', padding: '16px',
                borderRadius: 12, marginBottom: 4,
                background: isActive ? `${accentColor}1F` : 'transparent',
                border: isActive ? `1px solid ${accentColor}` : '1px solid transparent',
                color: isActive ? accentColor : theme.colors.textPrimary,
                fontWeight: isActive ? 700 : 500, fontSize: 16,
              }}
            >
              {opt.label}
              {isActive && <Check size={18} />}
            </button>
          );
        })}
      </BottomSheet>

      {/* Episode Sheet */}
      <BottomSheet
        visible={showEpisodeSheet}
        onClose={() => setShowEpisodeSheet(false)}
        title="Select Episode"
      >
        {episodeOptions.map(opt => {
          const isActive = opt.value === episode;
          return (
            <button
              key={opt.value}
              onClick={() => { setEpisode(opt.value); bump(); setShowEpisodeSheet(false); }}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                width: '100%', padding: '16px',
                borderRadius: 12, marginBottom: 4,
                background: isActive ? `${accentColor}1F` : 'transparent',
                border: isActive ? `1px solid ${accentColor}` : '1px solid transparent',
                color: isActive ? accentColor : theme.colors.textPrimary,
                fontWeight: isActive ? 700 : 500, fontSize: 16,
                textAlign: 'left',
              }}
            >
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>
                {opt.label}
              </span>
              {isActive && <Check size={18} />}
            </button>
          );
        })}
      </BottomSheet>
    </div>
  );
}
