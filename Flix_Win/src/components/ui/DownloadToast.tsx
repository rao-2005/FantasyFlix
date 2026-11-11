/**
 * DownloadToast — pill-style download progress notification
 * Matches the UpdatePrompt pill aesthetic exactly.
 * Shows: started → downloading (with progress) → completed / error
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, CheckCircle, AlertCircle, X, Loader2 } from 'lucide-react';
import { useDownloadStore, DownloadItem } from '../../store/downloadStore';
import { EASE_OUT_EXPO } from '../../utils/animations';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  if (mb < 1000) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

interface ToastEntry {
  key: string;
  title: string;
  status: 'starting' | 'downloading' | 'completed' | 'error';
  progress?: number;
  speed?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
  providerName?: string;
  dismissedAt?: number;
}

export function DownloadToast() {
  const downloads = useDownloadStore(s => s.downloads);
  const updateDownload = useDownloadStore(s => s.updateDownload);

  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(new Set());
  const prevDownloadsRef = useRef<DownloadItem[]>([]);
  const completionTimers = useRef<Map<string, number>>(new Map());

  // Listen to download progress events from Electron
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
        providerId: data.providerName,
      });
    });

    return unsub;
  }, [updateDownload]);

  // Derive toast state from downloads
  useEffect(() => {
    const prev = prevDownloadsRef.current;

    setToasts(current => {
      const updated = [...current];

      for (const dl of downloads) {
        if (dismissedKeys.has(dl.key)) continue;

        const existing = updated.find(t => t.key === dl.key);

        if (dl.status === 'downloading' || dl.status === 'queued') {
          if (existing) {
            existing.status = 'downloading';
            existing.progress = dl.progress;
            existing.speed = dl.speed;
            existing.downloadedBytes = dl.downloadedBytes;
            existing.totalBytes = dl.totalBytes;
            existing.providerName = dl.providerId;
          } else {
            // New download started
            updated.push({
              key: dl.key,
              title: dl.media_type === 'tv'
                ? `${dl.title} S${dl.season}E${dl.episode}`
                : dl.title,
              status: 'downloading',
              progress: dl.progress,
              speed: dl.speed,
              downloadedBytes: dl.downloadedBytes,
              totalBytes: dl.totalBytes,
              providerName: dl.providerId,
            });
          }
        } else if (dl.status === 'completed') {
          if (existing && existing.status !== 'completed') {
            existing.status = 'completed';
            existing.progress = 100;
            // Auto-dismiss after 5s
            if (!completionTimers.current.has(dl.key)) {
              const timerId = window.setTimeout(() => {
                setDismissedKeys(prev => new Set(prev).add(dl.key));
                completionTimers.current.delete(dl.key);
              }, 5000);
              completionTimers.current.set(dl.key, timerId);
            }
          } else if (!existing) {
            // Check if it just completed (was downloading in prev)
            const wasPrev = prev.find(p => p.key === dl.key);
            if (wasPrev && (wasPrev.status === 'downloading' || wasPrev.status === 'queued')) {
              updated.push({
                key: dl.key,
                title: dl.media_type === 'tv'
                  ? `${dl.title} S${dl.season}E${dl.episode}`
                  : dl.title,
                status: 'completed',
                progress: 100,
              });
              const timerId = window.setTimeout(() => {
                setDismissedKeys(prev => new Set(prev).add(dl.key));
                completionTimers.current.delete(dl.key);
              }, 5000);
              completionTimers.current.set(dl.key, timerId);
            }
          }
        } else if (dl.status === 'error') {
          if (existing) {
            existing.status = 'error';
            existing.error = dl.error;
          } else {
            const wasPrev = prev.find(p => p.key === dl.key);
            if (wasPrev && (wasPrev.status === 'downloading' || wasPrev.status === 'queued')) {
              updated.push({
                key: dl.key,
                title: dl.media_type === 'tv'
                  ? `${dl.title} S${dl.season}E${dl.episode}`
                  : dl.title,
                status: 'error',
                error: dl.error,
              });
            }
          }
        }
      }

      // Remove dismissed ones
      return updated.filter(t => !dismissedKeys.has(t.key));
    });

    prevDownloadsRef.current = [...downloads];
  }, [downloads, dismissedKeys]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      completionTimers.current.forEach(id => clearTimeout(id));
    };
  }, []);

  const handleDismiss = useCallback((key: string) => {
    setDismissedKeys(prev => new Set(prev).add(key));
    const timerId = completionTimers.current.get(key);
    if (timerId) {
      clearTimeout(timerId);
      completionTimers.current.delete(key);
    }
  }, []);

  // Show the most recent active toast, or the latest completed/error
  const visibleToasts = toasts.slice(-3); // Show max 3 toasts

  if (visibleToasts.length === 0) return null;

  return (
    <div style={{
      position: 'fixed',
      right: 28,
      bottom: 28,
      zIndex: 1100,
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
      pointerEvents: 'none',
    }}>
      <AnimatePresence>
        {visibleToasts.map((toast) => (
          <motion.div
            key={toast.key}
            className={`upd-pill${toast.status === 'error' ? ' upd-pill--error' : ''}`}
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
            style={{
              pointerEvents: 'auto',
              borderColor: toast.status === 'completed'
                ? 'rgba(34, 197, 94, 0.35)'
                : toast.status === 'error'
                  ? 'rgba(248, 113, 113, 0.35)'
                  : undefined,
              boxShadow: toast.status === 'completed'
                ? '0 12px 36px rgba(0,0,0,0.7), 0 0 16px rgba(34,197,94,0.15)'
                : undefined,
            }}
          >
            {/* Icon */}
            {toast.status === 'downloading' && (
              <Loader2 size={16} className="animate-spin" color="var(--accent)" />
            )}
            {toast.status === 'completed' && (
              <CheckCircle size={16} color="#22c55e" />
            )}
            {toast.status === 'error' && (
              <AlertCircle size={16} color="#f87171" />
            )}
            {toast.status === 'starting' && (
              <Download size={16} color="var(--accent)" />
            )}

            {/* Text */}
            <div className="upd-pill__text">
              <span className="upd-pill__label" style={{ 
                maxWidth: 200, 
                overflow: 'hidden', 
                textOverflow: 'ellipsis' 
              }}>
                {toast.status === 'completed' && '✓ '}
                {toast.status === 'error' && '✗ '}
                {toast.title}
              </span>
              <span className="upd-pill__meta" style={{
                color: toast.status === 'completed'
                  ? '#22c55e'
                  : toast.status === 'error'
                    ? '#f87171'
                    : undefined,
              }}>
                {toast.status === 'downloading' && toast.progress != null && (
                  <>
                    {toast.progress.toFixed(0)}%
                    {toast.totalBytes && toast.totalBytes > 0
                      ? ` of ${formatBytes(toast.totalBytes)}`
                      : ''}
                    {toast.speed && toast.speed > 0
                      ? ` · ${formatBytes(toast.speed)}/s`
                      : ' · Calculating…'}
                    {toast.providerName ? ` · ${toast.providerName}` : ''}
                  </>
                )}
                {toast.status === 'completed' && 'Download complete'}
                {toast.status === 'error' && (toast.error || 'Download failed')}
                {toast.status === 'starting' && 'Starting download…'}
              </span>
            </div>

            {/* Progress bar (downloading only) */}
            {toast.status === 'downloading' && toast.progress != null && (
              <div className="upd-pill__track">
                <motion.div
                  className="upd-pill__fill"
                  animate={{ width: `${Math.min(toast.progress, 100)}%` }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                  style={{
                    background: 'var(--accent)',
                  }}
                />
              </div>
            )}

            {/* Completed green bar */}
            {toast.status === 'completed' && (
              <div className="upd-pill__track">
                <div
                  className="upd-pill__fill"
                  style={{ width: '100%', background: '#22c55e', boxShadow: '0 0 8px rgba(34,197,94,0.4)' }}
                />
              </div>
            )}

            {/* Dismiss */}
            <button
              type="button"
              className="upd-pill__dismiss"
              onClick={() => handleDismiss(toast.key)}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
