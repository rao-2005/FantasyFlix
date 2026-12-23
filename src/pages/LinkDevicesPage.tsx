/**
 * LinkDevicesPage — Device pairing UI for Electron/Desktop
 *
 * Two modes: Create (generate code) and Join (enter code).
 * Shows linked status when already paired.
 */

import { motion } from 'framer-motion';
import { Link2, Link2Off, Loader2, Monitor, MonitorSmartphone, Plus, Smartphone, Tv, Wifi } from 'lucide-react';
import { useState, useCallback } from 'react';
import { useContinuityStore } from '../store/continuityStore';
import { EASE_OUT_EXPO, buttonPressProps } from '../utils/animations';

/**
 * Device ids carry their platform as a prefix (`tv_`, `desktop_`, `android_`,
 * `ios_`), so the roster can show what each peer actually is. Ids minted before
 * the TV prefix existed fall back to the device name.
 */
function DeviceIcon({ id, name, color }: { id: string; name: string; color: string }) {
  const kind = id.startsWith('tv_') || /\btv\b/i.test(name)
    ? 'tv'
    : id.startsWith('desktop')
      ? 'desktop'
      : 'phone';
  if (kind === 'tv') return <Tv size={18} color={color} />;
  if (kind === 'desktop') return <Monitor size={18} color={color} />;
  return <Smartphone size={18} color={color} />;
}

