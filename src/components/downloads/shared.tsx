/**
 * The two rows the Downloads routes share: a transfer still in flight, and an episode.
 * Helpers and hooks live in ./helpers so Fast Refresh keeps working on this file.
 */
import { useRef } from 'react';
import { Download, Trash2, Play, X, CheckCircle, AlertCircle, Clock } from 'lucide-react';
import { DownloadItem } from '../../store/downloadStore';
import {
  formatBytes, formatSpeed, episodeLabel, isActiveStatus, useWatchProgress,
} from './helpers';

// ─── Transfer row (a download still in flight) ──────────────────────────────
export function TransferRow({
  item, onCancel,
}: {
  item: DownloadItem;
  onCancel: (item: DownloadItem) => void;
}) {
  const pct = Math.min(Math.max(item.progress ?? 0, 0), 100);
  const queued = item.status === 'queued';
  const label = episodeLabel(item);

  return (
    <div className="dl-transfer">
      <span className="dl-transfer-glyph" aria-hidden="true">
        {queued ? <Clock size={15} /> : <Download size={15} />}
      </span>

      <div className="dl-transfer-body">
        <div className="dl-transfer-top">
          <span className="dl-transfer-title">{label}</span>
          <span className="dl-transfer-pct">{queued ? 'Queued' : item.finalizing ? 'Finalizing' : `${Math.round(pct)}%`}</span>
        </div>
        <div className="dl-meter" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${pct}%` }} data-queued={queued ? 'true' : 'false'} />
        </div>
        <div className="dl-transfer-meta">
          {!queued && (
            <span className="dl-rate">
              {item.finalizing
                ? 'Finalizing'
                : item.waitingForNetwork
                  ? 'Waiting for connection'
                  : item.speed && item.speed > 0 ? formatSpeed(item.speed) : 'Starting…'}
            </span>
          )}
          {item.downloadedBytes != null && item.downloadedBytes > 0 && (
            <span>
              {formatBytes(item.downloadedBytes)}
              {item.totalBytes && item.totalBytes > 0 ? ` of ${formatBytes(item.totalBytes)}` : ''}
            </span>
          )}
          {item.quality && <span>{item.quality}</span>}
        </div>
      </div>

      <button
        className="dl-icon-btn dl-icon-btn--danger"
        onClick={() => onCancel(item)}
        title="Stop this download"
        aria-label={`Stop downloading ${label}`}
      >
        <X size={15} />
      </button>
    </div>
  );
}

// ─── Episode row ────────────────────────────────────────────────────────────
export function EpisodeRow({
  item, onPlay, onDelete, onCancel,
}: {
  item: DownloadItem;
  onPlay: (item: DownloadItem) => void;
  onDelete: (item: DownloadItem, el: HTMLElement | null) => void;
  onCancel: (item: DownloadItem) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const watched = useWatchProgress(item);
  const active = isActiveStatus(item.status);
  const done = item.status === 'completed';
  const failed = item.status === 'error';
  const playable = done && !!item.localPath;

  return (
    <div className="dl-episode" data-dl="episode" ref={rowRef}>
      <span className="dl-episode-no">
        <b>{item.episode}</b>
        <small>S{item.season}</small>
      </span>

      <div className="dl-episode-body">
        <span className="dl-episode-name">{item.episodeName || `Episode ${item.episode}`}</span>
        <span className="dl-episode-meta">
          {failed && <em className="dl-dot-error"><AlertCircle size={11} /> Failed</em>}
          {done && (watched
            ? (watched.finished
                ? <em className="dl-dot-ready"><CheckCircle size={11} /> Watched</em>
                : <em className="dl-dot-accent">{watched.watchedMin}m in · {watched.remainMin}m left</em>)
            : <em className="dl-dot-ready"><CheckCircle size={11} /> Ready</em>)}
          {active && (
            <em className="dl-dot-accent">
              {item.status === 'queued'
                ? 'Queued'
                : item.finalizing
                  ? 'Finalizing'
                  : item.waitingForNetwork
                    ? 'Waiting for connection'
                    : `${Math.round(item.progress ?? 0)}%${item.speed && item.speed > 0 ? ` · ${formatSpeed(item.speed)}` : ''}`}
            </em>
          )}
          {item.quality && <span>{item.quality}</span>}
          {item.providerId && <span className="dl-faint">{item.providerId}</span>}
        </span>

        {(active || (done && watched)) && (
          <div className="dl-meter dl-meter--slim">
            <i
              style={{ width: `${active ? (item.progress ?? 0) : (watched!.finished ? 100 : watched!.pct)}%` }}
              data-done={done && watched?.finished ? 'true' : 'false'}
            />
          </div>
        )}
      </div>

      <div className="dl-episode-acts">
        {playable && (
          <button
            className="dl-icon-btn dl-icon-btn--accent"
            onClick={() => onPlay(item)}
            title="Play offline"
            aria-label={`Play episode ${item.episode}`}
          >
            <Play size={14} fill="currentColor" />
          </button>
        )}
        {active && (
          <button
            className="dl-icon-btn dl-icon-btn--danger"
            onClick={() => onCancel(item)}
            title="Stop this download"
            aria-label={`Stop downloading episode ${item.episode}`}
          >
            <X size={14} />
          </button>
        )}
        <button
          className="dl-icon-btn"
          onClick={() => onDelete(item, rowRef.current)}
          title="Delete the downloaded file"
          aria-label={`Delete episode ${item.episode}`}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
