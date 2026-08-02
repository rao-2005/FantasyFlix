import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, Server, Tv2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { fetchMovieDetails } from '../api/tmdb';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from '../store/providerStore';
import { useContinuityStore } from '../store/continuityStore';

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
  const { providers, selectedProviderId, selectProvider, init } = useProviderStore();

  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const season = parseInt(searchParams.get('season') || '1', 10);
  const episode = parseInt(searchParams.get('episode') || '1', 10);
  // Progress (seconds) handed over from another device via continuity transfer
  const resumeProgress = parseInt(searchParams.get('progress') || '0', 10);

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
  const [movieTitle, setMovieTitle] = useState('');
  const [posterPath, setPosterPath] = useState('');

  // Live playback position captured from the embedded player's postMessage
  // events. Seeded with the transferred progress so a takeover chain
  // (phone → laptop → phone) never loses the position.
  const progressRef = useRef(resumeProgress);
  const durationRef = useRef(0);

  // Reset captured position when the media / episode changes
  useEffect(() => {
    progressRef.current = resumeProgress;
    durationRef.current = 0;
  }, [id, mediaType, season, episode]);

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
          if (player_status === 'playing' && player_progress !== undefined) {
            progressRef.current = player_progress;
          }
          if (ev === 'timeupdate' && currentTime !== undefined) {
            progressRef.current = currentTime;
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
      setPosterPath(data.poster_path || '');
    });
  }, [id, mediaType]);

  const provider = providers.find(p => p.id === selectedProviderId) || providers[0];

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

    // Push live progress into the broadcast every 10s (heartbeat then
    // writes it to Firebase + the LAN server)
    const continuityInterval = setInterval(() => {
      updateBroadcast({
        progress: progressRef.current,
        duration: durationRef.current,
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
      });
    }, 10_000);

    return () => {
      clearInterval(continuityInterval);
      stopBroadcasting();
    };
  }, [continuityLinked, movieTitle, id, mediaType, season, episode, selectedProviderId]);

  if (!provider) return <div className="page-content">No provider available</div>;

  const template = mediaType === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
  let url = buildEmbedUrl(template, { tmdbId: Number(id), season, episode });
  // Resume from a continuity transfer — append all common resume aliases
  if (resumeProgress > 5) {
    const sep = url.includes('?') ? '&' : '?';
    url += `${sep}startAt=${resumeProgress}&resumeAt=${resumeProgress}&progress=${resumeProgress}`;
  }

  // Navigate to the same route with updated season/episode params — remounts iframe
  const gotoEpisode = (s: number, ep: number) => {
    navigate(`/play/tv/${id}?season=${s}&episode=${ep}`, { replace: true });
    setShowSeasons(false);
    setShowEpisodes(false);
  };

  const closeAll = () => { setShowProviders(false); setShowSeasons(false); setShowEpisodes(false); };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      style={{ width: '100%', height: '100vh', backgroundColor: 'black', position: 'relative' }}
      onClick={closeAll}
    >
      <div className="titlebar-drag-region" />

      {/* ── Top bar ── */}
      <div
        style={{
          position: 'absolute', top: 40, left: 0, right: 0,
          padding: '16px 24px', zIndex: 10,
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.85), transparent)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Left: back + current info */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button
            onClick={() => navigate(-1)}
            style={{ background: 'transparent', border: 'none', color: 'white', cursor: 'pointer', WebkitAppRegion: 'no-drag' } as any}
          >
            <ArrowLeft size={32} />
          </button>
          <span style={{ fontSize: 17, fontWeight: 500 }}>
            {mediaType === 'tv' ? `S${season}:E${episode}` : ''} — {provider.name}
          </span>
        </div>

        {/* Right: Season/Episode pickers + Server switcher */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, WebkitAppRegion: 'no-drag' } as any}>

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
                      onClick={() => { selectProvider(p.id); setShowProviders(false); }}
                    >
                      {p.icon ? `${p.icon} ` : ''}{p.name}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <iframe
        key={url}
        src={url}
        style={{ width: '100%', height: '100%', border: 'none' }}
        allowFullScreen
      />
    </motion.div>
  );
}
