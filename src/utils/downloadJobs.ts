/**
 * Runs, pauses and resumes downloads from the saved rows.
 *
 * A download is described by its row (`DownloadItem.job`), not by a loop living in a modal, so it
 * can be paused, survive a restart and be resumed later. The main process owns the transfer and
 * keeps the finished parts; this module decides which row runs next and what to do when a link
 * has expired.
 *
 *  - A single download starts at once. Batch rows go through ONE lane, one episode at a time and in
 *    episode order, so a resumed episode queues behind the one that is running.
 *  - Only the user resumes a row the user paused. Losing the network is handled inside the main
 *    process and is a separate thing.
 *  - A link that stopped working is searched again on the SAME server with the same quality,
 *    language and subtitle choice. If that server has nothing now the row stays paused and keeps its
 *    part; it never moves to another server on its own.
 */
import { DEFAULT_PROVIDERS, buildEmbedUrl } from '../constants/providers';
import { fetchProviderStream, isHlsStreamUrl, probeStream } from '../api/streamApi';
import { findTmdbByImdbId } from '../api/tmdb';
import { useDownloadStore, type DownloadItem, type DownloadJob } from '../store/downloadStore';

// ─── Shared helpers (also used by the download modal) ───────────────────────

/** Detect quality from URL */
export function detectQuality(url: string, index: number): string {
  const lower = url.toLowerCase();
  if (lower.includes('2160') || lower.includes('4k')) return '4K';
  if (lower.includes('1080') || lower.includes('fhd')) return '1080p';
  if (lower.includes('720') || lower.includes('hd')) return '720p';
  if (lower.includes('480') || lower.includes('sd')) return '480p';
  if (lower.includes('360')) return '360p';
  if (lower.includes('240')) return '240p';
  if (index === 0) return 'Best Quality';
  if (index === 1) return 'High Quality';
  if (index === 2) return 'Medium Quality';
  return `Quality ${index + 1}`;
}

export const subtitleLabel = (sub: { label?: string; lang?: string }, i: number) => sub.label || sub.lang || `Sub ${i + 1}`;

/** Bound a step that must not be allowed to hang the rest of a batch. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

/**
 * Providers are addressed by TMDB id. A title opened via IMDb carries its "tt…" id in the
 * tmdbId slot, and sending that to a provider makes it look up the wrong thing. Resolve it the
 * same way the player does.
 */
export async function resolveProviderIds(t: { tmdbId: number | string; imdbId?: string }): Promise<{ tmdbId: number; imdbId?: string }> {
  const raw = String(t.tmdbId);
  if (/^\d+$/.test(raw)) return { tmdbId: Number(raw), imdbId: t.imdbId };
  const imdb = t.imdbId || (raw.startsWith('tt') ? raw : undefined);
  if (imdb) {
    const found = await findTmdbByImdbId(imdb);
    if (found) return { tmdbId: found.tmdbId, imdbId: imdb };
  }
  return { tmdbId: t.tmdbId as number, imdbId: imdb };
}

// ─── Store access ────────────────────────────────────────────────────────────
const store = () => useDownloadStore.getState();
const rowOf = (key: string): DownloadItem | undefined => store().downloads.find(d => d.key === key);
const isLive = (key: string) => { const s = rowOf(key)?.status; return s === 'queued' || s === 'downloading'; };
const patch = (key: string, data: Partial<DownloadItem>) => {
  useDownloadStore.setState(st => ({ downloads: st.downloads.map(d => (d.key === key ? { ...d, ...data } : d)) }));
};
const api = () => (window as any).electronAPI?.download;

/** Keys with a run in flight (finding a stream, or transferring). */
const running = new Set<string>();

// ─── Finding a stream again ──────────────────────────────────────────────────
interface Found {
  url: string;
  providerId: string;
  providerName: string;
  subtitles: DownloadJob['subtitles'];
}

/**
 * Search the job's server (and, only for a fresh batch episode, the next ranked ones) for this
 * row's title/episode, and pick the stream of the quality that was chosen.
 */
