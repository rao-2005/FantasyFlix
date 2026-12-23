/**
 * DownloadToast — what is downloading right now, and how it ended.
 *
 * The toasts are DERIVED from the download store on every render rather than kept as separate
 * state. The previous version copied store rows into its own list and only ever updated or
 * removed them on "completed" and "error"; cancelling a download (or deleting it from the
 * Downloads page) matched neither, so its toast stayed on screen in its last "downloading"
 * state forever. Derived state cannot drift: if the store row is gone or cancelled, so is the
 * toast.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Download, Check, AlertTriangle, WifiOff, Pause, Play } from 'lucide-react';
import { useDownloadStore, DownloadItem, applyDownloadProgress } from '../../store/downloadStore';
import { Toast, ToastTone } from './Toast';
import { pauseDownload, resumeDownload } from '../../utils/downloadJobs';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  if (mb < 1000) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)} sec left`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min left`;
  const h = Math.floor(seconds / 3600);
  const m = Math.ceil((seconds % 3600) / 60);
  return `${h} h ${m} min left`;
}

const COMPLETE_VISIBLE_MS = 5000;
const MAX_TOASTS = 3;

const isActive = (d: DownloadItem) => d.status === 'downloading' || d.status === 'queued' || d.status === 'paused';
const labelFor = (d: DownloadItem) =>
  d.media_type === 'tv' ? `${d.title} S${d.season}E${d.episode}` : d.title;

/** A dismissal only applies to one run of one download, in one phase of it. */
const dismissToken = (d: DownloadItem) =>
  `${d.addedAt}:${isActive(d) ? 'active' : d.status}`;

export function DownloadToast() {
  const downloads = useDownloadStore(s => s.downloads);

  // key -> dismissToken at the moment the user closed it
  const [dismissed, setDismissed] = useState<Record<string, string>>({});
  // key -> when we SAW it finish in this session (so old completions are not replayed on launch)
  const [finishedAt, setFinishedAt] = useState<Record<string, number>>({});
  const prevStatus = useRef<Record<string, DownloadItem['status']>>({});

  // Live progress from the main process.
  useEffect(() => {
    const electronAPI = (window as any).electronAPI;
    if (!electronAPI?.download?.onProgress) return;
    return electronAPI.download.onProgress(applyDownloadProgress);
  }, []);

  // Note the moment a download we were showing as active finishes or fails.
  useEffect(() => {
    const now = Date.now();
    const next: Record<string, number> = {};
    for (const d of downloads) {
      const before = prevStatus.current[d.key];
      const wasActive = before === 'downloading' || before === 'queued';
      if (wasActive && (d.status === 'completed' || d.status === 'error')) next[d.key] = now;
      prevStatus.current[d.key] = d.status;
    }
    if (Object.keys(next).length) setFinishedAt(prev => ({ ...prev, ...next }));
  }, [downloads]);

  // Re-evaluate once the completion window of the newest finished download has elapsed.
  // `tick` is part of the visibility memo's inputs below. It has to be: the memo reads the clock,
  // and without a changing input it would keep returning the same list, so the completed toast
  // never left the screen even though this timer fired.
  const [tick, force] = useState(0);
  useEffect(() => {
    const live = downloads
      .filter(d => d.status === 'completed' && finishedAt[d.key])
      .map(d => finishedAt[d.key] + COMPLETE_VISIBLE_MS - Date.now())
      .filter(ms => ms > 0);
    if (live.length === 0) return;
    const id = window.setTimeout(() => force(n => n + 1), Math.min(...live) + 30);
    return () => window.clearTimeout(id);
  }, [downloads, finishedAt]);

  const visible = useMemo(() => {
    const now = Date.now();
    // A whole season queued up should not stack a toast per waiting episode: while anything is
    // actually transferring, only the transferring ones get a toast.
    const anyTransferring = downloads.some(d => d.status === 'downloading');
    const rows = downloads.filter(d => {
      if (dismissed[d.key] === dismissToken(d)) return false;
      if (d.status === 'queued' && anyTransferring) return false;
      if (isActive(d)) return true;
      if (d.status === 'completed') {
        const at = finishedAt[d.key];
        return !!at && now - at < COMPLETE_VISIBLE_MS;
      }
      if (d.status === 'error') return !!finishedAt[d.key];
      return false; // cancelled, or anything else: no toast
    });
    // Running work first, newest last so it sits closest to the corner.
    rows.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || a.addedAt - b.addedAt);
    return rows.slice(-MAX_TOASTS);
  }, [downloads, dismissed, finishedAt, tick]);

  const dismiss = useCallback((d: DownloadItem) => {
    setDismissed(prev => ({ ...prev, [d.key]: dismissToken(d) }));
  }, []);

  return (
    <AnimatePresence>
      {visible.map((d) => {
        let tone: ToastTone = 'progress';
        let glyph = <Download size={15} />;
        let meta: string = '';
        let percent: number | undefined;

        if (d.status === 'completed') {
          tone = 'success';
          glyph = <Check size={16} strokeWidth={2.6} />;
          meta = 'Ready to watch offline';
          percent = 100;
        } else if (d.status === 'error') {
          tone = 'error';
          glyph = <AlertTriangle size={15} />;
          meta = d.error || 'Download failed';
        } else if (d.status === 'paused') {
          glyph = <Pause size={15} />;
          const p = d.progress ?? 0;
          percent = p > 0 ? p : undefined;
          meta = `Paused${p > 0 ? ` at ${Math.round(p)}%` : ''}${d.notice ? ` · ${d.notice}` : ''}`;
        } else if (d.finalizing) {
          // Everything is downloaded; the file is being assembled. Not "starting".
          glyph = <Download size={15} />;
          meta = 'Finalizing';
          percent = 100;
        } else if (d.waitingForNetwork) {
          tone = 'waiting';
          glyph = <WifiOff size={15} />;
          meta = 'Waiting for connection. Resumes by itself.';
          percent = d.progress ?? 0;
        } else {
          const p = d.progress ?? 0;
          const hasData = (d.downloadedBytes ?? 0) > 0 || p > 0;
          percent = hasData ? p : undefined;
          const parts: string[] = [];
          if (hasData) parts.push(`${Math.round(p)}%`);
          if (d.speed && d.speed > 0) {
            parts.push(`${formatBytes(d.speed)}/s`);
            if (d.totalBytes && d.totalBytes > 0 && d.downloadedBytes != null) {
              const eta = formatEta((d.totalBytes - d.downloadedBytes) / d.speed);
              if (eta) parts.push(eta);
            }
          } else {
            parts.push(d.status === 'queued' ? 'Queued' : 'Starting');
          }
          meta = parts.join(' · ');
        }

        return (
          <Toast
            key={d.key}
            tone={tone}
            glyph={glyph}
            title={labelFor(d)}
            meta={meta}
            percent={percent}
            actions={
              d.status === 'paused' ? (
                <button type="button" className="tst-x" onClick={() => resumeDownload(d.key)} aria-label="Resume download" title="Resume">
                  <Play size={14} fill="currentColor" />
                </button>
              ) : (d.status === 'downloading' || d.status === 'queued') && !d.finalizing && d.pausable !== false ? (
                <button type="button" className="tst-x" onClick={() => { void pauseDownload(d.key); }} aria-label="Pause download" title="Pause">
                  <Pause size={14} />
                </button>
              ) : undefined
            }
            onDismiss={() => dismiss(d)}
            dismissLabel={isActive(d) ? 'Hide this notification' : 'Dismiss'}
          />
        );
      })}
    </AnimatePresence>
  );
}
