/**
 * LinkDevicesPage — Device pairing UI for Electron/Desktop
 *
 * Two modes: Create (generate code) and Join (enter code).
 * Shows linked status when already paired.
 */

import { motion } from 'framer-motion';
import { Link2, Link2Off, Loader2, Monitor, MonitorSmartphone, Smartphone, Wifi } from 'lucide-react';
import React, { useState, useCallback } from 'react';
import { useContinuityStore } from '../store/continuityStore';

export function LinkDevicesPage() {
  const isLinked = useContinuityStore(s => s.isLinked);
  const deviceId = useContinuityStore(s => s.deviceId);
  const deviceName = useContinuityStore(s => s.deviceName);
  const linkedDevices = useContinuityStore(s => s.linkedDevices);
  const isLanMode = useContinuityStore(s => s.isLanMode);
  const createGroup = useContinuityStore(s => s.createGroup);
  const joinGroup = useContinuityStore(s => s.joinGroup);
  const cancelPairing = useContinuityStore(s => s.cancelPairing);
  const unlinkDevice = useContinuityStore(s => s.unlinkDevice);

  const [mode, setMode] = useState<'menu' | 'create' | 'join'>('menu');
  const [pairingCode, setPairingCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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

  const cardStyle: React.CSSProperties = {
    maxWidth: 500,
    margin: '0 auto',
    padding: 40,
  };

  // ── Already linked ──
  if (isLinked) {
    const otherDevices = linkedDevices.filter(d => d.id !== deviceId);
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="page-content"
        style={{ ...cardStyle, paddingTop: 140 }}
      >
        <div style={{
          textAlign: 'center',
          marginBottom: 32,
        }}>
          <MonitorSmartphone size={48} color="var(--accent)" style={{ marginBottom: 16 }} />
          <h1 style={{ fontSize: 28, fontWeight: 700, color: 'white', marginBottom: 8 }}>
            Devices Linked
          </h1>
        </div>

        {/* All devices in the group */}
        <div style={{
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: 14,
          overflow: 'hidden',
          marginBottom: 24,
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '14px 18px',
          }}>
            <Monitor size={18} color="var(--accent)" />
            <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'white' }}>
              {deviceName}
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>This device</span>
          </div>
          {otherDevices.map(d => (
            <div key={d.id} style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: '14px 18px',
              borderTop: '1px solid rgba(255,255,255,0.06)',
            }}>
              {d.id.startsWith('desktop') ? (
                <Monitor size={18} color="var(--text-secondary)" />
              ) : (
                <Smartphone size={18} color="var(--text-secondary)" />
              )}
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'white' }}>
                {d.name}
              </span>
              <span style={{ width: 8, height: 8, borderRadius: 4, background: '#34C759' }} />
            </div>
          ))}
        </div>

        <div style={{
          background: 'rgba(52,199,89,0.1)',
          border: '1px solid rgba(52,199,89,0.2)',
          borderRadius: 14,
          padding: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          marginBottom: 24,
        }}>
          <div style={{
            width: 44, height: 44, borderRadius: 22,
            background: 'rgba(52,199,89,0.2)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Link2 size={22} color="#34C759" />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'white' }}>
              Connected
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              When you watch on another device, a banner will appear here.
            </div>
          </div>
          {isLanMode && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 4,
              padding: '4px 10px', borderRadius: 8,
              background: 'rgba(52,199,89,0.15)',
            }}>
              <Wifi size={12} color="#34C759" />
              <span style={{ fontSize: 11, fontWeight: 600, color: '#34C759' }}>LAN</span>
            </div>
          )}
        </div>

        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => unlinkDevice()}
          style={{
            width: '100%',
            padding: '14px 20px',
            borderRadius: 12,
            border: '1px solid rgba(255,59,48,0.3)',
            background: 'transparent',
            color: '#FF3B30',
            fontSize: 15,
            fontWeight: 600,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <Link2Off size={18} /> Unlink Devices
        </motion.button>
      </motion.div>
    );
  }

  // ── Create mode (show code, wait for peer) ──
  if (mode === 'create') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="page-content"
        style={{ ...cardStyle, paddingTop: 140, textAlign: 'center' }}
      >
        <h1 style={{ fontSize: 28, fontWeight: 700, color: 'white', marginBottom: 8 }}>
          Your Pairing Code
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, marginBottom: 32 }}>
          Enter this code on your other device to link them.
        </p>
        <div style={{
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid var(--accent)',
          borderRadius: 16,
          padding: '32px 24px',
          marginBottom: 24,
        }}>
          <div style={{
            fontSize: 48,
            fontWeight: 800,
            letterSpacing: 12,
            color: 'var(--accent)',
            fontVariantNumeric: 'tabular-nums',
          }}>
            {pairingCode}
          </div>
        </div>
        {/* Waiting for the other device to enter the code */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 8, marginBottom: 32,
          color: 'var(--text-secondary)', fontSize: 14,
        }}>
          <motion.span
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}
            style={{ display: 'inline-flex' }}
          >
            <Loader2 size={16} />
          </motion.span>
          Waiting for your other device…
        </div>
        <button
          onClick={() => { cancelPairing(); setMode('menu'); setPairingCode(''); }}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--text-secondary)',
            fontSize: 14,
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          Cancel
        </button>
      </motion.div>
    );
  }

  // ── Join mode ──
  if (mode === 'join') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="page-content"
        style={{ ...cardStyle, paddingTop: 140 }}
      >
        <h1 style={{ fontSize: 28, fontWeight: 700, color: 'white', marginBottom: 8, textAlign: 'center' }}>
          Enter Code
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, marginBottom: 32, textAlign: 'center' }}>
          Enter the 6-digit code from your other device.
        </p>
        <input
          type="text"
          maxLength={6}
          value={joinCode}
          onChange={e => setJoinCode(e.target.value.replace(/\D/g, ''))}
          placeholder="000000"
          autoFocus
          style={{
            width: '100%',
            padding: '18px',
            fontSize: 32,
            fontWeight: 700,
            textAlign: 'center',
            letterSpacing: 12,
            borderRadius: 14,
            border: '1.5px solid rgba(255,255,255,0.15)',
            background: 'rgba(255,255,255,0.04)',
            color: 'white',
            outline: 'none',
            marginBottom: 16,
            fontVariantNumeric: 'tabular-nums',
            boxSizing: 'border-box',
          }}
        />
        {error && (
          <div style={{ color: '#FF3B30', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>
            {error}
          </div>
        )}
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={handleJoin}
          disabled={joinCode.length !== 6 || loading}
          style={{
            width: '100%',
            padding: '16px 20px',
            borderRadius: 14,
            border: 'none',
            background: joinCode.length === 6 ? 'var(--accent)' : 'rgba(255,255,255,0.1)',
            color: 'white',
            fontSize: 16,
            fontWeight: 700,
            cursor: joinCode.length === 6 ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            marginBottom: 16,
          }}
        >
          {loading ? 'Linking...' : '🔗 Link Devices'}
        </motion.button>
        <button
          onClick={() => { setMode('menu'); setJoinCode(''); setError(''); }}
          style={{
            width: '100%',
            background: 'transparent',
            border: 'none',
            color: 'var(--text-secondary)',
            fontSize: 14,
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          ← Back
        </button>
      </motion.div>
    );
  }

  // ── Menu mode ──
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ ...cardStyle, paddingTop: 140 }}
    >
      <div style={{ textAlign: 'center', marginBottom: 32 }}>
        <MonitorSmartphone size={48} color="var(--accent)" style={{ marginBottom: 16 }} />
        <h1 style={{ fontSize: 28, fontWeight: 700, color: 'white', marginBottom: 8 }}>
          Link Devices
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, lineHeight: '22px' }}>
          Seamlessly transfer what you're watching between your devices — like Spotify Connect, but for movies.
        </p>
      </div>

      {error && (
        <div style={{ color: '#FF3B30', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>
          {error}
        </div>
      )}

      <motion.button
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.98 }}
        onClick={handleCreate}
        disabled={loading}
        style={{
          width: '100%',
          padding: '18px 20px',
          borderRadius: 14,
          border: '1px solid rgba(139,92,246,0.2)',
          background: 'rgba(139,92,246,0.08)',
          color: 'white',
          fontSize: 15,
          fontWeight: 600,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          marginBottom: 12,
          textAlign: 'left',
        }}
      >
        <div style={{
          width: 44, height: 44, borderRadius: 22,
          background: 'rgba(139,92,246,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
        }}>
          <Link2 size={22} color="var(--accent)" />
        </div>
        <div>
          <div style={{ fontWeight: 700 }}>Get a Pairing Code</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
            Generate a code to enter on your other device
          </div>
        </div>
      </motion.button>

      <motion.button
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.98 }}
        onClick={() => setMode('join')}
        style={{
          width: '100%',
          padding: '18px 20px',
          borderRadius: 14,
          border: '1px solid rgba(0,168,225,0.2)',
          background: 'rgba(0,168,225,0.08)',
          color: 'white',
          fontSize: 15,
          fontWeight: 600,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          textAlign: 'left',
        }}
      >
        <div style={{
          width: 44, height: 44, borderRadius: 22,
          background: 'rgba(0,168,225,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
        }}>
          <MonitorSmartphone size={22} color="#00A8E1" />
        </div>
        <div>
          <div style={{ fontWeight: 700 }}>Enter a Code</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
            Have a code from your other device? Enter it here
          </div>
        </div>
      </motion.button>
    </motion.div>
  );
}
