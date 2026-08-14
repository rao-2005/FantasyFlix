import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { fetchByProvider } from '../api/tmdb';
import { getPlatform } from '../constants/providers';
import { MovieCard } from '../components/MovieCard';
import { Skeleton } from '../components/Skeleton';
import { ArrowLeft, AlertCircle } from 'lucide-react';

export default function ProviderPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const theme = useTheme();

  const provider = getPlatform(slug);

  const [movies, setMovies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const pageRef = useRef(1);

  const loadPage = useCallback(async (page, reset = false) => {
    if (!provider) return;
    if (page === 1) setLoading(true);
    else setLoadingMore(true);

    try {
      const results = await fetchByProvider(provider.fetchConfig, page);
      if (reset || page === 1) {
        setMovies(results);
      } else {
        setMovies(prev => {
          const ids = new Set(prev.map(m => m.id));
          return [...prev, ...results.filter(m => !ids.has(m.id))];
        });
      }
      setHasMore(results.length >= 10);
    } catch (e) {
      console.warn('Provider fetch error', e);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [provider]);

  useEffect(() => {
    pageRef.current = 1;
    setMovies([]);
    setHasMore(true);
    loadPage(1, true);
  }, [slug, loadPage]);

  // Infinite scroll
  useEffect(() => {
    const handleScroll = () => {
      if (loadingMore || !hasMore || loading) return;
      const { scrollTop, scrollHeight, clientHeight } = document.documentElement;
      if (scrollTop + clientHeight >= scrollHeight - 400) {
        pageRef.current += 1;
        loadPage(pageRef.current);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, [loadingMore, hasMore, loading, loadPage]);

  const CARD_W = (window.innerWidth - 48) / 3;
  const CARD_H = CARD_W * 1.5;

  if (!provider) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        background: theme.colors.bg, padding: 40,
      }}>
        <AlertCircle size={48} style={{ opacity: 0.4, marginBottom: 16, color: theme.colors.textPrimary }} />
        <span style={{ fontSize: 18, color: theme.colors.textPrimary, fontWeight: 700 }}>
          Provider not found
        </span>
        <button
          onClick={() => navigate(-1)}
          style={{
            marginTop: 20, padding: '12px 28px', borderRadius: 20,
            background: 'rgba(255,255,255,0.1)', color: '#fff',
            fontWeight: 600,
          }}
        >Go Back</button>
      </div>
    );
  }

  return (
    <div style={{ background: theme.colors.bg, minHeight: '100vh' }}>
      {/* Nav */}
      <div style={{
        position: 'sticky', top: 0, zIndex: 100,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: 'max(env(safe-area-inset-top, 12px), 12px) 16px 10px',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        background: `${theme.colors.bg}CC`,
      }}>
        <button
          onClick={() => navigate(-1)}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: theme.colors.border,
            border: 'none',
            color: theme.colors.textPrimary,
          }}
        >
          <ArrowLeft size={18} />
        </button>
        <span style={{
          fontSize: 17, fontWeight: 700, color: theme.colors.textPrimary,
          flex: 1, textAlign: 'center',
        }}>{provider.label}</span>
        <div style={{ width: 40 }} />
      </div>

      {/* Hero */}
      <div
        className="provider-hero"
        style={{
          background: `linear-gradient(${provider.gradientColors[0]}33, transparent)`,
        }}
      >
        {provider.logoUrl ? (
          <img src={provider.logoUrl} alt={provider.label} />
        ) : (
          <span style={{ fontSize: 56, marginBottom: 12 }}>{provider.emoji}</span>
        )}
        <div className="provider-name" style={{ color: provider.accentColor }}>
          {provider.label}
        </div>
        <div className="provider-sub" style={{ color: theme.colors.textSecondary }}>
          Top movies & series
        </div>
        <div className="provider-divider" style={{ background: `${provider.accentColor}55` }} />
      </div>

      {/* Grid */}
      {loading ? (
        <div className="movie-grid" style={{ padding: '0 12px 120px' }}>
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} width="100%" height={CARD_H} borderRadius={14} />
          ))}
        </div>
      ) : (
        <div className="movie-grid stagger-children" style={{ paddingBottom: 120 }}>
          {movies.map((m, i) => (
            <MovieCard
              key={m.id}
              movie={m}
              width="100%"
              height={CARD_H}
              style={{ animationDelay: i < 12 ? `${(i % 9) * 0.04}s` : '0s' }}
            />
          ))}
        </div>
      )}

      {/* Loading more */}
      {loadingMore && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}>
          <div className="spinner" style={{ color: provider.accentColor, width: 24, height: 24 }} />
        </div>
      )}

      {/* Empty */}
      {!loading && movies.length === 0 && (
        <div className="empty-state">
          <span style={{ fontSize: 14, color: theme.colors.textSecondary }}>
            No titles found
          </span>
        </div>
      )}
    </div>
  );
}
