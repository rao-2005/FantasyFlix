import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '../hooks/useTheme';
import { searchMovies } from '../api/tmdb';
import { useSearchHistoryStore } from '../stores/searchHistoryStore';
import { MovieCard } from '../components/MovieCard';
import { Skeleton } from '../components/Skeleton';
import { Search as SearchIcon, X, History, Film } from 'lucide-react';

export default function Search() {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const { history, addToHistory, removeFromHistory, clearHistory } = useSearchHistoryStore();
  const abortRef = useRef(null);
  const debounceRef = useRef(null);
  const inputRef = useRef(null);

  const doSearch = useCallback(async (q) => {
    if (!q.trim()) { setResults([]); setSearched(false); return; }
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setSearched(true);

    try {
      const data = await searchMovies(q, 1, controller.signal);
      if (!controller.signal.aborted) {
        setResults(data);
        setLoading(false);
        if (q.trim().length >= 2) addToHistory(q);
      }
    } catch (e) {
      if (e?.name !== 'AbortError') setLoading(false);
    }
  }, [addToHistory]);

  const handleChange = (e) => {
    const val = e.target.value;
    setQuery(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => doSearch(val), 400);
  };

  const handleHistoryClick = (q) => {
    setQuery(q);
    doSearch(q);
  };

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const CARD_W = (window.innerWidth - 48) / 3;
  const CARD_H = CARD_W * 1.5;

  return (
    <div className="page-enter safe-bottom" style={{ background: theme.colors.bg, minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ padding: '16px 20px 8px', paddingTop: 'calc(env(safe-area-inset-top, 24px) + 16px)' }}>
        <h1 style={{
          fontFamily: "'DM Serif Display', serif",
          fontSize: 32, color: theme.colors.textPrimary, marginBottom: 16,
        }}>Search</h1>
      </div>

      {/* Search Input */}
      <div className="search-input-wrap">
        <span className="search-icon" style={{ display: 'flex', alignItems: 'center' }}>
          <SearchIcon size={18} style={{ color: theme.colors.textMuted }} />
        </span>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleChange}
          placeholder="Search movies & series..."
          style={{
            background: theme.colors.surface,
            borderColor: theme.colors.border,
            color: theme.colors.textPrimary,
          }}
        />
        {query && (
          <button
            onClick={() => { setQuery(''); setResults([]); setSearched(false); }}
            style={{
              position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)',
              opacity: 0.5, padding: 4, display: 'flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Search History (when no query) */}
      {!query && history.length > 0 && (
        <div style={{ padding: '0 20px' }}>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            marginBottom: 12,
          }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: theme.colors.textPrimary }}>
              Recent Searches
            </span>
            <button
              onClick={clearHistory}
              style={{ fontSize: 12, fontWeight: 600, color: theme.colors.accent }}
            >
              Clear All
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' }}>
            {history.map(q => (
              <div
                key={q}
                onClick={() => handleHistoryClick(q)}
                className="interactive-button"
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '16px 4px',
                  borderBottom: `0.5px solid ${theme.colors.border}`,
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <History size={18} style={{ color: theme.colors.textMuted }} />
                  <span style={{ fontSize: 15, fontWeight: 500, color: theme.colors.textPrimary }}>{q}</span>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); removeFromHistory(q); }}
                  style={{ 
                    display: 'flex', opacity: 0.5, padding: 8, margin: -8, 
                    background: 'transparent', border: 'none', cursor: 'pointer' 
                  }}
                >
                  <X size={18} style={{ color: theme.colors.textPrimary }} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="movie-grid" style={{ padding: '16px 12px' }}>
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} width="100%" height={CARD_H} borderRadius={14} />
          ))}
        </div>
      )}

      {/* Results */}
      {!loading && results.length > 0 && (
        <div className="movie-grid" style={{ padding: '16px 12px' }}>
          {results.map((m, i) => (
            <MovieCard
              key={m.id}
              movie={m}
              width="100%"
              height={CARD_H}
              style={{ animationDelay: `${(i % 9) * 0.04}s` }}
            />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!loading && searched && results.length === 0 && (
        <div className="empty-state">
          <SearchIcon size={48} style={{ opacity: 0.4, marginBottom: 12, color: theme.colors.textPrimary }} />
          <span style={{ fontSize: 18, fontWeight: 700, color: theme.colors.textPrimary }}>
            No results found
          </span>
          <span style={{ fontSize: 14, color: theme.colors.textMuted }}>
            Try a different search term
          </span>
        </div>
      )}

      {/* Default empty */}
      {!query && !searched && history.length === 0 && (
        <div className="empty-state">
          <Film size={48} style={{ opacity: 0.4, marginBottom: 12, color: theme.colors.textPrimary }} />
          <span style={{ fontSize: 18, fontWeight: 700, color: theme.colors.textPrimary }}>
            Discover Movies & Series
          </span>
          <span style={{ fontSize: 14, color: theme.colors.textMuted }}>
            Search for any movie or TV show
          </span>
        </div>
      )}
    </div>
  );
}
