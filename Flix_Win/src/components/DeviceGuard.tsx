import React, { useEffect, useState, useRef } from 'react';
import { getDocument, setDocument, mergeDocument, queryDocuments } from '../utils/firestoreRest';

// ─── Platform Detection ───────────────────────────────────────────────────────

function getOS(): 'win' | 'mac' | 'desktop' {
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
  if (os === 'mac') return 'Apple';
  if (os === 'win') return 'Windows PC';
  return 'Desktop';
}

function getModel(): string {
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

        const currentOS      = getOS();
        const currentBrand   = getBrand();
        const currentModel   = getModel();
        const currentVersion = APP_VERSION;

        // Step 3: Fetch device doc
        const docResult = await getDocument('devices', dId);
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
            const relinkedId     = match.id;
            const relinkedStatus = match.data?.status ?? 'blocked';

            localStorage.setItem(STORAGE_ID,        relinkedId);
            localStorage.setItem(STORAGE_STATUS,    relinkedStatus);
            localStorage.setItem(STORAGE_CONFIRMED, '1');

            if (mounted) {
              setDeviceId(relinkedId);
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

        // Step 4: Create or update device doc
        if (!docResult.exists) {
          const defaultStatus = 'blocked';
          await setDocument('devices', dId, {
            id:         dId,
            status:     defaultStatus,
            name:       '',
            os:         currentOS,
            osVersion:  currentModel,
            brand:      currentBrand,
            model:      currentModel,
            appVersion: currentVersion,
            firstSeen:  new Date().toISOString(),
            lastActive: new Date().toISOString(),
          });
          if (!mounted) return;
          setDeviceData({ status: defaultStatus, name: '' });
          localStorage.setItem(STORAGE_STATUS, defaultStatus);
        } else {
          await mergeDocument('devices', dId, {
            lastActive: new Date().toISOString(),
            appVersion: currentVersion,
          });
          if (!mounted) return;
          const status = docResult.data?.status ?? 'blocked';
          setDeviceData(docResult.data);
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
        const docResult = await getDocument('devices', deviceId);
        if (docResult.exists && docResult.data) {
          const newStatus = docResult.data.status ?? 'blocked';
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
  }, [deviceId, isReady]);

  // ── Name submission ───────────────────────────────────────────────────────
  const handleSubmitName = async () => {
    if (!inputName.trim() || !deviceId) return;
    setIsSubmitting(true);
    try {
      await mergeDocument('devices', deviceId, { name: inputName.trim() });
      setDeviceData((prev: any) => ({ ...prev, name: inputName.trim() }));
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
        <Spinner />
        <GateText>Verifying device…</GateText>
      </GateScreen>
    );
  }

  if (deviceData.status === 'blocked') {
    if (!deviceData.name) {
      return (
        <GateScreen>
          <div style={{ fontSize: 72, marginBottom: 8 }}>🎬</div>
          <GateTitle>Who are you?</GateTitle>
          <GateSubtitle>
            This app requires admin approval.<br />
            Enter your name to request access.
          </GateSubtitle>
          <div style={{ width: '100%', maxWidth: 360, marginTop: 32 }}>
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
              style={{ ...btnStyle, opacity: (!inputName.trim() || isSubmitting) ? 0.5 : 1 }}
              onClick={handleSubmitName}
              disabled={!inputName.trim() || isSubmitting}
            >
              {isSubmitting ? 'Sending…' : 'Request Access'}
            </button>
          </div>
        </GateScreen>
      );
    }

    return (
      <GateScreen>
        <div style={{ fontSize: 72, marginBottom: 8 }}>⏳</div>
        <GateTitle>Pending Approval</GateTitle>
        <GateSubtitle>
          Hi {deviceData.name}! Your request has been sent to the admin.<br />
          You'll be let in once it's approved.
        </GateSubtitle>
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
      backgroundColor: 'var(--void, #07060C)', color: 'var(--text, #F3F1FA)',
      padding: 32, userSelect: 'none',
      zIndex: 99999,
    }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      {children}
    </div>
  );
}

function Spinner() {
  return (
    <div style={{
      width: 48, height: 48,
      border: '3px solid rgba(255,255,255,0.08)',
      borderTopColor: 'var(--accent, #8B5CF7)',
      borderRadius: '50%',
      animation: 'spin 0.8s linear infinite',
      marginBottom: 20,
    }} />
  );
}

function GateTitle({ children }: { children: React.ReactNode }) {
  return (
    <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 12, marginTop: 8, textAlign: 'center', letterSpacing: '-0.025em' }}>
      {children}
    </h1>
  );
}

function GateSubtitle({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ fontSize: 15, color: 'var(--muted, #8D88A3)', textAlign: 'center', lineHeight: 1.6, maxWidth: 360 }}>
      {children}
    </p>
  );
}

function GateText({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ fontSize: 15, color: 'var(--muted, #8D88A3)', marginTop: 16 }}>
      {children}
    </p>
  );
}

const inputStyle: React.CSSProperties = {
  display: 'block', width: '100%',
  padding: '14px 16px', marginBottom: 12,
  background: 'var(--raised, #15121F)',
  border: '1px solid var(--line, rgba(255,255,255,0.08))',
  borderRadius: 12, color: 'var(--text, #F3F1FA)',
  fontSize: 15, outline: 'none',
  boxSizing: 'border-box',
};

const btnStyle: React.CSSProperties = {
  display: 'block', width: '100%',
  padding: '14px 16px',
  background: 'var(--accent, #8B5CF7)',
  border: 'none', borderRadius: 12,
  color: 'white', fontSize: 15, fontWeight: 600,
  cursor: 'pointer', transition: 'opacity 0.2s',
  boxSizing: 'border-box',
  boxShadow: '0 4px 14px var(--accent-glow, rgba(139, 92, 247, 0.35))',
};
