import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { fetchMovieDetails, getImageUrl } from '../api/tmdb';
import { useAppStore } from '../stores/appStore';
import { useHistoryStore } from '../stores/historyStore';
import { VideoPlayer } from '../components/VideoPlayer';
import { Skeleton } from '../components/Skeleton';
import { ArrowLeft, Heart, Calendar, Clock, Film, Star, User, Play, WifiOff } from 'lucide-react';

export default function MediaDetail() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  const id = window.location.pathname.split('/media/')[1]?.split('?')[0];
  const type = params.get('type') || 'movie';
  const autoPlay = params.get('autoPlay') === 'true';

  const [movie, setMovie] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);
  const [isFavAnimating, setIsFavAnimating] = useState(false);

  const isFavorite = useAppStore(s => s.isFavorite(Number(id)));
  const toggleFavorite = useAppStore(s => s.toggleFavorite);
  const getHistoryItem = useHistoryStore(s => s.getHistoryItem);
  const abortRef = useRef(null);

  // Read saved watch position (season, episode, timestamp) from device storage
  const savedHistory = useMemo(() => getHistoryItem(id), [id, getHistoryItem]);

  useEffect(() => {
    if (!id) return;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    setMovie(null);

    fetchMovieDetails(Number(id), type, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          if (data) setMovie(data);
          else setError('Unable to load details.');
          setLoading(false);
        }
      })
      .catch(err => {
        if (err?.name !== 'AbortError') {
          setError('An unexpected error occurred.');
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [id, type]);

  const handleFav = () => {
    if (movie) {
      setIsFavAnimating(true);
      toggleFavorite(movie);
      setTimeout(() => setIsFavAnimating(false), 400);
    }
  };

  const handleBack = () => {
    if (isPlaying) {
      setIsPlaying(false);
    } else if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  const backdropUrl = useMemo(() => {
    if (!movie) return null;
    return getImageUrl(movie.backdrop_path || movie.poster_path, 'w780');
  }, [movie]);

  const imdbId = movie?.imdb_id || movie?.external_ids?.imdb_id || undefined;

  const isAnime = useMemo(() => {
    if (!movie) return false;
    const hasAnimation = movie.genres?.some(g => g.id === 16);
    const isJapan = movie.origin_country?.includes('JP') ||
      movie.production_countries?.some(c => c.iso_3166_1 === 'JP');
    return hasAnimation && isJapan;
  }, [movie]);

  // Loading / Error states
  if (loading || !movie) {
    return (
      <div style={{ background: theme.colors.bg, minHeight: '100vh' }}>
        {/* Nav */}
        <div className="detail-nav" style={{ paddingTop: 'env(safe-area-inset-top, 12px)' }}>
          <button onClick={handleBack} style={{ background: 'rgba(0,0,0,0.3)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ArrowLeft size={20} color="#fff" />
          </button>
        </div>

        {error ? (
          <div className="empty-state" style={{ marginTop: 60 }}>
            <WifiOff size={48} style={{ opacity: 0.4, marginBottom: 12, color: theme.colors.textPrimary }} />
            <span style={{ fontSize: 18, fontWeight: 700, color: theme.colors.textPrimary }}>
              {error}
            </span>
            <button
              onClick={() => window.location.reload()}
              style={{
                marginTop: 16, padding: '12px 30px', borderRadius: 25,
                background: theme.colors.accent, color: '#000',
                fontWeight: 700, fontSize: 15,
              }}
            >Retry</button>
          </div>
        ) : (
          <div style={{ padding: 20 }}>
            <Skeleton width="100%" height={220} borderRadius={0} />
            <Skeleton width="100%" height={54} borderRadius={0} style={{ marginTop: 0 }} />
            <div style={{ padding: '20px 0', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Skeleton width={200} height={36} />
              <Skeleton width="100%" height={18} />
              <Skeleton width="100%" height={80} />
            </div>
          </div>
        )}
      </div>
    );
  }

  const posterUrl = getImageUrl(movie.poster_path, 'w500');
  const title = movie.title || movie.name;
  const year = (movie.release_date || movie.first_air_date || '').split('-')[0];
  const rating = movie.vote_average?.toFixed(1);
  const runtime = type === 'tv'
    ? `${movie.number_of_seasons || 1} Seasons`
    : `${movie.runtime || '?'} min`;
  const genre = movie.genres?.[0]?.name || 'Drama';

  return (
    <div style={{ background: theme.colors.bg, minHeight: '100vh', position: 'relative' }}>
      {/* Blurred backdrop */}
      {backdropUrl && (
        <div className="detail-backdrop">
          <img src={backdropUrl} alt="" />
          <div style={{
            position: 'absolute', inset: 0,
            background: isDark ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.75)',
          }} />
        </div>
      )}

      {/* Nav */}
      <div className="detail-nav animate-fadeInDown" style={{
        paddingTop: 'max(env(safe-area-inset-top, 12px), 12px)',
        background: 'transparent',
      }}>
        <button onClick={handleBack} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <ArrowLeft size={20} color="#fff" />
        </button>
        <button
          onClick={handleFav}
          className={isFavAnimating ? 'animate-heartBeat' : ''}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <Heart
            size={20}
            color={isFavorite ? theme.colors.accent : '#fff'}
            fill={isFavorite ? theme.colors.accent : 'none'}
          />
        </button>
      </div>

      {/* Content */}
      <div style={{ paddingBottom: 120 }}>
        {/* Player or Poster */}
        {isPlaying ? (
          <div className="animate-fadeIn">
            <VideoPlayer
              tmdbId={movie.id}
              imdbId={imdbId}
              mediaType={type}
              isAnime={isAnime}
              seasons={movie.seasons}
              title={title}
              posterPath={movie.poster_path}
              accentColor={theme.colors.accent}
              initialSeason={savedHistory?.seasonNumber ?? 1}
              initialEpisode={savedHistory?.episodeNumber ?? 1}
            />
          </div>
        ) : (
          <div className="animate-fadeIn" style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            padding: '0 40px',
          }}>
            {posterUrl && (
              <img
                src={posterUrl}
                alt={title}
                style={{
                  width: '55vw', maxWidth: 240,
                  borderRadius: 20,
                  boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
                }}
              />
            )}
            <h1 style={{
              color: theme.colors.textPrimary,
              fontSize: 28, fontWeight: 900,
              fontFamily: theme.typography.fontFamily.bodyBold,
              textAlign: 'center',
              marginTop: 24, letterSpacing: 0.5,
            }}>{title}</h1>
          </div>
        )}

        {/* Info */}
        <div style={{ padding: '28px 20px 40px' }}>
          {/* Title below player */}
          {isPlaying && (
            <h2 style={{
              color: theme.colors.textPrimary,
              fontSize: 22, fontWeight: 700,
              textAlign: 'center',
              marginBottom: 8,
            }}>{title}</h2>
          )}

          {/* Meta row */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexWrap: 'wrap', gap: 8, marginBottom: 24,
            marginTop: isPlaying ? 8 : 0,
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: theme.colors.textPrimary }}>
              <Calendar size={14} style={{ opacity: 0.8 }} /> {year || 'N/A'}
            </span>
            <span style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.3 }}>|</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: theme.colors.textPrimary }}>
              <Clock size={14} style={{ opacity: 0.8 }} /> {runtime}
            </span>
            <span style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.3 }}>|</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: theme.colors.textPrimary }}>
              <Film size={14} style={{ opacity: 0.8 }} /> {genre}
            </span>
            <span style={{ color: theme.colors.textPrimary, fontSize: 12, opacity: 0.3 }}>|</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#FF9500', fontWeight: 700 }}>
              <Star size={14} fill="#FF9500" stroke="#FF9500" /> {rating || '0.0'}
            </span>
          </div>

          {/* Play button */}
          {!isPlaying && (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 36 }}>
              <button
                onClick={() => setIsPlaying(true)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '14px 36px', borderRadius: 30,
                  background: theme.colors.accent,
                  color: '#FFF', fontSize: 16, fontWeight: 700,
                  boxShadow: `0 8px 32px ${theme.colors.accent}44`,
                }}
              >
                <Play size={18} fill="#FFF" /> Play
              </button>
            </div>
          )}

          {/* Storyline */}
          {movie.overview && (
            <div style={{ marginBottom: 28 }}>
              <h3 style={{
                color: theme.colors.textPrimary, fontSize: 18, fontWeight: 700,
                marginBottom: 12,
              }}>Story Line</h3>
              <p style={{
                color: theme.colors.textSecondary, fontSize: 14, lineHeight: 1.7,
                display: isOverviewExpanded ? 'block' : '-webkit-box',
                WebkitLineClamp: isOverviewExpanded ? 'unset' : 4,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}>
                {movie.overview}
              </p>
              {movie.overview.length > 150 && (
                <button
                  onClick={() => setIsOverviewExpanded(!isOverviewExpanded)}
                  style={{
                    marginTop: 4, fontSize: 14, fontWeight: 700,
                    color: theme.colors.textPrimary,
                  }}
                >{isOverviewExpanded ? 'Less' : 'More'}</button>
              )}
            </div>
          )}

          {/* Cast */}
          {movie.credits?.cast?.length > 0 && (
            <div style={{ marginLeft: -20, marginRight: -20 }}>
              <h3 style={{
                color: theme.colors.textPrimary, fontSize: 20, fontWeight: 700,
                marginBottom: 16, marginLeft: 20,
              }}>Cast & Crew</h3>
              <div className="cast-scroll">
                {movie.credits.cast.slice(0, 12).map(person => {
                  const img = getImageUrl(person.profile_path, 'w185');
                  return (
                    <div key={person.id} className="cast-card">
                      <div className="cast-img">
                        {img ? (
                          <img src={img} alt={person.name} loading="lazy" />
                        ) : (
                          <div style={{
                            width: '100%', height: '100%',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',
                            color: theme.colors.textMuted
                          }}>
                            <User size={24} style={{ opacity: 0.6 }} />
                          </div>
                        )}
                      </div>
                      <div className="cast-name" style={{ color: theme.colors.textPrimary }}>
                        {person.name}
                      </div>
                      <div className="cast-role" style={{ color: theme.colors.textSecondary }}>
                        {person.character}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
