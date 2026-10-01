/**
 * SearchPage — with auto-focus, persistent state, clear button, search history,
 * and Popular Searches when no query is entered.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, SearchX, X, Clock, Trash2, TrendingUp } from 'lucide-react';
import { searchMovies, fetchTrendingMovies, Movie } from '../api/tmdb';
import { Link } from 'react-router-dom';
import { useSearchHistoryStore } from '../store/searchHistoryStore';

// ── Module-level cache so state survives navigation ──────────────────────────
let cachedQuery = '';
let cachedResults: Movie[] = [];
let cachedSearched = false;
let cachedPopular: Movie[] = [];

export function SearchPage() {
  const [query, setQuery] = useState(cachedQuery);
  const [results, setResults] = useState<Movie[]>(cachedResults);
  const [searched, setSearched] = useState(cachedSearched);
  const [popular, setPopular] = useState<Movie[]>(cachedPopular);
  const [loadingPopular, setLoadingPopular] = useState(cachedPopular.length === 0);
  const [isSearching, setIsSearching] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Search history
  const history = useSearchHistoryStore(s => s.history);
  const addToHistory = useSearchHistoryStore(s => s.addToHistory);
  const removeFromHistory = useSearchHistoryStore(s => s.removeFromHistory);
  const clearHistory = useSearchHistoryStore(s => s.clearHistory);

  // Auto-focus on mount
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 100);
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
  }, [query, results, searched]);

  // Live debounced search when user enters input
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearched(false);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const data = await searchMovies(trimmed);
        setResults(data || []);
        setSearched(true);
      } catch (err) {
        console.error('Search error:', err);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [query]);

  const doSearch = useCallback(async (searchQuery: string) => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    addToHistory(trimmed);
    setIsSearching(true);
    try {
      const data = await searchMovies(trimmed);
      setResults(data || []);
      setSearched(true);
    } finally {
      setIsSearching(false);
    }
  }, [addToHistory]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    doSearch(query);
    inputRef.current?.blur();
  };

  const handleClear = () => {
    setQuery('');
    setResults([]);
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
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="page-content"
      style={{ marginTop: 100 }}
    >
      <form onSubmit={handleSubmit} style={{ marginBottom: 28, position: 'relative' }}>
        {/* Search input wrapper */}
        <div style={{ position: 'relative' }}>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Search for movies, TV shows..."
            style={{
              width: '100%',
              padding: '16px 52px 16px 24px',
              borderRadius: 12,
              border: focused ? '1px solid rgba(139,92,246,0.55)' : '1px solid transparent',
              backgroundColor: 'rgba(255,255,255,0.08)',
              color: 'white',
              fontSize: 18,
              outline: 'none',
              boxShadow: focused ? '0 0 0 4px rgba(139,92,246,0.12), 0 0 24px rgba(139,92,246,0.15)' : 'none',
              transition: 'border-color 0.25s ease, box-shadow 0.25s ease',
            }}
          />

          {/* Clear button */}
          <AnimatePresence>
            {query.length > 0 && (
              <motion.button
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.15 }}
                type="button"
                onClick={handleClear}
                style={{
                  position: 'absolute',
                  right: 16,
                  top: 0,
                  bottom: 0,
                  margin: 'auto 0',
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  borderRadius: '50%',
                  width: 28,
                  height: 28,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: 'rgba(255,255,255,0.6)',
                  transition: 'background 0.15s, color 0.15s',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.background = 'rgba(255,255,255,0.2)';
                  e.currentTarget.style.color = 'white';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.background = 'rgba(255,255,255,0.1)';
                  e.currentTarget.style.color = 'rgba(255,255,255,0.6)';
                }}
              >
                <X size={14} strokeWidth={2.5} />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </form>

      {/* ─── Mode 1: No Query Entered → Recent Searches Chips + Popular Searches ─── */}
      {!query.trim() && (
        <div>
          {/* Recent Searches Pills (matches reference image) */}
          {history.length > 0 && (
            <div style={{ marginBottom: 28 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <span style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--text-secondary)',
                }}>
                  Recent Searches
                </span>
                <button
                  type="button"
                  onClick={clearHistory}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    fontSize: 12,
                    cursor: 'pointer',
                    padding: '2px 6px',
                    borderRadius: 4,
                    transition: 'color 0.15s ease',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.color = '#f87171')}
                  onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-secondary)')}
                >
                  Clear all
                </button>
              </div>

              <div style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                alignItems: 'center',
              }}>
                {history.map(q => (
                  <div
                    key={q}
                    onClick={() => handleHistoryClick(q)}
                    className="search-history-chip"
                    title={`Search "${q}"`}
                  >
                    <Clock size={16} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                    <span>{q}</span>
                    <button
                      type="button"
                      onClick={(e) => handleRemoveHistory(e, q)}
                      className="search-history-chip-remove"
                      title="Remove from history"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Popular Searches */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
            <TrendingUp size={22} color="var(--accent)" />
            <h2 style={{ fontSize: '1.4rem', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
              Popular Searches
            </h2>
          </div>

          {loadingPopular && popular.length === 0 ? (
            <div className="movies-grid">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="skeleton-tile" style={{ width: '100%', height: 'auto', aspectRatio: '2/3', borderRadius: 16 }} />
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
                    className="movie-card"
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: Math.min(i * 0.03, 0.4), ease: [0.22, 1, 0.36, 1] }}
                  >
                    {movie.poster_path ? (
                      <img
                        src={`https://image.tmdb.org/t/p/w500${movie.poster_path}`}
                        alt={movie.title || movie.name}
                        loading="lazy"
                        decoding="async"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16 }}
                      />
                    ) : (
                      <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                        {movie.title || movie.name}
                      </div>
                    )}
                  </motion.div>
                  <div style={{ marginTop: 8, fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {movie.title || movie.name}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── Mode 2: Query Entered → Search Results ─── */}
      {query.trim() !== '' && (
        <div>
          {isSearching && results.length === 0 ? (
            <div className="movies-grid">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="skeleton-tile" style={{ width: '100%', height: 'auto', aspectRatio: '2/3', borderRadius: 16 }} />
              ))}
            </div>
          ) : results.length === 0 && searched ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              style={{ textAlign: 'center', paddingTop: 60, color: 'var(--text-secondary)' }}
            >
              <SearchX size={44} style={{ marginBottom: 12, opacity: 0.4 }} />
              <p style={{ fontSize: 16 }}>No results for "{query}".</p>
              <p style={{ fontSize: 14, marginTop: 4 }}>Check the spelling or try a different title.</p>
            </motion.div>
          ) : (
            <>
              {results.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
                  <Search size={20} color="var(--accent)" />
                  <h2 style={{ fontSize: '1.4rem', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                    Results for "{query}"
                  </h2>
                </div>
              )}
              <div className="movies-grid">
                {results.map((movie, i) => (
                  <Link
                    to={`/media/${movie.media_type || 'movie'}/${movie.id}`}
                    key={`res-${movie.id}`}
                    style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
                  >
                    <motion.div
                      className="movie-card"
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.4, delay: Math.min(i * 0.04, 0.5), ease: [0.22, 1, 0.36, 1] }}
                    >
                      {movie.poster_path ? (
                        <img
                          src={`https://image.tmdb.org/t/p/w500${movie.poster_path}`}
                          alt={movie.title || movie.name}
                          loading="lazy"
                          decoding="async"
                          style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16 }}
                        />
                      ) : (
                        <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                          {movie.title || movie.name}
                        </div>
                      )}
                    </motion.div>
                    <div style={{ marginTop: 8, fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {movie.title || movie.name}
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </motion.div>
  );
}
