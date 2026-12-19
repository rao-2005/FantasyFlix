/**
 * HistoryPage — Local watch history & continuity (Electron)
 *
 * Reads from the localStorage-persisted history store.
 * Allows quick resumption with server, audio/mirror, and exact timestamp preservation.
 */

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Clock,
  Play,
  Trash2,
  X,
  AlertTriangle,
  Film,
  Tv,
  Sparkles,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useHistoryStore, HistoryItem } from '../store/historyStore';
import { useProviderStore } from '../store/providerStore';
import { useOfflineFirst } from '../components/downloads/helpers';
import { buttonPressProps } from '../utils/animations';
import { useEscapeClose } from '../utils/useEscapeClose';
import { fxDelay } from '../store/effectsStore';
import { detailRoute, playRoute } from '../types/media';

const formatTime = (seconds: number) => {
  if (!seconds || seconds <= 0) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};

const timeAgo = (ts: number) => {
  if (!ts) return 'Recently';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

export function HistoryPage() {
  const navigate = useNavigate();
  const history = useHistoryStore((s) => s.history);
  const removeFromHistory = useHistoryStore((s) => s.removeFromHistory);
  const clearHistory = useHistoryStore((s) => s.clearHistory);
  const providers = useProviderStore((s) => s.providers);
  const selectProvider = useProviderStore((s) => s.selectProvider);
  const playOfflineIfAvailable = useOfflineFirst();

  const [confirmClear, setConfirmClear] = useState(false);
  useEscapeClose(confirmClear, () => setConfirmClear(false));
  const [filter, setFilter] = useState<'all' | 'movie' | 'tv'>('all');

  const moviesCount = history.filter((h) => h.type === 'movie').length;
  const tvCount = history.filter((h) => h.type === 'tv').length;

  const filteredHistory = history.filter((item) => {
    if (filter === 'all') return true;
    return item.type === filter;
  });

  const resume = async (item: HistoryItem) => {
    const finished = item.duration > 0 && item.progress / item.duration >= 0.95;
    const resumeSec = item.progress > 5 && !finished ? Math.floor(item.progress) : 0;

    // Downloaded local file always takes precedence over online streaming.
    if (await playOfflineIfAvailable(
      {
        ids: [item.id, ...(item.aliases || [])],
        title: item.title,
        type: item.type,
        season: item.type === 'tv' ? (item.seasonNumber || 1) : undefined,
        episode: item.type === 'tv' ? (item.episodeNumber || 1) : undefined,
      },
      resumeSec,
    )) return;
    const byId = item.selectedProviderId
      ? providers.find((p) => p.id === item.selectedProviderId)
      : undefined;
    const byName = item.selectedProvider
      ? providers.find((p) => p.name.toLowerCase() === item.selectedProvider?.toLowerCase())
      : undefined;
    const byIndex =
      item.selectedProviderIndex !== undefined && item.selectedProviderIndex >= 0
        ? providers[item.selectedProviderIndex]
        : undefined;
    const target = byId || byName || byIndex;
    if (target) selectProvider(target.id);

    const params = new URLSearchParams();
    if (item.type === 'tv') {
      params.set('season', String(item.seasonNumber || 1));
      params.set('episode', String(item.episodeNumber || 1));
    }
    if (item.progress > 0) {
      params.set('progress', String(Math.floor(item.progress)));
    }

    const serverId =
      target?.id ||
      item.selectedProviderId ||
      (item.selectedProvider ? item.selectedProvider.toLowerCase() : undefined);
    const serverName = target?.name || item.selectedProvider;
    if (serverId) {
      params.set('server', serverId);
      params.set('providerId', serverId);
    }
    if (serverName) {
      params.set('provider', serverName);
    }
    if (item.selectedMirror !== undefined && item.selectedMirror >= 0) {
      params.set('mirror', String(item.selectedMirror));
    }
    if (item.selectedLanguage) {
      params.set('lang', item.selectedLanguage);
      params.set('language', item.selectedLanguage);
    }

    navigate(playRoute(item.type, item.id, { season: item.seasonNumber, episode: item.episodeNumber, progress: resumeSec }), {
      state: {
        title: item.title,
        poster: item.thumbnail,
        server: serverId,
        providerId: serverId,
        provider: serverName,
        mirror: item.selectedMirror ?? 0,
        progress: Math.floor(item.progress || 0),
        selectedLanguage: item.selectedLanguage,
        language: item.selectedLanguage,
      },
    });
  };

  return (
    <div
      className="page-content"
      style={{
        maxWidth: 880,
        margin: '0 auto',
        paddingTop: 50,
        paddingBottom: 90,
        position: 'relative',
      }}
    >
      {/* Ambient background glow */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 720,
          height: 280,
          background: 'radial-gradient(ellipse 460px 180px at 50% -20px, rgba(139, 92, 247, 0.14), transparent)',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />

      {/* Header bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 24,
          flexWrap: 'wrap',
          gap: 16,
          position: 'relative',
          zIndex: 1,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              background: 'rgba(139, 92, 247, 0.12)',
              border: '1px solid rgba(139, 92, 247, 0.28)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 16px rgba(139, 92, 247, 0.2)',
            }}
          >
            <Clock size={22} color="var(--accent)" />
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: '1.75rem',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                }}
              >
                Watch history
              </h1>
              {history.length > 0 && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '2px 9px',
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.06)',
                    color: 'var(--muted)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                  }}
                >
                  {history.length} {history.length === 1 ? 'title' : 'titles'}
                </span>
              )}
            </div>
            <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--muted)' }}>
              Resume playback with saved timestamps and providers
            </p>
          </div>
        </div>

        {/* Clear History Controls */}
        {history.length > 0 && (
          <div>
            {!confirmClear ? (
              <motion.button
                {...buttonPressProps}
                onClick={() => setConfirmClear(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  padding: '8px 15px',
                  borderRadius: 12,
                  fontSize: 13,
                  fontWeight: 500,
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                }}
                whileHover={{
                  color: '#f87171',
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                }}
              >
                <Trash2 size={14} /> Clear all
              </motion.button>
            ) : (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(239, 68, 68, 0.08)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: 12,
                  padding: '4px 8px',
                }}
              >
                <span style={{ fontSize: 12.5, color: '#f87171', fontWeight: 500, paddingLeft: 4 }}>
                  Clear history?
                </span>
                <button
                  onClick={() => {
                    clearHistory();
                    setConfirmClear(false);
                  }}
                  style={{
                    background: '#ef4444',
                    border: 'none',
                    color: '#ffffff',
                    padding: '6px 12px',
                    borderRadius: 8,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(239, 68, 68, 0.4)',
                  }}
                >
                  Yes, clear
                </button>
                <button
                  onClick={() => setConfirmClear(false)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--muted)',
                    padding: '6px 10px',
                    borderRadius: 8,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter Tabs (All / Movies / Series) */}
      {history.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 20,
            borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
            paddingBottom: 14,
          }}
        >
          <button
            onClick={() => setFilter('all')}
            style={{
              padding: '6px 14px',
              borderRadius: 20,
              fontSize: 12.5,
              fontWeight: 600,
              border: filter === 'all' ? '1px solid var(--accent)' : '1px solid transparent',
              background: filter === 'all' ? 'rgba(139, 92, 247, 0.16)' : 'rgba(255, 255, 255, 0.03)',
              color: filter === 'all' ? '#f3f1fa' : 'var(--muted)',
              cursor: 'pointer',
              transition: 'all 0.18s ease',
            }}
          >
            All ({history.length})
          </button>

          {moviesCount > 0 && (
            <button
              onClick={() => setFilter('movie')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 20,
                fontSize: 12.5,
                fontWeight: 600,
                border: filter === 'movie' ? '1px solid var(--accent)' : '1px solid transparent',
                background: filter === 'movie' ? 'rgba(139, 92, 247, 0.16)' : 'rgba(255, 255, 255, 0.03)',
                color: filter === 'movie' ? '#f3f1fa' : 'var(--muted)',
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
            >
              <Film size={13} /> Movies ({moviesCount})
            </button>
          )}

          {tvCount > 0 && (
            <button
              onClick={() => setFilter('tv')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                borderRadius: 20,
                fontSize: 12.5,
                fontWeight: 600,
                border: filter === 'tv' ? '1px solid var(--accent)' : '1px solid transparent',
                background: filter === 'tv' ? 'rgba(139, 92, 247, 0.16)' : 'rgba(255, 255, 255, 0.03)',
                color: filter === 'tv' ? '#f3f1fa' : 'var(--muted)',
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
            >
              <Tv size={13} /> TV Series ({tvCount})
            </button>
          )}
        </div>
      )}

      {/* Empty State */}
      {history.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.3 }}
          style={{
            textAlign: 'center',
            padding: '70px 24px',
            background: 'rgba(14, 12, 22, 0.5)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
            borderRadius: 20,
            backdropFilter: 'blur(12px)',
          }}
        >
          <div
            style={{
              width: 68,
              height: 68,
              borderRadius: 20,
              background: 'rgba(139, 92, 247, 0.1)',
              border: '1px solid rgba(139, 92, 247, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              boxShadow: '0 4px 20px rgba(139, 92, 247, 0.2)',
            }}
          >
            <Clock size={32} color="var(--accent)" />
          </div>

          <h2
            style={{
              fontSize: '1.35rem',
              fontWeight: 700,
              color: 'var(--text)',
              marginBottom: 8,
              letterSpacing: '-0.01em',
            }}
          >
            No watch history yet
          </h2>
          <p
            style={{
              fontSize: 14,
              color: 'var(--muted)',
              marginBottom: 24,
              maxWidth: 400,
              margin: '0 auto 24px',
              lineHeight: 1.5,
            }}
          >
            Movies and TV episodes you stream will automatically appear here with saved timestamps and providers.
          </p>
          <motion.button
            {...buttonPressProps}
            onClick={() => navigate('/')}
            className="btn-primary"
            style={{
              padding: '11px 24px',
              fontSize: 14,
              borderRadius: 12,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Sparkles size={16} /> Explore Titles
          </motion.button>
        </motion.div>
      ) : filteredHistory.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '50px 20px', color: 'var(--muted)' }}>
          <p style={{ fontSize: 14 }}>No titles found for this category.</p>
        </div>
      ) : (
        /* History Items List */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <AnimatePresence mode="popLayout">
            {filteredHistory.map((item, index) => {
              const pct =
                item.duration > 0
                  ? Math.min(Math.round((item.progress / item.duration) * 100), 100)
                  : 0;

              return (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.2 } }}
                  transition={{ duration: 0.25, delay: fxDelay(Math.min(index * 0.025, 0.2)) }}
                  onClick={() => navigate(detailRoute(item.type, item.id))}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 16,
                    background: 'rgba(16, 13, 24, 0.75)',
                    border: '1px solid rgba(255, 255, 255, 0.07)',
                    borderRadius: 16,
                    padding: '14px 18px',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    position: 'relative',
                    backdropFilter: 'blur(16px)',
                    boxShadow: '0 4px 20px rgba(0, 0, 0, 0.3)',
                    transition: 'all 0.22s var(--ease-out-expo)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(24, 20, 36, 0.85)';
                    e.currentTarget.style.borderColor = 'rgba(139, 92, 247, 0.35)';
                    e.currentTarget.style.transform = 'translateY(-2px)';
                    e.currentTarget.style.boxShadow =
                      '0 10px 30px rgba(0,0,0,0.5), 0 0 20px rgba(139,92,247,0.18)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(16, 13, 24, 0.75)';
                    e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.07)';
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = '0 4px 20px rgba(0, 0, 0, 0.3)';
                  }}
                >
                  {/* Poster Thumbnail */}
                  <div
                    style={{
                      width: 64,
                      height: 94,
                      borderRadius: 12,
                      overflow: 'hidden',
                      flexShrink: 0,
                      position: 'relative',
                      background: 'var(--raised)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
                    }}
                  >
                    {item.thumbnail ? (
                      <img
                        src={
                          item.thumbnail.startsWith('http')
                            ? item.thumbnail
                            : `https://image.tmdb.org/t/p/w185${item.thumbnail}`
                        }
                        alt={item.title}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: 'var(--muted)',
                        }}
                      >
                        <Film size={22} opacity={0.4} />
                      </div>
                    )}
                  </div>

                  {/* Details info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {/* Tags row */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        marginBottom: 4,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 6,
                          background:
                            item.type === 'tv'
                              ? 'rgba(56, 189, 248, 0.15)'
                              : 'rgba(139, 92, 247, 0.15)',
                          color: item.type === 'tv' ? '#38bdf8' : '#c4b5fd',
                          border:
                            item.type === 'tv'
                              ? '1px solid rgba(56, 189, 248, 0.3)'
                              : '1px solid rgba(139, 92, 247, 0.3)',
                          textTransform: 'uppercase',
                          letterSpacing: '0.03em',
                        }}
                      >
                        {item.type === 'tv'
                          ? `S${item.seasonNumber || 1} : E${item.episodeNumber || 1}`
                          : 'Movie'}
                      </span>

                      {item.selectedProvider && (
                        <span
                          style={{
                            fontSize: 11,
                            color: 'var(--muted)',
                            background: 'rgba(255, 255, 255, 0.04)',
                            padding: '2px 7px',
                            borderRadius: 6,
                            border: '1px solid rgba(255, 255, 255, 0.06)',
                          }}
                        >
                          {item.selectedProvider}
                        </span>
                      )}

                      {item.episodeTitle && (
                        <span
                          style={{
                            fontSize: 12,
                            color: 'var(--muted)',
                            fontStyle: 'italic',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: 240,
                          }}
                        >
                          "{item.episodeTitle}"
                        </span>
                      )}
                    </div>

                    {/* Title */}
                    <div
                      style={{
                        fontSize: 16.5,
                        fontWeight: 700,
                        color: 'var(--text)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        letterSpacing: '-0.015em',
                      }}
                    >
                      {item.title}
                    </div>

                    {/* Meta stats */}
                    <div
                      className="tabular-nums"
                      style={{
                        fontSize: 12.5,
                        color: 'var(--muted)',
                        marginTop: 4,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{item.progress > 0 ? `${formatTime(item.progress)} watched` : 'Started'}</span>
                      {pct > 0 && <span>• {pct}%</span>}
                      <span>• {timeAgo(item.lastWatchedAt)}</span>
                    </div>

                    {/* Progress Bar with glowing tip */}
                    {pct > 0 && (
                      <div
                        style={{
                          height: 4,
                          borderRadius: 3,
                          marginTop: 8,
                          background: 'rgba(255, 255, 255, 0.08)',
                          maxWidth: 320,
                          overflow: 'hidden',
                          position: 'relative',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${pct}%`,
                            background: 'linear-gradient(90deg, #8B5CF7 0%, #a78bfa 100%)',
                            boxShadow: '0 0 10px var(--accent-glow)',
                            borderRadius: 3,
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Actions group */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      flexShrink: 0,
                    }}
                  >
                    {/* Resume Button */}
                    <motion.div
                      {...buttonPressProps}
                      role="button"
                      tabIndex={0}
                      title="Resume playback"
                      onClick={(e) => {
                        e.stopPropagation();   // the card itself opens the details page
                        resume(item);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          resume(item);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        cursor: 'pointer',
                        background: 'linear-gradient(135deg, #8B5CF7 0%, #7C3AED 100%)',
                        color: '#ffffff',
                        padding: '9px 18px',
                        borderRadius: 22,
                        fontSize: 13,
                        fontWeight: 700,
                        flexShrink: 0,
                        boxShadow: '0 4px 16px rgba(139, 92, 247, 0.35)',
                        transition: 'box-shadow 0.2s ease, transform 0.2s ease',
                      }}
                      whileHover={{ scale: 1.04, boxShadow: '0 6px 22px rgba(139, 92, 247, 0.55)' }}
                    >
                      <Play size={13} fill="currentColor" />
                      <span>Resume</span>
                    </motion.div>

                    {/* Remove Action Button */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFromHistory(item.id);
                      }}
                      aria-label="Remove from history"
                      title="Remove from history"
                      style={{
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid rgba(255, 255, 255, 0.06)',
                        cursor: 'pointer',
                        color: 'var(--muted)',
                        padding: 8,
                        borderRadius: 10,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        transition: 'all 0.18s ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.color = '#f87171';
                        e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.12)';
                        e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.25)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.color = 'var(--muted)';
                        e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.03)';
                        e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.06)';
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
