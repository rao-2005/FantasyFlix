import React, { useEffect, useState, useRef } from 'react';
import appLogo from '../assets/app-logo.png';
import { getDocument, setDocument, mergeDocument, queryDocuments } from '../utils/firestoreRest';
import { Clock, Clapperboard, Send } from 'lucide-react';

// ─── Platform Detection ───────────────────────────────────────────────────────

// The Android TV shell flags itself via the native bridge / platform attribute,
// since it runs the renderer with a desktop user-agent (so stream providers
// behave as on desktop). Detect that first so TV devices don't masquerade as PCs.
function isAndroidTV(): boolean {
  if (typeof window === 'undefined') return false;
  const api = (window as any).electronAPI;
  if (api?.isTV || api?.platform === 'android-tv') return true;
  try {
    return document.documentElement.getAttribute('data-platform') === 'tv';
  } catch {
    return false;
  }
}

function getOS(): 'win' | 'mac' | 'desktop' | 'androidtv' {
  if (isAndroidTV()) return 'androidtv';
  const p = navigator.platform?.toLowerCase() ?? '';
  if (p.includes('mac')) return 'mac';
  if (p.includes('win')) return 'win';
  const ua = navigator.userAgent?.toLowerCase() ?? '';
  if (ua.includes('windows')) return 'win';
  if (ua.includes('mac')) return 'mac';
  return 'desktop';
}

function getBrand(): string {
  const os = getOS();
  if (os === 'androidtv') return 'Google TV';
  if (os === 'mac') return 'Apple';
  if (os === 'win') return 'Windows PC';
  return 'Desktop';
}

function getModel(): string {
  if (isAndroidTV()) return 'Android TV';
  const ua = navigator.userAgent;
  const winMatch = ua.match(/Windows NT ([\d.]+)/);
  const macMatch = ua.match(/Mac OS X ([\d_]+)/);
  if (winMatch) return `Windows ${winMatch[1]}`;
  if (macMatch) return `macOS ${macMatch[1].replace(/_/g, '.')}`;
  return 'Unknown';
}

// ─── Storage Keys ─────────────────────────────────────────────────────────────

const STORAGE_ID     = 'auth_device_id';
const STORAGE_STATUS = 'auth_device_status';
const STORAGE_CONFIRMED = 'auth_device_id_confirmed';
// Firestore document id of this device's registration. Devices registered before
// name-based ids existed have no value here and use their device id (see docKey).
const STORAGE_DOC_ID = 'auth_device_doc_id';

/**
 * Firestore document id for a NEW device registration: just the entered name, so the
 * request is recognisable in the Firebase console. (If a different device already uses
 * the exact same name, handleSubmitName appends " 2", " 3"... so nothing is overwritten.)
 */
