/**
 * DownloadModal.tsx
 * Parallel provider checking → best provider auto-selection (most quality × language options)
 * → inline quality/language/provider picker → download trigger
 *
 * UX: After checking, shows auto-selected best provider with quality+language choices.
 * User can change the provider inline with a dropdown without going through extra screens.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Download, Loader, CheckCircle, AlertCircle, Globe, Zap, ChevronDown, Server } from 'lucide-react';
import { DEFAULT_PROVIDERS, buildEmbedUrl } from '../../constants/providers';
import { fetchProviderStream, isHlsStreamUrl, measureStreamQuality, type StreamQuality } from '../../api/streamApi';
import { findTmdbByImdbId } from '../../api/tmdb';
import { useDownloadStore, buildDownloadKey, DownloadItem } from '../../store/downloadStore';
import { EASE_OUT_EXPO } from '../../utils/animations';
import { useEscapeClose } from '../../utils/useEscapeClose';

export interface DownloadTarget {
  tmdbId: number;
  title: string;
  poster_path: string;
  media_type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  episodeName?: string;
  imdbId?: string;
}

interface DownloadModalProps {
  targets: DownloadTarget[];  // Single item or batch
  onClose: () => void;
}

interface StreamResult {
  providerId: string;
  providerName: string;
  streamUrls: string[];
  subtitles?: Array<{ label?: string; lang?: string; url?: string; file?: string }>;
  languages?: Array<{ language: string; url: string; headers?: Record<string, string> }>;
  selectedLanguage?: string;
  /** Higher = richer (more quality × language options) */
  score: number;
}

interface QualityOption {
  label: string;
  url: string;
  hint?: string;
}

// Detect quality from URL
function detectQuality(url: string, index: number): string {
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

/** "1.2 GB", "843 MB" — the same wording the phone's download sheet uses. */
function formatDownloadSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** "1h 48m" / "47m", for the runtime the size was worked out from. */
function formatRuntime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Score a provider result: more quality options + more language options = better */
function scoreResult(r: Pick<StreamResult, 'streamUrls' | 'languages'>): number {
  const qualityScore = (r.streamUrls?.length ?? 0) * 2;
  const langScore = (r.languages?.length ?? 0) * 3;
  return qualityScore + langScore;
}

/**
 * The server measured fastest for downloads. When it has a stream it is chosen first, ahead of
 * servers that merely offer more qualities or languages; the user can still pick any other.
 */
const FASTEST_PROVIDER_ID = 'vidrock';

function FastestTag() {
  return (
    <span
      title="Fastest server for downloads"
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4,
        fontSize: '0.67rem', fontWeight: 600, letterSpacing: '0.01em',
        color: '#86efac', background: 'rgba(34,197,94,0.14)',
        border: '1px solid rgba(34,197,94,0.3)',
        padding: '1px 7px', borderRadius: 999, lineHeight: 1.5,
        flexShrink: 0,
      }}
    >
      <Zap size={10} fill="currentColor" /> Fastest
    </span>
  );
}

const PROVIDER_ORDER = ['vidfast', 'viduki', 'filmu', 'vidora', 'vidrock', 'vidlink', 'cinesrc', 'videasy', 'toustream', 'vidrush', 'vidplus'];


/**
 * Providers are addressed by TMDB id. A title opened via IMDb carries its "tt…" id in the
 * tmdbId slot, and sending that to a provider makes it look up the wrong thing (Viduki was
 * asked for /tv/tt0903747/1/1 and found nothing, while playback — which resolves the id first
 * — asked for /tv/1396/1/1 and worked). Resolve it the same way the player does.
 */
async function resolveProviderIds(t: { tmdbId: number | string; imdbId?: string }): Promise<{ tmdbId: number; imdbId?: string }> {
  const raw = String(t.tmdbId);
  if (/^\d+$/.test(raw)) return { tmdbId: Number(raw), imdbId: t.imdbId };
  const imdb = t.imdbId || (raw.startsWith('tt') ? raw : undefined);
  if (imdb) {
    const found = await findTmdbByImdbId(imdb);
    if (found) return { tmdbId: found.tmdbId, imdbId: imdb };
  }
  return { tmdbId: t.tmdbId as number, imdbId: imdb };
}

/** Flat list of the files in a `replaces` record. */
const staleFilesOf = (r?: { localPath?: string; subtitlePaths?: string[] }): string[] | undefined => {
  const all = [r?.localPath, ...(r?.subtitlePaths ?? [])].filter((p, i, a): p is string => !!p && a.indexOf(p) === i);
  return all.length ? all : undefined;
};

