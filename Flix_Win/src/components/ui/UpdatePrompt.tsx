import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, RefreshCw, ArrowDownToLine, AlertCircle, RotateCcw, X } from 'lucide-react';
import { useUpdateStore } from '../../store/updateStore';
import { EASE_OUT_EXPO, buttonPressProps } from '../../utils/animations';

/**
 * Global update UI for FantasyFlix.
 *
 * Three modes:
 *   • a dismissible progress pill while an accepted update downloads;
 *   • an error pill with a Retry button if the download fails;
 *   • a prompt card when an update is available ("Update now / Later")
 *     and when it is ready ("Quit & Update / Later").
 */

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  if (mb < 1000) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function UpdatePrompt() {
  const state = useUpdateStore((s) => s.state);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);
  const postpone = useUpdateStore((s) => s.postpone);
  const check = useUpdateStore((s) => s.check);
  const manualCheckCount = useUpdateStore((s) => s.manualCheckCount);

  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [progressDismissedKey, setProgressDismissedKey] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [errorDismissed, setErrorDismissed] = useState(false);

  const status = state?.status ?? 'idle';
  const version = state?.latestVersion;

  const promptKind: 'available' | 'install' | null =
    status === 'ready'
      ? 'install'
      : status === 'available' && state?.installMode === 'auto'
        ? 'available'
        : null;

  useEffect(() => {
    setInstallError(null);
  }, [version]);

  // Manual Settings checks should re-offer the same update after "Later".
  useEffect(() => {
    setDismissedVersion(null);
  }, [manualCheckCount]);

  // Reset error pill when state changes away from error
  useEffect(() => {
    if (status !== 'error') setErrorDismissed(false);
  }, [status]);

  const showModal = promptKind !== null && version !== dismissedVersion;
  const progressKey = `${version ?? 'unknown'}:${status}`;
  const showProgress = !showModal
    && (status === 'downloading' || status === 'extracting')
    && progressDismissedKey !== progressKey;
  const showError = !showModal && !showProgress && status === 'error' && state?.error && !errorDismissed;

  const progress = state?.progress;
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));

  const handleRestart = async () => {
    setInstalling(true);
    setInstallError(null);
    try {
      const result = await install();
      if (!result.ok) {
        setInstallError(result.error ?? 'Could not start the update');
        setInstalling(false);
      }
    } catch (err: any) {
      setInstallError(err?.message ?? 'Could not start the update');
      setInstalling(false);
    }
  };

  const handleUpdateNow = async () => {
    setInstallError(null);
    try {
      await download();
    } catch (err: any) {
      setInstallError(err?.message ?? 'Could not start the update');
    }
  };

  const handleLater = async () => {
    if (version) setDismissedVersion(version);
    if (promptKind === 'install') await postpone();
  };

  const handleRetry = async () => {
    setRetrying(true);
    setErrorDismissed(false);
    try {
      await check();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <>
      {/* ── Background download indicator (non-blocking pill) ── */}
      <AnimatePresence>
        {showProgress && (
          <motion.div
            className="upd-pill"
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
          >
            <Loader2 size={16} className="animate-spin" color="var(--accent)" />
            <div className="upd-pill__text">
              <span className="upd-pill__label">
                {status === 'extracting' ? 'Preparing update…' : `Downloading update v${version ?? ''}`}
              </span>
              {status === 'downloading' && progress ? (
                <span className="upd-pill__meta">
                  {percent.toFixed(0)}%
                  {progress.total > 0 && ` of ${formatBytes(progress.total)}`}
                  {progress.bytesPerSecond > 0 && ` · ${formatBytes(progress.bytesPerSecond)}/s`}
                </span>
              ) : null}
            </div>
            {status === 'downloading' && (
              <div className="upd-pill__track">
                <motion.div
                  className="upd-pill__fill"
                  animate={{ width: `${percent}%` }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                />
              </div>
            )}
            <button
              type="button"
              className="upd-pill__dismiss"
              onClick={() => setProgressDismissedKey(progressKey)}
              aria-label="Hide update progress"
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Download error pill with Retry button ── */}
      <AnimatePresence>
        {showError && (
          <motion.div
            className="upd-pill upd-pill--error"
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
          >
            <AlertCircle size={16} />
            <div className="upd-pill__text">
              <span className="upd-pill__label">Download failed</span>
              <span className="upd-pill__meta" style={{ color: '#f87171' }}>
                {state?.error?.includes('TIMED_OUT') || state?.error?.includes('stalled')
                  ? 'Connection timed out'
                  : 'Network error'}
              </span>
            </div>
            <button
              type="button"
              className="upd-pill__retry"
              onClick={handleRetry}
              disabled={retrying}
            >
              {retrying ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
              <span>{retrying ? 'Retrying…' : 'Retry'}</span>
            </button>
            <button
              type="button"
              className="upd-pill__dismiss"
              onClick={() => setErrorDismissed(true)}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Available / ready prompt (modal card) ── */}
      <AnimatePresence>
        {showModal && (
          <motion.div
            className="upd-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <motion.div
              className="upd-card"
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
            >
              <div className="upd-card__badge">
                <ArrowDownToLine size={26} />
              </div>

              <h2 className="upd-card__title">
                {promptKind === 'install' ? 'Update ready' : 'Update available'}
              </h2>

              <p className="upd-card__body">
                {promptKind === 'install' ? (
                  <>
                    FantasyFlix <strong className="tabular-nums">v{version}</strong> has been downloaded. Restart to
                    finish installing, or choose Later and it will apply on your next launch.
                  </>
                ) : (
                  <>
                    FantasyFlix <strong className="tabular-nums">v{version}</strong> is available. Update now to
                    download it in the background, or choose Later.
                  </>
                )}
              </p>

              {installError && <p className="upd-card__error">{installError}</p>}

              <div className="upd-card__actions">
                {promptKind === 'install' ? (
                  <motion.button
                    {...buttonPressProps}
                    type="button"
                    className="btn-primary"
                    onClick={handleRestart}
                    disabled={installing}
                    style={{ background: '#fbbf24', color: '#07060C' }}
                  >
                    {installing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
                    <span>{installing ? 'Quitting…' : 'Quit & Update'}</span>
                  </motion.button>
                ) : (
                  <motion.button
                    {...buttonPressProps}
                    type="button"
                    className="btn-primary"
                    onClick={handleUpdateNow}
                  >
                    <ArrowDownToLine size={15} />
                    <span>Update now</span>
                  </motion.button>
                )}

                <motion.button
                  {...buttonPressProps}
                  type="button"
                  className="btn-secondary"
                  onClick={handleLater}
                >
                  Later
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
