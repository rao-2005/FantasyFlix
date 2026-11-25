import { useState, useMemo, useEffect, useRef, useLayoutEffect } from 'react';
import { Download, Trash2, FolderOpen, Film, Tv, Play, FolderClosed, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDownloadStore, DownloadItem } from '../store/downloadStore';
import { formatBytes, posterUrl, isActiveStatus, useWatchProgress, useDownloadActions } from '../components/downloads/helpers';
import { TransferRow } from '../components/downloads/shared';
import { revealLibrary, pressPlay, dealTile } from '../utils/downloadsMotion';

// ─── Library tile (one downloaded title on the shelf) ───────────────────────
function LibraryTile({
  item, episodeCount, readyCount, activeCount, queuedCount, onOpen, onPlay, onDelete,
}: {
  item: DownloadItem;
  episodeCount?: number;
  readyCount?: number;
  activeCount?: number;
  queuedCount?: number;
  onOpen: () => void;
  onPlay: (item: DownloadItem) => void;
  onDelete: (item: DownloadItem, el: HTMLElement | null) => void;
}) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const playRef = useRef<HTMLSpanElement | null>(null);
  const mounted = useRef(false);
  const watched = useWatchProgress(item);
  const isSeries = item.media_type === 'tv';
  const art = posterUrl(item.poster_path);
  const playable = !isSeries && item.status === 'completed' && !!item.localPath;

  // A tile added after the first paint deals itself in; the initial set is handled by
  // revealLibrary, so the two never animate the same element twice.
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      if (tileRef.current?.dataset.late === '1') dealTile(tileRef.current);
    }
  }, []);

  return (
    <div className="dl-tile" data-dl="tile" ref={tileRef}>
      <button
        className="dl-tile-art"
        onClick={() => {
          if (isSeries) onOpen();
          else if (playable) { pressPlay(playRef.current); onPlay(item); }
        }}
        title={isSeries ? `Open ${item.title}` : item.title}
      >
        {art ? (
          <img src={art} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="dl-tile-fallback">{isSeries ? <Tv size={26} /> : <Film size={26} />}</span>
        )}

        <span className="dl-tile-veil" aria-hidden="true" />

        {playable && (
          <span className="dl-tile-play" ref={playRef} aria-hidden="true">
            <Play size={20} fill="currentColor" />
          </span>
        )}
        {isSeries && (
          <>
            <span className="dl-tile-count">{episodeCount}<small>ep</small></span>
            <span className="dl-tile-enter" aria-hidden="true">
              Episodes <ChevronRight size={15} />
            </span>
          </>
        )}

        {/* How far through it you are, drawn on the poster's bottom edge */}
        {!isSeries && watched && (
          <span className="dl-tile-watched" data-done={watched.finished ? 'true' : 'false'}>
            <i style={{ width: `${watched.finished ? 100 : watched.pct}%` }} />
          </span>
        )}
      </button>

      <div className="dl-tile-foot">
        <div className="dl-tile-text">
          <span className="dl-tile-name" title={item.title}>{item.title}</span>
          <span className="dl-tile-sub">
            {isSeries ? (
              <>
                {activeCount ? <em className="dl-dot-active">{activeCount} downloading</em> : null}
                {activeCount && queuedCount ? ' · ' : null}
                {queuedCount ? <span>{queuedCount} queued</span> : null}
                {(activeCount || queuedCount) && readyCount ? ' · ' : null}
                {readyCount ? <em className="dl-dot-ready">{readyCount} ready</em> : null}
                {!activeCount && !queuedCount && !readyCount ? `${episodeCount} episodes` : null}
              </>
            ) : watched ? (
              watched.finished
                ? <em className="dl-dot-ready">Watched</em>
                : `${watched.watchedMin}m in · ${watched.remainMin}m left`
            ) : (
              <>{item.quality || 'Ready'}{item.language ? ` · ${item.language}` : ''}</>
            )}
          </span>
        </div>

        {!isSeries && (
          <div className="dl-tile-acts">
            {playable && (
              <button
                className="dl-icon-btn dl-icon-btn--accent"
                onClick={() => { pressPlay(playRef.current); onPlay(item); }}
                title="Play offline"
                aria-label={`Play ${item.title}`}
              >
                <Play size={14} fill="currentColor" />
              </button>
            )}
            <button
              className="dl-icon-btn"
              onClick={() => onDelete(item, tileRef.current)}
              title="Delete the downloaded file"
              aria-label={`Delete ${item.title}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main page ──────────────────────────────────────────────────────────────
export function DownloadsPage() {
  const navigate = useNavigate();
  const downloads = useDownloadStore(s => s.downloads);
  const updateDownload = useDownloadStore(s => s.updateDownload);
  const clearCompleted = useDownloadStore(s => s.clearCompleted);
  const { play, remove, cancel } = useDownloadActions();

  // "Clear completed" used to drop the rows only, leaving the video and subtitle files on disk
  // with nothing in the app pointing at them (the orphans that piled up in the folder). Delete
  // the files first, then the rows.
  const clearFinished = async () => {
    const electronAPI = (window as any).electronAPI;
    const done = downloads.filter(d => d.status === 'completed' || d.status === 'error');
    for (const d of done) {
      const files = [d.localPath, d.subtitleLocalPath, ...(d.subtitleTracks?.map(t => t.path) ?? []), ...(d.staleFiles ?? [])]
        .filter((p, i, all): p is string => !!p && all.indexOf(p) === i);
      for (const f of files) await electronAPI?.download?.deleteFile?.(f);
    }
    clearCompleted();
  };

  const [activeTab, setActiveTab] = useState<'all' | 'movie' | 'tv' | 'active'>('all');
  const pageRef = useRef<HTMLDivElement | null>(null);

  // Live progress from the main process
  useEffect(() => {
    const electronAPI = (window as any).electronAPI;
    if (!electronAPI?.download?.onProgress) return;
    return electronAPI.download.onProgress((data: any) => {
      updateDownload(data.key, {
        status: data.status,
        progress: data.progress,
        localPath: data.localPath,
        ...(data.subtitlePath ? { subtitleLocalPath: data.subtitlePath } : {}),
        ...(Array.isArray(data.subtitleTracks) && data.subtitleTracks.length ? { subtitleTracks: data.subtitleTracks } : {}),
        waitingForNetwork: !!data.waitingForNetwork,
        finalizing: !!data.finalizing,
        ...(data.status === 'downloading' ? (data.speed > 0 ? { speed: data.speed } : {}) : { speed: 0 }),
        downloadedBytes: data.downloadedBytes,
        totalBytes: data.totalBytes,
        error: data.error,
      });
    });
  }, [updateDownload]);

  const { movies, seriesGroups, activeItems, totalBytes } = useMemo(() => {
    const scoped = downloads.filter(d => {
      if (activeTab === 'all') return true;
      if (activeTab === 'active') return isActiveStatus(d.status);
      return d.media_type === activeTab;
    });

    // tmdbId is typed as a number but a title opened from IMDb carries its "tt…" id
    // instead, so group on the string form rather than coercing it.
    const seriesMap = new Map<string, { seriesId: string; episodes: DownloadItem[]; head: DownloadItem }>();
    for (const item of scoped.filter(d => d.media_type === 'tv')) {
      const seriesId = String(item.tmdbId);
      if (!seriesMap.has(seriesId)) {
        seriesMap.set(seriesId, { seriesId, episodes: [], head: item });
      }
      seriesMap.get(seriesId)!.episodes.push(item);
    }

    return {
      movies: scoped.filter(d => d.media_type === 'movie'),
      seriesGroups: Array.from(seriesMap.values()),
      activeItems: downloads.filter(d => isActiveStatus(d.status)),
      totalBytes: downloads
        .filter(d => d.status === 'completed')
        .reduce((sum, d) => sum + (d.totalBytes || 0), 0),
    };
  }, [downloads, activeTab]);

  // Returning the revert matters in dev: StrictMode mounts effects twice, and without it the
  // second pass would restart the reveal mid-flight and flash the content.
  useLayoutEffect(() => {
    const tl = revealLibrary(pageRef.current);
    return () => { tl?.revert(); };
  }, []);

  const tabs = [
    { id: 'all', label: 'All', count: downloads.length },
    { id: 'active', label: 'Downloading', count: activeItems.length },
    { id: 'movie', label: 'Films', count: downloads.filter(d => d.media_type === 'movie').length },
    { id: 'tv', label: 'Series', count: downloads.filter(d => d.media_type === 'tv').length },
  ] as const;

  const shelfEmpty = movies.length === 0 && seriesGroups.length === 0;

  return (
    <div className="downloads-page" ref={pageRef}>
      <div className="dl-col">
      {/* ── Masthead ── */}
      <header className="dl-head" data-dl="head">
        <div className="dl-head-id">
          <span className="dl-head-mark" aria-hidden="true"><Download size={19} /></span>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <h1>Downloads</h1>
              <span className="dl-beta-badge">Beta</span>
            </div>
            <p>
              {downloads.length === 0
                ? 'Nothing saved for offline yet'
                : <>
                    {downloads.length} saved
                    {activeItems.some(d => d.status === 'downloading') && <> · <b className="dl-dot-accent">{activeItems.filter(d => d.status === 'downloading').length} downloading</b></>}
                    {activeItems.some(d => d.status === 'queued') && <> · {activeItems.filter(d => d.status === 'queued').length} queued</>}
                    {totalBytes > 0 && <> · {formatBytes(totalBytes)} on disk</>}
                  </>}
            </p>
          </div>
        </div>

        {downloads.length > 0 && (
          <div className="dl-head-acts">
            {/* Development only; stripped from production builds (the backend handler is too). */}
            {import.meta.env.DEV && (
              <button
                className="dl-btn"
                onClick={() => (window as any).electronAPI?.download?.openFolder?.()}
              >
                <FolderOpen size={15} /> Open folder
              </button>
            )}
            <button className="dl-btn dl-btn--danger" onClick={clearFinished}>
              <Trash2 size={15} /> Clear completed
            </button>
          </div>
        )}
      </header>

      {/* ── In flight ── */}
      {activeItems.length > 0 && activeTab !== 'active' && (
        <section className="dl-transfers" data-dl="transfers" aria-label="Downloading now">
          <h2>Downloading now</h2>
          <div className="dl-transfers-list">
            {activeItems.map(item => (
              <TransferRow key={item.key} item={item} onCancel={cancel} />
            ))}
          </div>
        </section>
      )}

      {/* ── Filters ── */}
      <nav className="dl-filters" data-dl="filters" aria-label="Filter downloads">
        {tabs.map(tab => (
          <button
            key={tab.id}
            className="dl-filter"
            data-on={activeTab === tab.id ? 'true' : 'false'}
            onClick={() => setActiveTab(tab.id)}
            aria-pressed={activeTab === tab.id}
          >
            {tab.label}
            <span className="dl-filter-n">{tab.count}</span>
          </button>
        ))}
      </nav>

      {/* ── Body ── */}
      {activeTab === 'active' ? (
        activeItems.length > 0 ? (
          <div className="dl-transfers-list dl-transfers-list--solo">
            {activeItems.map(item => (
              <TransferRow key={item.key} item={item} onCancel={cancel} />
            ))}
          </div>
        ) : (
          <EmptyState
            title="Nothing downloading"
            body="Pick a film or an episode and choose Download to keep it for offline."
            onBrowse={() => navigate('/')}
          />
        )
      ) : shelfEmpty ? (
        <EmptyState
          title={downloads.length === 0 ? 'Your offline shelf is empty' : 'Nothing here'}
          body={downloads.length === 0
            ? 'Anything you download lands here, ready to watch with no connection.'
            : 'Try another filter, or download something new.'}
          onBrowse={() => navigate('/')}
        />
      ) : (
        <div className="dl-shelf">
          {seriesGroups.map(s => (
            <LibraryTile
              key={`tv-${s.seriesId}`}
              item={s.head}
              episodeCount={s.episodes.length}
              readyCount={s.episodes.filter(e => e.status === 'completed').length}
              activeCount={s.episodes.filter(e => e.status === 'downloading').length}
              queuedCount={s.episodes.filter(e => e.status === 'queued').length}
              onOpen={() => navigate(`/downloads/series/${encodeURIComponent(s.seriesId)}`)}
              onPlay={play}
              onDelete={remove}
            />
          ))}
          {movies.map(item => (
            <LibraryTile
              key={item.key}
              item={item}
              onOpen={() => { /* a film has nothing to open */ }}
              onPlay={play}
              onDelete={remove}
            />
          ))}
        </div>
      )}
      </div>
    </div>
  );
}

// ─── Empty state ────────────────────────────────────────────────────────────
function EmptyState({ title, body, onBrowse }: { title: string; body: string; onBrowse: () => void }) {
  return (
    <div className="dl-empty">
      <span className="dl-empty-mark" aria-hidden="true"><FolderClosed size={30} /></span>
      <h2>{title}</h2>
      <p>{body}</p>
      <button className="dl-btn dl-btn--accent" onClick={onBrowse}>Browse the catalogue</button>
    </div>
  );
}