async function findStream(r: DownloadItem, allowFallback: boolean): Promise<Found | null> {
  const job = r.job!;
  const ids = await resolveProviderIds({ tmdbId: r.tmdbId, imdbId: job.imdbId });
  const order = (allowFallback ? [job.providerId, ...(job.fallbackIds ?? [])] : [job.providerId]).slice(0, 3);
  for (const pid of order) {
    const provider = DEFAULT_PROVIDERS.find(p => p.id === pid && p.enabled);
    if (!provider) continue;
    const embedUrl = r.media_type === 'tv'
      ? buildEmbedUrl(provider.tvUrl, { tmdbId: ids.tmdbId, imdbId: ids.imdbId, season: r.season, episode: r.episode })
      : buildEmbedUrl(provider.movieUrl, { tmdbId: ids.tmdbId, imdbId: ids.imdbId });
    try {
      const attempt = await withTimeout(fetchProviderStream({
        providerId: provider.id,
        tmdbId: ids.tmdbId,
        type: r.media_type,
        season: r.season,
        episode: r.episode,
        embedUrl,
        imdbId: ids.imdbId,
      }), 60_000);
      if (!attempt.success || !attempt.streamUrls || attempt.streamUrls.length === 0) continue;
      // A stream that cannot be fetched (a dead mirror) is as good as none.
      const pr = await probeStream(attempt, provider.id === 'vidzee' ? 9000 : 8000);
      if (!pr.ok) continue;
      // Prefer the quality that was chosen; otherwise the first stream offered (an HLS master,
      // whose picture height is applied by the downloader).
      // Same kind of stream as before (an HLS master stays an HLS master, a direct file stays one),
      // so a server offering both cannot swap the download for a different file.
      const wasHls = r.streamUrl ? isHlsStreamUrl(r.streamUrl) : !!job.height;
      const offered: string[] = attempt.streamUrls;
      const sameKind = offered.filter((u: string) => isHlsStreamUrl(u) === wasHls);
      const pool: string[] = sameKind.length ? sameKind : offered;
      const url =
        pool.find((u: string) => detectQuality(u, offered.indexOf(u)) === job.qualityLabel) ||
        pool[0];
      const fresh = ((attempt.subtitles ?? []) as Array<{ label?: string; lang?: string; url?: string; file?: string }>)
        .map((sub, i) => ({ url: sub.url || sub.file || '', label: subtitleLabel(sub, i), lang: sub.lang || '' }))
        .filter(x => x.url && job.subtitleLabels.includes(x.label));
      return {
        url,
        providerId: provider.id,
        providerName: provider.name,
        subtitles: fresh.length ? fresh : job.subtitles,
      };
    } catch (e) {
      console.warn(`[Downloads] ${pid} gave nothing for ${r.key}:`, e);
    }
  }
  return null;
}

const EXPIRED_NOTICE = (name: string) =>
  `The saved link expired and ${name.replace(/\s*\(.*\)\s*$/, '')} has no new one right now. Your progress is kept. Press Resume to try again.`;

// ─── Running one row ─────────────────────────────────────────────────────────
async function runJob(key: string): Promise<void> {
  if (running.has(key)) return;           // the live run re-checks the row when it ends
  running.add(key);
  try {
    let r = rowOf(key);
    if (!r?.job || !isLive(key)) return;
    const job = r.job;
    const download = api();

    // 1. A stream to download. Batch rows are queued without one and find it on their turn.
    if (!r.streamUrl) {
      const found = await findStream(r, true);
      if (!isLive(key)) return;             // paused or cancelled while searching
      if (!found) {
        patch(key, { status: 'error', error: 'No source found for this episode. Open Download again to retry it.', speed: 0 });
        return;
      }
      patch(key, {
        streamUrl: found.url,
        providerId: found.providerName,
        job: { ...job, providerId: found.providerId, providerName: found.providerName, subtitles: found.subtitles },
      });
      r = rowOf(key)!;
    }

    // 2. The transfer. A link that expired is searched again on the same server, once.
    for (let refreshed = false; ; ) {
      r = rowOf(key);
      if (!r || !isLive(key)) return;
      const j = r.job!;
      patch(key, { status: 'downloading', error: undefined });
      if (!download?.start) { window.open(r.streamUrl, '_blank'); patch(key, { status: 'completed', progress: 100 }); return; }

      const res = await download.start({
        key,
        title: r.title,
        streamUrl: r.streamUrl,
        subtitles: j.subtitles,
        replaces: j.replaces,
        filename: j.filename,
        providerName: j.providerName,
        language: j.language,
        height: j.height,
        videoDone: r.videoSaved || undefined,
      });
      if (res?.success || res?.paused || !isLive(key)) return;

      if (res?.expired) {
        if (!refreshed) {
          refreshed = true;
          patch(key, { notice: 'The link expired. Looking for a new one on the same server…' });
          const fresh = await findStream(r, false);
          if (!isLive(key)) return;
          if (fresh) {
            patch(key, { streamUrl: fresh.url, notice: undefined, job: { ...j, subtitles: fresh.subtitles } });
            continue;
          }
        }
        patch(key, { status: 'paused', speed: 0, notice: EXPIRED_NOTICE(j.providerName), error: undefined });
        return;
      }
      if (res?.interrupted) {
        // The connection was lost for good: the part is kept and the row waits for the user.
        patch(key, { status: 'paused', speed: 0, waitingForNetwork: false, notice: 'The connection was lost. Your progress is kept. Press Resume to continue.', error: undefined });
        return;
      }
      return;                                // a real failure: the main process already marked the row
    }
  } catch (err) {
    console.warn(`[Downloads] ${key} failed to start:`, err);
    if (isLive(key)) patch(key, { status: 'error', error: 'Could not start this download. Try again.', speed: 0 });
  } finally {
    running.delete(key);
    // The row may have been resumed while this run was still winding down.
    if (rowOf(key)?.status === 'queued') kick(key);
    else pump();
  }
}

