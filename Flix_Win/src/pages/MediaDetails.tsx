import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { fetchMovieDetails } from '../api/tmdb';
import { motion, AnimatePresence } from 'framer-motion';
import { Play, ArrowLeft, Users, ChevronDown, Clock, Calendar, Star, Film } from 'lucide-react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useProviderStore } from '../store/providerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { EASE_OUT_EXPO, popoverVariants, buttonPressProps } from '../utils/animations';

export function MediaDetails() {
  const { id, type } = useParams<{ id: string; type?: string }>();
  const mediaType = (type === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
  const navigate = useNavigate();
  const [movie, setMovie] = useState<any>(null);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [showSeasonPicker, setShowSeasonPicker] = useState(false);
  const [showEpisodePicker, setShowEpisodePicker] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const wpStore = useWatchPartyStore();
  const selectedProviderId = useProviderStore(s => s.selectedProviderId);
  const isFavorite = useFavoritesStore(s => s.isFavorite(movie?.id));

  const handleWatchParty = async () => {
    const resolvedImdb = (movie as any)?.imdb_id || (movie as any)?.external_ids?.imdb_id;
    const targetServer = selectedProviderId || 'vaplayer';
    const targetId = Number(movie?.id || id);

    await wpStore.createRoom({
      tmdbId: targetId,
      mediaType,
      season,
      episode,
      server: targetServer,
      timestamp: 0,
    });

    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }
    if (resolvedImdb) params.set('imdbId', resolvedImdb);
    if (targetServer) params.set('server', targetServer);

    const navState = {
      title: movie?.title || movie?.name || '',
      poster: movie?.poster_path || '',
      backdrop: movie?.backdrop_path || '',
      imdbId: resolvedImdb,
      server: targetServer,
      providerId: targetServer,
    };

    const searchStr = params.toString();
    navigate(`/play/${mediaType}/${targetId}${searchStr ? `?${searchStr}` : ''}`, { state: navState });
  };

  useEffect(() => {
    if (id) {
      fetchMovieDetails(Number(id), mediaType).then(setMovie);
    }
  }, [id, mediaType]);

  if (!movie) {
    return (
      <div className="page-content" style={{ paddingTop: 60 }}>
        <div
          className="skeleton-tile"
          style={{ width: '100%', height: '42vh', borderRadius: 20 }}
        />
        <div style={{ display: 'flex', gap: 36, marginTop: -60, padding: '0 24px' }}>
          <div
            className="skeleton-tile"
            style={{ width: 260, height: 390, borderRadius: 16 }}
          />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 80 }}>
            <div className="skeleton-tile" style={{ width: '45%', height: 44, borderRadius: 10 }} />
            <div className="skeleton-tile" style={{ width: '30%', height: 22, borderRadius: 8 }} />
            <div className="skeleton-tile" style={{ width: '80%', height: 90, borderRadius: 10 }} />
          </div>
        </div>
      </div>
    );
  }

  const totalSeasons: number = movie.number_of_seasons ?? 1;
  const episodes: any[] = movie.seasons?.find((s: any) => s.season_number === season)?.episode_count
    ? Array.from({ length: movie.seasons.find((s: any) => s.season_number === season).episode_count }, (_, i) => i + 1)
    : Array.from({ length: 20 }, (_, i) => i + 1);

  const isLongOverview = (movie.overview || '').length > 200;

  const handlePlay = () => {
    const resolvedImdb = (movie as any)?.imdb_id || (movie as any)?.external_ids?.imdb_id;
    const navState = {
      title: movie.title || movie.name || '',
      poster: movie.poster_path || '',
      backdrop: movie.backdrop_path || '',
      imdbId: resolvedImdb,
    };
    const imdbQuery = resolvedImdb ? `&imdbId=${resolvedImdb}` : '';
    if (mediaType === 'tv') {
      navigate(`/play/tv/${movie.id}?season=${season}&episode=${episode}${imdbQuery}`, { state: navState });
    } else {
      navigate(`/play/movie/${movie.id}${resolvedImdb ? `?imdbId=${resolvedImdb}` : ''}`, { state: navState });
    }
  };

  const releaseYear = movie.release_date?.substring(0, 4) || movie.first_air_date?.substring(0, 4);

  return (
    <div style={{ position: 'relative', width: '100%', minHeight: '100%' }}>
      {/* ── Backdrop with cinematic scrim ── */}
      <div style={{ position: 'relative', width: '100%', height: '56vh', minHeight: 400, overflow: 'hidden' }}>
        <motion.img
          src={`https://image.tmdb.org/t/p/w1280${movie.backdrop_path}`}
          decoding="async"
          alt=""
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.8, ease: EASE_OUT_EXPO }}
          style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 20%' }}
        />

        {/* Multi-layer scrim: strong left-to-right fade + bottom fade to void */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(7,6,12,0.96) 0%, rgba(7,6,12,0.65) 45%, rgba(7,6,12,0.3) 80%, transparent 100%)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(to top, var(--void) 0%, rgba(7,6,12,0.8) 35%, transparent 70%)',
          }}
        />

        {/* Back Button */}
        <motion.button
          {...buttonPressProps}
          onClick={() => navigate(-1)}
          aria-label="Go back"
          style={{
            position: 'absolute',
            top: 48,
            left: 84,
            width: 44,
            height: 44,
            borderRadius: '50%',
            background: 'rgba(14, 12, 22, 0.85)',
            border: '1px solid var(--line-strong)',
            color: 'var(--text)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
            zIndex: 20,
          }}
        >
          <ArrowLeft size={20} />
        </motion.button>
      </div>

      {/* ── Main Details Grid ── */}
      <div
        style={{
          padding: '0 48px 80px 84px',
          marginTop: -160,
          position: 'relative',
          zIndex: 15,
          display: 'flex',
          gap: 44,
          alignItems: 'flex-start',
        }}
      >
        {/* Poster Card with subtle tilt and rim light */}
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE_OUT_EXPO }}
          whileHover={{ y: -6, rotateY: 3, rotateX: 2 }}
          style={{
            width: 270,
            aspectRatio: '2/3',
            borderRadius: 18,
            overflow: 'hidden',
            border: '1px solid var(--line-strong)',
            boxShadow: '0 20px 48px rgba(0, 0, 0, 0.85), 0 0 28px var(--accent-glow)',
            flexShrink: 0,
            background: 'var(--surface)',
            transformStyle: 'preserve-3d',
            perspective: 1000,
          }}
        >
          {/* Heart mark badge if added to favourites */}
          <FavoriteHeartBadge isFavorite={isFavorite} size={18} style={{ top: 14, right: 14 }} />

          <img
            src={`https://image.tmdb.org/t/p/w500${movie.poster_path}`}
            alt={movie.title || movie.name}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        </motion.div>

        {/* Content Column */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.22, ease: EASE_OUT_EXPO }}
          style={{ flex: 1, paddingTop: 32 }}
        >
          {/* Title */}
          <h1
            style={{
              fontSize: 'clamp(2.2rem, 3.6vw, 3.4rem)',
              fontWeight: 700,
              letterSpacing: '-0.035em',
              lineHeight: 1.15,
              marginBottom: 14,
            }}
          >
            {movie.title || movie.name}
          </h1>

          {/* Quiet Inline Metadata Row */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 16,
              color: 'var(--muted)',
              fontSize: '0.92rem',
              marginBottom: 20,
            }}
          >
            {releaseYear && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={15} /> {releaseYear}
              </span>
            )}
            {movie.runtime && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Clock size={15} /> {movie.runtime}m
              </span>
            )}
            {mediaType === 'tv' && totalSeasons && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Film size={15} /> {totalSeasons} Season{totalSeasons > 1 ? 's' : ''}
              </span>
            )}
            {movie.vote_average ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#fbbf24', fontWeight: 600 }}>
                <Star size={15} fill="#fbbf24" /> {movie.vote_average.toFixed(1)}
              </span>
            ) : null}
            {/* Genre chips */}
            {movie.genres?.map((g: any) => (
              <span
                key={g.id}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  padding: '2px 10px',
                  borderRadius: 14,
                  fontSize: '0.8rem',
                  color: 'var(--text)',
                }}
              >
                {g.name}
              </span>
            ))}
          </div>

          {/* Season and Episode Pickers for TV */}
          {mediaType === 'tv' && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 20 }}>
              {/* Season Picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => {
                    setShowSeasonPicker(v => !v);
                    setShowEpisodePicker(false);
                  }}
                  className="btn-secondary"
                  style={{
                    padding: '9px 16px',
                    fontSize: 14,
                    borderRadius: 10,
                  }}
                >
                  Season {season}
                  <ChevronDown size={14} style={{ opacity: 0.7 }} />
                </button>

                <AnimatePresence>
                  {showSeasonPicker && (
                    <motion.div
                      variants={popoverVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      style={{
                        position: 'absolute',
                        top: '115%',
                        left: 0,
                        background: 'var(--surface)',
                        border: '1px solid var(--line-strong)',
                        borderRadius: 12,
                        padding: 6,
                        zIndex: 60,
                        maxHeight: 240,
                        overflowY: 'auto',
                        minWidth: 150,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.8), 0 0 16px var(--accent-glow)',
                      }}
                    >
                      {Array.from({ length: totalSeasons }, (_, i) => i + 1).map(s => (
                        <button
                          key={s}
                          onClick={() => {
                            setSeason(s);
                            setEpisode(1);
                            setShowSeasonPicker(false);
                          }}
                          style={{
                            display: 'block',
                            width: '100%',
                            padding: '8px 12px',
                            textAlign: 'left',
                            background: s === season ? 'var(--accent-soft)' : 'transparent',
                            border: 'none',
                            color: s === season ? 'var(--accent)' : 'var(--text)',
                            cursor: 'pointer',
                            borderRadius: 8,
                            fontSize: 13,
                            fontWeight: s === season ? 600 : 400,
                          }}
                        >
                          Season {s}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Episode Picker */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => {
                    setShowEpisodePicker(v => !v);
                    setShowSeasonPicker(false);
                  }}
                  className="btn-secondary"
                  style={{
                    padding: '9px 16px',
                    fontSize: 14,
                    borderRadius: 10,
                  }}
                >
                  Episode {episode}
                  <ChevronDown size={14} style={{ opacity: 0.7 }} />
                </button>

                <AnimatePresence>
                  {showEpisodePicker && (
                    <motion.div
                      variants={popoverVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      style={{
                        position: 'absolute',
                        top: '115%',
                        left: 0,
                        background: 'var(--surface)',
                        border: '1px solid var(--line-strong)',
                        borderRadius: 12,
                        padding: 6,
                        zIndex: 60,
                        maxHeight: 240,
                        overflowY: 'auto',
                        minWidth: 150,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.8), 0 0 16px var(--accent-glow)',
                      }}
                    >
                      {episodes.map(ep => (
                        <button
                          key={ep}
                          onClick={() => {
                            setEpisode(ep);
                            setShowEpisodePicker(false);
                          }}
                          style={{
                            display: 'block',
                            width: '100%',
                            padding: '8px 12px',
                            textAlign: 'left',
                            background: ep === episode ? 'var(--accent-soft)' : 'transparent',
                            border: 'none',
                            color: ep === episode ? 'var(--accent)' : 'var(--text)',
                            cursor: 'pointer',
                            borderRadius: 8,
                            fontSize: 13,
                            fontWeight: ep === episode ? 600 : 400,
                          }}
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

          {/* Action Row: Play is solid purple, Watch Party is quiet ghost */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 28, flexWrap: 'wrap' }}>
            <motion.button
              {...buttonPressProps}
              className="btn-primary"
              onClick={handlePlay}
              style={{
                padding: '13px 32px',
                fontSize: 16,
                borderRadius: 14,
              }}
            >
              <Play size={18} fill="currentColor" />
              {mediaType === 'tv' ? `Play S${season}:E${episode}` : 'Play Now'}
            </motion.button>

            <motion.button
              {...buttonPressProps}
              className="btn-secondary"
              onClick={handleWatchParty}
              style={{
                padding: '13px 24px',
                fontSize: 15,
                borderRadius: 14,
              }}
            >
              <Users size={18} /> Watch Party
            </motion.button>

            {/* Favorite toggle (+ smoothly turns to ✓) */}
            <FavoriteToggleButton
              item={{ ...movie, media_type: mediaType }}
              showText={false}
              size="large"
            />
          </div>

          {/* Overview text with Read More toggle */}
          {movie.overview && (
            <div style={{ maxWidth: 760 }}>
              <p style={{ fontSize: '1rem', lineHeight: 1.65, color: 'rgba(243, 241, 250, 0.88)', margin: 0 }}>
                {isLongOverview && !isExpanded
                  ? `${movie.overview.slice(0, 200).trim()}…`
                  : movie.overview}
                {isLongOverview && (
                  <button
                    onClick={() => setIsExpanded(!isExpanded)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent)',
                      fontWeight: 600,
                      fontSize: '0.92rem',
                      cursor: 'pointer',
                      marginLeft: 8,
                      padding: 0,
                      textDecoration: 'underline',
                    }}
                  >
                    {isExpanded ? 'Show less' : 'Read more'}
                  </button>
                )}
              </p>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
