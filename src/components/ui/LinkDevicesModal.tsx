import { useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Link2,
  Link2Off,
  Loader2,
  Monitor,
  MonitorSmartphone,
  Plus,
  Smartphone,
  Tv,
  Wifi,
  X,
  ChevronRight,
} from 'lucide-react';
import { useContinuityStore } from '../../store/continuityStore';
import { useModalStore } from '../../store/modalStore';
import { buttonPressProps } from '../../utils/animations';
import { useEscapeClose } from '../../utils/useEscapeClose';
import { modalBackdrop } from '../../utils/modalBackdrop';
import { LINK_DEVICES_ENABLED } from '../../constants/features';

const COMING_SOON = !LINK_DEVICES_ENABLED;

/**
 * Device ids carry their platform as a prefix (`tv_`, `desktop_`, `android_`,
 * `ios_`). Ids minted before the TV prefix existed fall back to the name.
 */
function DeviceIcon({ id, name, color }: { id: string; name: string; color: string }) {
  if (id.startsWith('tv_') || /\btv\b/i.test(name)) return <Tv size={17} color={color} />;
  if (id.startsWith('desktop')) return <Monitor size={17} color={color} />;
  return <Smartphone size={17} color={color} />;
}

export function LinkDevicesModal() {
  const activeModal = useModalStore((s) => s.activeModal);
  const closeModal = useModalStore((s) => s.closeModal);
  const isOpen = activeModal === 'linkdevices';

  const isLinked = useContinuityStore((s) => s.isLinked);
  const deviceId = useContinuityStore((s) => s.deviceId);
  const deviceName = useContinuityStore((s) => s.deviceName);
  const linkedDevices = useContinuityStore((s) => s.linkedDevices);
  const isLanMode = useContinuityStore((s) => s.isLanMode);
  const createGroup = useContinuityStore((s) => s.createGroup);
  const inviteDevice = useContinuityStore((s) => s.inviteDevice);
  const joinGroup = useContinuityStore((s) => s.joinGroup);
  const cancelPairing = useContinuityStore((s) => s.cancelPairing);
  const unlinkDevice = useContinuityStore((s) => s.unlinkDevice);

  const [mode, setMode] = useState<'menu' | 'create' | 'join'>('menu');
  const [pairingCode, setPairingCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /** Code issued to add a THIRD (or further) device to the existing group. */
  const [inviteCode, setInviteCode] = useState('');

  // Escape steps back one level: create/join -> menu -> closed
  useEscapeClose(isOpen, () => {
    if (mode === 'create') {
      cancelPairing();
      setMode('menu');
      setPairingCode('');
    } else if (mode === 'join') {
      setMode('menu');
      setJoinCode('');
      setError('');
    } else {
      closeModal();
    }
  });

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
              maxWidth: 480,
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

            {COMING_SOON ? (
              <div style={{ textAlign: 'center' }}>
                <div
                  style={{
                    width: 54, height: 54, borderRadius: 16,
                    background: 'rgba(139, 92, 247, 0.14)',
                    border: '1px solid rgba(139, 92, 247, 0.3)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    margin: '0 auto 16px auto', color: 'var(--accent)',
                  }}
                >
                  <MonitorSmartphone size={26} />
                </div>
                <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 6, color: 'var(--text)' }}>
                  Coming soon
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.5, marginBottom: 24 }}>
                  Link Devices will arrive when the FantasyFlix app is released for Android and iOS.
                </p>
                <motion.button
                  {...buttonPressProps}
                  onClick={closeModal}
                  className="btn-primary"
                  style={{ width: '100%', padding: '13px 20px', borderRadius: 14, fontSize: 14.5, justifyContent: 'center' }}
                >
                  Got it
                </motion.button>
              </div>
            ) : /* ── Mode 1: Already Linked ── */
            isLinked ? (
              <div>
                <div style={{ textAlign: 'center', marginBottom: 24 }}>
                  <div
                    style={{
                      width: 54,
                      height: 54,
                      borderRadius: 16,
                      background: 'rgba(52, 211, 153, 0.15)',
                      border: '1px solid rgba(52, 211, 153, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 16px auto',
                      color: '#34d399',
                      boxShadow: '0 4px 18px rgba(52, 211, 153, 0.25)',
                    }}
                  >
                    <MonitorSmartphone size={26} />
                  </div>

                  <h2 style={{ fontSize: '1.55rem', fontWeight: 800, marginBottom: 6, color: 'var(--text)' }}>
                    Devices linked
                  </h2>
                  <p style={{ color: 'var(--muted)', fontSize: 13.5 }}>
                    Your playback transfers seamlessly between these devices.
                  </p>
                </div>

                {/* Device list */}
                <div
                  style={{
                    background: 'rgba(21, 18, 31, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: 14,
                    overflow: 'hidden',
                    marginBottom: 16,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 16px',
                    }}
                  >
                    <Monitor size={17} color="var(--accent)" />
                    <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
                      {deviceName}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        color: 'var(--muted)',
                        background: 'rgba(255, 255, 255, 0.06)',
                        padding: '2px 8px',
                        borderRadius: 8,
                      }}
                    >
                      This device
                    </span>
                  </div>

                  {linkedDevices
                    .filter((d) => d.id !== deviceId)
                    .map((d) => (
                      <div
                        key={d.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 16px',
                          borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                        }}
                      >
                        <DeviceIcon id={d.id} name={d.name} color="var(--muted)" />
                        <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
                          {d.name}
                        </span>
                        <span style={{ width: 8, height: 8, borderRadius: 4, background: '#34d399' }} />
                      </div>
                    ))}
                </div>

                {/* Connection status strip */}
                <div
                  style={{
                    background: 'rgba(52, 211, 153, 0.08)',
                    border: '1px solid rgba(52, 211, 153, 0.22)',
                    borderRadius: 14,
                    padding: '12px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    marginBottom: 20,
                  }}
                >
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      background: 'rgba(52, 211, 153, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#34d399',
                      flexShrink: 0,
                    }}
                  >
                    <Link2 size={16} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                      Active sync
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                      Media playback offers instant takeover across paired devices.
                    </div>
                  </div>
                  {isLanMode && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(52, 211, 153, 0.15)',
                      }}
                    >
                      <Wifi size={11} color="#34d399" />
                      <span style={{ fontSize: 10, fontWeight: 700, color: '#34d399' }}>LAN</span>
                    </div>
                  )}
                </div>

                {/* Add a further device to THIS group — phone + desktop + TV share one group */}
                {inviteCode ? (
                  <div
                    style={{
                      background: 'rgba(255, 255, 255, 0.04)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '16px 14px',
                      textAlign: 'center',
                      marginBottom: 10,
                    }}
                  >
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>
                      Enter this code on the device you want to add
                    </div>
                    <div
                      className="tabular-nums"
                      style={{
                        fontSize: 27,
                        fontWeight: 700,
                        letterSpacing: '0.3em',
                        color: 'var(--accent)',
                        fontFamily: 'monospace',
                      }}
                    >
                      {inviteCode}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>
                      Valid for 10 minutes. Devices already linked stay linked.
                    </div>
                  </div>
                ) : null}

                <motion.button
                  {...buttonPressProps}
                  onClick={handleInvite}
                  disabled={loading}
                  style={{
                    width: '100%',
                    padding: '12px 20px',
                    borderRadius: 12,
                    marginBottom: 10,
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: 'var(--text)',
                    fontSize: 13.5,
                    fontWeight: 600,
                    cursor: loading ? 'default' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  {loading ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
                  {inviteCode ? 'New code' : 'Add another device'}
                </motion.button>

                {error ? (
                  <div style={{ color: '#f87171', fontSize: 12.5, textAlign: 'center', marginBottom: 10 }}>
                    {error}
                  </div>
                ) : null}

                <motion.button
                  {...buttonPressProps}
                  onClick={() => unlinkDevice()}
                  style={{
                    width: '100%',
                    padding: '12px 20px',
                    borderRadius: 12,
                    border: '1px solid rgba(239, 68, 68, 0.25)',
                    background: 'rgba(239, 68, 68, 0.08)',
                    color: '#f87171',
                    fontSize: 13.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <Link2Off size={16} /> Unlink devices
                </motion.button>
              </div>
            ) : mode === 'create' ? (
              /* ── Mode 2: Show Pairing Code ── */
              <div style={{ textAlign: 'center' }}>
                <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 6, color: 'var(--text)' }}>
                  Pairing code
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 22 }}>
                  Enter this 6-digit code on your other device to link them.
                </p>

                <div
                  style={{
                    background: 'rgba(21, 18, 31, 0.9)',
                    border: '1px solid var(--accent)',
                    borderRadius: 16,
                    padding: '20px',
                    marginBottom: 20,
                    boxShadow: '0 0 24px var(--accent-glow)',
                  }}
                >
                  <div
                    className="tabular-nums"
                    style={{
                      fontSize: 40,
                      fontWeight: 800,
                      letterSpacing: 8,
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
                    marginBottom: 22,
                    color: 'var(--muted)',
                    fontSize: 13,
                  }}
                >
                  <Loader2 size={15} className="animate-spin" color="var(--accent)" />
                  Waiting for other device…
                </div>

                <button
                  onClick={() => {
                    cancelPairing();
                    setMode('menu');
                    setPairingCode('');
                  }}
                  style={{
                    padding: '9px 20px',
                    borderRadius: 10,
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    color: 'var(--muted)',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : mode === 'join' ? (
              /* ── Mode 3: Enter Code ── */
              <div style={{ textAlign: 'center' }}>
                <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 6, color: 'var(--text)' }}>
                  Enter pairing code
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 22 }}>
                  Enter the 6-digit code shown on your other device.
                </p>

                <input
                  type="text"
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) => {
                    setJoinCode(e.target.value.replace(/\D/g, ''));
                    if (error) setError('');
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleJoin(); }}
                  placeholder="000000"
                  autoFocus
                  className="tabular-nums"
                  style={{
                    width: '100%',
                    padding: '14px 20px',
                    fontSize: 28,
                    fontWeight: 700,
                    textAlign: 'center',
                    letterSpacing: 8,
                    borderRadius: 14,
                    border: error ? '1.5px solid #f87171' : '1px solid rgba(255, 255, 255, 0.12)',
                    background: 'rgba(21, 18, 31, 0.8)',
                    color: 'var(--text)',
                    outline: 'none',
                    marginBottom: error ? 10 : 20,
                    boxSizing: 'border-box',
                    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3) inset',
                  }}
                  onFocus={(e) => (e.target.style.borderColor = 'var(--accent)')}
                  onBlur={(e) => (e.target.style.borderColor = error ? '#f87171' : 'rgba(255, 255, 255, 0.12)')}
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
                  style={{
                    width: '100%',
                    padding: '13px 20px',
                    borderRadius: 14,
                    border: 'none',
                    background:
                      joinCode.length === 6 && !loading
                        ? 'linear-gradient(135deg, #8B5CF7 0%, #7C3AED 100%)'
                        : 'rgba(255, 255, 255, 0.06)',
                    color: joinCode.length === 6 && !loading ? '#ffffff' : 'var(--muted)',
                    fontSize: 14.5,
                    fontWeight: 700,
                    cursor: joinCode.length === 6 && !loading ? 'pointer' : 'not-allowed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    boxShadow: joinCode.length === 6 && !loading ? '0 4px 20px rgba(139, 92, 247, 0.4)' : 'none',
                    marginBottom: 10,
                  }}
                >
                  {loading ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={17} />}
                  <span>{loading ? 'Linking…' : 'Link devices'}</span>
                </motion.button>

                <button
                  onClick={() => {
                    setMode('menu');
                    setJoinCode('');
                    setError('');
                  }}
                  style={{
                    width: '100%',
                    padding: '9px 20px',
                    borderRadius: 10,
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--muted)',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  Back
                </button>
              </div>
            ) : (
              /* ── Mode 4: Menu ── */
              <div>
                <div style={{ textAlign: 'center', marginBottom: 24 }}>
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
                    <MonitorSmartphone size={26} />
                  </div>

                  <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 6, color: 'var(--text)' }}>
                    Link devices
                  </h2>
                  <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.45 }}>
                    Transfer what you're watching between devices with continuous playback sync.
                  </p>
                </div>

                {error && (
                  <div style={{ color: '#f87171', fontSize: 13, marginBottom: 14, textAlign: 'center' }}>
                    {error}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {/* Get Pairing Code Card */}
                  <motion.div
                    {...buttonPressProps}
                    onClick={handleCreate}
                    style={{
                      background: 'linear-gradient(135deg, rgba(139, 92, 247, 0.2) 0%, rgba(139, 92, 247, 0.08) 100%)',
                      border: '1px solid rgba(139, 92, 247, 0.35)',
                      borderRadius: 16,
                      padding: '16px 18px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      boxShadow: '0 4px 16px rgba(139, 92, 247, 0.15)',
                    }}
                    whileHover={{ scale: 1.02, borderColor: 'rgba(139, 92, 247, 0.6)' }}
                  >
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        background: 'rgba(139, 92, 247, 0.25)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#c4b5fd',
                        flexShrink: 0,
                      }}
                    >
                      {loading ? <Loader2 size={18} className="animate-spin" /> : <Link2 size={18} />}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: '#f3f1fa', marginBottom: 2 }}>
                        Get a pairing code
                      </div>
                      <div style={{ fontSize: 12.5, color: '#c4b5fd' }}>
                        Generate a 6-digit code for your other device
                      </div>
                    </div>
                    <ChevronRight size={18} color="#c4b5fd" />
                  </motion.div>

                  {/* Enter a Code Card */}
                  <motion.div
                    {...buttonPressProps}
                    onClick={() => {
                      setMode('join');
                      setError('');
                    }}
                    style={{
                      background: 'rgba(21, 18, 31, 0.7)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 16,
                      padding: '16px 18px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                    }}
                    whileHover={{ scale: 1.02, borderColor: 'rgba(255, 255, 255, 0.18)' }}
                  >
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        background: 'rgba(255, 255, 255, 0.06)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--muted)',
                        flexShrink: 0,
                      }}
                    >
                      <MonitorSmartphone size={18} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>
                        Enter a code
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                        Connect to a code generated on another device
                      </div>
                    </div>
                    <ChevronRight size={18} color="var(--muted)" />
                  </motion.div>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
