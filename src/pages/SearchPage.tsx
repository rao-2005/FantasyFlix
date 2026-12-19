/**
 * SearchPage — auto-focus, persistent module cache, search history chips,
 * and Popular Searches when no query is entered.
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, SearchX, X, Clock, TrendingUp } from 'lucide-react';
import { searchMovies, fetchTrendingMovies, Movie } from '../api/tmdb';
import { searchAnime } from '../api/malApi';
import { malToSearchResult, mergeAnimeResults } from '../api/animeDetect';
import { Link } from 'react-router-dom';
import { useSearchHistoryStore } from '../store/searchHistoryStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { FavoriteHeartBadge } from '../components/ui/FavoriteHeartBadge';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';
import { fxDelay } from '../store/effectsStore';

// ── Module-level cache so state survives navigation ──────────────────────────
let cachedQuery = '';
let cachedResults: Movie[] = [];
let cachedSearched = false;
let cachedPopular: Movie[] = [];
let cachedAnime: Movie[] = [];

export function SearchPage() {
  const [query, setQuery] = useState(cachedQuery);
  const [results, setResults] = useState<Movie[]>(cachedResults);
  // MAL results are kept apart from the TMDB ones and merged for display, so
  // whichever search lands first renders immediately and the other folds in
  // when it arrives. Nothing waits on both.
  const [animeResults, setAnimeResults] = useState<Movie[]>(cachedAnime);
  const [searched, setSearched] = useState(cachedSearched);
  const [popular, setPopular] = useState<Movie[]>(cachedPopular);
  const [loadingPopular, setLoadingPopular] = useState(cachedPopular.length === 0);
  const [isSearching, setIsSearching] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Bumped per search. Responses carrying a stale number are dropped, which is
  // what keeps a slow MAL reply from landing on top of a newer query.
  const searchSeqRef = useRef(0);

  // Search history store
  const history = useSearchHistoryStore(s => s.history);
  const addToHistory = useSearchHistoryStore(s => s.addToHistory);
  const removeFromHistory = useSearchHistoryStore(s => s.removeFromHistory);
  const clearHistory = useSearchHistoryStore(s => s.clearHistory);
  const isFavorite = useFavoritesStore(s => s.isFavorite);

  // What the grid actually renders. Derived rather than stored, so the result
  // is the same regardless of which of the two searches answered first.
  const displayResults = useMemo(
    () => mergeAnimeResults(results, animeResults),
    [results, animeResults],
  );

  // Auto-focus on mount
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(t);
  }, []);

  // Fetch popular searches once on mount if cache is empty
  useEffect(() => {
    if (cachedPopular.length === 0) {
      setLoadingPopular(true);
      fetchTrendingMovies(1)
        .then(data => {
          const valid = (data || []).filter(m => m.poster_path);
          cachedPopular = valid;
          setPopular(valid);
        })
        .catch(() => {})
        .finally(() => {
          setLoadingPopular(false);
        });
    }
  }, []);

  // Sync module cache whenever local state changes
  useEffect(() => {
    cachedQuery = query;
    cachedResults = results;
    cachedSearched = searched;
    cachedAnime = animeResults;
  }, [query, results, searched, animeResults]);

  /**
   * Fire both searches at once and let each render as it lands.
   *
   * TMDB owns the spinner and the "no results" state, exactly as before, so
   * search feels no slower than it did. MAL is queried alongside it and folds
   * in whenever it answers — it is the slower source (Jikan is paced to 3 req/s
   * and often needs a fallback query), so awaiting the pair would drag every
   * search, anime or not, down to MAL's latency. Neither await blocks the other.
   *
   * A MAL failure is a silent no-op: anime rows simply never appear, and the
   * TMDB results are untouched.
   */
  const runSearch = useCallback((trimmed: string) => {
    const seq = ++searchSeqRef.current;
    const isCurrent = () => seq === searchSeqRef.current;

    // Dropped now rather than when the replacements arrive, so the list never
    // shows anime from the previous query beside results from this one.
    setAnimeResults([]);

    searchMovies(trimmed)
      .then((data) => {
        if (!isCurrent()) return;
        setResults(data || []);
        setSearched(true);
      })
      .catch((err) => {
        if (isCurrent()) console.error('Search error:', err);
      })
      .finally(() => {
        if (isCurrent()) setIsSearching(false);
      });

    searchAnime(trimmed)
      .then((list) => {
        if (!isCurrent()) return;
        setAnimeResults((list || []).map(malToSearchResult));
      })
      .catch(() => {
        // Deliberately silent — see above.
      });
  }, []);

  // Live debounced search when user types
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setAnimeResults([]);
      setSearched(false);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(() => runSearch(trimmed), 280);

    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const doSearch = useCallback((searchQuery: string) => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    addToHistory(trimmed);
    setIsSearching(true);
    runSearch(trimmed);
  }, [addToHistory, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    doSearch(query);
    inputRef.current?.blur();
  };

  const handleClear = () => {
    setQuery('');
    setResults([]);
    setAnimeResults([]);
    setSearched(false);
    inputRef.current?.focus();
  };

  const handleHistoryClick = (q: string) => {
    setQuery(q);
    doSearch(q);
  };

  const handleRemoveHistory = (e: React.MouseEvent, q: string) => {
    e.stopPropagation();
    removeFromHistory(q);
  };

  return (
    <div className="page-content" style={{ maxWidth: 1200, margin: '0 auto', paddingTop: 60 }}>
      {/* ── Search Input with Focus Ring & Glow ── */}
      <form onSubmit={handleSubmit} style={{ marginBottom: 36, position: 'relative' }}>
        <div style={{ position: 'relative', width: '100%', maxWidth: 780, margin: '0 auto' }}>
          <Search
            size={22}
            color={focused ? 'var(--accent)' : 'var(--muted)'}
            style={{
              position: 'absolute',
              left: 20,
              top: '50%',
              transform: 'translateY(-50%)',
              transition: 'color 0.2s ease',
              pointerEvents: 'none',
            }}
          />

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Search movies, TV shows, and people…"
            style={{
              width: '100%',
              padding: '18px 56px 18px 56px',
              borderRadius: 16,
              border: focused ? '1px solid var(--accent)' : '1px solid var(--line)',
              backgroundColor: 'var(--surface)',
              color: 'var(--text)',
              fontSize: 18,
              outline: 'none',
              boxShadow: focused
                ? '0 0 0 4px var(--accent-soft), 0 8px 30px rgba(0,0,0,0.6), 0 0 24px var(--accent-glow)'
                : '0 4px 18px rgba(0,0,0,0.4)',
              transition: 'border-color 0.22s ease, box-shadow 0.22s ease, background-color 0.22s ease',
            }}
          />

          {/* Clear button */}
          <AnimatePresence>
            {query.length > 0 && (
              <motion.button
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.92 }}
                transition={{ duration: 0.15 }}
                type="button"
                onClick={handleClear}
                aria-label="Clear search"
                style={{
                  position: 'absolute',
                  right: 18,
                  top: 0,
                  bottom: 0,
                  margin: 'auto 0',
                  background: 'var(--raised)',
                  border: '1px solid var(--line)',
                  borderRadius: '50%',
                  width: 30,
                  height: 30,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: 'var(--muted)',
                }}
              >
                <X size={15} />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </form>

      {/* ── Mode 1: No Query Entered → Recent Searches Chips + Popular Searches ── */}
      {!query.trim() && (
        <div>
          {/* Recent Searches Chips */}
          {history.length > 0 && (
            <div style={{ marginBottom: 36, maxWidth: 900, margin: '0 auto 36px auto' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--muted)',
                  }}
                >
                  Recent searches
                </span>
                <button
                  type="button"
                  onClick={clearHistory}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--muted)',
                    fontSize: 13,
                    cursor: 'pointer',
                    padding: '2px 8px',
                    borderRadius: 4,
                    transition: 'color 0.15s ease',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.color = '#f87171')}
                  onMouseLeave={e => (e.currentTarget.style.color = 'var(--muted)')}
                >
                  Clear all
                </button>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                {history.map(q => (
                  <div
                    key={q}
                    onClick={() => handleHistoryClick(q)}
                    className="search-history-chip"
                    title={`Search "${q}"`}
                  >
                    <Clock size={14} color="var(--muted)" style={{ flexShrink: 0 }} />
                    <span>{q}</span>
                    <button
                      type="button"
                      onClick={(e) => handleRemoveHistory(e, q)}
                      className="search-history-chip-remove"
                      aria-label="Remove search history item"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Popular Searches Grid */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
            <TrendingUp size={20} color="var(--accent)" />
            <h2 style={{ fontSize: '1.35rem', fontWeight: 600, color: 'var(--text)', margin: 0 }}>
              Popular searches
            </h2>
          </div>

          {loadingPopular && popular.length === 0 ? (
            <div className="movies-grid">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="skeleton-tile" style={{ width: '100%', height: 'auto', aspectRatio: '2/3', borderRadius: 14 }} />
              ))}
            </div>
          ) : (
            <div className="movies-grid">
              {popular.map((movie, i) => (
                <Link
                  to={`/media/${movie.media_type || 'movie'}/${movie.id}`}
                  key={`pop-${movie.id}`}
                  style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                >
                  <motion.div
                    className="poster-card"
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: fxDelay(Math.min(i * 0.03, 0.4)), ease: EASE_OUT_EXPO }}
                  >
                    {/* Heart mark badge if added to favourites */}
                    <FavoriteHeartBadge isFavorite={isFavorite(movie.id)} />

                    {movie.poster_path ? (
                      <img
                        src={
                          movie.poster_path.startsWith('http')
                            ? movie.poster_path
                            : `https://image.tmdb.org/t/p/w500${movie.poster_path}`
                        }
                        alt={movie.title || movie.name}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                        {movie.title || movie.name}
                      </div>
                    )}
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
                  </motion.div>
                  <div style={{ marginTop: 8, fontSize: '0.9rem', fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {movie.title || movie.name}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Mode 2: Query Entered → Search Results ── */}
      {query.trim() !== '' && (
        <div>
          {isSearching && displayResults.length === 0 ? (
            <div className="movies-grid">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="skeleton-tile" style={{ width: '100%', height: 'auto', aspectRatio: '2/3', borderRadius: 14 }} />
              ))}
            </div>
          ) : displayResults.length === 0 && searched ? (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
              style={{ textAlign: 'center', paddingTop: 80, color: 'var(--muted)' }}
            >
              <SearchX size={52} color="var(--muted)" style={{ marginBottom: 16, opacity: 0.4 }} />
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
                No results for "{query}"
              </h2>
              <p style={{ fontSize: 14, color: 'var(--muted)' }}>
                Try searching for another movie or TV show title.
              </p>
            </motion.div>
          ) : (
            <>
              {displayResults.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
                  <Search size={20} color="var(--accent)" />
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 600, color: 'var(--text)', margin: 0 }}>
                    Results for "{query}"
                  </h2>
                </div>
              )}
              <div className="movies-grid">
                {displayResults.map((movie, i) => (
                  <Link
                    to={`/media/${movie.media_type || 'movie'}/${movie.id}`}
                    key={`res-${movie.id}`}
                    style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                  >
                    <motion.div
                      className="poster-card"
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, delay: fxDelay(Math.min(i * 0.03, 0.4)), ease: EASE_OUT_EXPO }}
                    >
                      {/* Heart mark badge if added to favourites */}
                      <FavoriteHeartBadge isFavorite={isFavorite(movie.id)} />

                      {movie.poster_path ? (
                        <img
                          src={
                            movie.poster_path.startsWith('http')
                              ? movie.poster_path
                              : `https://image.tmdb.org/t/p/w500${movie.poster_path}`
                          }
                          alt={movie.title || movie.name}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                          {movie.title || movie.name}
                        </div>
                      )}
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
                    </motion.div>
                    <div style={{ marginTop: 8, fontSize: '0.9rem', fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {movie.title || movie.name}
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
