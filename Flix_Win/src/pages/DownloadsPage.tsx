import { useState, useMemo, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Download, Trash2, FolderOpen, Film, Tv, Play,
  ChevronDown, ChevronRight, X, FolderClosed,
  CheckCircle, AlertCircle, Loader, Clock,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDownloadStore, DownloadItem } from '../store/downloadStore';
import { useHistoryStore, historyMatches } from '../store/historyStore';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';

// ─── Format helpers ─────────────────────────────────────────────────────────
function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (!bps) return '';
  return `${formatBytes(bps)}/s`;
}

// ─── Status icon/color ──────────────────────────────────────────────────────
function StatusBadge({ status }: { status?: string }) {
  if (status === 'completed') return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#22c55e', fontSize: '0.75rem', fontWeight: 600 }}>
      <CheckCircle size={13} /> Done
    </span>
  );
  if (status === 'downloading') return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--accent)', fontSize: '0.75rem', fontWeight: 600 }}>
      <Loader size={13} style={{ animation: 'spin 1s linear infinite' }} /> Downloading
    </span>
  );
  if (status === 'error') return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#ef4444', fontSize: '0.75rem', fontWeight: 600 }}>
      <AlertCircle size={13} /> Error
    </span>
  );
  if (status === 'cancelled') return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--muted)', fontSize: '0.75rem' }}>
      <X size={13} /> Cancelled
    </span>
  );
  if (status === 'queued') return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--muted)', fontSize: '0.75rem' }}>
      <Clock size={13} /> Queued
    </span>
  );
  return null;
}

// ─── Progress bar ───────────────────────────────────────────────────────────
function ProgressBar({ progress, color = 'var(--accent)' }: { progress?: number; color?: string }) {
  if (!progress && progress !== 0) return null;
  return (
    <div style={{
      height: 3, borderRadius: 4,
      background: 'rgba(255,255,255,0.08)',
      marginTop: 6, overflow: 'hidden',
    }}>
      <motion.div
        style={{ height: '100%', background: color, borderRadius: 4 }}
        animate={{ width: `${Math.min(progress, 100)}%` }}
        transition={{ duration: 0.3 }}
      />
    </div>
  );
}

