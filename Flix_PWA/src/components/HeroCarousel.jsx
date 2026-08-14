import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { getImageUrl, fetchMovieDetails } from '../api/tmdb';
import { useTheme } from '../hooks/useTheme';

export function HeroCarousel({ movies = [] }) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentDetails, setCurrentDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const navigate = useNavigate();
  const theme = useTheme();
  const scrollRef = useRef(null);
  const isInteracting = useRef(false);
  const autoScrollTimer = useRef(null);

  const slides = useMemo(() => movies.slice(0, 6), [movies]);

  const ITEM_WIDTH = Math.min(window.innerWidth * 0.65, 260);
  const ITEM_HEIGHT = ITEM_WIDTH * 1.4;
  const paddingLeftRight = (window.innerWidth - ITEM_WIDTH) / 2;

  // Sync scroll position when index changes
  const scrollToActive = (index) => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        left: index * ITEM_WIDTH,
        behavior: 'smooth',
      });
    }
  };

  // Autoplay loop
  const startAutoplay = () => {
    if (autoScrollTimer.current) clearInterval(autoScrollTimer.current);
    autoScrollTimer.current = setInterval(() => {
      if (isInteracting.current || slides.length <= 1) return;
      setCurrentIndex((prev) => {
        const next = (prev + 1) % slides.length;
        scrollToActive(next);
        return next;
      });
    }, 5000);
  };

  useEffect(() => {
    startAutoplay();
    return () => {
      if (autoScrollTimer.current) clearInterval(autoScrollTimer.current);
    };
  }, [slides]);

  // Fetch details for the current active slide to show runtime and genre
  useEffect(() => {
    const currentMovie = slides[currentIndex];
    if (!currentMovie) return;

    let isMounted = true;
    setDetailsLoading(true);

    fetchMovieDetails(currentMovie.id, currentMovie.media_type || 'movie')
      .then((data) => {
        if (isMounted && data) {
          setCurrentDetails(data);
        }
      })
      .finally(() => {
        if (isMounted) setDetailsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [currentIndex, slides]);

  const handleScroll = (e) => {
    const scrollLeft = e.target.scrollLeft;
    // Calculate index based on how much was scrolled
    const index = Math.round(scrollLeft / ITEM_WIDTH);
    if (index >= 0 && index < slides.length && index !== currentIndex) {
      setCurrentIndex(index);
    }
  };

  const handleTouchStart = () => {
    isInteracting.current = true;
    if (autoScrollTimer.current) clearInterval(autoScrollTimer.current);
  };

  const handleTouchEnd = () => {
    isInteracting.current = false;
    startAutoplay();
  };

  if (slides.length === 0) return null;

  const currentMovie = slides[currentIndex];
  const year = currentMovie?.release_date
    ? currentMovie.release_date.substring(0, 4)
    : currentMovie?.first_air_date
      ? currentMovie.first_air_date.substring(0, 4)
      : '2026';

  const formatRuntime = (mins) => {
    if (!mins) return 'N/A';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const getRuntime = () => {
    if (!currentDetails) return '...';
    if (currentMovie.media_type === 'tv') {
      return formatRuntime(currentDetails.episode_run_time?.[0] || currentDetails.runtime);
    }
    return formatRuntime(currentDetails.runtime);
  };

  const getGenre = () => {
    if (!currentDetails) return 'Loading...';
    return currentDetails.genres?.[0]?.name || 'Action';
  };

  const isDark = theme.id !== 'light';

  return (
    <div className="hero-carousel-container" style={{ width: '100%', overflow: 'hidden', paddingBottom: 16 }}>
      {/* Horizontal scrolling poster carousel */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleTouchStart}
        onMouseUp={handleTouchEnd}
        style={{
          display: 'flex',
          overflowX: 'auto',
          scrollSnapType: 'x mandatory',
          paddingLeft: `${paddingLeftRight}px`,
          paddingRight: `${paddingLeftRight}px`,
          gap: 0,
          scrollBehavior: 'smooth',
          scrollbarWidth: 'none',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {slides.map((movie, index) => {
          const posterUrl = getImageUrl(movie.poster_path || movie.backdrop_path, 'w500');
          const isActive = index === currentIndex;
          const scale = isActive ? 1 : 0.85;

          return (
            <div
              key={movie.id}
              style={{
                width: `${ITEM_WIDTH}px`,
                flexShrink: 0,
                scrollSnapAlign: 'center',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
                transform: `scale(${scale})`,
              }}
              onClick={() => {
                if (isActive) {
                  navigate(`/media/${movie.id}?type=${movie.media_type || 'movie'}`);
                } else {
                  scrollToActive(index);
                  setCurrentIndex(index);
                }
              }}
            >
              <div
                style={{
                  width: `${ITEM_WIDTH}px`,
                  height: `${ITEM_HEIGHT}px`,
                  borderRadius: 24,
                  overflow: 'hidden',
                  boxShadow: isActive ? '0 12px 30px rgba(0,0,0,0.4)' : '0 6px 15px rgba(0,0,0,0.2)',
                  transition: 'box-shadow 0.4s',
                }}
              >
                <img
                  src={posterUrl}
                  alt={movie.title || movie.name}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Dots and Metadata below */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: 16, padding: '0 20px' }}>
        {/* Dynamic sliding dots */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
          {slides.map((_, i) => {
            const isActive = i === currentIndex;
            return (
              <div
                key={i}
                style={{
                  width: isActive ? 20 : 6,
                  height: 6,
                  borderRadius: 3,
                  background: isActive ? theme.colors.accent : theme.colors.border,
                  transition: 'all 0.3s ease',
                  cursor: 'pointer',
                }}
                onClick={() => {
                  scrollToActive(i);
                  setCurrentIndex(i);
                }}
              />
            );
          })}
        </div>

        {/* Metadata display */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
          <div style={{ fontSize: 14, fontWeight: '600', color: theme.colors.textSecondary, marginBottom: 8 }}>
            {year}
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: '900',
              letterSpacing: 1,
              marginBottom: 16,
              color: theme.colors.textPrimary,
              textAlign: 'center',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              maxWidth: '90%',
            }}
          >
            {currentMovie?.title || currentMovie?.name}
          </div>

          <div style={{ display: 'flex', gap: 12 }}>
            <div
              style={{
                padding: '6px 16px',
                borderRadius: 20,
                background: isDark ? '#1A1A1A' : theme.colors.elevated,
                fontSize: 12,
                fontWeight: '600',
                color: isDark ? '#FFFFFF' : theme.colors.textPrimary,
              }}
            >
              {getGenre()}
            </div>
            <div
              style={{
                padding: '6px 16px',
                borderRadius: 20,
                background: isDark ? '#1A1A1A' : theme.colors.elevated,
                fontSize: 12,
                fontWeight: '600',
                color: isDark ? '#FFFFFF' : theme.colors.textPrimary,
              }}
            >
              {getRuntime()}
            </div>
            <div
              style={{
                padding: '6px 16px',
                borderRadius: 20,
                background: isDark ? '#1A1A1A' : theme.colors.elevated,
                fontSize: 12,
                fontWeight: '600',
                color: isDark ? '#FFFFFF' : theme.colors.textPrimary,
              }}
            >
              ⭐️ {currentMovie?.vote_average?.toFixed(1) || '0.0'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