export function LinkDevicesPage() {
  const isLinked = useContinuityStore(s => s.isLinked);
  const deviceId = useContinuityStore(s => s.deviceId);
  const deviceName = useContinuityStore(s => s.deviceName);
  const linkedDevices = useContinuityStore(s => s.linkedDevices);
  const isLanMode = useContinuityStore(s => s.isLanMode);
  const createGroup = useContinuityStore(s => s.createGroup);
  const inviteDevice = useContinuityStore(s => s.inviteDevice);
  const joinGroup = useContinuityStore(s => s.joinGroup);
  const cancelPairing = useContinuityStore(s => s.cancelPairing);
  const unlinkDevice = useContinuityStore(s => s.unlinkDevice);

  const [mode, setMode] = useState<'menu' | 'create' | 'join'>('menu');
  const [pairingCode, setPairingCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /** Code issued to add a THIRD (or further) device to the existing group. */
  const [inviteCode, setInviteCode] = useState('');

  const handleCreate = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const code = await createGroup();
      setPairingCode(code);
      setMode('create');
    } catch {
      setError('Failed to create link. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  }, [createGroup]);

  const handleInvite = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setInviteCode(await inviteDevice());
    } catch {
      setError('Could not create an invite. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  }, [inviteDevice]);

  const handleJoin = useCallback(async () => {
    if (joinCode.length !== 6) return;
    setLoading(true);
    setError('');
    try {
      const success = await joinGroup(joinCode);
      if (success) {
        setMode('menu');
        setJoinCode('');
      } else {
        setError('Invalid or expired code. Ask the other device to generate a new one.');
      }
    } catch {
      setError('Failed to join. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  }, [joinCode, joinGroup]);

  // ── Mode: Already linked ──
  if (isLinked) {
    const otherDevices = linkedDevices.filter(d => d.id !== deviceId);
    return (
      <div className="page-content" style={{ maxWidth: 480, margin: '0 auto', paddingTop: 80 }}>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 20,
            padding: '36px 32px',
            boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
          }}
        >
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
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
                margin: '0 auto 16px auto',
                color: 'var(--accent)',
              }}
            >
              <MonitorSmartphone size={28} />
            </div>

            <h1 style={{ fontSize: '1.65rem', marginBottom: 8, letterSpacing: '-0.02em' }}>
              Devices linked
            </h1>
            <p style={{ color: 'var(--muted)', fontSize: 14 }}>
              Your playback transfers seamlessly between these devices.
            </p>
          </div>

          {/* Group devices list */}
          <div
            style={{
              background: 'var(--raised)',
              border: '1px solid var(--line)',
              borderRadius: 14,
              overflow: 'hidden',
              marginBottom: 20,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '14px 18px',
              }}
            >
              <DeviceIcon id={deviceId} name={deviceName} color="var(--accent)" />
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                {deviceName}
              </span>
              <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--surface)', padding: '2px 8px', borderRadius: 10 }}>
                This device
              </span>
            </div>

            {otherDevices.map(d => (
              <div
                key={d.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '14px 18px',
                  borderTop: '1px solid var(--line)',
                }}
              >
                <DeviceIcon id={d.id} name={d.name} color="var(--muted)" />
                <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                  {d.name}
                </span>
                <span style={{ width: 8, height: 8, borderRadius: 4, background: '#34d399' }} />
              </div>
            ))}
          </div>

          {/* Connection status strip */}
          <div
            style={{
              background: 'rgba(52,211,153,0.08)',
              border: '1px solid rgba(52,211,153,0.2)',
              borderRadius: 14,
              padding: '14px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 24,
            }}
          >
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: '50%',
                background: 'rgba(52,211,153,0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Link2 size={18} color="#34d399" />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                Active sync
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Playing media on another device will offer instant takeover here.
              </div>
            </div>
            {isLanMode && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 8px',
                  borderRadius: 6,
                  background: 'rgba(52,211,153,0.15)',
                }}
              >
                <Wifi size={12} color="#34d399" />
                <span style={{ fontSize: 10, fontWeight: 700, color: '#34d399' }}>LAN</span>
              </div>
            )}
          </div>

          {/* Add a further device to THIS group — phone + desktop + TV all share one group */}
          {inviteCode ? (
            <div
              style={{
                background: 'var(--raised)',
                border: '1px solid var(--line)',
                borderRadius: 14,
                padding: '18px 16px',
                textAlign: 'center',
                marginBottom: 12,
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 10 }}>
                Enter this code on the device you want to add
              </div>
              <div
                className="tabular-nums"
                style={{
                  fontSize: 30,
                  fontWeight: 700,
                  letterSpacing: '0.3em',
                  color: 'var(--accent)',
                  fontFamily: 'monospace',
                }}
              >
                {inviteCode}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 10 }}>
                Valid for 10 minutes. The devices already linked stay linked.
              </div>
            </div>
          ) : null}

          <motion.button
            {...buttonPressProps}
            onClick={handleInvite}
            disabled={loading}
            className="btn-secondary"
            style={{
              width: '100%',
              padding: '12px 20px',
              borderRadius: 12,
              marginBottom: 12,
            }}
          >
            {loading ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
            {inviteCode ? 'New code' : 'Add another device'}
          </motion.button>

          {error ? (
            <div style={{ color: '#f87171', fontSize: 12.5, textAlign: 'center', marginBottom: 12 }}>
              {error}
            </div>
          ) : null}

          <motion.button
            {...buttonPressProps}
            onClick={() => unlinkDevice()}
            className="btn-secondary"
            style={{
              width: '100%',
              padding: '12px 20px',
              borderRadius: 12,
              color: '#f87171',
              borderColor: 'rgba(239,68,68,0.25)',
              background: 'rgba(239,68,68,0.06)',
            }}
          >
            <Link2Off size={16} /> Unlink devices
          </motion.button>
        </motion.div>
      </div>
    );
  }

  // ── Mode: Create (Show pairing code) ──
  if (mode === 'create') {
    return (
      <div className="page-content" style={{ maxWidth: 480, margin: '0 auto', paddingTop: 80 }}>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 20,
            padding: '36px 32px',
            boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: '1.65rem', marginBottom: 8, letterSpacing: '-0.02em' }}>
            Pairing code
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: 14, marginBottom: 28 }}>
            Enter this 6-digit code on your other device to link them.
          </p>

          <div
            style={{
              background: 'var(--raised)',
              border: '1px solid var(--accent)',
              borderRadius: 16,
              padding: '24px 20px',
              marginBottom: 24,
              boxShadow: '0 0 24px var(--accent-glow)',
            }}
          >
            <div
              className="tabular-nums"
              style={{
                fontSize: 44,
                fontWeight: 800,
                letterSpacing: 10,
                color: 'var(--accent)',
              }}
            >
              {pairingCode}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 28,
              color: 'var(--muted)',
              fontSize: 13,
            }}
          >
            <Loader2 size={16} className="animate-spin" color="var(--accent)" />
            Waiting for other device…
          </div>

          <button
            onClick={() => {
              cancelPairing();
              setMode('menu');
              setPairingCode('');
            }}
            className="btn-ghost"
            style={{
              padding: '10px 20px',
              borderRadius: 10,
              fontSize: 13,
            }}
          >
            Cancel
          </button>
        </motion.div>
      </div>
    );
  }

  // ── Mode: Join (Enter code) ──
  if (mode === 'join') {
    return (
      <div className="page-content" style={{ maxWidth: 480, margin: '0 auto', paddingTop: 80 }}>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 20,
            padding: '36px 32px',
            boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: '1.65rem', marginBottom: 8, letterSpacing: '-0.02em' }}>
            Enter pairing code
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: 14, marginBottom: 24 }}>
            Enter the 6-digit code shown on your other device.
          </p>

          <input
            type="text"
            maxLength={6}
            value={joinCode}
            onChange={e => {
              setJoinCode(e.target.value.replace(/\D/g, ''));
              if (error) setError('');
            }}
            placeholder="000000"
            autoFocus
            onKeyDown={e => { if (e.key === 'Enter' && joinCode.length === 6 && !loading) void handleJoin(); }}
            className="tabular-nums"
            style={{
              width: '100%',
              padding: '16px 20px',
              fontSize: 30,
              fontWeight: 700,
              textAlign: 'center',
              letterSpacing: 10,
              borderRadius: 14,
              border: error ? '1.5px solid #f87171' : '1px solid var(--line-strong)',
              background: 'var(--raised)',
              color: 'var(--text)',
              outline: 'none',
              marginBottom: error ? 12 : 20,
              boxSizing: 'border-box',
            }}
          />

          {error && (
            <div style={{ color: '#f87171', fontSize: 13, marginBottom: 16 }}>
              {error}
            </div>
          )}

          <motion.button
            {...buttonPressProps}
            onClick={handleJoin}
            disabled={joinCode.length !== 6 || loading}
            className="btn-primary"
            style={{
              width: '100%',
              padding: '14px 20px',
              borderRadius: 14,
              fontSize: 15,
              fontWeight: 600,
              cursor: joinCode.length === 6 && !loading ? 'pointer' : 'not-allowed',
              opacity: joinCode.length === 6 && !loading ? 1 : 0.45,
              marginBottom: 12,
            }}
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={18} />}
            <span>{loading ? 'Linking…' : 'Link devices'}</span>
          </motion.button>

          <button
            onClick={() => {
              setMode('menu');
              setJoinCode('');
              setError('');
            }}
            className="btn-ghost"
            style={{
              width: '100%',
              padding: '10px 20px',
              borderRadius: 10,
              fontSize: 13,
            }}
          >
            Back
          </button>
        </motion.div>
      </div>
    );
  }

  // ── Mode: Menu ──
  return (
    <div className="page-content" style={{ maxWidth: 480, margin: '0 auto', paddingTop: 80 }}>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          borderRadius: 20,
          padding: '36px 32px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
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
              margin: '0 auto 16px auto',
              color: 'var(--accent)',
            }}
          >
            <MonitorSmartphone size={28} />
          </div>

          <h1 style={{ fontSize: '1.65rem', marginBottom: 8, letterSpacing: '-0.02em' }}>
            Link devices
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.5 }}>
            Transfer what you're watching between devices with continuous playback sync.
          </p>
        </div>

        {error && (
          <div style={{ color: '#f87171', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Create Code Action */}
          <motion.button
            {...buttonPressProps}
            onClick={handleCreate}
            disabled={loading}
            className="btn-primary"
            style={{
              width: '100%',
              padding: '16px 20px',
              borderRadius: 14,
              fontSize: 15,
              fontWeight: 600,
              justifyContent: 'flex-start',
              gap: 14,
              textAlign: 'left',
            }}
          >
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                background: 'rgba(255,255,255,0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Link2 size={20} color="#ffffff" />
            </div>
            <div>
              <div style={{ fontWeight: 600, color: '#ffffff' }}>Get a pairing code</div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.8)', marginTop: 2 }}>
                Generate a 6-digit code for your other device
              </div>
            </div>
          </motion.button>

          {/* Enter Code Action */}
          <motion.button
            {...buttonPressProps}
            onClick={() => setMode('join')}
            className="btn-secondary"
            style={{
              width: '100%',
              padding: '16px 20px',
              borderRadius: 14,
              fontSize: 15,
              fontWeight: 600,
              justifyContent: 'flex-start',
              gap: 14,
              textAlign: 'left',
            }}
          >
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                background: 'var(--raised)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                border: '1px solid var(--line)',
              }}
            >
              <MonitorSmartphone size={20} color="var(--accent)" />
            </div>
            <div>
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>Enter a code</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                Connect to a code generated on another device
              </div>
            </div>
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
}