// ─── Single episode / movie row ─────────────────────────────────────────────
function DownloadRow({
  item,
  onPlay,
  onDelete,
  onCancel,
}: {
  item: DownloadItem;
  onPlay: (item: DownloadItem) => void;
  onDelete: (item: DownloadItem) => void;
  onCancel: (item: DownloadItem) => void;
}) {
  const isActive = item.status === 'downloading' || item.status === 'queued';
  const isCompleted = item.status === 'completed';

  // Look up watch progress from history store reactively
  const history = useHistoryStore(s => s.history);
  const watchProgress = useMemo(() => {
    const match = history.find(h => historyMatches(h, item.tmdbId, item.title, item.media_type));

    let progress = 0;
    let duration = 0;

    if (item.media_type === 'tv') {
      const epKey = item.season != null && item.episode != null ? `s${item.season}e${item.episode}` : '';
      if (epKey && match?.episodes && match.episodes[epKey]) {
        progress = match.episodes[epKey].progress || 0;
        duration = match.episodes[epKey].duration || 0;
      } else if (match && match.seasonNumber === item.season && match.episodeNumber === item.episode) {
        progress = match.progress || 0;
        duration = match.duration || 0;
      }

      // Standalone localStorage check fallback
      if (progress === 0 && epKey) {
        try {
          const stored = localStorage.getItem(`watch_prog_${item.tmdbId}_${epKey}`);
          if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed.progress > 0) {
              progress = parsed.progress;
              duration = parsed.duration || 0;
            }
          }
        } catch (e) {}
      }
    } else {
      if (match) {
        progress = match.progress || 0;
        duration = match.duration || 0;
      }
      if (progress === 0) {
        try {
          const stored = localStorage.getItem(`watch_prog_${item.tmdbId}_movie`);
          if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed.progress > 0) {
              progress = parsed.progress;
              duration = parsed.duration || 0;
            }
          }
        } catch (e) {}
      }
    }

    if (progress <= 0) return null;

    if (!duration || duration < 10) {
      if (match?.duration && match.duration > 600) {
        duration = match.duration;
      } else {
        duration = Math.max(progress + 300, 2700);
      }
    }

    const pct = Math.round((progress / duration) * 100);
    if (pct < 2) return null; // don't show for barely-started (<2%)
    const watchedMin = Math.floor(progress / 60);
    const remainMin = Math.max(0, Math.ceil((duration - progress) / 60));
    return { pct: Math.min(pct, 100), watchedMin, remainMin };
  }, [history, item.tmdbId, item.media_type, item.season, item.episode]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -20 }}
      style={{
        display: 'flex', alignItems: 'center', gap: 14,
        padding: '12px 16px', borderRadius: 12,
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid var(--line)',
        transition: 'border-color 0.2s',
      }}
    >
      {/* Thumbnail */}
      <div style={{
        width: 48, height: 72, borderRadius: 8,
        overflow: 'hidden', flexShrink: 0,
        background: 'var(--surface)',
        border: '1px solid var(--line)',
      }}>
        {item.poster_path ? (
          <img
            src={item.poster_path.startsWith('http') ? item.poster_path : `https://image.tmdb.org/t/p/w185${item.poster_path}`}
            alt={item.title}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {item.media_type === 'tv' ? <Tv size={18} style={{ opacity: 0.3 }} /> : <Film size={18} style={{ opacity: 0.3 }} />}
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text)', marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {item.media_type === 'tv' ? `S${item.season}E${item.episode} · ${item.episodeName || item.title}` : item.title}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <StatusBadge status={item.status} />
          {item.quality && (
            <span style={{ fontSize: '0.72rem', color: 'var(--muted)', background: 'rgba(255,255,255,0.06)', padding: '1px 6px', borderRadius: 6 }}>
              {item.quality}
            </span>
          )}
          {item.language && (
            <span style={{ fontSize: '0.72rem', color: 'var(--muted)', background: 'rgba(255,255,255,0.06)', padding: '1px 6px', borderRadius: 6 }}>
              {item.language}
            </span>
          )}
          {item.providerId && (
            <span style={{ fontSize: '0.7rem', color: 'var(--muted)', background: 'rgba(255,255,255,0.04)', padding: '1px 6px', borderRadius: 6, opacity: 0.7 }}>
              {item.providerId}
            </span>
          )}
          {item.status === 'downloading' && (
            <span style={{ fontSize: '0.72rem', color: 'var(--accent)', fontWeight: 600, minWidth: 64, display: 'inline-block' }}>
              {item.speed && item.speed > 0 ? formatSpeed(item.speed) : 'Calculating…'}
            </span>
          )}
          {item.status === 'downloading' && item.downloadedBytes != null && item.downloadedBytes > 0 && (
            <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
              {formatBytes(item.downloadedBytes)}{item.totalBytes && item.totalBytes > 0 ? ` / ${formatBytes(item.totalBytes)}` : ''}
            </span>
          )}
          {/* Watch progress label for completed items */}
          {isCompleted && watchProgress && (
            <span style={{
              fontSize: '0.7rem',
              fontWeight: 500,
              color: watchProgress.pct >= 95 ? '#22c55e' : 'var(--accent)',
            }}>
              {watchProgress.pct >= 95
                ? `✓ Watched · ${watchProgress.watchedMin}m`
                : `${watchProgress.watchedMin}m watched · ${watchProgress.remainMin}m left`}
            </span>
          )}
        </div>
        {/* Download progress bar (active downloads) */}
        {isActive && (
          <ProgressBar progress={item.progress} />
        )}
        {/* Watch progress bar — amber for in-progress, green for fully watched */}
        {isCompleted && watchProgress && (
          <ProgressBar
            progress={watchProgress.pct >= 95 ? 100 : watchProgress.pct}
            color={watchProgress.pct >= 95 ? '#22c55e' : 'var(--accent)'}
          />
        )}
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        {isCompleted && item.localPath && (
          <motion.button
            {...buttonPressProps}
            onClick={() => onPlay(item)}
            title="Play offline"
            style={{
              width: 34, height: 34, borderRadius: 8,
              background: 'var(--accent-soft)', border: '1px solid rgba(139,92,247,0.3)',
              color: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <Play size={14} fill="currentColor" />
          </motion.button>
        )}
        {isActive && (
          <motion.button
            {...buttonPressProps}
            onClick={() => onCancel(item)}
            title="Cancel download"
            style={{
              width: 34, height: 34, borderRadius: 8,
              background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
              color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={14} />
          </motion.button>
        )}
        <motion.button
          {...buttonPressProps}
          onClick={() => onDelete(item)}
          title="Remove"
          style={{
            width: 34, height: 34, borderRadius: 8,
            background: 'rgba(255,255,255,0.05)', border: '1px solid var(--line)',
            color: 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          <Trash2 size={14} />
        </motion.button>
      </div>
    </motion.div>
  );
}

// ─── Series Folder ──────────────────────────────────────────────────────────
function SeriesFolder({
  tmdbId: _tmdbId,
  title,
  posterPath,
  episodes,
  onPlay,
  onDelete,
  onCancel,
}: {
  tmdbId: number;
  title: string;
  posterPath: string;
  episodes: DownloadItem[];
  onPlay: (item: DownloadItem) => void;
  onDelete: (item: DownloadItem) => void;
  onCancel: (item: DownloadItem) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [filterSeason, setFilterSeason] = useState<number | 'all'>('all');
  const [showSeasonPicker, setShowSeasonPicker] = useState(false);

  const seasons = useMemo(() => {
    const s = new Set(episodes.map(e => e.season || 1));
    return Array.from(s).sort((a, b) => a - b);
  }, [episodes]);

  const filteredEpisodes = useMemo(() => {
    if (filterSeason === 'all') return episodes;
    return episodes.filter(e => (e.season || 1) === filterSeason);
  }, [episodes, filterSeason]);

  const completedCount = episodes.filter(e => e.status === 'completed').length;
  const activeCount = episodes.filter(e => e.status === 'downloading' || e.status === 'queued').length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      style={{
        borderRadius: 14,
        border: '1px solid var(--line)',
        overflow: 'hidden',
        background: 'rgba(255,255,255,0.025)',
      }}
    >
      {/* Folder header */}
      <button
        onClick={() => setIsOpen(v => !v)}
        style={{
          width: '100%', padding: '14px 16px',
          display: 'flex', alignItems: 'center', gap: 14,
          background: 'none', border: 'none', cursor: 'pointer',
          textAlign: 'left', color: 'var(--text)',
          transition: 'background 0.15s',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.04)')}
        onMouseLeave={e => (e.currentTarget.style.background = 'none')}
      >
        {/* Poster */}
        <div style={{
          width: 52, height: 78, borderRadius: 10,
          overflow: 'hidden', flexShrink: 0,
          background: 'var(--surface)', border: '1px solid var(--line)',
        }}>
          {posterPath ? (
            <img
              src={posterPath.startsWith('http') ? posterPath : `https://image.tmdb.org/t/p/w185${posterPath}`}
              alt={title}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Tv size={20} style={{ opacity: 0.3 }} />
            </div>
          )}
        </div>

        {/* Info */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text)', marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {title}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
              {episodes.length} episode{episodes.length > 1 ? 's' : ''}
            </span>
            {seasons.length > 1 && (
              <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                · {seasons.length} season{seasons.length > 1 ? 's' : ''}
              </span>
            )}
            {completedCount > 0 && (
              <span style={{ fontSize: '0.72rem', color: '#22c55e', background: 'rgba(34,197,94,0.1)', padding: '1px 7px', borderRadius: 8 }}>
                ✓ {completedCount} ready
              </span>
            )}
            {activeCount > 0 && (
              <span style={{ fontSize: '0.72rem', color: 'var(--accent)', background: 'var(--accent-soft)', padding: '1px 7px', borderRadius: 8 }}>
                ↓ {activeCount} downloading
              </span>
            )}
          </div>
        </div>

        <div style={{ color: 'var(--muted)', transition: 'transform 0.2s', transform: isOpen ? 'rotate(90deg)' : 'none' }}>
          <ChevronRight size={20} />
        </div>
      </button>

      {/* Expanded content */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            style={{ overflow: 'hidden' }}
          >
            <div style={{ padding: '0 16px 16px' }}>
              {/* Season filter */}
              {seasons.length > 1 && (
                <div style={{ marginBottom: 14, position: 'relative', display: 'inline-block' }}>
                  <button
                    onClick={() => setShowSeasonPicker(v => !v)}
                    style={{
                      padding: '6px 12px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 600,
                      background: 'var(--surface)', border: '1px solid var(--line-strong)',
                      color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    {filterSeason === 'all' ? 'All Seasons' : `Season ${filterSeason}`}
                    <ChevronDown size={13} />
                  </button>
                  <AnimatePresence>
                    {showSeasonPicker && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        style={{
                          position: 'absolute', top: '110%', left: 0,
                          background: 'var(--surface)', border: '1px solid var(--line-strong)',
                          borderRadius: 10, padding: 6, zIndex: 50,
                          minWidth: 140, boxShadow: '0 10px 30px rgba(0,0,0,0.7)',
                        }}
                      >
                        <button
                          onClick={() => { setFilterSeason('all'); setShowSeasonPicker(false); }}
                          style={{
                            display: 'block', width: '100%', padding: '7px 10px',
                            textAlign: 'left', background: filterSeason === 'all' ? 'var(--accent-soft)' : 'transparent',
                            border: 'none', color: filterSeason === 'all' ? 'var(--accent)' : 'var(--text)',
                            cursor: 'pointer', borderRadius: 7, fontSize: '0.8rem',
                          }}
                        >
                          All Seasons
                        </button>
                        {seasons.map(s => (
                          <button
                            key={s}
                            onClick={() => { setFilterSeason(s); setShowSeasonPicker(false); }}
                            style={{
                              display: 'block', width: '100%', padding: '7px 10px',
                              textAlign: 'left', background: filterSeason === s ? 'var(--accent-soft)' : 'transparent',
                              border: 'none', color: filterSeason === s ? 'var(--accent)' : 'var(--text)',
                              cursor: 'pointer', borderRadius: 7, fontSize: '0.8rem',
                            }}
                          >
                            Season {s}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Episode list */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <AnimatePresence>
                  {filteredEpisodes
                    .sort((a, b) => {
                      if ((a.season || 1) !== (b.season || 1)) return (a.season || 1) - (b.season || 1);
                      return (a.episode || 1) - (b.episode || 1);
                    })
                    .map(ep => (
                      <DownloadRow
                        key={ep.key}
                        item={ep}
                        onPlay={onPlay}
                        onDelete={onDelete}
                        onCancel={onCancel}
                      />
                    ))}
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ─── Main Downloads Page ─────────────────────────────────────────────────────
export function DownloadsPage() {
  const navigate = useNavigate();
  const downloads = useDownloadStore(s => s.downloads);
  const removeDownload = useDownloadStore(s => s.removeDownload);
  const updateDownload = useDownloadStore(s => s.updateDownload);
  const clearCompleted = useDownloadStore(s => s.clearCompleted);

  const [activeTab, setActiveTab] = useState<'all' | 'movie' | 'tv' | 'active'>('all');

  // Subscribe to progress events
  useEffect(() => {
    const electronAPI = (window as any).electronAPI;
    if (!electronAPI?.download?.onProgress) return;

    const unsub = electronAPI.download.onProgress((data: any) => {
      updateDownload(data.key, {
        status: data.status,
        progress: data.progress,
        localPath: data.localPath,
        ...(data.status === 'downloading' ? (data.speed > 0 ? { speed: data.speed } : {}) : { speed: 0 }),
        downloadedBytes: data.downloadedBytes,
        totalBytes: data.totalBytes,
        error: data.error,
      });
    });

    return unsub;
  }, [updateDownload]);

  const handlePlay = useCallback((item: DownloadItem) => {
    if (!item.localPath) return;
    // Include season/episode in URL params so Player reads correct episode (not defaulting to 1)
    const query = new URLSearchParams();
    if (item.media_type === 'tv' && item.season != null) {
      query.set('season', String(item.season));
      if (item.episode != null) query.set('episode', String(item.episode));
    }
    const qs = query.toString() ? `?${query.toString()}` : '';
    navigate(`/play/${item.media_type}/${item.tmdbId}${qs}`, {
      state: {
        title: item.title,
        poster: item.poster_path,
        localFile: item.localPath,
        quality: item.quality,
        season: item.season,
        episode: item.episode,
        subtitlePath: item.subtitleUrl,
      },
    });
  }, [navigate]);

  const handleDelete = useCallback(async (item: DownloadItem) => {
    // Cancel if active
    if (item.status === 'downloading' || item.status === 'queued') {
      const electronAPI = (window as any).electronAPI;
      if (electronAPI?.download?.cancel) {
        await electronAPI.download.cancel(item.key);
      }
    }
    // Delete local file
    if (item.localPath) {
      const electronAPI = (window as any).electronAPI;
      if (electronAPI?.download?.deleteFile) {
        await electronAPI.download.deleteFile(item.localPath);
      }
    }
    removeDownload(item.key);
  }, [removeDownload]);

  const handleCancel = useCallback(async (item: DownloadItem) => {
    const electronAPI = (window as any).electronAPI;
    if (electronAPI?.download?.cancel) {
      await electronAPI.download.cancel(item.key);
    }
    updateDownload(item.key, { status: 'cancelled' });
  }, [updateDownload]);

  // Group downloads
  const { movies, seriesGroups, activeDownloads } = useMemo(() => {
    const filtered = downloads.filter(d => {
      if (activeTab === 'all') return true;
      if (activeTab === 'active') return d.status === 'downloading' || d.status === 'queued';
      return d.media_type === activeTab;
    });

    const movies = filtered.filter(d => d.media_type === 'movie');
    const tvItems = filtered.filter(d => d.media_type === 'tv');
    const activeDownloads = filtered.filter(d => d.status === 'downloading' || d.status === 'queued');

    // Group TV by tmdbId
    const seriesMap = new Map<number, {
      tmdbId: number;
      title: string;
      posterPath: string;
      episodes: DownloadItem[];
    }>();

    for (const item of tvItems) {
      if (!seriesMap.has(item.tmdbId)) {
        seriesMap.set(item.tmdbId, {
          tmdbId: item.tmdbId,
          title: item.title,
          posterPath: item.poster_path,
          episodes: [],
        });
      }
      seriesMap.get(item.tmdbId)!.episodes.push(item);
    }

    return {
      movies,
      seriesGroups: Array.from(seriesMap.values()),
      activeDownloads,
    };
  }, [downloads, activeTab]);

  const hasContent = movies.length > 0 || seriesGroups.length > 0;

  const tabs = [
    { id: 'all', label: 'All', count: downloads.length },
    { id: 'active', label: 'Active', count: downloads.filter(d => d.status === 'downloading' || d.status === 'queued').length },
    { id: 'movie', label: 'Movies', count: downloads.filter(d => d.media_type === 'movie').length },
    { id: 'tv', label: 'Series', count: downloads.filter(d => d.media_type === 'tv').length },
  ] as const;

  return (
    <div style={{ minHeight: '100vh', padding: '40px 48px 80px 84px' }}>
      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
        style={{
          display: 'flex', flexWrap: 'wrap',
          alignItems: 'flex-end', justifyContent: 'space-between',
          gap: 20, marginBottom: 32,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <div style={{
              width: 42, height: 42, borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(139,92,247,0.25), rgba(59,130,246,0.25))',
              border: '1px solid rgba(139,92,247,0.4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <Download size={20} style={{ color: 'var(--accent)' }} />
            </div>
            <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.035em', margin: 0 }}>
              Downloads
            </h1>
          </div>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.9rem' }}>
            {downloads.length === 0
              ? 'No downloads yet'
              : `${downloads.length} item${downloads.length > 1 ? 's' : ''} · ${activeDownloads.length} active`}
          </p>
        </div>

        {/* Actions */}
        {downloads.length > 0 && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              onClick={() => {
                const electronAPI = (window as any).electronAPI;
                electronAPI?.download?.openFolder?.();
              }}
              style={{
                padding: '8px 16px', borderRadius: 10, fontSize: '0.82rem',
                background: 'rgba(255,255,255,0.05)', border: '1px solid var(--line)',
                color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
              }}
            >
              <FolderOpen size={14} /> Open Folder
            </button>
            <button
              onClick={clearCompleted}
              style={{
                padding: '8px 16px', borderRadius: 10, fontSize: '0.82rem',
                background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)',
                color: '#f87171', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
              }}
            >
              <Trash2 size={14} /> Clear Completed
            </button>
          </div>
        )}
      </motion.div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: '7px 16px', borderRadius: 10, fontSize: '0.85rem', fontWeight: 600,
              background: activeTab === tab.id ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
              border: `1px solid ${activeTab === tab.id ? 'rgba(139,92,247,0.4)' : 'var(--line)'}`,
              color: activeTab === tab.id ? 'var(--accent)' : 'var(--muted)',
              cursor: 'pointer', transition: 'all 0.2s',
              display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            {tab.label}
            {tab.count > 0 && (
              <span style={{
                fontSize: '0.7rem', fontWeight: 700,
                background: activeTab === tab.id ? 'rgba(139,92,247,0.3)' : 'rgba(255,255,255,0.1)',
                padding: '1px 6px', borderRadius: 6,
              }}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      {!hasContent ? (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            textAlign: 'center', padding: '80px 40px',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16,
          }}
        >
          <div style={{
            width: 80, height: 80, borderRadius: '50%',
            background: 'rgba(139,92,247,0.08)', border: '1px solid rgba(139,92,247,0.2)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 8,
          }}>
            <FolderClosed size={32} style={{ color: 'rgba(139,92,247,0.5)' }} />
          </div>
          <h2 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0, color: 'var(--text)' }}>
            {activeTab === 'active' ? 'No active downloads' : 'No downloads yet'}
          </h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--muted)', maxWidth: 360, lineHeight: 1.65, margin: 0 }}>
            {activeTab === 'active'
              ? 'Start downloading from the details page to watch content offline.'
              : 'Browse movies and series, then tap the download button to save them for offline viewing.'}
          </p>
          <button
            onClick={() => navigate('/')}
            style={{
              marginTop: 8, padding: '10px 24px', borderRadius: 12,
              background: 'var(--accent)', border: 'none',
              color: '#fff', cursor: 'pointer', fontSize: '0.875rem', fontWeight: 600,
            }}
          >
            Browse Content
          </button>
        </motion.div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {/* Movies Section */}
          {movies.length > 0 && (
            <div>
              {(activeTab === 'all') && (
                <h2 style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--muted)', marginBottom: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  Movies ({movies.length})
                </h2>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <AnimatePresence>
                  {movies.map(item => (
                    <DownloadRow
                      key={item.key}
                      item={item}
                      onPlay={handlePlay}
                      onDelete={handleDelete}
                      onCancel={handleCancel}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </div>
          )}

          {/* Series Section */}
          {seriesGroups.length > 0 && (
            <div>
              {(activeTab === 'all') && (
                <h2 style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--muted)', marginBottom: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  Series ({seriesGroups.reduce((acc, s) => acc + s.episodes.length, 0)} episodes)
                </h2>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <AnimatePresence>
                  {seriesGroups.map(series => (
                    <SeriesFolder
                      key={series.tmdbId}
                      tmdbId={series.tmdbId}
                      title={series.title}
                      posterPath={series.posterPath}
                      episodes={series.episodes}
                      onPlay={handlePlay}
                      onDelete={handleDelete}
                      onCancel={handleCancel}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
