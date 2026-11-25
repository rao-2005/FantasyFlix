/**
 * ContinuityBanner — "Continue watching here" floating banner (Electron/Desktop)
 *
 * Shows at the bottom of the screen when a linked device is actively playing.
 * Uses Framer Motion for animations consistent with the Flix_Win design system.
 */

import { AnimatePresence, motion } from 'framer-motion';
import { MonitorSmartphone, Play, X } from 'lucide-react';
import { useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useContinuityStore } from '../store/continuityStore';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';

export function ContinuityBanner() {
  const navigate = useNavigate();

  const remotePlaying = useContinuityStore(s => s.remotePlaying);
  const isDismissed = useContinuityStore(s => s.isDismissed);
  const isLinked = useContinuityStore(s => s.isLinked);
  const isBroadcasting = useContinuityStore(s => s.isBroadcasting);
  const isLanMode = useContinuityStore(s => s.isLanMode);
  const takeOverPlayback = useContinuityStore(s => s.takeOverPlayback);
  const dismissRemote = useContinuityStore(s => s.dismissRemote);

  // Polling lifecycle: imperative call to avoid infinite restarts
  useEffect(() => {
    if (isLinked && !isBroadcasting) {
      useContinuityStore.getState().startPolling();
    }
    return () => {
      useContinuityStore.getState().stopPolling();
    };
  }, [isLinked, isBroadcasting]);

  const handleContinueHere = useCallback(() => {
    const playback = takeOverPlayback();
    if (!playback) return;

    const params = new URLSearchParams();
    if (playback.mediaType === 'tv') {
      params.set('season', String(playback.season || 1));
      params.set('episode', String(playback.episode || 1));
    }
    if (playback.progress > 0) {
      params.set('progress', String(Math.floor(playback.progress)));
    }
    if (playback.provider) {
      params.set('provider', playback.provider);
    }
    if (playback.providerIndex !== undefined) {
      params.set('providerIndex', String(playback.providerIndex));
    }
    if (playback.mirror !== undefined && playback.mirror >= 0) {
      params.set('mirror', String(playback.mirror));
    }
    if (playback.language) {
      params.set('lang', playback.language);
      params.set('language', playback.language);
    }

    navigate(`/play/${playback.mediaType}/${playback.tmdbId}?${params.toString()}`);
  }, [takeOverPlayback, navigate]);

  const show = isLinked && !isDismissed && !isBroadcasting && !!remotePlaying;

  const subtitle = remotePlaying?.mediaType === 'tv' && remotePlaying.season && remotePlaying.episode
    ? `S${remotePlaying.season}:E${remotePlaying.episode}`
    : '';

  const progressPercent = remotePlaying && remotePlaying.duration > 0
    ? Math.round((remotePlaying.progress / remotePlaying.duration) * 100)
    : 0;

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <AnimatePresence>
      {show && remotePlaying && (
        <motion.div
          initial={{ y: 90, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 90, opacity: 0 }}
          transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
          style={{
            position: 'fixed',
            bottom: 24,
            left: 24,
            right: 24,
            zIndex: 9999,
            maxWidth: 480,
            margin: '0 auto',
            willChange: 'transform, opacity',
            transform: 'translateZ(0)',
          }}
        >
          <div
            style={{
              background: 'rgba(14, 12, 22, 0.98)',
              borderRadius: 16,
              border: '1px solid var(--line-strong)',
              overflow: 'hidden',
              boxShadow: '0 16px 48px rgba(0, 0, 0, 0.75), 0 0 24px var(--accent-soft)',
            }}
          >
            {/* Content row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 14px',
              }}
            >
              {/* Thumbnail */}
              {remotePlaying.thumbnail && (
                <img
                  src={`https://image.tmdb.org/t/p/w200${remotePlaying.thumbnail}`}
                  alt=""
                  style={{
                    width: 44,
                    height: 60,
                    borderRadius: 8,
                    objectFit: 'cover',
                    flexShrink: 0,
                    border: '1px solid var(--line)',
                  }}
                />
              )}

              {/* Info */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    marginBottom: 3,
                  }}
                >
                  <MonitorSmartphone size={13} color="var(--accent)" />
                  <span
                    style={{
                      fontSize: 11.5,
                      color: 'var(--accent)',
                      fontWeight: 600,
                    }}
                  >
                    Playing on {remotePlaying.deviceName}
                  </span>
                  {isLanMode && (
                    <span
                      style={{
                        fontSize: 9.5,
                        color: '#34d399',
                        fontWeight: 700,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: 'rgba(52,211,153,0.15)',
                        marginLeft: 4,
                      }}
                    >
                      LAN
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--text)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {remotePlaying.title} {subtitle ? `· ${subtitle}` : ''}
                </div>

                {remotePlaying.progress > 0 && (
                  <div className="tabular-nums" style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
                    {formatTime(remotePlaying.progress)} · {progressPercent}%
                  </div>
                )}
              </div>

              {/* Continue button */}
              <motion.button
                {...buttonPressProps}
                onClick={handleContinueHere}
                className="btn-primary"
                style={{
                  padding: '8px 16px',
                  borderRadius: 20,
                  fontSize: 13,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <Play size={13} fill="currentColor" /> Here
              </motion.button>

              {/* Dismiss */}
              <button
                onClick={dismissRemote}
                aria-label="Dismiss banner"
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 4,
                  color: 'var(--muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  transition: 'color 0.15s ease',
                }}
                onMouseEnter={e => (e.currentTarget.style.color = 'var(--text)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--muted)')}
              >
                <X size={16} />
              </button>
            </div>

            {/* Progress bar */}
            {remotePlaying.duration > 0 && (
              <div
                style={{
                  height: 3,
                  background: 'rgba(255,255,255,0.08)',
                  width: '100%',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${Math.min(progressPercent, 100)}%`,
                    background: 'var(--accent)',
                    boxShadow: '0 0 8px var(--accent-glow)',
                    borderRadius: 2,
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
