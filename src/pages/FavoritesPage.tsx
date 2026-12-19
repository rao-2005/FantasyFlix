import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Heart, Film, Tv, Play, Info, Trash2, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useFavoritesStore, FavoriteItem } from '../store/favoritesStore';
import { useHistoryStore } from '../store/historyStore';
import { useOfflineFirst } from '../components/downloads/helpers';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';
import { useEscapeClose } from '../utils/useEscapeClose';
import { fxDelay } from '../store/effectsStore';
import { detailRoute, playRoute } from '../types/media';

export function FavoritesPage() {
  const navigate = useNavigate();
  const playOfflineIfAvailable = useOfflineFirst();
  const favorites = useFavoritesStore((s) => s.favorites);
  const removeFavorite = useFavoritesStore((s) => s.removeFavorite);
  const clearFavorites = useFavoritesStore((s) => s.clearFavorites);

  const [activeTab, setActiveTab] = useState<'all' | 'movie' | 'tv'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  useEscapeClose(showClearConfirm, () => setShowClearConfirm(false));

  const moviesCount = useMemo(
    () => favorites.filter((f) => f.media_type === 'movie').length,
    [favorites]
  );
  const tvCount = useMemo(
    () => favorites.filter((f) => f.media_type === 'tv').length,
    [favorites]
  );

  const filteredFavorites = useMemo(() => {
    return favorites.filter((item) => {
      const matchesTab = activeTab === 'all' || item.media_type === activeTab;
      const title = (item.title || item.name || '').toLowerCase();
      const matchesSearch = !searchQuery.trim() || title.includes(searchQuery.toLowerCase().trim());
      return matchesTab && matchesSearch;
    });
  }, [favorites, activeTab, searchQuery]);

  return (
    <div style={{ minHeight: '100vh', padding: '40px 48px 80px 84px' }}>
      {/* ── Page Header ── */}
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 20,
          marginBottom: 32,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'linear-gradient(135deg, rgba(236,72,153,0.2) 0%, rgba(139,92,247,0.2) 100%)',
                border: '1px solid rgba(236,72,153,0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 0 20px rgba(236,72,153,0.25)',
              }}
            >
              <Heart size={22} fill="#ec4899" color="#ec4899" />
            </div>
            <h1
              style={{
                fontSize: 'clamp(1.8rem, 2.8vw, 2.4rem)',
                fontWeight: 700,
                letterSpacing: '-0.03em',
                margin: 0,
                color: '#ffffff',
              }}
            >
              My Favourites
            </h1>
          </div>
        </div>

        {/* Clear all action button */}
        {favorites.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {showClearConfirm ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  padding: '6px 12px',
                  borderRadius: 10,
                }}
              >
                <span style={{ fontSize: 13, color: '#f87171' }}>Clear all favourites?</span>
                <button
                  type="button"
                  onClick={() => {
                    clearFavorites();
                    setShowClearConfirm(false);
                  }}
                  style={{
                    background: '#ef4444',
                    color: '#fff',
                    border: 'none',
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Yes, Clear
                </button>
                <button
                  type="button"
                  onClick={() => setShowClearConfirm(false)}
                  style={{
                    background: 'transparent',
                    color: 'var(--muted)',
                    border: 'none',
                    padding: '4px 8px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowClearConfirm(true)}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  color: 'var(--muted)',
                  fontSize: 13,
                  padding: '8px 14px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  transition: 'all 0.2s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = '#f87171';
                  e.currentTarget.style.borderColor = 'rgba(248, 113, 113, 0.3)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = 'var(--muted)';
                  e.currentTarget.style.borderColor = 'var(--line)';
                }}
              >
                <Trash2 size={14} /> Clear all
              </button>
            )}
          </div>
        )}
      </motion.div>

      {/* ── Tabs & Local Search ── */}
      {favorites.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: fxDelay(0.08), ease: EASE_OUT_EXPO }}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            marginBottom: 28,
            paddingBottom: 20,
            borderBottom: '1px solid var(--line)',
          }}
        >
          {/* Tab Filter Pills */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`filter-pill ${activeTab === 'all' ? 'active' : ''}`}
              style={{
                background: activeTab === 'all' ? 'var(--accent)' : 'var(--surface)',
                color: activeTab === 'all' ? '#fff' : 'var(--muted)',
                border: activeTab === 'all' ? '1px solid var(--accent)' : '1px solid var(--line)',
                borderRadius: 20,
                padding: '6px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                transition: 'all 0.2s ease',
              }}
            >
              All ({favorites.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('movie')}
              className={`filter-pill ${activeTab === 'movie' ? 'active' : ''}`}
              style={{
                background: activeTab === 'movie' ? 'var(--accent)' : 'var(--surface)',
                color: activeTab === 'movie' ? '#fff' : 'var(--muted)',
                border: activeTab === 'movie' ? '1px solid var(--accent)' : '1px solid var(--line)',
                borderRadius: 20,
                padding: '6px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                transition: 'all 0.2s ease',
              }}
            >
              <Film size={14} /> Movies ({moviesCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tv')}
              className={`filter-pill ${activeTab === 'tv' ? 'active' : ''}`}
              style={{
                background: activeTab === 'tv' ? 'var(--accent)' : 'var(--surface)',
                color: activeTab === 'tv' ? '#fff' : 'var(--muted)',
                border: activeTab === 'tv' ? '1px solid var(--accent)' : '1px solid var(--line)',
                borderRadius: 20,
                padding: '6px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                transition: 'all 0.2s ease',
              }}
            >
              <Tv size={14} /> TV Shows ({tvCount})
            </button>
          </div>

          {/* Quick Search within favorites */}
          <div
            style={{
              position: 'relative',
              width: 240,
            }}
          >
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search favourites..."
              style={{
                width: '100%',
                padding: '8px 12px 8px 36px',
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                borderRadius: 12,
                color: '#fff',
                fontSize: 13,
                outline: 'none',
                transition: 'border-color 0.2s ease',
              }}
              onFocus={(e) => (e.target.style.borderColor = 'var(--accent)')}
              onBlur={(e) => (e.target.style.borderColor = 'var(--line)')}
            />
          </div>
        </motion.div>
      )}

      {/* ── Content ── */}
      {favorites.length === 0 ? (
        /* Empty State */
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          style={{
            maxWidth: 520,
            margin: '80px auto 0 auto',
            textAlign: 'center',
            padding: '48px 32px',
            background: 'linear-gradient(180deg, rgba(22, 18, 36, 0.45) 0%, rgba(13, 10, 22, 0.6) 100%)',
            border: '1px solid var(--line)',
            borderRadius: 24,
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.6)',
          }}
        >
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, rgba(236,72,153,0.15) 0%, rgba(139,92,247,0.15) 100%)',
              border: '1px solid rgba(236,72,153,0.3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px auto',
              boxShadow: '0 0 32px rgba(236,72,153,0.2)',
            }}
          >
            <Heart size={34} fill="#ec4899" color="#ec4899" style={{ opacity: 0.8 }} />
          </div>

          <h2 style={{ fontSize: '1.4rem', fontWeight: 700, marginBottom: 10, color: '#fff' }}>
            No favourites yet
          </h2>
          <p style={{ fontSize: '0.94rem', color: 'var(--muted)', lineHeight: 1.6, marginBottom: 28 }}>
            Click the <strong style={{ color: '#fff' }}>+</strong> button beside Details on any movie or TV series banner to save it here for instant one-click access.
          </p>

          <motion.button
            {...buttonPressProps}
            onClick={() => navigate('/')}
            className="btn-primary"
            style={{
              padding: '12px 28px',
              fontSize: 15,
              borderRadius: 14,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto',
            }}
          >
            Explore Trending Titles
          </motion.button>
        </motion.div>
      ) : filteredFavorites.length === 0 ? (
        /* No Match Filter State */
        <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--muted)' }}>
          <p style={{ fontSize: 16 }}>No favourites match your search query "{searchQuery}".</p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--accent)',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
              marginTop: 8,
            }}
          >
            Clear Search
          </button>
        </div>
      ) : (
        /* Favorites Grid */
        <div className="movies-grid">
          <AnimatePresence>
            {filteredFavorites.map((item, index) => {
              const displayTitle = item.title || item.name || 'Untitled';
              const year = item.release_date?.substring(0, 4) || item.first_air_date?.substring(0, 4);
              // Straight from the record. The old `=== 'tv' ? 'tv' : 'movie'` made
              // anime a movie, and since an anime's stored id is "mal:<id>" the
              // card navigated to /media/movie/mal:52991 — MediaDetails does
              // Number(id), gets NaN, and never leaves its loading skeleton.
              const mediaType = item.media_type;
              const isAnimeItem = mediaType === 'anime';

              return (
                <motion.div
                  key={`fav-${item.id}`}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ duration: 0.3, delay: fxDelay(Math.min(index * 0.03, 0.3)), ease: EASE_OUT_EXPO }}
                  style={{ textDecoration: 'none', color: 'inherit', display: 'block', position: 'relative' }}
                >
                  <div
                    className="poster-card"
                    style={{ position: 'relative', cursor: 'pointer' }}
                    onClick={() => navigate(detailRoute(mediaType, item.id))}
                  >
                    {/* Media Type Badge top-left */}
                    <div
                      style={{
                        position: 'absolute',
                        top: 10,
                        left: 10,
                        zIndex: 12,
                        background: 'rgba(9, 7, 16, 0.78)',
                        backdropFilter: 'blur(8px)',
                        border: '1px solid var(--line)',
                        borderRadius: 6,
                        padding: '2px 7px',
                        fontSize: 10,
                        fontWeight: 700,
                        color: isAnimeItem ? '#f0abfc' : mediaType === 'tv' ? '#38bdf8' : '#a78bfa',
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                      }}
                    >
                      {isAnimeItem ? 'Anime' : mediaType === 'tv' ? 'TV' : 'Movie'}
                    </div>

                    {/* Unfavorite / Heart Button top-right */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        removeFavorite(item.id);
                      }}
                      title="Remove from Favourites"
                      aria-label="Remove from Favourites"
                      style={{
                        position: 'absolute',
                        top: 10,
                        right: 10,
                        zIndex: 12,
                        width: 30,
                        height: 30,
                        borderRadius: '50%',
                        background: 'rgba(15, 12, 25, 0.82)',
                        backdropFilter: 'blur(8px)',
                        border: '1px solid rgba(236, 72, 153, 0.4)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        color: '#ec4899',
                        boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                        transition: 'all 0.2s ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.transform = 'scale(1.15)';
                        e.currentTarget.style.background = 'rgba(239, 68, 68, 0.35)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.transform = 'scale(1)';
                        e.currentTarget.style.background = 'rgba(15, 12, 25, 0.82)';
                      }}
                    >
                      <Heart size={14} fill="#ec4899" color="#ec4899" />
                    </button>

                    {item.poster_path ? (
                      <img
                        src={
                          item.poster_path.startsWith('http')
                            ? item.poster_path
                            : `https://image.tmdb.org/t/p/w500${item.poster_path}`
                        }
                        alt={displayTitle}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div
                        style={{
                          padding: 16,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          height: '100%',
                          textAlign: 'center',
                        }}
                      >
                        {displayTitle}
                      </div>
                    )}

                    {/* Hover Overlay with Quick Play & Details Actions */}
                    <div className="poster-card-overlay" style={{ pointerEvents: 'auto' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#ffffff', lineHeight: 1.25 }}>
                        {displayTitle}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginTop: 4,
                          fontSize: 11,
                          color: 'var(--muted)',
                        }}
                      >
                        {year && <span>{year}</span>}
                        {item.vote_average ? (
                          <span style={{ color: '#fbbf24' }}>★ {item.vote_average.toFixed(1)}</span>
                        ) : null}
                      </div>

                      <div style={{ display: 'flex', gap: 6, marginTop: 12, width: '100%', position: 'relative', zIndex: 20 }}>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const hist = useHistoryStore.getState().getHistoryItem(item.id, displayTitle);
                            const season = mediaType === 'tv' ? (hist?.seasonNumber || 1) : undefined;
                            const episode = mediaType === 'tv' ? (hist?.episodeNumber || 1) : undefined;
                            const saved =
                              mediaType === 'tv' && hist?.episodes?.[`s${season}e${episode}`]
                                ? hist.episodes[`s${season}e${episode}`]
                                : hist;
                            const finished = !!saved && saved.duration > 0 && saved.progress / saved.duration >= 0.95;
                            const resumeSec = saved && saved.progress > 5 && !finished ? Math.floor(saved.progress) : 0;

                            if (
                              await playOfflineIfAvailable(
                                {
                                  ids: [item.id, ...(hist?.aliases || [])],
                                  title: displayTitle,
                                  type: mediaType,
                                  season,
                                  episode,
                                },
                                resumeSec,
                              )
                            ) {
                              return;
                            }

                            const navState = {
                              title: displayTitle,
                              poster: item.poster_path || '',
                              backdrop: item.backdrop_path || '',
                              ...(resumeSec > 0 ? { progress: resumeSec } : {}),
                            };
                            navigate(playRoute(mediaType, item.id, { season, episode, progress: resumeSec }), { state: navState });
                          }}
                          className="btn-primary"
                          style={{
                            flex: 1,
                            padding: '7px 10px',
                            fontSize: 12,
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                            cursor: 'pointer',
                            pointerEvents: 'auto',
                            position: 'relative',
                            zIndex: 25,
                          }}
                        >
                          <Play size={12} fill="currentColor" /> Watch
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            navigate(detailRoute(mediaType, item.id));
                          }}
                          className="btn-secondary"
                          title="View Details"
                          aria-label="View Details"
                          style={{
                            padding: '7px 10px',
                            fontSize: 12,
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            pointerEvents: 'auto',
                            position: 'relative',
                            zIndex: 25,
                          }}
                        >
                          <Info size={13} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <Link
                    to={detailRoute(mediaType, item.id)}
                    style={{ textDecoration: 'none', color: 'inherit' }}
                  >
                    <div
                      style={{
                        marginTop: 8,
                        fontSize: '0.9rem',
                        fontWeight: 500,
                        color: 'var(--text)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {displayTitle}
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
export default FavoritesPage;
