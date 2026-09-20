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

export function ContinuityBanner() {
  const navigate = useNavigate();

  const remotePlaying = useContinuityStore(s => s.remotePlaying);
  const isDismissed = useContinuityStore(s => s.isDismissed);
  const isLinked = useContinuityStore(s => s.isLinked);
  const isBroadcasting = useContinuityStore(s => s.isBroadcasting);
  const isLanMode = useContinuityStore(s => s.isLanMode);
  const takeOverPlayback = useContinuityStore(s => s.takeOverPlayback);
  const dismissRemote = useContinuityStore(s => s.dismissRemote);

  // ── Polling lifecycle ──────────────────────────────────────────────────
  // IMPORTANT: don't subscribe to startPolling/stopPolling — Zustand returns
  // new function references each render, which would cause this effect to
  // endlessly restart (stop → start → stop → …) on every state change.
  // Call them imperatively via getState() instead.
  useEffect(() => {
    console.log('[ContinuityBanner] isLinked:', isLinked, 'isBroadcasting:', isBroadcasting);
    if (isLinked && !isBroadcasting) {
      console.log('[ContinuityBanner] Starting polling');
      useContinuityStore.getState().startPolling();
    }
    return () => {
      console.log('[ContinuityBanner] Cleanup — stopping polling');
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
    // Pass progress so the player can resume from where the other device left off
    if (playback.progress > 0) {
      params.set('progress', String(Math.floor(playback.progress)));
    }
    // Resume on the SAME server the primary device was using (Bug B)
    if (playback.provider) {
      params.set('provider', playback.provider);
    }
    if (playback.providerIndex !== undefined) {
      params.set('providerIndex', String(playback.providerIndex));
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
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: 'fixed',
            bottom: 24,
            left: 24,
            right: 24,
            zIndex: 9999,
            maxWidth: 480,
            margin: '0 auto',
            // Own compositor layer — transform-only animation, no repaint
            willChange: 'transform, opacity',
          }}
        >
          <div style={{
            // Solid surface: backdrop-filter on an animated fixed element
            // forces a full-screen blur repaint every frame (major jank)
            background: 'rgba(17, 15, 26, 0.98)',
            borderRadius: 16,
            border: '1px solid rgba(255,255,255,0.1)',
            overflow: 'hidden',
            boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
          }}>
            {/* Content row */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 14px',
            }}>
              {/* Thumbnail */}
              {remotePlaying.thumbnail && (
                <img
                  src={`https://image.tmdb.org/t/p/w200${remotePlaying.thumbnail}`}
                  alt=""
                  style={{
                    width: 42,
                    height: 58,
                    borderRadius: 8,
                    objectFit: 'cover',
                    flexShrink: 0,
                  }}
                />
              )}

              {/* Info */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  marginBottom: 2,
                }}>
                  <MonitorSmartphone size={12} color="var(--accent)" />
                  <span style={{
                    fontSize: 11,
                    color: 'var(--accent)',
                    fontWeight: 500,
                    letterSpacing: '0.3px',
                  }}>
                    Playing on {remotePlaying.deviceName}
                  </span>
                  {isLanMode && (
                    <span style={{
                      fontSize: 9,
                      color: '#34C759',
                      fontWeight: 600,
                      padding: '1px 5px',
                      borderRadius: 4,
                      background: 'rgba(52,199,89,0.15)',
                      marginLeft: 4,
                    }}>
                      LAN
                    </span>
                  )}
                </div>
                <div style={{
                  fontSize: 14,
                  fontWeight: 700,
                  color: 'white',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}>
                  {remotePlaying.title} {subtitle ? `· ${subtitle}` : ''}
                </div>
                {remotePlaying.progress > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 1 }}>
                    {formatTime(remotePlaying.progress)} · {progressPercent}%
                  </div>
                )}
              </div>

              {/* Continue button */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={handleContinueHere}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  background: 'var(--accent)',
                  color: 'white',
                  border: 'none',
                  borderRadius: 20,
                  padding: '8px 16px',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <Play size={13} fill="white" /> Here
              </motion.button>

              {/* Dismiss */}
              <button
                onClick={dismissRemote}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 4,
                  color: 'rgba(255,255,255,0.4)',
                  flexShrink: 0,
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Progress bar */}
            {remotePlaying.duration > 0 && (
              <div style={{
                height: 3,
                background: 'rgba(255,255,255,0.06)',
                width: '100%',
              }}>
                <div style={{
                  height: '100%',
                  width: `${Math.min(progressPercent, 100)}%`,
                  background: 'var(--accent)',
                  borderRadius: 2,
                  transition: 'width 0.3s ease',
                }} />
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
