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
import { useDownloadStore, buildDownloadKey, DownloadItem } from '../../store/downloadStore';
import { detectQuality, resolveProviderIds, subtitleLabel, startQueued, pump } from '../../utils/downloadJobs';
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
  /** Picture height to take from an HLS master that offers several (url is then the master). */
  height?: number;
}

const optId = (q: QualityOption | null | undefined) => q ? `${q.url}#${q.height ?? 0}` : '';
/** "VidRift(multi-language)" -> name "VidRift", note "multi-language", set in its own column. */
function splitName(raw: string): { name: string; tag: string } {
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(raw || '');
  return m ? { name: m[1].trim(), tag: m[2].trim() } : { name: raw, tag: '' };
}

/** Same columns on every server row: mark, name (+ Fastest), note, result. */
const SERVER_COLS = '16px minmax(0, 1fr) 96px 104px';
const nowrap = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

const heightLabel = (h: number) => (h >= 2000 ? '4K' : `${h}p`);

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

const PROVIDER_ORDER = ['vidfast', 'viduki', 'filmu', 'vidora', 'vidrock', 'vidlink', 'cinesrc', 'vidstuck', 'vidy', 'vidrift', 'vidnest', 'vidzee', 'atlantic', 'cineflix'];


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

const keyOfTarget = (t: DownloadTarget) => buildDownloadKey({
  tmdbId: t.tmdbId, mediaType: t.media_type, season: t.season, episode: t.episode,
});

/** What the library already holds for an episode: finished, in the queue, or failed (can be retried). */
function episodeState(d?: DownloadItem): 'done' | 'active' | 'failed' | null {
  if (!d) return null;
  if (d.status === 'completed') return 'done';
  if (d.status === 'queued' || d.status === 'downloading' || d.status === 'paused') return 'active';
  if (d.status === 'error') return 'failed';
  return null;
}

