import { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { fetchMovieDetails } from '../api/tmdb';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  ArrowLeft,
  Users,
  ChevronDown,
  Clock,
  Calendar,
  Star,
  Film,
  X,
  ChevronLeft,
  ChevronRight,
  User,
} from 'lucide-react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useProviderStore } from '../store/providerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore } from '../store/historyStore';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { EASE_OUT_EXPO, popoverVariants, buttonPressProps } from '../utils/animations';

function CastCard({ person }: { person: any }) {
  const [imgError, setImgError] = useState(false);
  const profileUrl = person.profile_path && !imgError
    ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
    : null;

  return (
    <motion.div
      whileHover={{ y: -6 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      style={{
        width: 136,
        minWidth: 136,
        display: 'flex',
        flexDirection: 'column',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          width: '100%',
          aspectRatio: '2/3',
          borderRadius: 14,
          overflow: 'hidden',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          position: 'relative',
          boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
          transition: 'border-color 0.2s, box-shadow 0.2s',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = 'rgba(139, 92, 247, 0.5)';
          e.currentTarget.style.boxShadow = '0 12px 28px rgba(0,0,0,0.7), 0 0 20px var(--accent-glow)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = 'var(--line)';
          e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.5)';
        }}
      >
        {profileUrl ? (
          <img
            src={profileUrl}
            alt={person.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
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
              background: 'linear-gradient(145deg, rgba(21, 18, 31, 0.9), rgba(14, 12, 22, 0.95))',
              color: 'var(--muted)',
              gap: 8,
            }}
          >
            <User size={32} style={{ opacity: 0.45 }} />
            <span style={{ fontSize: '0.75rem', fontWeight: 600, opacity: 0.6, letterSpacing: '0.04em' }}>
              {person.name ? person.name.split(' ').map((n: string) => n[0]).slice(0, 2).join('') : ''}
            </span>
          </div>
        )}
      </div>

      <div style={{ marginTop: 10, padding: '0 2px' }}>
        <p
          title={person.name}
          style={{
            fontSize: '0.88rem',
            fontWeight: 600,
            color: 'var(--text)',
            margin: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            letterSpacing: '-0.01em',
          }}
        >
          {person.name}
        </p>
        {person.character && (
          <p
            title={person.character}
            style={{
              fontSize: '0.78rem',
              color: 'var(--muted)',
              margin: '3px 0 0 0',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              lineHeight: 1.3,
            }}
          >
            {person.character}
          </p>
        )}
      </div>
    </motion.div>
  );
}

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
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const [selectedTrailerKey, setSelectedTrailerKey] = useState<string | null>(null);
  const castScrollRef = useRef<HTMLDivElement>(null);

  const wpStore = useWatchPartyStore();
  const selectedProviderId = useProviderStore(s => s.selectedProviderId);
  const isFavorite = useFavoritesStore(s => s.isFavorite(movie?.id));

  // Extract YouTube trailers & clips
  const trailers = useMemo(() => {
    if (!movie?.videos?.results) return [];
    return (movie.videos.results as any[]).filter(
      (v: any) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser' || v.type === 'Clip')
    );
  }, [movie]);

  const defaultTrailer = useMemo(() => {
    if (!trailers.length) return null;
    return (
      trailers.find((v: any) => v.type === 'Trailer' && v.official) ||
      trailers.find((v: any) => v.type === 'Trailer') ||
      trailers.find((v: any) => v.type === 'Teaser') ||
      trailers[0]
    );
  }, [trailers]);

  const activeTrailer = useMemo(() => {
    if (selectedTrailerKey) {
      return trailers.find((t: any) => t.key === selectedTrailerKey) || defaultTrailer;
    }
    return defaultTrailer;
  }, [selectedTrailerKey, defaultTrailer, trailers]);

  // Cast list
  const castList = useMemo(() => {
    return (movie?.credits?.cast as any[]) || [];
  }, [movie]);

  const scrollCast = (direction: 'left' | 'right') => {
    if (castScrollRef.current) {
      const scrollAmount = 480;
      castScrollRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth',
      });
    }
  };

  // Close trailer on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showTrailerModal) {
        setShowTrailerModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTrailerModal]);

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
        {/* Cast skeleton row */}
        <div style={{ marginTop: 52, padding: '0 24px' }}>
          <div className="skeleton-tile" style={{ width: 140, height: 28, borderRadius: 8, marginBottom: 18 }} />
          <div style={{ display: 'flex', gap: 16, overflow: 'hidden' }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={{ width: 136, flexShrink: 0 }}>
                <div className="skeleton-tile" style={{ width: '100%', height: 180, borderRadius: 14, marginBottom: 10 }} />
                <div className="skeleton-tile" style={{ width: '85%', height: 14, borderRadius: 6, marginBottom: 6 }} />
                <div className="skeleton-tile" style={{ width: '60%', height: 12, borderRadius: 6 }} />
              </div>
            ))}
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
    const hist = useHistoryStore.getState().getHistoryItem(movie?.id || id);

    const isMatch = hist && (mediaType === 'movie' || (hist.seasonNumber === season && hist.episodeNumber === episode));
    const targetServer = (isMatch && hist.selectedProviderId) || selectedProviderId || 'vaplayer';
    const targetMirror = isMatch && hist.selectedMirror !== undefined ? hist.selectedMirror : 0;
    const targetLang = hist?.selectedLanguage;
    const targetProgress = isMatch && hist.progress > 0 ? Math.floor(hist.progress) : 0;

    const navState = {
      title: movie.title || movie.name || '',
      poster: movie.poster_path || '',
      backdrop: movie.backdrop_path || '',
      imdbId: resolvedImdb,
      server: targetServer,
      providerId: targetServer,
      mirror: targetMirror,
      selectedLanguage: targetLang,
      language: targetLang,
      progress: targetProgress,
    };

    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }
    if (resolvedImdb) params.set('imdbId', resolvedImdb);
    if (targetServer) params.set('server', targetServer);
    if (targetMirror > 0) params.set('mirror', String(targetMirror));
    if (targetLang) {
      params.set('lang', targetLang);
      params.set('language', targetLang);
    }
    if (targetProgress > 0) params.set('progress', String(targetProgress));

    const query = params.toString() ? `?${params.toString()}` : '';
    navigate(`/play/${mediaType}/${movie.id}${query}`, { state: navState });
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

          {/* Action Row: Play is solid purple, Watch Party & Trailer are quiet ghost/secondary */}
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

            {defaultTrailer && (
              <motion.button
                {...buttonPressProps}
                className="btn-secondary"
                onClick={() => {
                  setSelectedTrailerKey(defaultTrailer.key);
                  setShowTrailerModal(true);
                }}
                style={{
                  padding: '13px 22px',
                  fontSize: 15,
                  borderRadius: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  borderColor: 'rgba(139, 92, 247, 0.35)',
                }}
                title="Watch Trailer"
              >
                <Film size={18} style={{ color: 'var(--accent)' }} /> Watch Trailer
              </motion.button>
            )}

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

      {/* ── Cast & Roles Section at the bottom for all movies & series ── */}
      {castList.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.28, ease: EASE_OUT_EXPO }}
          style={{
            padding: '0 48px 80px 84px',
            position: 'relative',
            zIndex: 15,
          }}
        >
          {/* Header with Title, Count badge and Scroll arrows */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 20,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <h2
                style={{
                  fontSize: '1.45rem',
                  fontWeight: 700,
                  letterSpacing: '-0.025em',
                  margin: 0,
                  color: 'var(--text)',
                }}
              >
                Top Cast
              </h2>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: 12,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(139, 92, 247, 0.25)',
                }}
              >
                {castList.length}
              </span>
            </div>

            {/* Left / Right Carousel Scroll Buttons */}
            <div style={{ display: 'flex', gap: 8 }}>
              <motion.button
                {...buttonPressProps}
                onClick={() => scrollCast('left')}
                aria-label="Scroll left"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--line)',
                  color: 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'background 0.2s, border-color 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                  e.currentTarget.style.borderColor = 'var(--line-strong)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.borderColor = 'var(--line)';
                }}
              >
                <ChevronLeft size={20} />
              </motion.button>
              <motion.button
                {...buttonPressProps}
                onClick={() => scrollCast('right')}
                aria-label="Scroll right"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--line)',
                  color: 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'background 0.2s, border-color 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                  e.currentTarget.style.borderColor = 'var(--line-strong)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.borderColor = 'var(--line)';
                }}
              >
                <ChevronRight size={20} />
              </motion.button>
            </div>
          </div>

          {/* Cast Cards Horizontal Slider */}
          <div
            ref={castScrollRef}
            style={{
              display: 'flex',
              gap: 18,
              overflowX: 'auto',
              paddingBottom: 16,
              scrollBehavior: 'smooth',
            }}
          >
            {castList.slice(0, 30).map((person: any) => (
              <CastCard key={person.id || person.credit_id || person.name} person={person} />
            ))}
          </div>
        </motion.div>
      )}

      {/* ── Cinematic Trailer Modal Overlay ── */}
      <AnimatePresence>
        {showTrailerModal && activeTrailer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={() => setShowTrailerModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(7, 6, 12, 0.88)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px',
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 960,
                background: 'var(--surface)',
                border: '1px solid var(--line-strong)',
                borderRadius: 20,
                overflow: 'hidden',
                boxShadow: '0 32px 80px rgba(0, 0, 0, 0.92), 0 0 40px var(--accent-glow)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {/* Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '16px 24px',
                  borderBottom: '1px solid var(--line)',
                  background: 'rgba(21, 18, 31, 0.7)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      background: 'var(--accent-soft)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--accent)',
                      flexShrink: 0,
                    }}
                  >
                    <Film size={18} />
                  </div>
                  <h3
                    style={{
                      fontSize: '1.05rem',
                      fontWeight: 600,
                      margin: 0,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      color: 'var(--text)',
                    }}
                  >
                    {movie.title || movie.name} &bull; {activeTrailer.name || 'Trailer'}
                  </h3>
                </div>
                <button
                  onClick={() => setShowTrailerModal(false)}
                  aria-label="Close trailer"
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid var(--line)',
                    borderRadius: '50%',
                    width: 36,
                    height: 36,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text)',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.16)';
                    e.currentTarget.style.transform = 'scale(1.05)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
                    e.currentTarget.style.transform = 'scale(1)';
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Video Player (16:9) */}
              <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', background: '#000' }}>
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${activeTrailer.key}?autoplay=1&rel=0&modestbranding=1&origin=https://www.youtube.com`}
                  title={activeTrailer.name || 'Trailer'}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    border: 'none',
                  }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>

              {/* Multi-trailer selector footer if more than 1 trailer exists */}
              {trailers.length > 1 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '12px 24px',
                    borderTop: '1px solid var(--line)',
                    background: 'rgba(14, 12, 22, 0.95)',
                    overflowX: 'auto',
                  }}
                >
                  <span
                    style={{
                      fontSize: '0.78rem',
                      color: 'var(--muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    Clips & Trailers:
                  </span>
                  {trailers.map((t: any) => {
                    const isSelected = t.key === activeTrailer.key;
                    return (
                      <button
                        key={t.id || t.key}
                        onClick={() => setSelectedTrailerKey(t.key)}
                        style={{
                          background: isSelected ? 'var(--accent)' : 'rgba(255, 255, 255, 0.06)',
                          color: isSelected ? '#fff' : 'var(--muted)',
                          border: '1px solid ' + (isSelected ? 'transparent' : 'var(--line)'),
                          borderRadius: 14,
                          padding: '5px 14px',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          fontWeight: isSelected ? 600 : 400,
                          transition: 'all 0.18s ease',
                        }}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