function cleanDeviceName(name: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/[\/\\?#%\u0000-\u001f\u007f]/g, '-')   // path / URL-hostile characters
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
  return clean && clean !== '.' && clean !== '..' ? clean : 'device';
}

/**
 * Approval state. Devices registered before boolean statuses store the strings
 * 'allowed' / 'blocked'; new devices store a boolean (false = pending/blocked,
 * true = allowed). Both are understood; unknown/missing falls back to `fallback`.
 */
function normalizeStatus(raw: unknown, fallback: 'allowed' | 'blocked'): 'allowed' | 'blocked' {
  if (raw === true || raw === 'allowed') return 'allowed';
  if (raw === false || raw === 'blocked') return 'blocked';
  return fallback;
}

// ─── Device ID ────────────────────────────────────────────────────────────────

function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(STORAGE_ID);
  if (!id) {
    id = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `desktop_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(STORAGE_ID, id);
  }
  return id;
}

// ─── App Version ──────────────────────────────────────────────────────────────

const APP_VERSION: string = (import.meta as any).env?.VITE_APP_VERSION ?? '1.0.0';

// ─── Component ────────────────────────────────────────────────────────────────

export default function DeviceGuard({ children }: { children: React.ReactNode }) {
  const [deviceData, setDeviceData]     = useState<any>(null);
  const [deviceId,   setDeviceId]       = useState<string | null>(null);
  const [docId,      setDocId]          = useState<string | null>(null);
  const [isReady,    setIsReady]        = useState(false);
  const [inputName,  setInputName]      = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  // ── Main init ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;

    const initDevice = async () => {
      try {
        // Step 1: Unblock UI from cache immediately
        const cachedStatus = localStorage.getItem(STORAGE_STATUS);
        if (cachedStatus === 'allowed') setDeviceData({ status: 'allowed' });
        if (mounted) setIsReady(true);

        // Step 2: Get or create device ID
        const dId         = getOrCreateDeviceId();
        const isReinstall = !localStorage.getItem(STORAGE_CONFIRMED);
        if (mounted) setDeviceId(dId);

        // Firestore doc id: name-based for new registrations, device id for legacy ones.
        const docKey = localStorage.getItem(STORAGE_DOC_ID) || dId;
        if (mounted) setDocId(docKey);

        const currentOS      = getOS();
        const currentBrand   = getBrand();
        const currentModel   = getModel();
        const currentVersion = APP_VERSION;

        // Step 3: Fetch device doc
        const docResult = await getDocument('devices', docKey);
        if (!mounted) return;

        // Step 3a: Reinstall fingerprint matching
        if (!docResult.exists && isReinstall) {
          const matches = await queryDocuments('devices', [
            { field: 'brand', op: 'EQUAL', value: currentBrand },
            { field: 'model', op: 'EQUAL', value: currentModel },
            { field: 'os',    op: 'EQUAL', value: currentOS    },
          ]);
          if (!mounted) return;

          if (matches.length > 0) {
            const match          = matches[0];
            const relinkedId     = match.id;                        // Firestore doc id
            const relinkedDevice = (match.data?.id as string) || match.id;  // device id
            const relinkedStatus = normalizeStatus(match.data?.status, 'blocked');

            localStorage.setItem(STORAGE_ID,        relinkedDevice);
            localStorage.setItem(STORAGE_DOC_ID,    relinkedId);
            localStorage.setItem(STORAGE_STATUS,    relinkedStatus);
            localStorage.setItem(STORAGE_CONFIRMED, '1');

            if (mounted) {
              setDeviceId(relinkedDevice);
              setDocId(relinkedId);
              setDeviceData({ ...match.data, status: relinkedStatus });
            }

            await mergeDocument('devices', relinkedId, {
              lastActive: new Date().toISOString(),
              appVersion: currentVersion,
            });
            return;
          }
        }

        localStorage.setItem(STORAGE_CONFIRMED, '1');

        // Step 4: Update the device doc, or - for a brand-new device - wait for the user to
        // enter a name. The request document is created on name submit (handleSubmitName),
        // with the name in its document id, so no nameless/ID-only documents are written.
        if (!docResult.exists) {
          const defaultStatus = 'blocked';
          setDeviceData({ status: defaultStatus, name: '' });
          localStorage.setItem(STORAGE_STATUS, defaultStatus);
        } else {
          await mergeDocument('devices', docKey, {
            lastActive: new Date().toISOString(),
            appVersion: currentVersion,
            // Refresh platform identity so a device that first registered under a
            // stale user-agent (e.g. TV shell seen as Windows) self-corrects.
            os: currentOS,
            brand: currentBrand,
            model: currentModel,
            osVersion: currentModel,
          });
          if (!mounted) return;
          const status = normalizeStatus(docResult.data?.status, 'blocked');
          setDeviceData({ ...docResult.data, status });
          localStorage.setItem(STORAGE_STATUS, status);
        }
      } catch (err) {
        console.error('[DeviceGuard] init error:', err);
        if (mounted) {
          setIsReady(true);
          // Fail closed — require explicit admin approval even on network error
          setDeviceData((prev: any) => prev ?? { status: 'blocked' });
        }
      }
    };

    initDevice();
    return () => { mounted = false; };
  }, []);

  // ── Poll every 30s to detect admin approval ───────────────────────────────
  useEffect(() => {
    if (!deviceId || !isReady) return;

    const poll = async () => {
      try {
        const docResult = await getDocument('devices', docId ?? deviceId);
        if (docResult.exists && docResult.data) {
          const newStatus = normalizeStatus(docResult.data.status, 'blocked');
          setDeviceData((prev: any) => {
            if (prev?.status !== newStatus) {
              localStorage.setItem(STORAGE_STATUS, newStatus);
              return { ...prev, ...docResult.data, status: newStatus };
            }
            return prev;
          });
        }
      } catch {
        // silently retry next cycle
      }
    };

    pollRef.current = setInterval(poll, 30_000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [deviceId, docId, isReady]);

  // ── Name submission ───────────────────────────────────────────────────────
  const handleSubmitName = async () => {
    const trimmed = inputName.trim();
    if (!trimmed || !deviceId) return;
    setIsSubmitting(true);
    try {
      const current = docId ?? deviceId;
      const existing = await getDocument('devices', current);
      if (existing.networkError) throw new Error('Could not reach the server');

      if (existing.exists) {
        // Registered before name-based ids (doc id == device id): keep that document.
        await mergeDocument('devices', current, { name: trimmed });
      } else {
        // Document id = the entered name. Only if a DIFFERENT device already has that exact
        // name do we add a number, so one device can never overwrite another's request.
        const baseId = cleanDeviceName(trimmed);
        let newDocId = baseId;
        for (let n = 2; ; n++) {
          const clash = await getDocument('devices', newDocId);
          if (clash.networkError) throw new Error('Could not reach the server');
          if (!clash.exists) {
          const now = new Date().toISOString();
          const model = getModel();
            const ok = await setDocument('devices', newDocId, {
            id:         deviceId,
            status:     false,   // boolean: false = pending, true = allowed
            name:       trimmed,
            os:         getOS(),
            osVersion:  model,
            brand:      getBrand(),
            model,
            appVersion: APP_VERSION,
            firstSeen:  now,
            lastActive: now,
            });
            if (!ok) throw new Error('Could not send the request');
            break;
          }
          if (clash.data?.id === deviceId) {
            // Already registered by this device: keep its status, just refresh the name.
            await mergeDocument('devices', newDocId, { name: trimmed });
            break;
          }
          if (n > 50) throw new Error('Too many devices with this name');
          newDocId = `${baseId} ${n}`;
        }
        localStorage.setItem(STORAGE_DOC_ID, newDocId);
        setDocId(newDocId);
      }
      setDeviceData((prev: any) => ({ ...prev, name: trimmed }));
    } catch (err) {
      console.error('[DeviceGuard] name update failed:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  if (!isReady || !deviceData) {
    return (
      <GateScreen>
        <GateCard>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 28 }}>
            <div style={spinnerRingStyle} />
          </div>
          <GateTitle>Starting up…</GateTitle>
          <GateSubtitle>Verifying your device, just a moment.</GateSubtitle>
        </GateCard>
      </GateScreen>
    );
  }

  if (deviceData.status === 'blocked') {
    if (!deviceData.name) {
      return (
        <GateScreen>
          <GateCard>
            <GateIconBadge color="var(--accent, #8B5CF7)" glow="rgba(139,92,247,0.3)">
              <Clapperboard size={28} color="#fff" strokeWidth={1.5} />
            </GateIconBadge>
            <GateTitle>Welcome to FantasyFlix</GateTitle>
            <GateSubtitle>
              This app requires admin approval.<br />
              Enter your name to request access.
            </GateSubtitle>

            <div style={{ width: '100%', marginTop: 28 }}>
              <input
                style={inputStyle}
                placeholder="Enter your name…"
                value={inputName}
                onChange={e => setInputName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSubmitName()}
                maxLength={50}
                autoFocus
              />
              <button
                style={{
                  ...btnStyle,
                  opacity: (!inputName.trim() || isSubmitting) ? 0.45 : 1,
                  cursor: (!inputName.trim() || isSubmitting) ? 'not-allowed' : 'pointer',
                }}
                onClick={handleSubmitName}
                disabled={!inputName.trim() || isSubmitting}
              >
                <Send size={16} style={{ marginRight: 8, verticalAlign: 'middle', display: 'inline' }} />
                {isSubmitting ? 'Sending request…' : 'Request Access'}
              </button>
            </div>
          </GateCard>
        </GateScreen>
      );
    }

    return (
      <GateScreen>
        <GateCard>
          {/* Animated pending icon */}
          <GateIconBadge color="#a78bfa" glow="rgba(167,139,250,0.35)">
            <Clock size={28} color="#fff" strokeWidth={1.5} />
          </GateIconBadge>

          <GateTitle>Pending Approval</GateTitle>
          <GateSubtitle>
            Hi <strong style={{ color: 'var(--text, #F3F1FA)', fontWeight: 600 }}>{deviceData.name}</strong>!
            Your request has been sent to the admin.
            <br />You'll be let in once it's approved.
          </GateSubtitle>

          {/* Status pill */}
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 8,
            marginTop: 28, padding: '8px 16px',
            background: 'rgba(167,139,250,0.1)',
            border: '1px solid rgba(167,139,250,0.25)',
            borderRadius: 100,
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: '50%',
              background: '#a78bfa',
              boxShadow: '0 0 8px rgba(167,139,250,0.8)',
              animation: 'ffPulse 2s ease-in-out infinite',
            }} />
            <span style={{ fontSize: 12, color: 'rgba(167,139,250,0.9)', fontWeight: 500, letterSpacing: '0.03em' }}>
              Waiting for approval
            </span>
          </div>
        </GateCard>
      </GateScreen>
    );
  }

  return <>{children}</>;
}

// ─── Layout helpers ───────────────────────────────────────────────────────────

function GateScreen({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      position: 'fixed', inset: 0,
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      backgroundColor: 'var(--void, #07060C)',
      padding: 32, userSelect: 'none',
      zIndex: 99999,
      overflow: 'hidden',
    }}>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes ffPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(0.85); }
        }
        @keyframes ffOrb1 {
          0%, 100% { transform: translate(-50%, -50%) scale(1); opacity: 0.35; }
          50% { transform: translate(-50%, -50%) scale(1.15); opacity: 0.25; }
        }
        @keyframes ffOrb2 {
          0%, 100% { transform: translate(-50%, -50%) scale(1.1); opacity: 0.2; }
          50% { transform: translate(-50%, -50%) scale(0.95); opacity: 0.3; }
        }
        .ff-gate-input:focus {
          border-color: var(--accent, #8B5CF7) !important;
          box-shadow: 0 0 0 3px rgba(139,92,247,0.15) !important;
        }
        .ff-gate-input::placeholder { color: rgba(141, 136, 163, 0.6); }
      `}</style>

      {/* Ambient background orbs */}
      <div style={{
        position: 'absolute', top: '30%', left: '50%',
        width: 700, height: 700, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(139,92,247,0.18) 0%, transparent 70%)',
        transform: 'translate(-50%, -50%)',
        pointerEvents: 'none',
        animation: 'ffOrb1 8s ease-in-out infinite',
      }} />
      <div style={{
        position: 'absolute', bottom: '15%', right: '20%',
        width: 400, height: 400, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(99,102,241,0.12) 0%, transparent 70%)',
        pointerEvents: 'none',
        animation: 'ffOrb2 11s ease-in-out infinite',
      }} />

      {/* Logo mark */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        marginBottom: 40, position: 'relative', zIndex: 1,
      }}>
        <img
          src={appLogo}
          alt="FantasyFlix"
          style={{
            width: 36, height: 36, borderRadius: 10,
            objectFit: 'cover',
            boxShadow: '0 4px 16px rgba(139,92,247,0.4)',
          }}
        />
        <span style={{
          fontSize: 18, fontWeight: 700, color: 'var(--text, #F3F1FA)',
          letterSpacing: '-0.025em',
        }}>FantasyFlix</span>
      </div>

      {children}
    </div>
  );
}

