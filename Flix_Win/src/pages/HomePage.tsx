import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { discoverMovies, fetchTrendingMovies, Movie } from '../api/tmdb';

// ── Module-level cache ────────────────────────────────────────────────────────
// Persists across React Router navigations (component unmount/remount).
// Only cleared when the JS module unloads (app close / hard reload).
const homeCache: {
  trending: Movie[];
  recommended: Movie[];
  discover: Movie[];
} = { trending: [], recommended: [], discover: [] };

export function HomePage() {
  const [trending, setTrending] = useState<Movie[]>(homeCache.trending);
  const [recommended, setRecommended] = useState<Movie[]>(homeCache.recommended);
  const [discover, setDiscover] = useState<Movie[]>(homeCache.discover);
  const navigate = useNavigate();

  const [currentHeroIndex, setCurrentHeroIndex] = useState(0);

  // Fisher-Yates shuffle
  const shuffle = <T,>(arr: T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const randPage = (max = 20) => Math.floor(Math.random() * max) + 1;

  const loadRandomData = () => {
    fetchTrendingMovies(randPage(15)).then(data => {
      const result = shuffle(data).slice(0, 20);
      homeCache.trending = result;
      setTrending(result);
    });

    discoverMovies([], randPage(20)).then(data => {
      const result = shuffle(data).slice(0, 20);
      homeCache.recommended = result;
      setRecommended(result);
    });

    discoverMovies([], randPage(20)).then(data => {
      const result = shuffle(data).slice(0, 20);
      homeCache.discover = result;
      setDiscover(result);
    });
  };

  useEffect(() => {
    // Only fetch if cache is empty (first load after app start / hard reload)
    if (homeCache.trending.length === 0) {
      loadRandomData();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        loadRandomData();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (trending.length === 0) return;
    const interval = setInterval(() => {
      setCurrentHeroIndex(prev => (prev + 1) % 5);
    }, 6000);
    return () => clearInterval(interval);
  }, [trending]);

  const heroMovies = trending.slice(0, 5);
  const heroMovie = heroMovies[currentHeroIndex] || null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      style={{ paddingBottom: 100 }}
    >
      {/* Hero Section */}
      {heroMovie && (
        <div style={{ position: 'relative', width: '100%', height: '60vh', minHeight: 400, overflow: 'hidden', marginTop: 60 }}>
          <AnimatePresence mode="wait">
            <motion.div
              key={heroMovie.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5 }}
              style={{ position: 'absolute', inset: 0 }}
            >
              <img
                src={`https://image.tmdb.org/t/p/original${heroMovie.backdrop_path}`}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                alt={heroMovie.title || heroMovie.name}
              />
              <div style={{
                position: 'absolute', inset: 0,
                background: 'linear-gradient(to top, var(--bg-color) 0%, transparent 100%)'
              }} />
              <div style={{ position: 'absolute', bottom: 60, left: 40, right: 40 }}>
                <h1 style={{ fontSize: '3rem', marginBottom: 16 }}>{heroMovie.title || heroMovie.name}</h1>
                <p style={{ maxWidth: 600, color: 'var(--text-secondary)', marginBottom: 24, fontSize: '1.1rem', lineHeight: 1.5 }}>
                  {heroMovie.overview.length > 150 ? heroMovie.overview.substring(0, 150) + '...' : heroMovie.overview}
                </p>
                <button
                  onClick={() => navigate(`/media/${heroMovie.media_type || 'movie'}/${heroMovie.id}`)}
                  style={{ padding: '12px 32px', fontSize: 18, borderRadius: 24, backgroundColor: 'var(--accent)', color: 'white', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'bold' }}
                >
                  <Play fill="white" size={20} /> Play Now
                </button>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Dots Indicator */}
          <div style={{ position: 'absolute', bottom: 24, left: 40, display: 'flex', gap: 8, zIndex: 10 }}>
            {heroMovies.map((_, index) => (
              <div
                key={index}
                onClick={() => setCurrentHeroIndex(index)}
                style={{
                  height: 8,
                  width: currentHeroIndex === index ? 32 : 8,
                  borderRadius: 4,
                  backgroundColor: 'rgba(255,255,255,0.3)',
                  transition: 'width 0.3s ease',
                  cursor: 'pointer',
                  overflow: 'hidden',
                  position: 'relative'
                }}
              >
                {currentHeroIndex === index && (
                  <motion.div
                    key={`progress-${index}`}
                    initial={{ width: '0%' }}
                    animate={{ width: '100%' }}
                    transition={{ duration: 6, ease: 'linear' }}
                    style={{
                      height: '100%',
                      backgroundColor: 'var(--accent)',
                      borderRadius: 4
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ padding: '0 40px' }}>
        <MovieRow title="Trending Now" movies={trending.slice(1)} />
        <MovieRow title="Recommended For You" movies={recommended} />
        <MovieRow title="Discover" movies={discover} />
      </div>
    </motion.div>
  );
}

function MovieRow({ title, movies }: { title: string, movies: Movie[] }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 0);
      setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth);
    }
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener('resize', checkScroll);
    return () => window.removeEventListener('resize', checkScroll);
  }, [movies]);

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const { clientWidth } = scrollRef.current;
      const scrollAmount = direction === 'left' ? -clientWidth + 100 : clientWidth - 100;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  return (
    <div style={{ marginTop: 32 }}>
      <h2 style={{ fontSize: '1.5rem', marginBottom: 16, fontWeight: 600 }}>{title}</h2>
      <div
        style={{ position: 'relative' }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {isHovered && canScrollLeft && (
          <button
            onClick={() => scroll('left')}
            style={{ position: 'absolute', left: -20, top: '50%', transform: 'translateY(-50%) translateY(-8px)', zIndex: 10, width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(0,0,0,0.8)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}
          >
            <ChevronLeft size={28} />
          </button>
        )}

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          style={{
            display: 'flex', overflowX: 'auto', gap: 16, paddingBottom: 16,
            scrollBehavior: 'smooth',
            // Promote to own GPU layer for jank-free scrolling
            willChange: 'transform',
            contain: 'layout style',
          }}
        >
          {movies.map(movie => (
            <Link to={`/media/${movie.media_type || 'movie'}/${movie.id}`} key={movie.id} style={{ textDecoration: 'none' }}>
              <div style={{
                width: 160, flexShrink: 0, cursor: 'pointer',
                // Pure CSS hover — runs on compositor thread, zero JS overhead
                transition: 'transform 0.18s ease',
              }}
                onMouseEnter={e => (e.currentTarget as HTMLDivElement).style.transform = 'scale(1.05)'}
                onMouseLeave={e => (e.currentTarget as HTMLDivElement).style.transform = 'scale(1)'}
              >
                <img
                  src={`https://image.tmdb.org/t/p/w342${movie.poster_path}`}
                  alt={movie.title || movie.name}
                  loading="lazy"
                  decoding="async"
                  style={{ width: '100%', height: 240, objectFit: 'cover', borderRadius: 12, transform: 'translateZ(0)' }}
                />
                <h3 style={{ fontSize: '0.9rem', marginTop: 8, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {movie.title || movie.name}
                </h3>
              </div>
            </Link>
          ))}
        </div>

        {isHovered && canScrollRight && (
          <button
            onClick={() => scroll('right')}
            style={{ position: 'absolute', right: -20, top: '50%', transform: 'translateY(-50%) translateY(-8px)', zIndex: 10, width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(0,0,0,0.8)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}
          >
            <ChevronRight size={28} />
          </button>
        )}
      </div>
    </div>
  );
}