/** Start a row now (single lane) or let the batch lane pick it up in order. */
function kick(key: string) {
  const r = rowOf(key);
  if (!r?.job) return;
  if (r.job.lane === 'single') void runJob(key);
  else pump();
}

const byEpisode = (a: DownloadItem, b: DownloadItem) =>
  (a.addedAt - b.addedAt) || ((a.season ?? 0) - (b.season ?? 0)) || ((a.episode ?? 0) - (b.episode ?? 0));

/** Batch lane: when no batch episode is running, start the next queued one. */
export function pump(): void {
  const rows = store().downloads;
  if (rows.some(d => d.job?.lane === 'batch' && running.has(d.key))) return;
  const next = rows
    .filter(d => d.job?.lane === 'batch' && d.status === 'queued' && !running.has(d.key))
    .sort((a, b) => (a.tmdbId === b.tmdbId ? ((a.season ?? 0) - (b.season ?? 0)) || ((a.episode ?? 0) - (b.episode ?? 0)) : byEpisode(a, b)))[0];
  if (next) void runJob(next.key);
}

/** Begin rows that were just added as queued. */
export function startQueued(keys: string[]): void {
  for (const k of keys) kick(k);
}

// ─── Pause / resume ──────────────────────────────────────────────────────────
export async function pauseDownload(key: string): Promise<void> {
  const r = rowOf(key);
  if (!r || (r.status !== 'queued' && r.status !== 'downloading') || r.finalizing) return;
  // Reacts at once: the row shows Paused and 0 speed before the transfer has fully stopped.
  patch(key, r.pausable === false
    ? { status: 'paused', speed: 0, waitingForNetwork: false, progress: 0, downloadedBytes: 0, totalBytes: 0,
        notice: 'Paused. This one restarts from the beginning when resumed.' }
    : { status: 'paused', speed: 0, waitingForNetwork: false, notice: undefined });
  if (running.has(key) || r.status === 'downloading') {
    try { await api()?.pause?.(key); } catch { /* the run ends on its own */ }
  }
}

export function resumeDownload(key: string): void {
  resumeMany([key]);
}

export function resumeMany(keys: string[]): void {
  const woken: string[] = [];
  for (const key of keys) {
    const r = rowOf(key);
    if (!r || r.status !== 'paused' || !r.job) continue;
    patch(key, { status: 'queued', speed: 0, error: undefined, notice: undefined });
    woken.push(key);
  }
  startQueued(woken);
}

export async function pauseAll(): Promise<void> {
  const rows = store().downloads.filter(d => (d.status === 'queued' || d.status === 'downloading') && !d.finalizing);
  await Promise.all(rows.map(d => pauseDownload(d.key)));
}

export function resumeAll(): void {
  const rows = store().downloads.filter(d => d.status === 'paused' && d.job).sort(byEpisode);
  resumeMany(rows.map(d => d.key));
}