function GateCard({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      position: 'relative', zIndex: 1,
      width: '100%', maxWidth: 400,
      background: 'rgba(20, 16, 32, 0.85)',
      border: '1px solid rgba(139,92,247,0.2)',
      borderRadius: 24,
      padding: '40px 36px',
      backdropFilter: 'blur(20px)',
      boxShadow: '0 24px 60px rgba(0,0,0,0.6), 0 0 0 1px rgba(139,92,247,0.1) inset',
      textAlign: 'center',
    }}>
      {children}
    </div>
  );
}

function GateIconBadge({ children, color, glow }: { children: React.ReactNode; color: string; glow: string }) {
  return (
    <div style={{
      width: 68, height: 68, borderRadius: '50%',
      background: `linear-gradient(135deg, ${color}33, ${color}1a)`,
      border: `1.5px solid ${color}55`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      margin: '0 auto 24px auto',
      boxShadow: `0 0 32px ${glow}, 0 8px 24px rgba(0,0,0,0.3)`,
    }}>
      <div style={{
        width: 48, height: 48, borderRadius: '50%',
        background: `linear-gradient(135deg, ${color}cc, ${color}99)`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        boxShadow: `0 4px 16px ${glow}`,
      }}>
        {children}
      </div>
    </div>
  );
}

