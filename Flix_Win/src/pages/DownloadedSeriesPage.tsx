import { useState, useMemo, useEffect, useRef, useLayoutEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Play, Tv, Trash2, FolderOpen } from 'lucide-react';
import { useDownloadStore } from '../store/downloadStore';
import { formatBytes, posterUrl, isActiveStatus, useDownloadActions } from '../components/downloads/helpers';
import { EpisodeRow } from '../components/downloads/shared';
import { revealSeries, swapEpisodes } from '../utils/downloadsMotion';

/**
 * One downloaded series, as its own route. The shelf hands off to this page instead of
 * unfolding a panel, so a 60-episode show gets the whole window and the shelf stays a shelf.
 */
export function DownloadedSeriesPage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  // Not Number(): a title opened from IMDb is stored with its "tt…" id, which coerces to NaN
  // and would match no episode at all.
  const seriesId = decodeURIComponent(id ?? '');

  const downloads = useDownloadStore(s => s.downloads);
  const updateDownload = useDownloadStore(s => s.updateDownload);
  const { play, remove, cancel } = useDownloadActions();

  const [season, setSeason] = useState<number | 'all'>('all');
  const pageRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Live progress from the main process, so an episode downloading in the background
  // keeps ticking while this page is open.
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

  const episodes = useMemo(
    () => downloads.filter(d => d.media_type === 'tv' && String(d.tmdbId) === seriesId),
    [downloads, seriesId],
  );

  const head = episodes[0];

  const seasons = useMemo(
    () => Array.from(new Set(episodes.map(e => e.season || 1))).sort((a, b) => a - b),
    [episodes],
  );

  const shown = useMemo(
    () => episodes
      .filter(e => season === 'all' || (e.season || 1) === season)
      .sort((a, b) => ((a.season || 1) - (b.season || 1)) || ((a.episode || 1) - (b.episode || 1))),
    [episodes, season],
  );

  const readyCount = episodes.filter(e => e.status === 'completed').length;
  const activeCount = episodes.filter(e => isActiveStatus(e.status)).length;
  const bytes = episodes
    .filter(e => e.status === 'completed')
    .reduce((sum, e) => sum + (e.totalBytes || 0), 0);

  /** The next thing to watch: the first unfinished episode, else the first one. */
  const nextUp = useMemo(
    () => shown.find(e => e.status === 'completed' && e.localPath) ?? null,
    [shown],
  );

  // Returning the revert matters in dev: StrictMode mounts effects twice, and without it the
  // second pass would restart the reveal mid-flight and flash the content.
  useLayoutEffect(() => {
    const tl = revealSeries(pageRef.current);
    return () => { tl?.revert(); };
  }, []);

  // revealSeries already deals the episodes in on mount. Without this guard the season
  // effect fires on that same first pass and re-hides the rows mid-flight: one visible flicker.
  const lastSeason = useRef(season);
  useLayoutEffect(() => {
    if (lastSeason.current === season) return;   // mount (or a StrictMode replay): nothing changed
    lastSeason.current = season;
    swapEpisodes(listRef.current);
  }, [season]);

  // Everything for this series was deleted — there is no page left to show. Only act once
  // the store actually holds something, so a hydrating store does not bounce the page.
  useEffect(() => {
    if (downloads.length > 0 && episodes.length === 0) navigate('/downloads', { replace: true });
  }, [downloads.length, episodes.length, navigate]);

  if (!head) {
    return (
      <div className="downloads-page dl-series">
        <div className="dl-col">
        <button className="dl-back" onClick={() => navigate('/downloads')}>
          <ArrowLeft size={16} /> Downloads
        </button>
        <div className="dl-empty">
          <span className="dl-empty-mark" aria-hidden="true"><Tv size={30} /></span>
          <h2>This series is not downloaded</h2>
          <p>Nothing saved for it, or the files were deleted.</p>
        </div>
        </div>
      </div>
    );
  }

  const art = posterUrl(head.poster_path, 'w500');

  return (
    <div className="downloads-page dl-series" ref={pageRef}>
      <div className="dl-col">
      <button className="dl-back" onClick={() => navigate('/downloads')} data-dl="back">
        <ArrowLeft size={16} /> Downloads
      </button>

      {/* ── Title block ── */}
      <header className="dl-series-head" data-dl="head">
        <div className="dl-series-art">
          {art
            ? <img src={art} alt="" decoding="async" />
            : <span className="dl-tile-fallback"><Tv size={30} /></span>}
        </div>

        <div className="dl-series-id">
          <span className="dl-series-kind">Series</span>
          <h1>{head.title}</h1>
          <p>
            {episodes.length} episode{episodes.length === 1 ? '' : 's'} saved
            {seasons.length > 1 && <> · {seasons.length} seasons</>}
            {bytes > 0 && <> · {formatBytes(bytes)}</>}
          </p>

          <div className="dl-series-acts">
            {nextUp && (
              <button className="dl-btn dl-btn--accent" onClick={() => play(nextUp)}>
                <Play size={15} fill="currentColor" /> Play S{nextUp.season}E{nextUp.episode}
              </button>
            )}
            {/* Development only; stripped from production builds (the backend handler is too). */}
            {import.meta.env.DEV && (
              <button
                className="dl-btn"
                onClick={() => (window as any).electronAPI?.download?.openFolder?.()}
              >
                <FolderOpen size={15} /> Open folder
              </button>
            )}
            <button
              className="dl-btn dl-btn--danger"
              onClick={() => { episodes.forEach(ep => remove(ep, null)); }}
              title="Delete every downloaded episode of this series"
            >
              <Trash2 size={15} /> Delete all
            </button>
          </div>

          <div className="dl-series-tally">
            {readyCount > 0 && <em className="dl-dot-ready">{readyCount} ready</em>}
            {activeCount > 0 && <em className="dl-dot-accent">{activeCount} downloading</em>}
          </div>
        </div>
      </header>

      {/* ── Seasons ── */}
      {seasons.length > 1 && (
        <div className="dl-seasons" data-dl="filters" role="group" aria-label="Season">
          <button
            className="dl-season"
            data-dl="season-chip"
            data-on={season === 'all' ? 'true' : 'false'}
            onClick={() => setSeason('all')}
          >
            All
          </button>
          {seasons.map(n => (
            <button
              key={n}
              className="dl-season"
              data-dl="season-chip"
              data-on={season === n ? 'true' : 'false'}
              onClick={() => setSeason(n)}
            >
              Season {n}
            </button>
          ))}
        </div>
      )}

      {/* ── Episodes ── */}
      <div className="dl-episodes dl-episodes--page" ref={listRef}>
        {shown.map(ep => (
          <EpisodeRow
            key={ep.key}
            item={ep}
            onPlay={play}
            onDelete={remove}
            onCancel={cancel}
          />
        ))}
      </div>
      </div>
    </div>
  );
}