export function DownloadModal({ targets, onClose }: DownloadModalProps) {
  const isBatch = targets.length > 1;
  const target = targets[0];

  // ─── Which episodes of a season to take ──────────────────────────────────
  // Episodes already downloaded or waiting in the queue are shown as such and left alone; a failed
  // one is selectable again, which is how it is retried.
  const libraryRows = useDownloadStore(s => s.downloads);
  const stateOfEp = (t: DownloadTarget) => episodeState(libraryRows.find(d => d.key === keyOfTarget(t)));
  const [pickedEps, setPickedEps] = useState<Set<number>>(() => new Set(
    targets
      .filter(t => episodeState(useDownloadStore.getState().downloads.find(d => d.key === keyOfTarget(t))) !== 'done'
        && episodeState(useDownloadStore.getState().downloads.find(d => d.key === keyOfTarget(t))) !== 'active')
      .map(t => t.episode ?? 0),
  ));
  const selectableTargets = targets.filter(t => { const st = stateOfEp(t); return st !== 'done' && st !== 'active'; });
  const selectedTargets = isBatch ? selectableTargets.filter(t => pickedEps.has(t.episode ?? 0)) : targets;
  const toggleEp = (n: number) => setPickedEps(prev => { const next = new Set(prev); if (next.has(n)) next.delete(n); else next.add(n); return next; });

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
  const baseUrls: string[] = (() => {
    if (!selectedResult) return [];

    let urls = selectedResult.streamUrls;

    // If a language is selected and provider has languages, use that URL
    if (selectedLanguage && selectedResult.languages) {
      const langEntry = selectedResult.languages.find(l => l.language === selectedLanguage);
      if (langEntry) urls = [langEntry.url];
    }
    return urls;
  })();

  // An HLS master can offer several resolutions (VidRift 1080/720/480, VidNest 480-2160). Ask the
  // native side which, so each can be picked; the download then takes that rendition AND the
  // chosen language's audio from the same master.
  const [masterHeights, setMasterHeights] = useState<Record<string, number[]>>({});
  const baseKey = baseUrls.join('\n');
  useEffect(() => {
    const api = (window as any).electronAPI?.stream;
    if (typeof api?.variants !== 'function') return;
    let live = true;
    for (const url of baseUrls) {
      if (!isHlsStreamUrl(url) || masterHeights[url]) continue;
      const headers = selectedResult?.languages?.find(l => l.url === url)?.headers;
      api.variants(url, headers).then((hs: number[]) => {
        if (live) setMasterHeights(prev => (prev[url] ? prev : { ...prev, [url]: Array.isArray(hs) ? hs : [] }));
      }).catch(() => {});
    }
    return () => { live = false; };
  }, [baseKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const qualityOptions: QualityOption[] = baseUrls.flatMap((url, i) => {
    const hs = masterHeights[url];
    if (hs && hs.length > 0) {
      return hs.map(h => ({ label: heightLabel(h), url, height: h, hint: 'HLS' }));
    }
    return [{ label: detectQuality(url, i), url, hint: isHlsStreamUrl(url) ? 'HLS' : 'MP4' }];
  }).filter((q, i, all) => all.findIndex(x => x.label === q.label) === i);   // two mirrors of one quality: list it once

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
      selectedQuality.height,
    )
      .then(info => { if (live) { setSizeInfo(info); setSizeState(info?.estimatedBytes ? 'ready' : 'failed'); } })
      .catch(() => { if (live) setSizeState('failed'); });
    return () => { live = false; };
  }, [selectedQuality?.url, selectedQuality?.height, selectedResult?.providerId, selectedLanguage]); // eslint-disable-line react-hooks/exhaustive-deps

  const episodeBytes = sizeInfo?.estimatedBytes || 0;
  const totalBytes = episodeBytes * (isBatch ? Math.max(1, selectedTargets.length) : 1);
  const sizeLine = !selectedQuality
    ? null
    : sizeState === 'loading'
      ? 'Working out the size…'
      : totalBytes > 0
        ? `${sizeInfo?.truncated ? 'At least' : 'About'} ${formatDownloadSize(totalBytes)}`
          + (isBatch ? ` for ${selectedTargets.length} episode${selectedTargets.length === 1 ? '' : 's'}` : '')
          + (sizeInfo?.seconds ? ` · ${formatRuntime(sizeInfo.seconds)}` : '')
        : 'Size unknown for this stream';

  // Auto-select first quality option when result/language changes
  useEffect(() => {
    if (qualityOptions.length > 0 && !selectedQuality) {
      setSelectedQuality(qualityOptions[0]);
    }
    // If selected quality no longer exists in new options, reset
    if (selectedQuality && !qualityOptions.find(q => optId(q) === optId(selectedQuality))) {
      setSelectedQuality(qualityOptions[0] ?? null);
    }
  }, [selectedResult, selectedLanguage, masterHeights]); // eslint-disable-line react-hooks/exhaustive-deps

  const subtitleOptions = selectedResult?.subtitles?.filter(s => s.url || s.file) || [];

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
  // The modal only records WHAT was chosen, as rows that carry everything needed to run them.
  // Running, pausing, resuming and the batch order live in utils/downloadJobs, so none of it
  // depends on this dialog staying open (it closes right after) or on the app staying open.
  const queueRow = useCallback((
    tgt: DownloadTarget,
    opts: {
      streamUrl: string;
      quality: string;
      height?: number;
      language: string | null;
      subtitles: Array<{ url: string; label: string; lang: string }>;
      providerId: string;
      providerName: string;
      lane: 'batch' | 'single';
      fallbackIds?: string[];
      replaces?: { localPath?: string; subtitlePaths?: string[] };
    },
  ): string => {
    const key = keyOfTarget(tgt);
    const episodeSuffix = tgt.media_type === 'tv' ? `_S${tgt.season}E${tgt.episode}` : '';
    const filename = `${tgt.title}${episodeSuffix}_${opts.quality}`.replace(/[^a-zA-Z0-9_\-]/g, '_');
    addDownload({
      key,
      tmdbId: tgt.tmdbId,
      title: tgt.title,
      poster_path: tgt.poster_path,
      media_type: tgt.media_type,
      season: tgt.season,
      episode: tgt.episode,
      episodeName: tgt.episodeName,
      streamUrl: opts.streamUrl,
      quality: opts.quality,
      language: opts.language || undefined,
      subtitleUrl: opts.subtitles[0]?.url || undefined,
      status: 'queued',
      progress: 0,
      providerId: opts.providerName,
      staleFiles: staleFilesOf(opts.replaces),
      job: {
        providerId: opts.providerId,
        providerName: opts.providerName,
        imdbId: tgt.imdbId,
        height: opts.height,
        language: opts.language || undefined,
        qualityLabel: opts.quality,
        filename,
        subtitles: opts.subtitles,
        subtitleLabels: opts.subtitles.map(x => x.label),
        fallbackIds: opts.fallbackIds,
        lane: opts.lane,
        replaces: opts.replaces,
      },
    });
    return key;
  }, [addDownload]);

  const handleStartDownload = useCallback(() => {
    if (!selectedResult || !selectedQuality) return;
    const providerName = selectedResult.providerName;
    const chosenSubs = pickSubtitles(selectedResult.subtitles);

    if (isBatch) {
      const batch = selectedTargets;
      if (batch.length === 0) return;
      // Servers to fall back on, in the order they were ranked, when the chosen one has no stream
      // for a later episode (only for these fresh rows; a resumed row never changes server).
      const fallbackIds = providerResults.map(r => r.providerId).filter(id => id !== selectedResult.providerId);
      // Every selected episode goes into the list now, as queued, with no stream yet. They run one
      // at a time in episode order and each finds its own stream on its turn.
      const keys = batch.map(t => queueRow(t, {
        streamUrl: '',
        quality: selectedQuality.label,
        height: selectedQuality.height,
        language: selectedLanguage,
        subtitles: chosenSubs,
        providerId: selectedResult.providerId,
        providerName,
        lane: 'batch',
        fallbackIds,
        replaces: replacesFrom(useDownloadStore.getState().downloads.find(d => d.key === keyOfTarget(t))),
      }));
      onClose();
      startQueued(keys);
      pump();
    } else {
      // Single download: start at once and close.
      const key = queueRow(target, {
        streamUrl: selectedQuality.url,
        quality: selectedQuality.label,
        height: selectedQuality.height,
        language: selectedLanguage,
        subtitles: chosenSubs,
        providerId: selectedResult.providerId,
        providerName,
        lane: 'single',
        replaces: replacesFrom(useDownloadStore.getState().downloads.find(d => d.key === keyOfTarget(target))),
      });
      onClose();
      startQueued([key]);
    }
  }, [selectedResult, selectedQuality, selectedTargets, providerResults, isBatch, target, selectedLanguage, selectedSubtitles, subtitleOptions, queueRow, onClose]);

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
          // The card never outgrows the window: the title and buttons stay put, and only a list
          // inside it (the servers) scrolls.
          maxHeight: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, flexShrink: 0 }}>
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
                {isBatch ? `Download Season (${selectedTargets.length} of ${targets.length} episodes)` : 'Download'}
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
          <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
            <div style={{ marginBottom: 16, fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 500, flexShrink: 0 }}>
              Checking sources in parallel...
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingRight: 2 }} data-testid="server-rows">
              {DEFAULT_PROVIDERS.filter(p => p.enabled && PROVIDER_ORDER.includes(p.id)).map(provider => {
                const isChecking = checkingProviders.has(provider.id);
                const found = providerResults.find(r => r.providerId === provider.id);
                const { name, tag } = splitName(provider.name);
                return (
                  <div key={provider.id} style={{
                    display: 'grid', gridTemplateColumns: SERVER_COLS, alignItems: 'center', columnGap: 10,
                    height: 38, boxSizing: 'border-box', flexShrink: 0,
                    padding: '0 12px', borderRadius: 10,
                    background: found ? 'rgba(139,92,247,0.08)' : 'rgba(255,255,255,0.03)',
                    border: `1px solid ${found ? 'rgba(139,92,247,0.3)' : 'var(--line)'}`,
                    transition: 'all 0.3s ease',
                  }}>
                    <span style={{ display: 'grid', placeItems: 'center' }}>
                      {isChecking ? (
                        <Loader size={14} style={{ color: 'var(--accent)', animation: 'spin 1s linear infinite' }} />
                      ) : found ? (
                        <CheckCircle size={14} style={{ color: '#22c55e' }} />
                      ) : (
                        <div style={{ width: 14, height: 14, borderRadius: '50%', background: 'var(--line)', opacity: 0.5 }} />
                      )}
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ fontSize: '0.82rem', color: found ? 'var(--text)' : 'var(--muted)', fontWeight: found ? 600 : 400, ...nowrap }}>
                        {name}
                      </span>
                      {provider.id === FASTEST_PROVIDER_ID && <FastestTag />}
                    </span>
                    <span style={{ fontSize: '0.7rem', color: 'var(--muted)', opacity: 0.8, textAlign: 'right', ...nowrap }}>
                      {tag && `(${tag})`}
                    </span>
                    <span style={{ textAlign: 'right', minWidth: 0 }}>
                      {found && (
                        <span style={{
                          display: 'inline-block', maxWidth: '100%', fontSize: '0.7rem', color: '#22c55e',
                          background: 'rgba(34,197,94,0.12)', padding: '2px 8px', borderRadius: 8, boxSizing: 'border-box', ...nowrap,
                        }}>
                          {found.streamUrls.length} quality{found.languages && found.languages.length > 1 ? ` · ${found.languages.length} langs` : ''}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            <div style={{ marginTop: 20, flexShrink: 0 }}>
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
          <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
            {/* Provider selector */}
            <div style={{ marginBottom: 20, flexShrink: 0 }}>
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
                        maxHeight: 'min(420px, 45vh)', overflowY: 'auto',
                      }}
                    >
                      {providerResults.map((r) => {
                        const { name, tag } = splitName(r.providerName);
                        const active = r.providerId === selectedResult.providerId;
                        return (
                        <button
                          key={r.providerId}
                          onClick={() => handleProviderChange(r)}
                          style={{
                            width: '100%', padding: '0 14px', textAlign: 'left',
                            display: 'grid', gridTemplateColumns: SERVER_COLS, alignItems: 'center', columnGap: 10,
                            height: 40, boxSizing: 'border-box',
                            background: active ? 'rgba(139,92,247,0.12)' : 'transparent',
                            border: 'none',
                            borderBottom: '1px solid var(--line)',
                            color: 'var(--text)',
                            cursor: 'pointer', fontSize: '0.85rem', fontWeight: 500,
                            transition: 'background 0.15s',
                          }}
                        >
                          <span style={{ display: 'grid', placeItems: 'center' }}>
                            {active
                              ? <CheckCircle size={13} style={{ color: 'var(--accent)' }} />
                              : <div style={{ width: 13, height: 13, borderRadius: '50%', background: 'var(--line)' }} />
                            }
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span style={nowrap}>{name}</span>
                            {r.providerId === FASTEST_PROVIDER_ID && <FastestTag />}
                          </span>
                          <span style={{ fontSize: '0.7rem', color: 'var(--muted)', opacity: 0.8, textAlign: 'right', fontWeight: 400, ...nowrap }}>
                            {tag && `(${tag})`}
                          </span>
                          <span style={{ fontSize: '0.7rem', color: 'var(--muted)', textAlign: 'right', fontWeight: 400, ...nowrap }}>
                            {r.streamUrls.length}Q{r.languages && r.languages.length > 0 ? ` · ${r.languages.length}L` : ''}
                          </span>
                        </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Pickers: on a window too short for all of them, they scroll between the server and the buttons */}
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
            {/* Language selector (only if multiple languages) */}
            {selectedResult.languages && selectedResult.languages.length > 1 && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <Globe size={13} style={{ color: 'var(--muted)' }} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Language
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8 }}>
                  {selectedResult.languages.map((lang) => (
                    <button
                      key={lang.language}
                      onClick={() => setSelectedLanguage(lang.language === selectedLanguage ? null : lang.language)}
                      style={{
                        padding: '7px 10px', borderRadius: 8, height: 34, boxSizing: 'border-box', ...nowrap,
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

            {/* Episodes of the season: pick any, or all / none */}
            {isBatch && (
              <div style={{ marginBottom: 20 }} data-testid="episode-picker">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Episodes
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: '0.72rem', color: selectedTargets.length ? 'var(--accent)' : 'var(--muted)' }}>
                      {selectedTargets.length} of {selectableTargets.length} selected
                    </span>
                    <button
                      onClick={() => setPickedEps(new Set(selectableTargets.map(t => t.episode ?? 0)))}
                      disabled={selectedTargets.length === selectableTargets.length}
                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent)', opacity: selectedTargets.length === selectableTargets.length ? 0.4 : 1 }}
                    >
                      Select all
                    </button>
                    <button
                      onClick={() => setPickedEps(new Set())}
                      disabled={selectedTargets.length === 0}
                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent)', opacity: selectedTargets.length === 0 ? 0.4 : 1 }}
                    >
                      Deselect all
                    </button>
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))', gap: 6, maxHeight: 132, overflowY: 'auto', paddingRight: 2 }}>
                  {targets.map(t => {
                    const n = t.episode ?? 0;
                    const st = stateOfEp(t);
                    const locked = st === 'done' || st === 'active';
                    const on = !locked && pickedEps.has(n);
                    return (
                      <button
                        key={n}
                        onClick={() => { if (!locked) toggleEp(n); }}
                        disabled={locked}
                        aria-pressed={on}
                        data-ep={n}
                        title={t.episodeName || `Episode ${n}`}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4, flexDirection: 'column', justifyContent: 'center',
                          height: 40, boxSizing: 'border-box', padding: '2px 4px', borderRadius: 8,
                          background: on ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                          border: `1px solid ${on ? 'rgba(139,92,247,0.4)' : st === 'failed' ? 'rgba(239,68,68,0.45)' : 'var(--line)'}`,
                          color: on ? 'var(--accent)' : 'var(--muted)',
                          cursor: locked ? 'not-allowed' : 'pointer', fontSize: '0.75rem',
                          opacity: locked ? 0.55 : 1,
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, lineHeight: 1.1 }}>
                          {on && <CheckCircle size={11} />}
                          {n}
                        </span>
                        {st === 'done' && <span style={{ fontSize: '0.6rem', lineHeight: 1 }}>downloaded</span>}
                        {st === 'active' && <span style={{ fontSize: '0.6rem', lineHeight: 1 }}>queued</span>}
                        {st === 'failed' && <span style={{ fontSize: '0.6rem', lineHeight: 1, color: '#ef4444' }}>retry</span>}
                      </button>
                    );
                  })}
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
                      key={optId(q)}
                      onClick={() => setSelectedQuality(q)}
                      style={{
                        padding: '11px 14px', borderRadius: 10,
                        textAlign: 'left', cursor: 'pointer',
                        background: optId(selectedQuality) === optId(q) ? 'var(--accent-soft)' : 'rgba(255,255,255,0.04)',
                        border: `1px solid ${optId(selectedQuality) === optId(q) ? 'rgba(139,92,247,0.5)' : 'var(--line)'}`,
                        color: optId(selectedQuality) === optId(q) ? 'var(--accent)' : 'var(--text)',
                        fontSize: '0.875rem', fontWeight: 500,
                        transition: 'all 0.15s',
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {optId(selectedQuality) === optId(q)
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

            </div>

            {/* Approximate download size */}
            {sizeLine && (
              <div style={{
                fontSize: '0.78rem', color: 'var(--muted)', textAlign: 'center', marginBottom: 10, flexShrink: 0,
              }}>
                {sizeLine}
              </div>
            )}

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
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
                disabled={!selectedQuality || (isBatch && selectedTargets.length === 0)}
                style={{
                  flex: 2, padding: '12px 0', borderRadius: 12,
                  background: selectedQuality && !(isBatch && selectedTargets.length === 0) ? 'var(--accent)' : 'rgba(139,92,247,0.3)',
                  border: 'none', color: '#fff',
                  cursor: selectedQuality && !(isBatch && selectedTargets.length === 0) ? 'pointer' : 'not-allowed',
                  fontSize: '0.875rem', fontWeight: 600,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  transition: 'background 0.2s',
                }}
              >
                <Download size={16} />
                {isBatch ? (selectedTargets.length === 0 ? 'Select episodes' : `Download ${selectedTargets.length} Episode${selectedTargets.length === 1 ? '' : 's'}`) : 'Download'}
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