function GateTitle({ children }: { children: React.ReactNode }) {
  return (
    <h1 style={{
      fontSize: 24, fontWeight: 700, marginBottom: 10, marginTop: 0,
      color: 'var(--text, #F3F1FA)',
      letterSpacing: '-0.025em', lineHeight: 1.2,
    }}>
      {children}
    </h1>
  );
}

function GateSubtitle({ children }: { children: React.ReactNode }) {
  return (
    <p style={{
      fontSize: 14, color: 'var(--muted, #8D88A3)',
      lineHeight: 1.65, maxWidth: 300, margin: '0 auto',
    }}>
      {children}
    </p>
  );
}

// ─── Spinner ─────────────────────────────────────────────────────────────────

const spinnerRingStyle: React.CSSProperties = {
  width: 52, height: 52,
  border: '2.5px solid rgba(139,92,247,0.15)',
  borderTopColor: 'var(--accent, #8B5CF7)',
  borderRadius: '50%',
  animation: 'spin 0.85s linear infinite',
};

// ─── Shared styles ────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  display: 'block', width: '100%',
  padding: '13px 16px', marginBottom: 12,
  background: 'rgba(255,255,255,0.04)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 14, color: 'var(--text, #F3F1FA)',
  fontSize: 15, outline: 'none',
  boxSizing: 'border-box',
  transition: 'border-color 0.2s, box-shadow 0.2s',
};

const btnStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  width: '100%',
  padding: '14px 20px',
  background: 'linear-gradient(135deg, #8B5CF7 0%, #6366f1 100%)',
  border: 'none', borderRadius: 14,
  color: 'white', fontSize: 15, fontWeight: 600,
  transition: 'opacity 0.2s, transform 0.15s',
  boxSizing: 'border-box',
  boxShadow: '0 4px 20px rgba(139,92,247,0.45)',
  letterSpacing: '-0.01em',
  gap: 8,
};
