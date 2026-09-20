/**
 * SearchPage — with auto-focus, persistent state, clear button, and search history
 *
 * Improvements:
 *  - Search input auto-focuses when navigating to /search
 *  - Query + results persist across navigation (stored in module-level variables)
 *  - Clear (X) button at the right end of the search bar
 *  - Search history dropdown (shown when input is focused and query is empty)
 *  - Each history item can be individually deleted
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { SearchX, X, Clock, Trash2 } from 'lucide-react';
import { searchMovies, Movie } from '../api/tmdb';
import { Link } from 'react-router-dom';
import { useSearchHistoryStore } from '../store/searchHistoryStore';

// ── Module-level cache so state survives navigation ──────────────────────────
// React unmounts the component when navigating away; these persist across mounts.
let cachedQuery = '';
let cachedResults: Movie[] = [];
let cachedSearched = false;

export function SearchPage() {
  const [query, setQuery] = useState(cachedQuery);
  const [results, setResults] = useState<Movie[]>(cachedResults);
  const [searched, setSearched] = useState(cachedSearched);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Search history
  const history = useSearchHistoryStore(s => s.history);
  const addToHistory = useSearchHistoryStore(s => s.addToHistory);
  const removeFromHistory = useSearchHistoryStore(s => s.removeFromHistory);

  // Auto-focus on mount
  useEffect(() => {
    // Small timeout so the framer-motion entrance animation doesn't steal focus
    const t = setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(t);
  }, []);

  // Sync module cache whenever local state changes
  useEffect(() => {
    cachedQuery = query;
    cachedResults = results;
    cachedSearched = searched;
  }, [query, results, searched]);

  const doSearch = useCallback(async (searchQuery: string) => {
    if (!searchQuery.trim()) return;
    addToHistory(searchQuery.trim());
    const data = await searchMovies(searchQuery);
    setResults(data);
    setSearched(true);
  }, [addToHistory]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    setFocused(false);
    doSearch(q);
  };

  const handleRemoveHistory = (e: React.MouseEvent, q: string) => {
    e.stopPropagation();
    removeFromHistory(q);
  };

  // Show history dropdown when focused and query is empty
  const showHistory = focused && query.trim() === '' && history.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="page-content"
      style={{ marginTop: 100 }}
    >
      <form onSubmit={handleSubmit} style={{ marginBottom: 32, position: 'relative' }}>
        {/* Search input wrapper */}
        <div style={{ position: 'relative' }}>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              // Delay blur so history item clicks register first
              setTimeout(() => setFocused(false), 200);
            }}
            placeholder="Search for movies, TV shows..."
            style={{
              width: '100%',
              padding: '16px 52px 16px 24px',
              borderRadius: showHistory ? '12px 12px 0 0' : 12,
              border: focused ? '1px solid rgba(139,92,246,0.55)' : '1px solid transparent',
              borderBottom: showHistory ? '1px solid rgba(255,255,255,0.06)' : undefined,
              backgroundColor: 'rgba(255,255,255,0.08)',
              color: 'white',
              fontSize: 18,
              outline: 'none',
              boxShadow: focused ? '0 0 0 4px rgba(139,92,246,0.12), 0 0 24px rgba(139,92,246,0.15)' : 'none',
              transition: 'border-color 0.25s ease, box-shadow 0.25s ease, border-radius 0.15s ease',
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

        {/* Search history dropdown */}
        <AnimatePresence>
          {showHistory && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.15 }}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: '100%',
                backgroundColor: 'rgba(30,28,40,0.98)',
                border: '1px solid rgba(139,92,246,0.55)',
                borderTop: 'none',
                borderRadius: '0 0 12px 12px',
                boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                zIndex: 50,
                overflow: 'hidden',
                maxHeight: 320,
                overflowY: 'auto',
              }}
            >
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px 6px',
              }}>
                <span style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.1em',
                  textTransform: 'uppercase',
                  color: 'var(--text-secondary)',
                }}>
                  Recent Searches
                </span>
              </div>
              {history.map((q) => (
                <div
                  key={q}
                  onClick={() => handleHistoryClick(q)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 16px',
                    cursor: 'pointer',
                    transition: 'background 0.12s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <Clock size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                  <span style={{
                    flex: 1,
                    fontSize: 14,
                    color: 'rgba(255,255,255,0.85)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}>
                    {q}
                  </span>
                  <button
                    onClick={(e) => handleRemoveHistory(e, q)}
                    style={{
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      color: 'rgba(255,255,255,0.3)',
                      padding: 4,
                      borderRadius: 4,
                      display: 'flex',
                      alignItems: 'center',
                      flexShrink: 0,
                      transition: 'color 0.15s',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.color = '#f87171')}
                    onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.3)')}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </form>

      {searched && results.length === 0 && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ textAlign: 'center', paddingTop: 60, color: 'var(--text-secondary)' }}
        >
          <SearchX size={44} style={{ marginBottom: 12, opacity: 0.4 }} />
          <p style={{ fontSize: 16 }}>No results for "{query}".</p>
          <p style={{ fontSize: 14, marginTop: 4 }}>Check the spelling or try a different title.</p>
        </motion.div>
      )}

      <div className="movies-grid">
        {results.map((movie, i) => (
          <Link to={`/media/${movie.media_type || 'movie'}/${movie.id}`} key={movie.id} style={{ textDecoration: 'none', color: 'inherit' }}>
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
                  style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16 }}
                />
              ) : (
                <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                  {movie.title || movie.name}
                </div>
              )}
            </motion.div>
          </Link>
        ))}
      </div>
    </motion.div>
  );
}
