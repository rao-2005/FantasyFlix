import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { fetchMovieDetails } from '../api/tmdb';
import { motion, AnimatePresence } from 'framer-motion';
import { Play, ArrowLeft, Users, ChevronDown } from 'lucide-react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useProviderStore } from '../store/providerStore';

export function MediaDetails() {
  const { id, type } = useParams<{ id: string; type?: string }>();
  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const navigate = useNavigate();
  const [movie, setMovie] = useState<any>(null);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [showSeasonPicker, setShowSeasonPicker] = useState(false);
  const [showEpisodePicker, setShowEpisodePicker] = useState(false);
  
  const wpStore = useWatchPartyStore();
  const selectedProviderId = useProviderStore(s => s.selectedProviderId);

  const handleWatchParty = async () => {
    await wpStore.createRoom({
      tmdbId: Number(id),
      mediaType,
      season,
      episode,
      server: selectedProviderId,
      timestamp: 0,
    });
    const params = new URLSearchParams();
    if (mediaType === 'tv') { params.set('season', String(season)); params.set('episode', String(episode)); }
    navigate(`/play/${mediaType}/${id}?${params.toString()}`);
  };

  useEffect(() => {
    if (id) {
      fetchMovieDetails(Number(id), mediaType).then(setMovie);
    }
  }, [id, mediaType]);

  if (!movie) return (
    <div className="page-content" style={{ marginTop: 60 }}>
      <div className="skeleton-tile" style={{ width: '100%', height: '40vh', borderRadius: 16 }} />
      <div style={{ display: 'flex', gap: 32, marginTop: 24 }}>
        <div className="skeleton-tile" style={{ width: 300, height: 450, borderRadius: 16 }} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 40 }}>
          <div className="skeleton-tile" style={{ width: '50%', height: 44, borderRadius: 10 }} />
          <div className="skeleton-tile" style={{ width: '30%', height: 20, borderRadius: 8 }} />
          <div className="skeleton-tile" style={{ width: '85%', height: 90, borderRadius: 10 }} />
        </div>
      </div>
    </div>
  );

  const totalSeasons: number = movie.number_of_seasons ?? 1;
  const episodes: any[] = movie.seasons?.find((s: any) => s.season_number === season)?.episode_count
    ? Array.from({ length: movie.seasons.find((s: any) => s.season_number === season).episode_count }, (_, i) => i + 1)
    : Array.from({ length: 20 }, (_, i) => i + 1);

  const handlePlay = () => {
    if (mediaType === 'tv') {
      navigate(`/play/tv/${movie.id}?season=${season}&episode=${episode}`);
    } else {
      navigate(`/play/movie/${movie.id}`);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="media-details"
    >
      <div style={{ position: 'relative', width: '100%', height: '50vh', minHeight: 300 }}>
        <motion.img
          src={`https://image.tmdb.org/t/p/w1280${movie.backdrop_path}`}
          decoding="async"
          initial={{ scale: 1.05, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(to top, var(--bg-color) 0%, transparent 100%)'
        }} />
        <motion.button
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.4, delay: 0.2 }}
          whileHover={{ scale: 1.1, backgroundColor: 'rgba(0,0,0,0.7)' }}
          whileTap={{ scale: 0.92 }}
          onClick={() => navigate(-1)}
          style={{ position: 'absolute', top: 100, left: 40, background: 'rgba(0,0,0,0.5)', border: 'none', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', cursor: 'pointer', WebkitAppRegion: 'no-drag' } as any}
        >
          <ArrowLeft size={24} />
        </motion.button>
      </div>

      <div style={{ padding: '0 40px', marginTop: -60, position: 'relative', zIndex: 10, display: 'flex', gap: 32 }}>
        <motion.img
          src={`https://image.tmdb.org/t/p/w500${movie.poster_path}`}
          initial={{ opacity: 0, y: 32, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.6, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
          style={{ width: 300, height: 450, objectFit: 'cover', borderRadius: 16, boxShadow: '0 12px 36px rgba(0,0,0,0.6), 0 0 32px rgba(139,92,246,0.12)', flexShrink: 0 }}
        />
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
          style={{ flex: 1, paddingTop: 60 }}
        >
          <h1 style={{ fontSize: '3rem', marginBottom: 8, fontWeight: 'bold' }}>{movie.title || movie.name}</h1>
          <div style={{ display: 'flex', gap: 16, color: 'var(--text-secondary)', marginBottom: 24, fontSize: '1.1rem', alignItems: 'center' }}>
            <span>{movie.release_date?.substring(0, 4) || movie.first_air_date?.substring(0, 4)}</span>
            {movie.runtime && <span>{movie.runtime} min</span>}
            {mediaType === 'tv' && totalSeasons && <span>{totalSeasons} Season{totalSeasons > 1 ? 's' : ''}</span>}
            <span>⭐ {movie.vote_average?.toFixed(1)}/10</span>
          </div>
          <p style={{ fontSize: '1.1rem', lineHeight: 1.6, color: 'var(--text-color)', marginBottom: 32, maxWidth: 800 }}>
            {movie.overview}
          </p>

          {/* Season/Episode pickers for TV */}
          {mediaType === 'tv' && (
            <div style={{ display: 'flex', gap: 12, marginBottom: 28 }}>
              {/* Season picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => { setShowSeasonPicker(v => !v); setShowEpisodePicker(false); }}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px', borderRadius: 12, background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', cursor: 'pointer', fontSize: 15, fontWeight: 500 }}
                >
                  Season {season}
                  <ChevronDown size={16} />
                </button>
                <AnimatePresence>
                  {showSeasonPicker && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 8 }}
                      style={{ position: 'absolute', bottom: '110%', left: 0, background: 'rgba(20,20,20,0.97)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, padding: 8, zIndex: 50, maxHeight: 280, overflowY: 'auto', minWidth: 140, backdropFilter: 'blur(16px)' }}
                    >
                      {Array.from({ length: totalSeasons }, (_, i) => i + 1).map(s => (
                        <button
                          key={s}
                          onClick={() => { setSeason(s); setEpisode(1); setShowSeasonPicker(false); }}
                          style={{ display: 'block', width: '100%', padding: '10px 16px', textAlign: 'left', background: s === season ? 'rgba(139,92,246,0.25)' : 'transparent', border: 'none', color: s === season ? 'var(--accent)' : 'white', cursor: 'pointer', borderRadius: 8, fontSize: 14, fontWeight: s === season ? 700 : 400 }}
                        >
                          Season {s}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Episode picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => { setShowEpisodePicker(v => !v); setShowSeasonPicker(false); }}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px', borderRadius: 12, background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', cursor: 'pointer', fontSize: 15, fontWeight: 500 }}
                >
                  Episode {episode}
                  <ChevronDown size={16} />
                </button>
                <AnimatePresence>
                  {showEpisodePicker && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 8 }}
                      style={{ position: 'absolute', bottom: '110%', left: 0, background: 'rgba(20,20,20,0.97)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, padding: 8, zIndex: 50, maxHeight: 280, overflowY: 'auto', minWidth: 140, backdropFilter: 'blur(16px)' }}
                    >
                      {episodes.map(ep => (
                        <button
                          key={ep}
                          onClick={() => { setEpisode(ep); setShowEpisodePicker(false); }}
                          style={{ display: 'block', width: '100%', padding: '10px 16px', textAlign: 'left', background: ep === episode ? 'rgba(139,92,246,0.25)' : 'transparent', border: 'none', color: ep === episode ? 'var(--accent)' : 'white', cursor: 'pointer', borderRadius: 8, fontSize: 14, fontWeight: ep === episode ? 700 : 400 }}
                        >
                          Episode {ep}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 16 }}>
            <motion.button
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              className="btn-primary"
              onClick={handlePlay}
              style={{ padding: '16px 40px', fontSize: 18, borderRadius: 30, backgroundColor: 'var(--accent)', color: 'white', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, fontWeight: 'bold', boxShadow: '0 4px 14px rgba(139, 92, 246, 0.4)' }}
            >
              <Play fill="white" size={24} />
              {mediaType === 'tv' ? `Play S${season}:E${episode}` : 'Watch Now'}
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.04, backgroundColor: 'rgba(255,255,255,0.16)' }}
              whileTap={{ scale: 0.96 }}
              onClick={handleWatchParty}
              style={{ padding: '16px 32px', fontSize: 18, borderRadius: 30, backgroundColor: 'rgba(255,255,255,0.1)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, fontWeight: 'bold' }}
            >
              <Users size={24} /> Watch Party
            </motion.button>
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
}
