import { useEffect, useRef, useState } from 'react';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { useUsageBudget, pausedMessage } from '../../utils/usageBudget';
import { quotaDay } from '../../utils/usageMeter';
import { useModalStore } from '../../store/modalStore';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, LogOut, Radio, Crown, UserCheck, Loader2, X } from 'lucide-react';
import { buttonPressProps } from '../../utils/animations';
import { useEscapeClose } from '../../utils/useEscapeClose';
import { modalBackdrop } from '../../utils/modalBackdrop';

export function WatchPartyModal() {
  const activeModal = useModalStore((s) => s.activeModal);
  const closeModal = useModalStore((s) => s.closeModal);
  const isOpen = activeModal === 'watchparty';

  const { roomId, isHost, tmdbId, mediaType, season, episode, timestamp, joinRoom, leaveRoom } =
    useWatchPartyStore();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // A pause belongs to one quota day; yesterday's no longer applies.
  const paused = useUsageBudget((s) => s.level !== 'open' && s.day === quotaDay());
  const canJoin = code.length === 6 && !loading && !paused;
  const navigate = useNavigate();

  // Escape closes the pop-up (topmost layer first)
  useEscapeClose(isOpen, closeModal);

  // Guest sync transition into player — once per room. (This effect re-runs on every host
  // timestamp tick; navigating each time stacked dozens of /play entries in history, which is
  // why the Back button appeared to do nothing.)
  const joinedNavRef = useRef<string | null>(null);
  useEffect(() => {
    if (!roomId) { joinedNavRef.current = null; return; }
    if (isHost || !tmdbId || !mediaType) return;
    if (joinedNavRef.current === roomId) return;
    joinedNavRef.current = roomId;
    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season || 1));
      params.set('episode', String(episode || 1));
    }
    if (timestamp > 0) params.set('progress', String(Math.floor(timestamp)));

    closeModal();
    navigate(`/play/${mediaType}/${tmdbId}?${params.toString()}`);
  }, [roomId, isHost, tmdbId, mediaType, season, episode, timestamp, closeModal, navigate]);

  const handleJoin = async () => {
    if (!canJoin) return;
    setLoading(true);
    setError('');
    const success = await joinRoom(code);
    setLoading(false);
    if (!success && useUsageBudget.getState().level === 'open') {
      setError('Invalid or expired room code');
    }
  };

  // Enter joins wherever the focus is, not only while the cursor is in the code field. On a button
  // it keeps its own meaning (Close, Join).
  const joinRef = useRef(handleJoin);
  joinRef.current = handleJoin;
  useEffect(() => {
    if (!isOpen || roomId) return;
    const onEnter = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || (e.target as HTMLElement | null)?.closest?.('button, a')) return;
      e.preventDefault();
      void joinRef.current();
    };
    window.addEventListener('keydown', onEnter);
    return () => window.removeEventListener('keydown', onEnter);
  }, [isOpen, roomId]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99990,
            ...modalBackdrop,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -10 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            style={{
              width: '100%',
              maxWidth: 460,
              background: 'linear-gradient(135deg, rgba(22, 18, 33, 0.96) 0%, rgba(13, 11, 20, 0.98) 100%)',
              border: '1px solid rgba(139, 92, 247, 0.3)',
              borderRadius: 24,
              padding: '32px 30px',
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8), 0 0 32px rgba(139, 92, 247, 0.18)',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            {/* Top decorative ambient glow */}
            <div
              style={{
                position: 'absolute',
                top: -50,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 280,
                height: 100,
                background: 'radial-gradient(ellipse at center, rgba(139, 92, 247, 0.25), transparent)',
                pointerEvents: 'none',
              }}
            />

            {/* Close Button */}
            <button
              onClick={closeModal}
              title="Close (Esc)"
              aria-label="Close"
              style={{
                position: 'absolute',
                top: 18,
                right: 18,
                width: 32,
                height: 32,
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.18s ease',
                zIndex: 2,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = '#ffffff';
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.12)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--muted)';
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
              }}
            >
              <X size={16} />
            </button>

            {roomId ? (
              /* Active Room Lobby State */
              <div style={{ textAlign: 'center' }}>
                <div
                  style={{
                    width: 58,
                    height: 58,
                    borderRadius: 18,
                    background: 'rgba(139, 92, 247, 0.15)',
                    border: '1px solid rgba(139, 92, 247, 0.35)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 16px auto',
                    color: 'var(--accent)',
                    boxShadow: '0 4px 20px rgba(139, 92, 247, 0.25)',
                  }}
                >
                  {isHost ? <Crown size={28} /> : <UserCheck size={28} />}
                </div>

                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    marginBottom: 8,
                    color: 'var(--accent)',
                  }}
                >
                  <Radio size={14} className="animate-spin" />
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}
                  >
                    {isHost ? 'Host Session Active' : 'Connected to Party'}
                  </span>
                </div>

                <h2 style={{ fontSize: '1.65rem', marginBottom: 8, letterSpacing: '-0.02em', color: 'var(--text)' }}>
                  Room <span className="tabular-nums" style={{ color: 'var(--accent)' }}>{roomId}</span>
                </h2>

                <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.5, marginBottom: 22 }}>
                  {isHost
                    ? 'You are the party host. Choose any title to begin playback and all connected members will sync automatically.'
                    : 'You are connected as a guest. Playback will begin as soon as the host starts streaming.'}
                </p>

                {!isHost && !tmdbId && (
                  <div
                    style={{
                      background: 'rgba(255, 255, 255, 0.04)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '12px 16px',
                      marginBottom: 20,
                      fontSize: 13,
                      color: 'var(--muted)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                    }}
                  >
                    <Loader2 size={15} className="animate-spin" color="var(--accent)" />
                    Waiting for host to start playing…
                  </div>
                )}

                <motion.button
                  {...buttonPressProps}
                  onClick={leaveRoom}
                  style={{
                    width: '100%',
                    padding: '12px 20px',
                    borderRadius: 14,
                    border: '1px solid rgba(239, 68, 68, 0.25)',
                    background: 'rgba(239, 68, 68, 0.1)',
                    color: '#f87171',
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <LogOut size={16} /> Exit room
                </motion.button>
              </div>
            ) : (
              /* Join Room Form */
              <div style={{ textAlign: 'center' }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 16,
                    background: 'rgba(139, 92, 247, 0.14)',
                    border: '1px solid rgba(139, 92, 247, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 16px auto',
                    color: 'var(--accent)',
                    boxShadow: '0 4px 18px rgba(139, 92, 247, 0.25)',
                  }}
                >
                  <Users size={26} />
                </div>

                <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 6, letterSpacing: '-0.02em', color: 'var(--text)' }}>
                  Join a watch party
                </h2>

                <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 24, lineHeight: 1.45 }}>
                  Enter the 6-digit room code to watch synchronized movies and shows with friends.
                </p>

                <input
                  type="text"
                  placeholder="000000"
                  value={code}
                  autoFocus
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''));
                    if (error) setError('');
                  }}
                  maxLength={6}
                  className="tabular-nums"
                  style={{
                    width: '100%',
                    padding: '14px 20px',
                    borderRadius: 14,
                    border: error ? '1.5px solid #f87171' : '1px solid rgba(255, 255, 255, 0.12)',
                    backgroundColor: 'rgba(21, 18, 31, 0.8)',
                    color: '#ffffff',
                    fontSize: 26,
                    fontWeight: 700,
                    textAlign: 'center',
                    letterSpacing: 8,
                    marginBottom: error ? 10 : 20,
                    outline: 'none',
                    boxSizing: 'border-box',
                    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3) inset',
                    transition: 'border-color 0.2s ease',
                  }}
                  onFocus={(e) => (e.target.style.borderColor = 'var(--accent)')}
                  onBlur={(e) => (e.target.style.borderColor = error ? '#f87171' : 'rgba(255, 255, 255, 0.12)')}
                />

                {(error || paused) && (
                  <div role="alert" style={{ color: '#f87171', fontSize: 13, lineHeight: 1.5, marginBottom: 16 }}>
                    {paused ? pausedMessage() : error}
                  </div>
                )}

                <motion.button
                  {...buttonPressProps}
                  onClick={handleJoin}
                  disabled={!canJoin}
                  style={{
                    width: '100%',
                    padding: '13px 20px',
                    borderRadius: 14,
                    border: 'none',
                    background:
                      canJoin
                        ? 'linear-gradient(135deg, #8B5CF7 0%, #7C3AED 100%)'
                        : 'rgba(255, 255, 255, 0.06)',
                    color: canJoin ? '#ffffff' : 'var(--muted)',
                    fontSize: 14.5,
                    fontWeight: 700,
                    cursor: canJoin ? 'pointer' : 'not-allowed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    boxShadow: canJoin ? '0 4px 20px rgba(139, 92, 247, 0.4)' : 'none',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Joining room…</span>
                    </>
                  ) : (
                    <span>Join room</span>
                  )}
                </motion.button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