/** The files a finished download owns, so a re-download can retire them. */
function replacesFrom(prev?: DownloadItem): { localPath?: string; subtitlePaths?: string[] } | undefined {
  if (!prev) return undefined;
  const subs = [
    ...(prev.subtitleTracks?.map(t => t.path) ?? []),
    ...(prev.subtitleLocalPath ? [prev.subtitleLocalPath] : []),
  ];
  return { localPath: prev.localPath, subtitlePaths: subs };
}

export function DownloadModal({ targets, onClose }: DownloadModalProps) {
  const isBatch = targets.length > 1;
  const target = targets[0];

  type Phase = 'checking' | 'pick' | 'error';
  const [phase, setPhase] = useState<Phase>('checking');
  const [providerResults, setProviderResults] = useState<StreamResult[]>([]);
  const [checkingProviders, setCheckingProviders] = useState<Set<string>>(new Set());
  const [selectedResult, setSelectedResult] = useState<StreamResult | null>(null);
  const [selectedQuality, setSelectedQuality] = useState<QualityOption | null>(null);
  const [selectedLanguage, setSelectedLanguage] = useState<string | null>(null);
  // Which subtitle tracks to save, by label so a batch can pick the same ones for every episode.
  const [selectedSubtitles, setSelectedSubtitles] = useState<string[]>([]);
  const subtitlesTouchedRef = useRef(false);
  const [showProviderDropdown, setShowProviderDropdown] = useState(false);

  // Escape closes the provider list first, then the dialog (the dialog registers first, so the list sits above it)
  useEscapeClose(true, onClose);
  useEscapeClose(showProviderDropdown, () => setShowProviderDropdown(false));
  const [errorMsg, setErrorMsg] = useState('');
  const cancelledRef = useRef(false);
  const runRef = useRef(0);

  const addDownload = useDownloadStore(s => s.addDownload);
  const updateDownload = useDownloadStore(s => s.updateDownload);

  // ─── Parallel provider check ───────────────────────────────────────────────
  const checkProviders = useCallback(async () => {
    cancelledRef.current = false;
    // Each run gets a number. In dev the effect that starts this runs twice, and an older run's
    // servers kept appending to the same list as the newer run's: the same server listed twice.
    // A run that is no longer the latest, or is cancelled, writes nothing.
    const run = ++runRef.current;
    const stale = () => cancelledRef.current || runRef.current !== run;
    // Set once the list is final, so a slow server answering afterwards cannot change it.
    let closed = false;
    setPhase('checking');
    setProviderResults([]);
    setSelectedResult(null);
    setSelectedQuality(null);
    setSelectedLanguage(null);

    const enabledProviders = DEFAULT_PROVIDERS.filter(p => p.enabled && PROVIDER_ORDER.includes(p.id))
      .sort((a, b) => PROVIDER_ORDER.indexOf(a.id) - PROVIDER_ORDER.indexOf(b.id));

    setCheckingProviders(new Set(enabledProviders.map(p => p.id)));

    const resolved = await resolveProviderIds(target);
    const tmdbId = resolved.tmdbId;
    const type = target.media_type;
    const season = target.season || 1;
    const episode = target.episode || 1;

    // Accumulate results as they come in
    const accumulated: StreamResult[] = [];

    const promises = enabledProviders.map(async (provider) => {
      try {
        const embedUrl = type === 'tv'
          ? buildEmbedUrl(provider.tvUrl, { tmdbId, imdbId: resolved.imdbId, season, episode })
          : buildEmbedUrl(provider.movieUrl, { tmdbId, imdbId: resolved.imdbId });

        const result = await fetchProviderStream({
          providerId: provider.id,
          tmdbId,
          type,
          season,
          episode,
          embedUrl,
          imdbId: resolved.imdbId,
        });

        if (stale() || closed) return;

        if (result.success && result.streamUrls && result.streamUrls.length > 0) {
          const streamResult: StreamResult = {
            providerId: provider.id,
            providerName: provider.name,
            streamUrls: result.streamUrls,
            subtitles: result.subtitles,
            languages: result.languages,
            selectedLanguage: result.selectedLanguage,
            score: scoreResult({ streamUrls: result.streamUrls, languages: result.languages }),
          };

          accumulated.push(streamResult);
          // Progress for the "checking" screen only; the pick screen gets the final list below.
          setProviderResults(prev => prev.some(r => r.providerId === streamResult.providerId) ? prev : [...prev, streamResult]);
        }
      } catch {
        // Silent — provider failed
      } finally {
        if (!stale()) {
          setCheckingProviders(prev => {
            const next = new Set(prev);
            next.delete(provider.id);
            return next;
          });
        }
      }
    });

    // Wait for EVERY server to answer before showing the list. It used to stop at 15 s and show
    // whatever had arrived, while the slower servers kept running and added themselves to a list
    // the user was already looking at ("2 found" turning into "5 found"). The checking screen is
    // the right place to wait; the list should be complete the first time it appears. The long
    // cap is only a safety net for a server that never answers.
    await Promise.race([
      Promise.allSettled(promises),
      new Promise(resolve => setTimeout(resolve, 45_000)),
    ]);
    closed = true;

    if (stale()) return;

    if (accumulated.length === 0) {
      setPhase('error');
      setErrorMsg('No streaming sources found. Please try again later.');
      return;
    }

    // Fastest server first when it found a stream; otherwise best provider = highest score.
    accumulated.sort((a, b) => {
      const af = a.providerId === FASTEST_PROVIDER_ID ? 1 : 0;
      const bf = b.providerId === FASTEST_PROVIDER_ID ? 1 : 0;
      return bf - af || b.score - a.score;
    });
    setProviderResults(accumulated);

    const best = accumulated[0];
    setSelectedResult(best);

    // Pre-select language if provider only has one, or auto-select first
    if (best.languages && best.languages.length === 1) {
      setSelectedLanguage(best.languages[0].language);
    }

    setPhase('pick');
  }, [target]);

  useEffect(() => {
    checkProviders();
    return () => { cancelledRef.current = true; };
  }, [checkProviders]);

  // ─── Derive quality options from selected result + language ────────────────
  const qualityOptions: QualityOption[] = (() => {
    if (!selectedResult) return [];

    let urls = selectedResult.streamUrls;

    // If a language is selected and provider has languages, use that URL
    if (selectedLanguage && selectedResult.languages) {
      const langEntry = selectedResult.languages.find(l => l.language === selectedLanguage);
      if (langEntry) urls = [langEntry.url];
    }

    return urls.map((url, i) => ({
      label: detectQuality(url, i),
      url,
      hint: isHlsStreamUrl(url) ? 'HLS' : 'MP4',
    }));
  })();

  // ─── How big is this download? ─────────────────────────────────────────────
  // The phone has shown an estimate under the Download button for a while; desktop asked people to
  // commit blind. The number comes from the stream's MEASURED bitrate times its runtime (the same
  // native measurement the player uses to judge picture quality), so it reflects what the server
  // actually delivers rather than what its manifest claims. A batch multiplies by the episode
  // count: episodes run about the same length, and it is labelled as an estimate throughout.
  const [sizeInfo, setSizeInfo] = useState<StreamQuality | null>(null);
  const [sizeState, setSizeState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');

  useEffect(() => {
    if (!selectedQuality?.url) { setSizeInfo(null); setSizeState('idle'); return; }
    let live = true;
    setSizeInfo(null);
    setSizeState('loading');
    const headers = selectedResult?.languages?.find(l => l.url === selectedQuality.url)?.headers;
    measureStreamQuality(
      { success: true, providerId: selectedResult?.providerId ?? '', streamUrls: [selectedQuality.url],
        ...(headers ? { languages: [{ language: selectedLanguage || '', url: selectedQuality.url, headers }] } : {}) } as any,
      8000,
    )
      .then(info => { if (live) { setSizeInfo(info); setSizeState(info?.estimatedBytes ? 'ready' : 'failed'); } })
      .catch(() => { if (live) setSizeState('failed'); });
    return () => { live = false; };
  }, [selectedQuality?.url, selectedResult?.providerId, selectedLanguage]); // eslint-disable-line react-hooks/exhaustive-deps

  const episodeBytes = sizeInfo?.estimatedBytes || 0;
  const totalBytes = episodeBytes * (isBatch ? Math.max(1, targets.length) : 1);
  const sizeLine = !selectedQuality
    ? null
    : sizeState === 'loading'
      ? 'Working out the size…'
      : totalBytes > 0
        ? `${sizeInfo?.truncated ? 'At least' : 'About'} ${formatDownloadSize(totalBytes)}`
          + (isBatch ? ` for ${targets.length} episodes` : '')
          + (sizeInfo?.seconds ? ` · ${formatRuntime(sizeInfo.seconds)}` : '')
        : 'Size unknown for this stream';

  // Auto-select first quality option when result/language changes
  useEffect(() => {
    if (qualityOptions.length > 0 && !selectedQuality) {
      setSelectedQuality(qualityOptions[0]);
    }
    // If selected quality no longer exists in new options, reset
    if (selectedQuality && !qualityOptions.find(q => q.url === selectedQuality.url)) {
      setSelectedQuality(qualityOptions[0] ?? null);
    }
  }, [selectedResult, selectedLanguage]); // eslint-disable-line react-hooks/exhaustive-deps

  const subtitleOptions = selectedResult?.subtitles?.filter(s => s.url || s.file) || [];
  const subtitleLabel = (sub: { label?: string; lang?: string }, i: number) => sub.label || sub.lang || `Sub ${i + 1}`;

  // Start with English ticked, until the user has touched the list themselves.
  useEffect(() => {
    if (subtitlesTouchedRef.current || subtitleOptions.length === 0) return;
    const en = subtitleOptions.findIndex(s => /^en/i.test(s.lang || '') || /english/i.test(s.label || ''));
    if (en >= 0) setSelectedSubtitles([subtitleLabel(subtitleOptions[en], en)]);
  }, [selectedResult]);

  const toggleSubtitle = (label: string) => {
    subtitlesTouchedRef.current = true;
    setSelectedSubtitles(prev => prev.includes(label) ? prev.filter(l => l !== label) : [...prev, label]);
  };

  /** The chosen tracks as download requests, picked out of whatever list `from` is. */
  const pickSubtitles = (from: Array<{ label?: string; lang?: string; url?: string; file?: string }> | undefined) =>
    (from ?? [])
      .map((sub, i) => ({ url: sub.url || sub.file || '', label: subtitleLabel(sub, i), lang: sub.lang || '' }))
      .filter(r => r.url && selectedSubtitles.includes(r.label));

  // ─── Change provider inline ────────────────────────────────────────────────
  const handleProviderChange = (result: StreamResult) => {
    setSelectedResult(result);
    setSelectedQuality(null); // will auto-select via effect
    setSelectedLanguage(null);
    setShowProviderDropdown(false);
  };

  // ─── Trigger download ──────────────────────────────────────────────────────
  const startDownload = useCallback(async (
    tgt: DownloadTarget,
    streamUrl: string,
    quality: string,
    language: string | null,
    subtitles: Array<{ url: string; label: string; lang: string }>,
    providerName: string,
    replaces?: { localPath?: string; subtitlePaths?: string[] },
  ) => {
    const key = buildDownloadKey({
      tmdbId: tgt.tmdbId,
      mediaType: tgt.media_type,
      season: tgt.season,
      episode: tgt.episode,
    });

    const episodeSuffix = tgt.media_type === 'tv'
      ? `_S${tgt.season}E${tgt.episode}`
      : '';
    const filename = `${tgt.title}${episodeSuffix}_${quality}`.replace(/[^a-zA-Z0-9_\-]/g, '_');

    // What this download replaces. For a batch it was captured before the episodes were queued
    // (queueing overwrites the row); otherwise read it from the store here.
    if (!replaces) replaces = replacesFrom(useDownloadStore.getState().downloads.find(d => d.key === key));

    // Register in store first
    const downloadItem: Omit<DownloadItem, 'addedAt'> = {
      key,
      tmdbId: tgt.tmdbId,
      title: tgt.title,
      poster_path: tgt.poster_path,
      media_type: tgt.media_type,
      season: tgt.season,
      episode: tgt.episode,
      episodeName: tgt.episodeName,
      streamUrl,
      quality,
      language: language || undefined,
      subtitleUrl: subtitles[0]?.url || undefined,
      status: 'queued',
      progress: 0,
      providerId: providerName,
      staleFiles: staleFilesOf(replaces),
    };
    addDownload(downloadItem);

    // Subscribe to progress
    const electronAPI = (window as any).electronAPI;
    let unsubscribe: (() => void) | null = null;
    if (electronAPI?.download?.onProgress) {
      unsubscribe = electronAPI.download.onProgress((data: any) => {
        if (data.key === key) {
          updateDownload(key, {
            status: data.status,
            progress: data.progress,
            localPath: data.localPath,
        ...(data.subtitlePath ? { subtitleLocalPath: data.subtitlePath } : {}),
        ...(Array.isArray(data.subtitleTracks) && data.subtitleTracks.length ? { subtitleTracks: data.subtitleTracks } : {}),
        waitingForNetwork: !!data.waitingForNetwork,
        finalizing: !!data.finalizing,
            speed: data.speed,
            downloadedBytes: data.downloadedBytes,
            totalBytes: data.totalBytes,
            error: data.error,
            providerId: data.providerName,
          });
        }
      });
    }

    try {
      if (electronAPI?.download?.start) {
        await electronAPI.download.start({
          key,
          title: tgt.title,
          streamUrl,
          subtitles,
          replaces,
          filename,
          providerName,
          language: language || undefined,
        });
      } else {
        // Web fallback
        window.open(streamUrl, '_blank');
        updateDownload(key, { status: 'completed', progress: 100 });
      }
    } finally {
      unsubscribe?.();
    }
  }, [addDownload, updateDownload]);

  const handleStartDownload = useCallback(async () => {
    if (!selectedResult || !selectedQuality) return;

    const providerName = selectedResult.providerName;

    if (isBatch) {
      // Batch: close modal and queue in background.
      // NOTE: this loop must NOT consult cancelledRef. That ref flips to true when the modal
      // unmounts (to stop a provider check mid-flight), and the modal unmounts right here, so
      // the loop used to start episode 1 and then break before episode 2. Once the user has
      // pressed Download the batch belongs to the Downloads page, which owns cancelling it.
      const wantedQuality = selectedQuality.label;

      // Put EVERY episode in the list now, as queued. They still download one at a time, but
      // until this they did not exist anywhere until their own turn came, so the Downloads page
      // showed only the one in flight and the rest of the season was invisible.
      const keyOf = (t: DownloadTarget) => buildDownloadKey({
        tmdbId: t.tmdbId, mediaType: t.media_type, season: t.season, episode: t.episode,
      });
      const replacedBy = new Map<string, ReturnType<typeof replacesFrom>>();
      for (const t of targets) {
        replacedBy.set(keyOf(t), replacesFrom(useDownloadStore.getState().downloads.find(d => d.key === keyOf(t))));
      }
      for (const t of targets) {
        addDownload({
          key: keyOf(t),
          tmdbId: t.tmdbId,
          title: t.title,
          poster_path: t.poster_path,
          media_type: t.media_type,
          season: t.season,
          episode: t.episode,
          episodeName: t.episodeName,
          streamUrl: '',
          quality: wantedQuality,
          language: selectedLanguage || undefined,
          status: 'queued',
          progress: 0,
          providerId: providerName,
          staleFiles: staleFilesOf(replacedBy.get(keyOf(t))),
        });
      }
      onClose();
      (async () => {
        // Every episode of a batch is the same title, so its ids are resolved ONCE here. This used
        // to run inside the loop below: a season of a title TMDB does not carry paid the full
        // /find cost (6 s, retried) before each episode even started.
        const idsForBatch = await resolveProviderIds(targets[0]);
        for (let i = 0; i < targets.length; i++) {
          const tgt = targets[i];
          const tgtKey = keyOf(tgt);
          // The user may have cancelled or removed this queued episode while an earlier one ran.
          if (!useDownloadStore.getState().downloads.some(d => d.key === tgtKey)) continue;
          try {
            const enabledProviders = DEFAULT_PROVIDERS.filter(p => p.enabled);
            const provider = enabledProviders.find(p => p.id === selectedResult.providerId) || enabledProviders[0];
            const ids = String(tgt.tmdbId) === String(targets[0].tmdbId)
              ? idsForBatch
              : await resolveProviderIds(tgt);   // mixed-title batch: should not happen, still correct
            const embedUrl = tgt.media_type === 'tv'
              ? buildEmbedUrl(provider.tvUrl, { tmdbId: ids.tmdbId, imdbId: ids.imdbId, season: tgt.season, episode: tgt.episode })
              : buildEmbedUrl(provider.movieUrl, { tmdbId: ids.tmdbId, imdbId: ids.imdbId });

            const res = await fetchProviderStream({
              providerId: provider.id,
              tmdbId: ids.tmdbId,
              type: tgt.media_type,
              season: tgt.season,
              episode: tgt.episode,
              embedUrl,
              imdbId: ids.imdbId,
            });

            if (res.success && res.streamUrls && res.streamUrls.length > 0) {
              // Prefer the quality the user chose; fall back to the first stream offered.
              const url =
                res.streamUrls.find((u: string, idx: number) => detectQuality(u, idx) === wantedQuality) ||
                res.streamUrls[0];
              const q = detectQuality(url, res.streamUrls.indexOf(url));
              await startDownload(tgt, url, q, selectedLanguage, pickSubtitles(res.subtitles), providerName, replacedBy.get(tgtKey));
            } else {
              console.warn(`[Batch] No source for S${tgt.season}E${tgt.episode} — skipped`);
              updateDownload(tgtKey, { status: 'error', error: 'No source found for this episode' });
            }
          } catch (err) {
            // One bad episode must not stop the rest of the season; it is marked, not left queued.
            console.warn(`[Batch] S${tgt.season}E${tgt.episode} failed:`, err);
            updateDownload(tgtKey, { status: 'error', error: 'Could not start this episode' });
          }
        }
      })();
    } else {
      // Single download — start and close immediately
      startDownload(target, selectedQuality.url, selectedQuality.label, selectedLanguage, pickSubtitles(selectedResult.subtitles), providerName);
      onClose();
    }
  }, [selectedResult, selectedQuality, targets, isBatch, target, selectedLanguage, selectedSubtitles, subtitleOptions, startDownload, onClose, addDownload, updateDownload]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={{
        position: 'fixed', inset: 0,
        background: 'rgba(0,0,0,0.85)',
        backdropFilter: 'blur(12px)',
        zIndex: 2000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 24,
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 24 }}
        transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--line-strong)',
          borderRadius: 20,
          padding: 32,
          width: '100%',
          maxWidth: 520,
          boxShadow: '0 32px 80px rgba(0,0,0,0.9), 0 0 32px var(--accent-glow)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{
              width: 40, height: 40, borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(139,92,247,0.25), rgba(59,130,246,0.25))',
              border: '1px solid rgba(139,92,247,0.4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <Download size={18} style={{ color: 'var(--accent)' }} />
            </div>
            <div>
              <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text)' }}>
                {isBatch ? `Download Season (${targets.length} episodes)` : 'Download'}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                {isBatch
                  ? `${target.title} · Season ${target.season}`
                  : target.media_type === 'tv'
                    ? `${target.title} · S${target.season}E${target.episode}`
                    : target.title}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 4 }}
          >
            <X size={20} />
          </button>
        </div>

        {/* ── Phase: Checking Providers ── */}
        {phase === 'checking' && (
          <div>
            <div style={{ marginBottom: 16, fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 500 }}>
              Checking sources in parallel...
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {DEFAULT_PROVIDERS.filter(p => p.enabled && PROVIDER_ORDER.includes(p.id)).map(provider => {
                const isChecking = checkingProviders.has(provider.id);
                const found = providerResults.find(r => r.providerId === provider.id);
                return (
                  <div key={provider.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 12px', borderRadius: 10,
                    background: found ? 'rgba(139,92,247,0.08)' : 'rgba(255,255,255,0.03)',
                    border: `1px solid ${found ? 'rgba(139,92,247,0.3)' : 'var(--line)'}`,
                    transition: 'all 0.3s ease',
                  }}>
                    {isChecking ? (
                      <Loader size={14} style={{ color: 'var(--accent)', animation: 'spin 1s linear infinite' }} />
                    ) : found ? (
                      <CheckCircle size={14} style={{ color: '#22c55e' }} />
                    ) : (
                      <div style={{ width: 14, height: 14, borderRadius: '50%', background: 'var(--line)', opacity: 0.5 }} />
                    )}
                    <span style={{ fontSize: '0.82rem', color: found ? 'var(--text)' : 'var(--muted)', fontWeight: found ? 600 : 400 }}>
                      {provider.name}
                    </span>
                    {provider.id === FASTEST_PROVIDER_ID && <FastestTag />}
                    {found && (
                      <span style={{
                        marginLeft: 'auto', fontSize: '0.7rem', color: '#22c55e',
                        background: 'rgba(34,197,94,0.12)', padding: '2px 8px', borderRadius: 8,
                      }}>
                        {found.streamUrls.length} quality{found.streamUrls.length > 1 ? ' options' : ''}
                        {found.languages && found.languages.length > 1 ? ` · ${found.languages.length} langs` : ''}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ marginTop: 20 }}>
              <button
                onClick={onClose}
                style={{
                  width: '100%', padding: '10px 0', borderRadius: 10,
                  background: 'transparent', border: '1px solid var(--line)',
                  color: 'var(--muted)', cursor: 'pointer', fontSize: '0.875rem',
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* ── Phase: Pick (quality + language + provider switcher, all in one) ── */}
        {phase === 'pick' && selectedResult && (
          <div>
            {/* Provider selector */}
            <div style={{ marginBottom: 20 }}>
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                marginBottom: 6,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Server size={13} style={{ color: 'var(--muted)' }} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Source Provider
                  </span>
                </div>
                <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>
                  {providerResults.length} found
                </span>
              </div>

              {/* Provider pill button + dropdown */}
              <div style={{ position: 'relative' }}>
                <button
                  onClick={() => setShowProviderDropdown(v => !v)}
                  style={{
                    width: '100%', padding: '10px 14px',
                    borderRadius: 10, textAlign: 'left', cursor: 'pointer',
                    background: 'rgba(139,92,247,0.08)',
                    border: '1px solid rgba(139,92,247,0.35)',
                    color: 'var(--text)',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    fontSize: '0.875rem', fontWeight: 600,
                    transition: 'all 0.2s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <CheckCircle size={14} style={{ color: '#22c55e' }} />
                    <span>{selectedResult.providerName}</span>
                    {selectedResult.providerId === FASTEST_PROVIDER_ID && <FastestTag />}
                    <span style={{
                      fontSize: '0.7rem', color: 'var(--muted)',
                      background: 'rgba(255,255,255,0.07)', padding: '2px 7px', borderRadius: 6, fontWeight: 400,
                    }}>
                      {selectedResult.streamUrls.length}Q
                      {selectedResult.languages && selectedResult.languages.length > 0 ? ` · ${selectedResult.languages.length}L` : ''}
                    </span>
                    <span style={{
                      fontSize: '0.67rem', color: 'var(--accent)',
                      background: 'rgba(139,92,247,0.15)', padding: '2px 7px', borderRadius: 6, fontWeight: 500,
                    }}>
                      Auto-selected
                    </span>
                  </div>
                  <ChevronDown
                    size={14}
                    style={{
                      color: 'var(--muted)',
                      transform: showProviderDropdown ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.2s',
                    }}
                  />
                </button>

                <AnimatePresence>
                  {showProviderDropdown && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scaleY: 0.92 }}
                      animate={{ opacity: 1, y: 0, scaleY: 1 }}
                      exit={{ opacity: 0, y: -6, scaleY: 0.92 }}
                      transition={{ duration: 0.15 }}
                      style={{
                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10,
                        marginTop: 6, borderRadius: 10, overflow: 'hidden',
                        background: 'var(--surface)',
                        border: '1px solid var(--line-strong)',
                        boxShadow: '0 12px 32px rgba(0,0,0,0.6)',
                        maxHeight: 240, overflowY: 'auto',
                      }}
                    >
                      {providerResults.map((r) => (
                        <button
                          key={r.providerId}
                          onClick={() => handleProviderChange(r)}
                          style={{
                            width: '100%', padding: '10px 14px', textAlign: 'left',
                            background: r.providerId === selectedResult.providerId
                              ? 'rgba(139,92,247,0.12)' : 'transparent',
                            border: 'none',
                            borderBottom: '1px solid var(--line)',
                            color: 'var(--text)',
                            cursor: 'pointer', fontSize: '0.85rem', fontWeight: 500,
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            transition: 'background 0.15s',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {r.providerId === selectedResult.providerId
                              ? <CheckCircle size={13} style={{ color: 'var(--accent)' }} />
                              : <div style={{ width: 13, height: 13, borderRadius: '50%', background: 'var(--line)' }} />
                            }
                            <span>{r.providerName}</span>
                            {r.providerId === FASTEST_PROVIDER_ID && <FastestTag />}
                          </div>
                          <span style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>
                            {r.streamUrls.length}Q
                            {r.languages && r.languages.length > 0 ? ` · ${r.languages.length}L` : ''}
                            {' · '}score {r.score}
                          </span>
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Language selector (only if multiple languages) */}
            {selectedResult.languages && selectedResult.languages.length > 1 && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <Globe size={13} style={{ color: 'var(--muted)' }} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Language
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {selectedResult.languages.map((lang) => (
                    <button
                      key={lang.language}
                      onClick={() => setSelectedLanguage(lang.language === selectedLanguage ? null : lang.language)}
                      style={{
                        padding: '7px 14px', borderRadius: 8,
                        background: selectedLanguage === lang.language ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                        border: `1px solid ${selectedLanguage === lang.language ? 'rgba(139,92,247,0.5)' : 'var(--line)'}`,
                        color: selectedLanguage === lang.language ? 'var(--accent)' : 'var(--text)',
                        cursor: 'pointer', fontSize: '0.82rem', fontWeight: 500,
                        transition: 'all 0.15s',
                      }}
                    >
                      {lang.language}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quality selector */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <Zap size={13} style={{ color: 'var(--muted)' }} />
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Quality
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {qualityOptions.length === 0 ? (
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)', padding: '8px 0' }}>
                    No quality options available from this provider.
                  </div>
                ) : (
                  qualityOptions.map((q) => (
                    <button
                      key={q.url}
                      onClick={() => setSelectedQuality(q)}
                      style={{
                        padding: '11px 14px', borderRadius: 10,
                        textAlign: 'left', cursor: 'pointer',
                        background: selectedQuality?.url === q.url ? 'var(--accent-soft)' : 'rgba(255,255,255,0.04)',
                        border: `1px solid ${selectedQuality?.url === q.url ? 'rgba(139,92,247,0.5)' : 'var(--line)'}`,
                        color: selectedQuality?.url === q.url ? 'var(--accent)' : 'var(--text)',
                        fontSize: '0.875rem', fontWeight: 500,
                        transition: 'all 0.15s',
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {selectedQuality?.url === q.url
                          ? <CheckCircle size={13} style={{ color: 'var(--accent)' }} />
                          : <div style={{ width: 13, height: 13, borderRadius: '50%', border: '2px solid var(--line)' }} />
                        }
                        <span>{q.label}</span>
                      </div>
                      <span style={{
                        fontSize: '0.7rem', color: 'var(--muted)',
                        background: 'rgba(255,255,255,0.06)', padding: '2px 7px', borderRadius: 6,
                      }}>
                        {q.hint}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Subtitle selection: any number of tracks; all of them are saved for offline */}
            {subtitleOptions.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Subtitles (optional)
                  </span>
                  <span style={{ fontSize: '0.72rem', color: selectedSubtitles.length ? 'var(--accent)' : 'var(--muted)' }}>
                    {selectedSubtitles.length ? `${selectedSubtitles.length} selected` : 'Pick any number'}
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 112, overflowY: 'auto', paddingRight: 2 }}>
                  {subtitleOptions.map((sub, i) => {
                    const label = subtitleLabel(sub, i);
                    const on = selectedSubtitles.includes(label);
                    return (
                      <button
                        key={`${label}-${i}`}
                        onClick={() => toggleSubtitle(label)}
                        aria-pressed={on}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          padding: '4px 10px', borderRadius: 8,
                          background: on ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                          border: `1px solid ${on ? 'rgba(139,92,247,0.4)' : 'var(--line)'}`,
                          color: on ? 'var(--accent)' : 'var(--muted)',
                          cursor: 'pointer', fontSize: '0.75rem',
                        }}
                      >
                        {on && <CheckCircle size={11} />}
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Approximate download size */}
            {sizeLine && (
              <div style={{
                fontSize: '0.78rem', color: 'var(--muted)', textAlign: 'center', marginBottom: 10,
              }}>
                {sizeLine}
              </div>
            )}

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={onClose}
                style={{
                  flex: 1, padding: '12px 0', borderRadius: 12,
                  background: 'transparent', border: '1px solid var(--line)',
                  color: 'var(--muted)', cursor: 'pointer', fontSize: '0.875rem',
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleStartDownload}
                disabled={!selectedQuality}
                style={{
                  flex: 2, padding: '12px 0', borderRadius: 12,
                  background: selectedQuality ? 'var(--accent)' : 'rgba(139,92,247,0.3)',
                  border: 'none', color: '#fff',
                  cursor: selectedQuality ? 'pointer' : 'not-allowed',
                  fontSize: '0.875rem', fontWeight: 600,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  transition: 'background 0.2s',
                }}
              >
                <Download size={16} />
                {isBatch ? `Download ${targets.length} Episodes` : 'Download'}
              </button>
            </div>
          </div>
        )}

        {/* ── Phase: Error ── */}
        {phase === 'error' && (
          <div style={{ textAlign: 'center', padding: '16px 0' }}>
            <AlertCircle size={40} style={{ color: '#ef4444', marginBottom: 12 }} />
            <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>
              No Sources Found
            </div>
            <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginBottom: 20 }}>
              {errorMsg || 'Could not find a working stream. Please try again later.'}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={onClose}
                style={{
                  flex: 1, padding: '11px 0', borderRadius: 12,
                  background: 'transparent', border: '1px solid var(--line)',
                  color: 'var(--muted)', cursor: 'pointer', fontSize: '0.875rem',
                }}
              >
                Close
              </button>
              <button
                onClick={checkProviders}
                style={{
                  flex: 1, padding: '11px 0', borderRadius: 12,
                  background: 'var(--accent)', border: 'none',
                  color: '#fff', cursor: 'pointer', fontSize: '0.875rem', fontWeight: 600,
                }}
              >
                Retry
              </button>
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
