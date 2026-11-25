import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { useAppStore } from '../stores/appStore';
import { fetchTrendingMovies, discoverMovies, fetchGenres } from '../api/tmdb';
import { HeroCarousel } from '../components/HeroCarousel';
import { MovieCard } from '../components/MovieCard';
import { Skeleton } from '../components/Skeleton';
import { PLATFORMS } from '../constants/providers';
import { Users, Sun, Moon, Sliders } from 'lucide-react';

// Module-level cache to persist data across mounts (navigating between pages)
// This only resets when the PWA is closed and re-opened.
let homeCache = {
  trending: [],
  recommended: [],
  genreRows: [],
  allGenres: [],
  genreIdsStr: '[]',
  languageIdsStr: '[]',
  hasLoaded: false,
};

export default function Home() {
  const theme = useTheme();
  const navigate = useNavigate();
  const isDarkMode = useAppStore((s) => s.isDarkMode);
  const toggleDarkMode = useAppStore((s) => s.toggleDarkMode);
  const selectedGenreIds = useAppStore((s) => s.selectedGenreIds);
  const selectedLanguageIds = useAppStore((s) => s.selectedLanguageIds);

  const activePlatform = useAppStore((s) => s.activePlatform);
  const setActivePlatform = useAppStore((s) => s.setActivePlatform);

  const [trending, setTrending] = useState(homeCache.trending);
  const [recommended, setRecommended] = useState(homeCache.recommended);
  const [genreRows, setGenreRows] = useState(homeCache.genreRows);
  const [allGenres, setAllGenres] = useState(homeCache.allGenres);
  const [loading, setLoading] = useState(!homeCache.hasLoaded);

  const abortRef = useRef(null);
  const selectedGenreIdsStr = JSON.stringify(selectedGenreIds);
  const selectedLanguageIdsStr = JSON.stringify(selectedLanguageIds);

  // Instant redirect to platform page if set by onboarding picker
  useEffect(() => {
    if (activePlatform) {
      const slug = activePlatform;
      setActivePlatform(null);
      navigate(`/provider/${slug}`);
    }
  }, [activePlatform, navigate, setActivePlatform]);

  const loadData = useCallback(async () => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    try {
      // 1. Fetch genres if we don't have them
      let genres = allGenres;
      if (genres.length === 0) {
        genres = await fetchGenres(controller.signal);
        setAllGenres(genres);
        homeCache.allGenres = genres;
      }

      // 2. Fetch trending, recommended and dynamic genre rows
      const randPage = Math.floor(Math.random() * 3) + 1;
      const trendingPromise = fetchTrendingMovies(randPage, controller.signal);
      
      const recommendedPromise = (selectedGenreIds.length > 0 || selectedLanguageIds.length > 0)
        ? discoverMovies(selectedGenreIds, randPage, selectedLanguageIds, controller.signal)
        : fetchTrendingMovies(randPage + 1, controller.signal);

      // Fetch dynamic genre rows in parallel
      const genreRowPromises = selectedGenreIds.map(async (id) => {
        const movies = await discoverMovies([id], randPage, selectedLanguageIds, controller.signal);
        const genreName = genres.find((g) => g.id === id)?.name || 'Genre';
        return {
          id,
          title: `${genreName} Originals`,
          movies: movies.slice(0, 15),
        };
      });

      const [trendingData, recommendedData, resolvedGenreRows] = await Promise.all([
        trendingPromise,
        recommendedPromise,
        Promise.all(genreRowPromises),
      ]);

      if (!controller.signal.aborted) {
        const tData = trendingData || [];
        const rData = recommendedData || [];
        const gRows = resolvedGenreRows || [];

        setTrending(tData);
        setRecommended(rData);
        setGenreRows(gRows);

        // Save to cache
        homeCache.trending = tData;
        homeCache.recommended = rData;
        homeCache.genreRows = gRows;
        homeCache.hasLoaded = true;
        homeCache.genreIdsStr = selectedGenreIdsStr;
        homeCache.languageIdsStr = selectedLanguageIdsStr;

        setLoading(false);
      }
    } catch (e) {
      if (e?.name !== 'AbortError') {
        setLoading(false);
      }
    }
  }, [selectedGenreIdsStr, selectedGenreIds, selectedLanguageIdsStr, selectedLanguageIds, allGenres]);

  useEffect(() => {
    // Reload only if cold boot or selected categories signature has changed
    if (!homeCache.hasLoaded || homeCache.genreIdsStr !== selectedGenreIdsStr || homeCache.languageIdsStr !== selectedLanguageIdsStr) {
      loadData();
    }
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [loadData, selectedGenreIdsStr, selectedLanguageIdsStr]);

  const CARD_W = 140;
  const CARD_H = 210;

  return (
    <div
      className="page-enter safe-bottom"
      style={{
        background: theme.colors.bg,
        minHeight: '100vh',
      }}
    >
      {/* EXPO APP IDENTICAL HEADER */}
      <header
        className="explore-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '24px 24px 16px',
          paddingTop: 'calc(env(safe-area-inset-top, 24px) + 20px)',
        }}
      >
        <span
          className="greeting"
          style={{
            fontFamily: theme.typography.fontFamily.hero,
            fontSize: 32,
            fontWeight: '900',
            color: theme.colors.textPrimary,
          }}
        >
          Explore
        </span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {/* Watch Party Icon Button */}
          <button
            onClick={() => alert('Watch Party coming soon to Web!')}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: `${theme.colors.accent}22`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              cursor: 'pointer',
            }}
            className="interactive-button"
          >
            <Users size={18} color={theme.colors.accent} />
          </button>
          
          {/* Theme Toggle Button */}
          <button
            onClick={toggleDarkMode}
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              backgroundColor: isDarkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              cursor: 'pointer',
            }}
            className="interactive-button"
          >
            {isDarkMode ? <Sun size={18} color="#FFD700" /> : <Moon size={18} color={theme.colors.textPrimary} />}
          </button>

          {/* Options/Settings button */}
          <button
            onClick={() => navigate('/onboarding')}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: theme.colors.surface,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              cursor: 'pointer',
            }}
            className="interactive-button"
          >
            <Sliders size={18} color={theme.colors.textPrimary} />
          </button>
        </div>
      </header>

      {/* Hero Carousel */}
      {loading ? (
        <div style={{ padding: '0 24px', marginBottom: 24 }}>
          <Skeleton width="100%" height={380} borderRadius={24} />
        </div>
      ) : (
        <HeroCarousel movies={trending.slice(0, 6)} />
      )}

      {/* Recommended For You */}
      <div className="section-header">
        <span className="section-title" style={{ color: theme.colors.textPrimary }}>
          {selectedGenreIds.length > 0 ? 'Recommended For You' : 'Recommended'}
        </span>
      </div>
      <div className="h-scroll-row stagger-children">
        {loading
          ? Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} width={CARD_W} height={CARD_H} borderRadius={16} style={{ marginRight: 16 }} />
            ))
          : recommended.map((m, i) => (
              <MovieCard key={m.id} movie={m} width={CARD_W} height={CARD_H} index={i} />
            ))
        }
      </div>

      {/* Trending Now */}
      <div className="section-header">
        <span className="section-title" style={{ color: theme.colors.textPrimary }}>Trending Now</span>
      </div>
      <div className="h-scroll-row stagger-children">
        {loading
          ? Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} width={CARD_W} height={CARD_H} borderRadius={16} style={{ marginRight: 16 }} />
            ))
          : trending.slice(0, 15).map((m, i) => (
              <MovieCard key={m.id} movie={m} width={CARD_W} height={CARD_H} index={i} />
            ))
        }
      </div>

      {/* Browse By Platform (Horizontal Scroll ScrollView like React Native) */}
      <div className="section-header">
        <span className="section-title" style={{ color: theme.colors.textPrimary }}>Browse By Platform</span>
      </div>
      <div
        style={{
          display: 'flex',
          gap: 12,
          overflowX: 'auto',
          padding: '0 24px 24px',
          scrollbarWidth: 'none',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {PLATFORMS.map((p) => (
          <div
            key={p.slug}
            style={{
              width: 64,
              height: 64,
              borderRadius: 20, // Squircle shape
              background: p.logoBgColor || p.accentColor,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              cursor: 'pointer',
              overflow: 'hidden',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
              transition: 'transform 0.15s ease',
            }}
            onClick={() => navigate(`/provider/${p.slug}`)}
            className="interactive-button"
          >
            {p.logoUrl ? (
              <img
                src={p.logoUrl}
                alt={p.label}
                loading="lazy"
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                <span style={{ fontSize: 22 }}>{p.emoji}</span>
                <span style={{ fontSize: 9, fontWeight: '700', color: '#fff' }}>{p.label}</span>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Dynamic Genre Rows */}
      {genreRows.map((row) => (
        <div key={row.id}>
          <div className="section-header">
            <span className="section-title" style={{ color: theme.colors.textPrimary }}>{row.title}</span>
          </div>
          <div className="h-scroll-row stagger-children">
            {row.movies.map((m, i) => (
              <MovieCard key={m.id} movie={m} width={CARD_W} height={CARD_H} index={i} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
