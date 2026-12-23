import { useEffect, useState } from 'react';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Users, LogOut, Radio, Crown, UserCheck, Loader2 } from 'lucide-react';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';

export function WatchPartyPage() {
  const { roomId, isHost, tmdbId, mediaType, season, episode, timestamp, joinRoom, leaveRoom } = useWatchPartyStore();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  // Guest sync transition into player
  useEffect(() => {
    if (!roomId || isHost || !tmdbId || !mediaType) return;
    const params = new URLSearchParams();
    if (mediaType === 'tv') {
      params.set('season', String(season || 1));
      params.set('episode', String(episode || 1));
    }
    if (timestamp > 0) params.set('progress', String(Math.floor(timestamp)));
    navigate(`/play/${mediaType}/${tmdbId}?${params.toString()}`);
  }, [roomId, isHost, tmdbId, mediaType]);

  const handleJoin = async () => {
    if (code.length !== 6) return;
    setLoading(true);
    setError('');
    const success = await joinRoom(code);
    setLoading(false);
    if (!success) {
      setError('Invalid or expired room code');
    }
  };

  return (
    <div
      className="page-content"
      style={{
        paddingTop: 80,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 'calc(100vh - 120px)',
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
        style={{ width: '100%', maxWidth: 440 }}
      >
        {roomId ? (
          /* Active Room Lobby State */
          <div
            style={{
              backgroundColor: 'var(--surface)',
              border: '1px solid var(--line-strong)',
              padding: '36px 32px',
              borderRadius: 20,
              boxShadow: '0 20px 50px rgba(0,0,0,0.7), 0 0 24px var(--accent-soft)',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: '50%',
                background: 'var(--accent-soft)',
                border: '1px solid rgba(139,92,247,0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 20px auto',
                color: 'var(--accent)',
              }}
            >
              {isHost ? <Crown size={28} /> : <UserCheck size={28} />}
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8, color: 'var(--accent)' }}>
              <Radio size={14} className="animate-spin" />
              <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                {isHost ? 'Host Session Active' : 'Connected to Party'}
              </span>
            </div>

            <h1 style={{ fontSize: '1.75rem', marginBottom: 10, letterSpacing: '-0.02em' }}>
              Room <span className="tabular-nums" style={{ color: 'var(--accent)' }}>{roomId}</span>
            </h1>

            <p style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.6, marginBottom: 24 }}>
              {isHost
                ? 'You are the party host. Choose any title to begin playback and all connected members will sync automatically.'
                : 'You are connected as a guest. Playback will begin as soon as the host starts streaming.'}
            </p>

            {!isHost && !tmdbId && (
              <div
                style={{
                  background: 'var(--raised)',
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  padding: '12px 16px',
                  marginBottom: 24,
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
              className="btn-secondary"
              style={{
                width: '100%',
                padding: '12px 20px',
                borderRadius: 12,
                color: '#f87171',
                borderColor: 'rgba(239, 68, 68, 0.25)',
                background: 'rgba(239, 68, 68, 0.08)',
              }}
            >
              <LogOut size={16} /> Exit room
            </motion.button>
          </div>
        ) : (
          /* Join Room Form */
          <div
            style={{
              backgroundColor: 'var(--surface)',
              border: '1px solid var(--line)',
              padding: '36px 32px',
              borderRadius: 20,
              boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: 58,
                height: 58,
                borderRadius: '50%',
                background: 'var(--accent-soft)',
                border: '1px solid rgba(139,92,247,0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 18px auto',
                color: 'var(--accent)',
              }}
            >
              <Users size={26} />
            </div>

            <h1 style={{ fontSize: '1.6rem', marginBottom: 8, letterSpacing: '-0.02em' }}>
              Join a watch party
            </h1>

            <p style={{ color: 'var(--muted)', fontSize: 14, marginBottom: 28, lineHeight: 1.5 }}>
              Enter the 6-digit room code to watch synchronized movies and shows with friends.
            </p>

            <input
              type="text"
              placeholder="000000"
              value={code}
              onChange={e => {
                setCode(e.target.value.replace(/\D/g, ''));
                if (error) setError('');
              }}
              maxLength={6}
              onKeyDown={e => { if (e.key === 'Enter' && code.length === 6 && !loading) void handleJoin(); }}
              className="tabular-nums"
              style={{
                width: '100%',
                padding: '16px 20px',
                borderRadius: 14,
                border: error ? '1.5px solid #f87171' : '1px solid var(--line-strong)',
                backgroundColor: 'var(--raised)',
                color: '#ffffff',
                fontSize: 28,
                fontWeight: 700,
                textAlign: 'center',
                letterSpacing: 10,
                marginBottom: error ? 12 : 24,
                outline: 'none',
                boxSizing: 'border-box',
                transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
              }}
            />

            {error && (
              <div style={{ color: '#f87171', fontSize: 13, marginBottom: 18 }}>
                {error}
              </div>
            )}

            <motion.button
              {...buttonPressProps}
              onClick={handleJoin}
              disabled={code.length !== 6 || loading}
              className="btn-primary"
              style={{
                width: '100%',
                padding: '14px 20px',
                borderRadius: 14,
                fontSize: 15,
                fontWeight: 600,
                cursor: code.length === 6 && !loading ? 'pointer' : 'not-allowed',
                opacity: code.length === 6 && !loading ? 1 : 0.45,
              }}
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Joining room…
                </>
              ) : (
                'Join room'
              )}
            </motion.button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
