import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Info, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { discoverMovies, fetchTrendingMovies, fetchMovieDetails, fetchRegionalHero, Movie } from '../api/tmdb';
import { useRegionStore, resolveRegion } from '../store/regionStore';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';
import { FavoriteToggleButton } from '../components/ui/FavoriteToggleButton';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { useFavoritesStore } from '../store/favoritesStore';
import { useHistoryStore, historyMatches } from '../store/historyStore';
import { useOfflineFirst } from '../components/downloads/helpers';
import { normalizeServer } from '../constants/providers';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';
import { fxDelay, scrollBehavior, useEffectsStore } from '../store/effectsStore';
import { usesTmdb } from '../types/media';

// ── Module-level session cache (cleared on hard reload / app restart) ──────────
const homeCache: {
  trending: Movie[];
  /** Region-tailored banner picks, keyed by country so a changed region refetches. */
  regional: { country: string; items: Movie[] } | null;
  recommended: Movie[];
  discover: Movie[];
} = { trending: [], regional: null, recommended: [], discover: [] };

// ── Persistent recommendation cache (localStorage) ───────────────────────────
const REC_CACHE_KEY = 'ff_home_recommended_v1';
const REC_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function loadRecCache(): Movie[] | null {
  try {
    const raw = localStorage.getItem(REC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.ts || !parsed?.items?.length) return null;
    if (Date.now() - parsed.ts > REC_CACHE_TTL_MS) return null;
    return parsed.items as Movie[];
  } catch { return null; }
}

function saveRecCache(items: Movie[]) {
  try { localStorage.setItem(REC_CACHE_KEY, JSON.stringify({ ts: Date.now(), items })); } catch {}
}

/** Forget the cached region-tailored banner picks, so a changed region setting refetches. */
export function clearRegionalCache() {
  homeCache.regional = null;
}

export function clearRecommendationCache() {
  try { localStorage.removeItem(REC_CACHE_KEY); } catch {}
  homeCache.recommended = [];
}

