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
import { fetchProviderStream } from '../../api/streamApi';
import { useDownloadStore, buildDownloadKey, DownloadItem } from '../../store/downloadStore';
import { EASE_OUT_EXPO } from '../../utils/animations';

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

/** Score a provider result: more quality options + more language options = better */
function scoreResult(r: Pick<StreamResult, 'streamUrls' | 'languages'>): number {
  const qualityScore = (r.streamUrls?.length ?? 0) * 2;
  const langScore = (r.languages?.length ?? 0) * 3;
  return qualityScore + langScore;
}

const PROVIDER_ORDER = ['vaplayer', 'viduki', 'filmu', 'vidrock', 'vidlink', 'cinesrc', 'videasy', 'toustream', 'vidrush', 'vidplus'];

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
  const [selectedSubtitle, setSelectedSubtitle] = useState<string | null>(null);
  const [showProviderDropdown, setShowProviderDropdown] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const cancelledRef = useRef(false);

  const addDownload = useDownloadStore(s => s.addDownload);
  const updateDownload = useDownloadStore(s => s.updateDownload);

  // ─── Parallel provider check ───────────────────────────────────────────────
  const checkProviders = useCallback(async () => {
    cancelledRef.current = false;
    setPhase('checking');
    setProviderResults([]);
    setSelectedResult(null);
    setSelectedQuality(null);
    setSelectedLanguage(null);

    const enabledProviders = DEFAULT_PROVIDERS.filter(p => p.enabled && PROVIDER_ORDER.includes(p.id))
      .sort((a, b) => PROVIDER_ORDER.indexOf(a.id) - PROVIDER_ORDER.indexOf(b.id));

    setCheckingProviders(new Set(enabledProviders.map(p => p.id)));

    const tmdbId = target.tmdbId;
    const type = target.media_type;
    const season = target.season || 1;
    const episode = target.episode || 1;

    // Accumulate results as they come in
    const accumulated: StreamResult[] = [];

    const promises = enabledProviders.map(async (provider) => {
      try {
        const embedUrl = type === 'tv'
          ? buildEmbedUrl(provider.tvUrl, { tmdbId, imdbId: target.imdbId, season, episode })
          : buildEmbedUrl(provider.movieUrl, { tmdbId, imdbId: target.imdbId });

        const result = await fetchProviderStream({
          providerId: provider.id,
          tmdbId,
          type,
          season,
          episode,
          embedUrl,
          imdbId: target.imdbId,
        });

        if (cancelledRef.current) return;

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
          setProviderResults(prev => {
            const updated = [...prev, streamResult];
            return updated;
          });
        }
      } catch {
        // Silent — provider failed
      } finally {
        setCheckingProviders(prev => {
          const next = new Set(prev);
          next.delete(provider.id);
          return next;
        });
      }
    });

    // Wait for all (with 15s timeout)
    await Promise.race([
      Promise.allSettled(promises),
      new Promise(resolve => setTimeout(resolve, 15000)),
    ]);

    if (cancelledRef.current) return;

    if (accumulated.length === 0) {
      setPhase('error');
      setErrorMsg('No streaming sources found. Please try again later.');
      return;
    }

    // Sort by score descending → best provider = highest score
    accumulated.sort((a, b) => b.score - a.score);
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
      hint: url.includes('.m3u8') ? 'HLS' : 'MP4',
    }));
  })();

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
    subtitleUrl: string | null,
    providerName: string,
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
      subtitleUrl: subtitleUrl || undefined,
      status: 'queued',
      progress: 0,
      providerId: providerName,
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
          subtitleUrl: subtitleUrl || undefined,
          filename,
          providerName,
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
      // Batch: close modal and queue in background
      onClose();
      (async () => {
        for (let i = 0; i < targets.length; i++) {
          if (cancelledRef.current) break;
          const tgt = targets[i];
          try {
            const enabledProviders = DEFAULT_PROVIDERS.filter(p => p.enabled);
            const provider = enabledProviders.find(p => p.id === selectedResult.providerId) || enabledProviders[0];
            const embedUrl = tgt.media_type === 'tv'
              ? buildEmbedUrl(provider.tvUrl, { tmdbId: tgt.tmdbId, season: tgt.season, episode: tgt.episode })
              : buildEmbedUrl(provider.movieUrl, { tmdbId: tgt.tmdbId });

            const res = await fetchProviderStream({
              providerId: provider.id,
              tmdbId: tgt.tmdbId,
              type: tgt.media_type,
              season: tgt.season,
              episode: tgt.episode,
              embedUrl,
              imdbId: tgt.imdbId,
            });

            if (res.success && res.streamUrls && res.streamUrls.length > 0) {
              const url = res.streamUrls[0];
              const q = detectQuality(url, 0);
              const sub = res.subtitles?.[0]?.url || res.subtitles?.[0]?.file || null;
              await startDownload(tgt, url, q, selectedLanguage, sub, providerName);
            }
          } catch {
            // Skip failed episode
          }
        }
      })();
    } else {
      // Single download — start and close immediately
      const sub = selectedSubtitle || subtitleOptions[0]?.url || subtitleOptions[0]?.file || null;
      startDownload(target, selectedQuality.url, selectedQuality.label, selectedLanguage, sub, providerName);
      onClose();
    }
  }, [selectedResult, selectedQuality, targets, isBatch, target, selectedLanguage, selectedSubtitle, subtitleOptions, startDownload, onClose]);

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

            {/* Subtitle selection */}
            {subtitleOptions.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--muted)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Subtitle (optional)
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {subtitleOptions.slice(0, 6).map((sub, i) => {
                    const url = sub.url || sub.file || '';
                    const label = sub.label || sub.lang || `Sub ${i + 1}`;
                    return (
                      <button
                        key={url}
                        onClick={() => setSelectedSubtitle(selectedSubtitle === url ? null : url)}
                        style={{
                          padding: '4px 10px', borderRadius: 8,
                          background: selectedSubtitle === url ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                          border: `1px solid ${selectedSubtitle === url ? 'rgba(139,92,247,0.4)' : 'var(--line)'}`,
                          color: selectedSubtitle === url ? 'var(--accent)' : 'var(--muted)',
                          cursor: 'pointer', fontSize: '0.75rem',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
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
