/**
 * HistoryPage — local watch history (Electron)
 *
 * Reads from the localStorage-persisted history store. Clicking an item
 * restores the last-used server and resumes playback at the saved position
 * (series resume at their last-played season/episode).
 */

import { motion } from 'framer-motion';
import { Clock, Play, Trash2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useHistoryStore, HistoryItem } from '../store/historyStore';
import { useProviderStore } from '../store/providerStore';

const formatTime = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};

const timeAgo = (ts: number) => {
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
  const history = useHistoryStore(s => s.history);
  const removeFromHistory = useHistoryStore(s => s.removeFromHistory);
  const clearHistory = useHistoryStore(s => s.clearHistory);
  const providers = useProviderStore(s => s.providers);
  const selectProvider = useProviderStore(s => s.selectProvider);

  const resume = (item: HistoryItem) => {
    // Restore the server the item was last watched on (ID first, then name, then index backup)
    const byId = item.selectedProviderId
      ? providers.find(p => p.id === item.selectedProviderId)
      : undefined;
    const byName = item.selectedProvider
      ? providers.find(p => p.name.toLowerCase() === item.selectedProvider?.toLowerCase())
      : undefined;
    const byIndex = item.selectedProviderIndex !== undefined && item.selectedProviderIndex >= 0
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

    const serverId = target?.id || item.selectedProviderId || (item.selectedProvider ? item.selectedProvider.toLowerCase() : undefined);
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

    navigate(`/play/${item.type}/${item.id}?${params.toString()}`, {
      state: {
        title: item.title,
        poster: item.thumbnail,
        server: serverId,
        providerId: serverId,
        provider: serverName,
        mirror: item.selectedMirror ?? 0,
        progress: Math.floor(item.progress || 0),
      },
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ marginTop: 100, maxWidth: 900, marginLeft: 'auto', marginRight: 'auto' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 0 }}>
          <Clock size={28} /> Watch History
        </h1>
        {history.length > 0 && (
          <button
            onClick={clearHistory}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'transparent', border: '1px solid rgba(255,59,48,0.3)',
              color: '#FF3B30', padding: '8px 16px', borderRadius: 10,
              fontSize: 13, fontWeight: 600, cursor: 'pointer',
            }}
          >
            <Trash2 size={14} /> Clear All
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div style={{ textAlign: 'center', paddingTop: 80, color: 'var(--text-secondary)' }}>
          <Clock size={48} style={{ marginBottom: 16, opacity: 0.4 }} />
          <p style={{ fontSize: 16 }}>Nothing watched yet.</p>
          <p style={{ fontSize: 14, marginTop: 4 }}>Movies and shows you play will show up here.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {history.map(item => {
            const pct = item.duration > 0
              ? Math.min(Math.round((item.progress / item.duration) * 100), 100)
              : 0;
            return (
              <motion.div
                key={item.id}
                layout
                whileHover={{ scale: 1.01 }}
                onClick={() => resume(item)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 16,
                  background: 'var(--card-bg)',
                  border: '1px solid rgba(255,255,255,0.06)',
                  borderRadius: 14, padding: 12, cursor: 'pointer',
                  overflow: 'hidden', position: 'relative',
                }}
              >
                {/* Poster */}
                {item.thumbnail ? (
                  <img
                    src={`https://image.tmdb.org/t/p/w185${item.thumbnail}`}
                    alt={item.title}
                    style={{ width: 64, height: 92, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }}
                  />
                ) : (
                  <div style={{
                    width: 64, height: 92, borderRadius: 8, flexShrink: 0,
                    background: 'rgba(255,255,255,0.06)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Play size={20} color="var(--text-secondary)" />
                  </div>
                )}

                {/* Info */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 16, fontWeight: 700, color: 'white',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
                    {item.type === 'tv'
                      ? `Season ${item.seasonNumber || 1} · Episode ${item.episodeNumber || 1}`
                      : 'Movie'}
                    {item.selectedProvider ? ` · ${item.selectedProvider}` : ''}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {item.progress > 0 ? `${formatTime(item.progress)} watched` : 'Started'}
                    {pct > 0 ? ` · ${pct}%` : ''} · {timeAgo(item.lastWatchedAt)}
                  </div>
                  {/* Progress bar */}
                  {pct > 0 && (
                    <div style={{
                      height: 3, borderRadius: 2, marginTop: 8,
                      background: 'rgba(255,255,255,0.08)', maxWidth: 320,
                    }}>
                      <div style={{
                        height: '100%', width: `${pct}%`,
                        background: 'var(--accent)', borderRadius: 2,
                      }} />
                    </div>
                  )}
                </div>

                {/* Resume */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  background: 'var(--accent)', color: 'white',
                  padding: '8px 18px', borderRadius: 20,
                  fontSize: 13, fontWeight: 700, flexShrink: 0,
                }}>
                  <Play size={13} fill="white" /> Resume
                </div>

                {/* Remove */}
                <button
                  onClick={e => { e.stopPropagation(); removeFromHistory(item.id); }}
                  style={{
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: 'rgba(255,255,255,0.35)', padding: 6, flexShrink: 0,
                  }}
                >
                  <X size={16} />
                </button>
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