export function HomePage() {
  const [trending, setTrending] = useState<Movie[]>(homeCache.trending);
  const [recommended, setRecommended] = useState<Movie[]>(homeCache.recommended);
  const [discover, setDiscover] = useState<Movie[]>(homeCache.discover);
  const regionMode = useRegionStore(s => s.mode);
  const regionCountry = useRegionStore(s => s.country);
  const region = React.useMemo(() => resolveRegion(regionMode, regionCountry), [regionMode, regionCountry]);
  const [regional, setRegional] = useState<Movie[]>(
    homeCache.regional && homeCache.regional.country === region ? homeCache.regional.items : [],
  );
  const [currentHeroIndex, setCurrentHeroIndex] = useState(0);
  const [isHeroHovered, setIsHeroHovered] = useState(false);
  const navigate = useNavigate();
  const playOfflineIfAvailable = useOfflineFirst();

  /**
   * "Watch Now" goes straight to the player, resuming where you left off if this title is in
   * your history (and starting at S1E1 / the beginning if not). The details page is the
   * "Details" button's job; this used to send both buttons to the same place.
   */
  const playHero = async (m: Movie) => {
    const type: 'movie' | 'tv' = (m.media_type as 'movie' | 'tv') || (m.first_air_date || m.name ? 'tv' : 'movie');
    const title = m.title || m.name || '';
    const hist = useHistoryStore.getState().history.find(h => historyMatches(h, m.id, title, type));

    const season = type === 'tv' ? (hist?.seasonNumber || 1) : undefined;
    const episode = type === 'tv' ? (hist?.episodeNumber || 1) : undefined;
    const finished = !!hist && hist.duration > 0 && hist.progress / hist.duration >= 0.95;
    const progress = hist && hist.progress > 5 && !finished ? Math.floor(hist.progress) : 0;
    // A downloaded copy always wins over streaming.
    if (await playOfflineIfAvailable(
      { ids: [m.id, (m as any).imdb_id], title, type, season, episode },
      progress,
    )) return;

    const server = normalizeServer(hist?.selectedProviderId);
    const imdbId = typeof m.id === 'string' && String(m.id).startsWith('tt') ? String(m.id) : (m as any).imdb_id;

    const params = new URLSearchParams();
    if (type === 'tv') { params.set('season', String(season)); params.set('episode', String(episode)); }
    if (imdbId) params.set('imdbId', imdbId);
    params.set('server', server);
    if (hist?.selectedMirror && hist.selectedMirror > 0) params.set('mirror', String(hist.selectedMirror));
    if (hist?.selectedLanguage) { params.set('lang', hist.selectedLanguage); params.set('language', hist.selectedLanguage); }
    if (progress > 0) params.set('progress', String(progress));

    navigate(`/play/${type}/${m.id}?${params.toString()}`, {
      state: {
        title,
        poster: m.poster_path || '',
        backdrop: m.backdrop_path || '',
        imdbId,
        server,
        providerId: server,
        mirror: hist?.selectedMirror ?? 0,
        selectedLanguage: hist?.selectedLanguage,
        language: hist?.selectedLanguage,
        progress,
      },
    });
  };
  const systemReducedMotion = useReducedMotion();
  const effectsEnabled = useEffectsStore((s) => s.enabled);
  const prefersReduced = systemReducedMotion || !effectsEnabled;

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

  // ── History-based smart recommendations ──────────────────────────────────────
  // Gather genre IDs from the user's watch history (last 20 items). If history
  // exists, fetch discover with those genres. For new users fall back to random.
  const loadRecommended = async (forceRefresh = false) => {
    // 1. Check localStorage cache first (skip if forceRefresh)
    if (!forceRefresh) {
      const cached = loadRecCache();
      if (cached) {
        homeCache.recommended = cached;
        setRecommended(cached);
        return;
      }
    }

    // 2. Extract genre IDs from watch history (use freshest state)
    const historyItems = useHistoryStore.getState().history.slice(0, 20);
    let genreIds: number[] = [];

    if (historyItems.length > 0) {
      // Fetch details for up to 5 recent history items in parallel to get their genres
      const detailResults = await Promise.allSettled(
        // Anime is excluded: these are TMDB lookups, and an anime's id is a
        // MyAnimeList id. TMDB would resolve it to an unrelated title rather
        // than failing, quietly seeding the recommendations with wrong genres.
        historyItems
          .filter((h) => usesTmdb(h.type))
          .slice(0, 5)
          .map((h) => fetchMovieDetails(Number(h.id), h.type as 'movie' | 'tv').catch(() => null))
      );
      const genreSet = new Set<number>();
      for (const r of detailResults) {
        if (r.status === 'fulfilled' && r.value?.genres) {
          r.value.genres.forEach((g: any) => genreSet.add(g.id));
        }
      }
      genreIds = [...genreSet].slice(0, 4); // up to 4 genres for the OR query
    }

    // 3. Fetch with genres (or random for new users)
    const page = randPage(10);
    const data = await discoverMovies(genreIds.length > 0 ? genreIds : [], page);
    const result = shuffle(data).slice(0, 20);
    homeCache.recommended = result;
    setRecommended(result);
    saveRecCache(result);
  };

  const loadRandomData = () => {
    // The banner is built from the regional picks blended with trending, and those picks are
    // cached per country — so refreshing trending alone left the banner showing exactly what it
    // showed before. Drop the regional cache and pull it again for whatever the region setting
    // currently resolves to (a country, auto-detected, or none), then start the banner over.
    homeCache.regional = null;
    const currentRegion = resolveRegion(
      useRegionStore.getState().mode,
      useRegionStore.getState().country,
    );
    if (currentRegion) {
      fetchRegionalHero(currentRegion)
        .then(items => {
          homeCache.regional = { country: currentRegion, items };
          setRegional(items);
        })
        .catch(() => { /* worldwide picks stay */ });
    } else {
      setRegional([]);
    }
    setCurrentHeroIndex(0);

    fetchTrendingMovies(randPage(15)).then(data => {
      const result = shuffle(data).slice(0, 20);
      homeCache.trending = result;
      setTrending(result);
    });

    loadRecommended();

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
    } else if (homeCache.recommended.length === 0) {
      // Trending cached but recs missing (e.g. after reset)
      loadRecommended();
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

  // Tailor the banner to the viewer's country. Nothing here can empty it: with no region, a
  // failed request, or too few local titles, the standard worldwide picks are shown unchanged.
  useEffect(() => {
    if (!region) { setRegional([]); return; }
    if (homeCache.regional?.country === region) { setRegional(homeCache.regional.items); return; }
    const ctl = new AbortController();
    fetchRegionalHero(region, ctl.signal)
      .then(items => {
        homeCache.regional = { country: region, items };
        setRegional(items);
      })
      .catch(() => { /* standard picks stay */ });
    return () => ctl.abort();
  }, [region]);

  // Banner: a local title leads, then worldwide trending, with up to four local ones in the mix.
  // Fewer than three local titles is not worth tailoring, so then it is the standard picks.
  const heroMovies = React.useMemo(() => {
    const standard = trending.slice(0, 7);
    if (regional.length < 3) return standard;
    const local = regional.slice(0, 4);
    const seen = new Set(local.map(m => `${m.media_type}:${m.id}`));
    const global = trending.filter(m => !seen.has(`${m.media_type}:${m.id}`)).slice(0, 7 - local.length);
    const mixed: Movie[] = [];
    for (let i = 0; i < Math.max(local.length, global.length); i++) {
      if (local[i]) mixed.push(local[i]);
      if (global[i]) mixed.push(global[i]);
    }
    return mixed.slice(0, 7);
  }, [trending, regional]);
  const heroMovie = heroMovies[currentHeroIndex % Math.max(1, heroMovies.length)] || null;
  // Stable reference — memoized row won't re-render on hero rotation
  const trendingRow = React.useMemo(() => trending.slice(1), [trending]);

  // Robust JS-based auto-advance timer decoupled from CSS animation cycles
  // (Prevents runaway re-renders when macOS "Reduce Motion" shortens CSS animations to 0.01ms)
  useEffect(() => {
    if (heroMovies.length <= 1 || isHeroHovered) return;
    const timer = setInterval(() => {
      setCurrentHeroIndex((prev) => (prev + 1) % heroMovies.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [heroMovies.length, isHeroHovered, currentHeroIndex]);

  return (
    <div className="page-container">
      {/* ── Full-Bleed Cinematic Hero Section (~70vh) ── */}
      {/*
        * Placeholder while the banner is still being fetched. It occupies the hero's exact box, so
        * the rows below start where they will stay instead of being pushed down when the banner
        * lands — the jump that made Continue Watching appear at the top and then drop.
        */}
      {!heroMovie && (
        <section
          aria-hidden="true"
          style={{
            position: 'relative',
            width: '100%',
            height: '70vh',
            minHeight: 520,
            maxHeight: 760,
            overflow: 'hidden',
            background: 'linear-gradient(180deg, rgba(21,18,31,0.55) 0%, var(--void) 92%)',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 'clamp(24px, 5vw, 76px)',
              bottom: 'clamp(56px, 9vh, 104px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              maxWidth: 'min(620px, 60vw)',
              width: '100%',
            }}
          >
            <div className="skeleton-bar" style={{ height: 13, width: 104, borderRadius: 6 }} />
            <div className="skeleton-bar" style={{ height: 46, width: '78%', borderRadius: 10 }} />
            <div style={{ display: 'flex', gap: 10 }}>
              <div className="skeleton-bar" style={{ height: 13, width: 58, borderRadius: 6 }} />
              <div className="skeleton-bar" style={{ height: 13, width: 42, borderRadius: 6 }} />
              <div className="skeleton-bar" style={{ height: 13, width: 70, borderRadius: 6 }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 2 }}>
              <div className="skeleton-bar" style={{ height: 11, width: '96%', borderRadius: 6 }} />
              <div className="skeleton-bar" style={{ height: 11, width: '88%', borderRadius: 6 }} />
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 10 }}>
              <div className="skeleton-bar" style={{ height: 44, width: 150, borderRadius: 999 }} />
              <div className="skeleton-bar" style={{ height: 44, width: 124, borderRadius: 999 }} />
            </div>
          </div>
        </section>
      )}
      {heroMovie && (
        <section
          onMouseEnter={() => setIsHeroHovered(true)}
          onMouseLeave={() => setIsHeroHovered(false)}
          onFocusCapture={() => setIsHeroHovered(true)}
          onBlurCapture={() => setIsHeroHovered(false)}
          style={{
            position: 'relative',
            width: '100%',
            height: '70vh',
            minHeight: 520,
            maxHeight: 760,
            overflow: 'hidden',
          }}
          aria-label="Featured Title"
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={heroMovie.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.8, ease: EASE_OUT_EXPO }}
              style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}
            >
              {/* Ken Burns slow zoom backdrop that freezes on hover and resumes in place */}
              <img
                key={`hero-img-${heroMovie.id}`}
                src={
                  heroMovie.backdrop_path
                    ? (heroMovie.backdrop_path.startsWith('http')
                        ? heroMovie.backdrop_path
                        : `https://image.tmdb.org/t/p/w1280${heroMovie.backdrop_path}`)
                    : ''
                }
                decoding="async"
                alt={heroMovie.title || heroMovie.name}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  objectPosition: 'center 20%',
                  transform: 'translateZ(0)',
                  willChange: 'transform',
                  animation: prefersReduced ? 'none' : 'heroKenBurnsZoom 6s linear forwards',
                  animationPlayState: isHeroHovered ? 'paused' : 'running',
                }}
              />

              {/* Ambient purple aura and bottom fade into void */}
              <div className="hero-aura" />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background:
                    'linear-gradient(90deg, rgba(7,6,12,0.92) 0%, rgba(7,6,12,0.6) 42%, transparent 75%)',
                  pointerEvents: 'none',
                }}
              />

              {/* Hero Metadata & Orchestrated Staggered Reveal */}
              <div
                style={{
                  position: 'absolute',
                  bottom: 72,
                  left: 84,
                  right: 48,
                  maxWidth: 760,
                  zIndex: 10,
                }}
              >
                {/* Release Year / Rating Pills */}
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, delay: fxDelay(0.1), ease: EASE_OUT_EXPO }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    marginBottom: 14,
                  }}
                >
                  <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 500 }}>
                    {heroMovie.release_date?.substring(0, 4) || heroMovie.first_air_date?.substring(0, 4)}
                  </span>
                  {heroMovie.vote_average ? (
                    <span style={{ fontSize: 13, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span style={{ color: '#fbbf24' }}>★</span> {heroMovie.vote_average.toFixed(1)}
                    </span>
                  ) : null}
                </motion.div>

                {/* Title */}
                <motion.h1
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: fxDelay(0.18), ease: EASE_OUT_EXPO }}
                  style={{
                    fontSize: 'clamp(2.4rem, 4.2vw, 3.8rem)',
                    fontWeight: 700,
                    letterSpacing: '-0.035em',
                    lineHeight: 1.1,
                    marginBottom: 16,
                    textShadow: '0 4px 24px rgba(0,0,0,0.8)',
                  }}
                >
                  {heroMovie.title || heroMovie.name}
                </motion.h1>

                {/* 2-line Overview */}
                <motion.p
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: fxDelay(0.26), ease: EASE_OUT_EXPO }}
                  style={{
                    color: 'var(--muted)',
                    fontSize: '1.05rem',
                    lineHeight: 1.55,
                    marginBottom: 28,
                    maxWidth: 580,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {heroMovie.overview}
                </motion.p>

                {/* Primary Action (Play Now) + Secondary (View Details) */}
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: fxDelay(0.34), ease: EASE_OUT_EXPO }}
                  style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}
                >
                  <motion.button
                    {...buttonPressProps}
                    className="btn-primary"
                    onClick={() => playHero(heroMovie)}
                    style={{
                      padding: '13px 28px',
                      fontSize: 16,
                      borderRadius: 14,
                    }}
                  >
                    <Play size={18} fill="currentColor" /> Watch Now
                  </motion.button>

                  <motion.button
                    {...buttonPressProps}
                    className="btn-secondary"
                    onClick={() => navigate(`/media/${heroMovie.media_type || 'movie'}/${heroMovie.id}`)}
                    style={{
                      padding: '13px 24px',
                      fontSize: 15,
                      borderRadius: 14,
                    }}
                  >
                    <Info size={18} /> Details
                  </motion.button>

                  {/* Favorite Toggle (+ smoothly turns to ✓) */}
                  <FavoriteToggleButton item={heroMovie} size="large" />
                </motion.div>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* 6-Second Fill Progress Indicators */}
          <div
            style={{
              position: 'absolute',
              bottom: 24,
              left: 84,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              zIndex: 20,
            }}
          >
            {heroMovies.length > 1 && (
              <button
                onClick={() => setCurrentHeroIndex((prev) => (prev - 1 + heroMovies.length) % heroMovies.length)}
                aria-label="Previous slide"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderRadius: '50%',
                  width: 26,
                  height: 26,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'white',
                  cursor: 'pointer',
                  marginRight: 4,
                  transition: 'all 0.2s ease',
                }}
              >
                <ChevronLeft size={14} />
              </button>
            )}

            {heroMovies.map((_, index) => {
              const isSelected = currentHeroIndex === index;
              return (
                <button
                  key={index}
                  onClick={() => setCurrentHeroIndex(index)}
                  aria-label={`Go to slide ${index + 1}`}
                  style={{
                    height: 5,
                    width: isSelected ? 42 : 12,
                    borderRadius: 3,
                    backgroundColor: 'rgba(255, 255, 255, 0.18)',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    overflow: 'hidden',
                    position: 'relative',
                    transition: 'width 0.3s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  {isSelected && (
                    <div
                      key={`progress-${currentHeroIndex}`}
                      style={{
                        height: '100%',
                        backgroundColor: 'var(--accent)',
                        boxShadow: '0 0 8px var(--accent-glow)',
                        borderRadius: 3,
                        animation: prefersReduced ? 'none' : 'heroProgressFill 6s linear forwards',
                        width: '100%',
                        transformOrigin: 'left center',
                        willChange: 'transform',
                        animationPlayState: isHeroHovered ? 'paused' : 'running',
                      }}
                    />
                  )}
                </button>
              );
            })}

            {heroMovies.length > 1 && (
              <button
                onClick={() => setCurrentHeroIndex((prev) => (prev + 1) % heroMovies.length)}
                aria-label="Next slide"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderRadius: '50%',
                  width: 26,
                  height: 26,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'white',
                  cursor: 'pointer',
                  marginLeft: 4,
                  transition: 'all 0.2s ease',
                }}
              >
                <ChevronRight size={14} />
              </button>
            )}
          </div>
        </section>
      )}

      {/* ── Content Rows ── */}
      <div style={{ padding: '0 48px 0 84px', marginTop: trending.length === 0 ? 96 : 16 }}>
        {/* Continue watching sits first */}
        <ContinueWatchingRow />

        {/* Horizontal media carousels — Recommended first, then Trending */}
        <MovieRow
          title="Recommended For You"
          movies={recommended}
          loading={recommended.length === 0}
          index={0}
        />
        <MovieRow
          title="Trending Now"
          movies={trendingRow}
          loading={trending.length === 0}
          index={1}
        />
        <MovieRow
          title="Discover"
          movies={discover}
          loading={discover.length === 0}
          index={2}
        />
      </div>
    </div>
  );
}

