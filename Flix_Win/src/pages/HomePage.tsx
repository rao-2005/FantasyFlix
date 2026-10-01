import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { discoverMovies, fetchTrendingMovies, Movie } from '../api/tmdb';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';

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
  // Stable reference — inline trending.slice(1) would defeat MovieRow's memo
  // (hero rotation re-renders HomePage every 6s)
  const trendingRow = React.useMemo(() => trending.slice(1), [trending]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      style={{ paddingBottom: 100 }}
    >
      {/* Hero Section */}
      {heroMovie && (
        <div style={{ position: 'relative', width: '100%', height: '60vh', minHeight: 400, overflow: 'hidden', marginTop: 100 }}>
          <AnimatePresence mode="wait">
            <motion.div
              key={heroMovie.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              style={{ position: 'absolute', inset: 0 }}
            >
              {/* w1280 not original: original is 3–6MB / ~4K — big decode spike
                  and VRAM per 6s rotation. 1280 is indistinguishable at 60vh. */}
              <img
                src={`https://image.tmdb.org/t/p/w1280${heroMovie.backdrop_path}`}
                decoding="async"
                style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 15%' }}
                alt={heroMovie.title || heroMovie.name}
              />
              <div className="hero-aura" />
              <div style={{ position: 'absolute', bottom: 60, left: 40, right: 40 }}>
                <motion.h1
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                  style={{ fontSize: '3rem', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
                >
                  {heroMovie.title || heroMovie.name}
                </motion.h1>
                <motion.p
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  style={{ maxWidth: 600, color: 'var(--text-secondary)', marginBottom: 24, fontSize: '1.1rem', lineHeight: 1.5 }}
                >
                  {heroMovie.overview.length > 150 ? heroMovie.overview.substring(0, 150) + '...' : heroMovie.overview}
                </motion.p>
                <motion.button
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  className="btn-primary"
                  onClick={() => navigate(`/media/${heroMovie.media_type || 'movie'}/${heroMovie.id}`)}
                  style={{ padding: '12px 32px', fontSize: 18, borderRadius: 24, backgroundColor: 'var(--accent)', color: 'white', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'bold' }}
                >
                  <Play fill="white" size={20} /> Play Now
                </motion.button>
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

      <div style={{ padding: '0 40px', marginTop: trending.length === 0 ? 120 : 0 }}>
        <ContinueWatchingRow />
        <MovieRow title="Trending Now" movies={trendingRow} loading={trending.length === 0} index={0} />
        <MovieRow title="Recommended For You" movies={recommended} loading={recommended.length === 0} index={1} />
        <MovieRow title="Discover" movies={discover} loading={discover.length === 0} index={2} />
      </div>
    </motion.div>
  );
}

function MovieRowInner({ title, movies, loading, index = 0 }: { title: string, movies: Movie[], loading?: boolean, index?: number }) {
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
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.15 + index * 0.12, ease: [0.22, 1, 0.36, 1] }}
      style={{ marginTop: 32 }}
    >
      <h2 style={{ fontSize: '1.5rem', marginBottom: 16, fontWeight: 600 }}>{title}</h2>
      <div
        style={{ position: 'relative' }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {isHovered && canScrollLeft && (
          <button
            onClick={() => scroll('left')}
            style={{ position: 'absolute', left: -20, top: '46%', transform: 'translateY(-50%)', zIndex: 20, width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(0,0,0,0.8)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}
          >
            <ChevronLeft size={28} />
          </button>
        )}

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          style={{
            display: 'flex',
            overflowX: 'auto',
            gap: 16,
            paddingTop: 24,
            paddingBottom: 24,
            paddingLeft: 8,
            paddingRight: 8,
            marginTop: -20,
            marginBottom: -12,
            marginLeft: -8,
            marginRight: -8,
            scrollBehavior: 'smooth',
          }}
        >
          {loading
            ? Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton-tile" />)
            : movies.map(movie => (
            <Link to={`/media/${movie.media_type || 'movie'}/${movie.id}`} key={movie.id} style={{ textDecoration: 'none', display: 'block', flexShrink: 0 }}>
              <div className="poster-tile">
                <img
                  src={`https://image.tmdb.org/t/p/w342${movie.poster_path}`}
                  alt={movie.title || movie.name}
                  loading="lazy"
                  decoding="async"
                />
                <h3>{movie.title || movie.name}</h3>
              </div>
            </Link>
          ))}
        </div>

        {isHovered && canScrollRight && (
          <button
            onClick={() => scroll('right')}
            style={{ position: 'absolute', right: -20, top: '46%', transform: 'translateY(-50%)', zIndex: 20, width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(0,0,0,0.8)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}
          >
            <ChevronRight size={28} />
          </button>
        )}
      </div>
    </motion.div>
  );
}

// Memoized: hero rotation re-renders HomePage every 6s; rows haven't changed
// and re-rendering 60 poster tiles each cycle is the main nav-lag source.
const MovieRow = React.memo(MovieRowInner);