// ── Memoized MovieRow ────────────────────────────────────────────────────────
// Hero rotation re-renders HomePage every 6s; rows stay memoized to avoid
// continuous 60-item DOM reconciliation lag.
function MovieRowInner({
  title,
  movies,
  loading,
  index = 0,
}: {
  title: string;
  movies: Movie[];
  loading?: boolean;
  index?: number;
}) {
  const isFavorite = useFavoritesStore((s) => s.isFavorite);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 6);
      setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth - 10);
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
      const scrollAmount = direction === 'left' ? -clientWidth + 120 : clientWidth - 120;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: scrollBehavior() });
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: fxDelay(0.1 + index * 0.1), ease: EASE_OUT_EXPO }}
      style={{ marginTop: 36 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h2 style={{ fontSize: '1.35rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
          {title}
        </h2>
      </div>

      <div
        className="row-scroll-container"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {/* Left Arrow Button */}
        {isHovered && canScrollLeft && (
          <button
            onClick={() => scroll('left')}
            className="row-scroll-btn left"
            aria-label="Scroll left"
          >
            <ChevronLeft size={24} />
          </button>
        )}

        {/* Scrollable Track with Edge Fade Masks */}
        <div
          ref={scrollRef}
          onScroll={checkScroll}
          className="row-scroll-track"
        >
          {loading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skeleton-tile" />
              ))
            : movies.map((movie) => (
                <Link
                  to={`/media/${movie.media_type || 'movie'}/${movie.id}`}
                  key={movie.id}
                  style={{ textDecoration: 'none', color: 'inherit', display: 'block', flexShrink: 0 }}
                >
                  <div className="poster-tile">
                    <div className="poster-tile-image-wrap">
                      {/* Heart mark badge if added to favourites */}
                      <FavoriteHeartBadge isFavorite={isFavorite(movie.id)} />

                      <img
                        src={
                          movie.poster_path
                            ? (movie.poster_path.startsWith('http')
                                ? movie.poster_path
                                : `https://image.tmdb.org/t/p/w342${movie.poster_path}`)
                            : ''
                        }
                        alt={movie.title || movie.name}
                        loading="lazy"
                        decoding="async"
                      />
                      {/* Quick info hover overlay */}
                      <div className="poster-card-overlay">
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', lineHeight: 1.25 }}>
                          {movie.title || movie.name}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, fontSize: 11, color: 'var(--muted)' }}>
                          <span>{movie.release_date?.substring(0, 4) || movie.first_air_date?.substring(0, 4)}</span>
                          {movie.vote_average ? (
                            <span style={{ color: '#fbbf24' }}>★ {movie.vote_average.toFixed(1)}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="poster-tile-title">{movie.title || movie.name}</div>
                  </div>
                </Link>
              ))}
        </div>

        {/* Right Arrow Button */}
        {isHovered && canScrollRight && (
          <button
            onClick={() => scroll('right')}
            className="row-scroll-btn right"
            aria-label="Scroll right"
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </motion.div>
  );
}

const MovieRow = React.memo(MovieRowInner);
