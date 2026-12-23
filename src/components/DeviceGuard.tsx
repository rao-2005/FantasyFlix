import React, { useEffect, useState, useRef } from 'react';
import appLogo from '../assets/app-logo.png';
import { APP_VERSION } from '../utils/appVersion';
import { getDocument, setDocument, mergeDocument, commitDocuments } from '../utils/firestoreRest';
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

/**
 * Model and OS version as stored in Firebase. Linux reports neither in the user-agent, so the
 * main process reads them from the system.
 */
async function getDeviceDetails(): Promise<{ model: string; osVersion: string }> {
  if (getOS() === 'desktop') {
    try {
      const info = await (window as any).electronAPI?.device?.linuxInfo?.();
      if (info?.model && info?.osVersion) return { model: info.model, osVersion: info.osVersion };
    } catch { /* fall back to the user-agent */ }
  }
  const model = getModel();
  return { model, osVersion: model };
}

/** Desktop computers are let in as soon as they give a name; the admin can still block them. */
function isAutoApproved(): boolean {
  return getOS() !== 'androidtv';
}

/** "rakshak" on a Mac registers as "rakshak mac" (likewise "windows" and "linux"). */
function withOSSuffix(name: string): string {
  const os = getOS();
  if (os === 'androidtv') return name;
  const suffix = os === 'mac' ? 'mac' : os === 'win' ? 'windows' : 'linux';
  // Do not double it when the person already typed it.
  const base = name.replace(new RegExp(`[\\s_-]+${suffix}$`, 'i'), '').trim();
  return `${base || name} ${suffix}`;
}

// ─── Storage Keys ─────────────────────────────────────────────────────────────

const STORAGE_ID     = 'auth_device_id';
const STORAGE_STATUS = 'auth_device_status';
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


// ─── One Computer, One Entry ──────────────────────────────────────────────────
// deviceMachines/<machine id> = { docId } names the single `devices` entry of a computer. Every
// installation on that computer (reinstall, wiped data, second user account) uses that entry, so
// no duplicates appear and a block cannot be shed. The entry and its link are written in one
// atomic commit, and firestore.rules refuses a second link. To block someone, set status to false
// in Firebase; deleting the entry lifts the block.

const MACHINES = 'deviceMachines';

type DeviceRecord = { id: string; data: Record<string, any> | null };

interface MachineLink {
  /** A link document is stored, even if the entry it names has since been deleted. */
  linked: boolean;
  record: DeviceRecord | null;
}

async function getMachineId(): Promise<string | null> {
  try {
    return (await (window as any).electronAPI?.device?.machineId?.()) || null;
  } catch {
    return null;
  }
}

/** This computer's entry. Throws if the server cannot be asked. */
async function findMachineLink(machineId: string | null): Promise<MachineLink> {
  if (!machineId) return { linked: false, record: null };
  const link = await getDocument(MACHINES, machineId);
  if (link.networkError) throw new Error('Could not reach the server');
  if (!link.exists) return { linked: false, record: null };
  const docId = String(link.data?.docId ?? '');
  const entry = await getDocument('devices', docId);
  if (entry.networkError) throw new Error('Could not reach the server');
  return { linked: true, record: entry.exists ? { id: docId, data: entry.data } : null };
}

/** Link an entry made before machine links existed. Failure is harmless: retried next launch. */
function linkExistingRecord(docId: string, machineId: string, linked: boolean) {
  return commitDocuments([
    { collection: 'devices', docId, data: { machineId }, exists: true, merge: true },
    { collection: MACHINES, docId: machineId, data: { docId }, exists: linked },
  ]);
}

const isBlocked = (record: DeviceRecord) => normalizeStatus(record.data?.status, 'blocked') === 'blocked';

/**
 * Which entry this installation should use: the computer's linked one, else its own. The one
 * exception: an installation that is itself blocked never moves to an allowed entry.
 */
function chooseRecord(own: DeviceRecord | null, link: MachineLink): DeviceRecord | null {
  if (!link.record) return own;
  if (own && isBlocked(own) && !isBlocked(link.record)) return own;
  return link.record;
}

// ─── Status Checks ────────────────────────────────────────────────────────────
// Every check is a billed Firestore read. An open app notices a block within five minutes; a
// device waiting on the gate screen is checked often, so being let in feels immediate.

const ALLOWED_CHECK_MS = 5 * 60_000;
const BLOCKED_CHECK_MS = 30_000;

// ─── Component ────────────────────────────────────────────────────────────────

export default function DeviceGuard({ children }: { children: React.ReactNode }) {
  const [deviceData, setDeviceData]     = useState<any>(null);
  const [deviceId,   setDeviceId]       = useState<string | null>(null);
  const [docId,      setDocId]          = useState<string | null>(null);
  const [isReady,    setIsReady]        = useState(false);
  const [inputName,  setInputName]      = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError,  setSubmitError]  = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  /** Make `record` this installation's registration and apply its status. */
  const applyRecord = async (record: DeviceRecord) => {
    const status = normalizeStatus(record.data?.status, 'blocked');
    const recordDeviceId = (record.data?.id as string) || record.id;
    localStorage.setItem(STORAGE_ID,     recordDeviceId);
    localStorage.setItem(STORAGE_DOC_ID, record.id);
    localStorage.setItem(STORAGE_STATUS, status);
    localStorage.setItem('ff_show_downloads_folder', String(!!record.data?.showDownloadsFolder));
    setDeviceId(recordDeviceId);
    setDocId(record.id);
    setDeviceData({ ...record.data, status });
    await mergeDocument('devices', record.id, {
      lastActive: new Date().toISOString(),
      appVersion: APP_VERSION,
      // Refresh platform identity so a device that first registered under a
      // stale user-agent (e.g. TV shell seen as Windows) self-corrects.
      os: getOS(),
      brand: getBrand(),
      ...(await getDeviceDetails()),
    });
  };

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
        const dId = getOrCreateDeviceId();
        if (mounted) setDeviceId(dId);

        // Firestore doc id: name-based for new registrations, device id for legacy ones.
        const docKey = localStorage.getItem(STORAGE_DOC_ID) || dId;
        if (mounted) setDocId(docKey);

        // Step 3: Fetch device doc
        const docResult = await getDocument('devices', docKey);
        if (!mounted) return;

        // Offline or server error: the doc may well exist. Keep a cached approval; otherwise ask
        // for the name (submitting needs the server anyway).
        if (docResult.networkError) {
          setDeviceData((prev: any) => prev ?? { status: 'blocked', name: '' });
          return;
        }

        // Step 4: Find this computer's single entry.
        const machineId = await getMachineId();
        const link = await findMachineLink(machineId);
        if (!mounted) return;
        const own = docResult.exists ? { id: docKey, data: docResult.data } : null;
        const record = chooseRecord(own, link);

        // Step 5: Use that entry, or - for a brand-new computer - wait for the user to enter a
        // name. The document is created on name submit (handleSubmitName), with the name in
        // its document id, so no nameless/ID-only documents are written.
        if (record) {
          if (machineId && !link.record) await linkExistingRecord(record.id, machineId, link.linked);
          await applyRecord(record);
        } else {
          setDeviceData({ status: 'blocked', name: '' });
          localStorage.setItem(STORAGE_STATUS, 'blocked');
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

  // ── Watch for the admin changing this device's status ─────────────────────
  const allowed = deviceData?.status === 'allowed';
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
              localStorage.setItem('ff_show_downloads_folder', String(!!docResult.data?.showDownloadsFolder));
              return { ...prev, ...docResult.data, status: newStatus };
            }
            return prev;
          });
        }
      } catch {
        // silently retry next cycle
      }
    };

    pollRef.current = setInterval(poll, allowed ? ALLOWED_CHECK_MS : BLOCKED_CHECK_MS);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [deviceId, docId, isReady, allowed]);

  // ── Name submission ───────────────────────────────────────────────────────
  const handleSubmitName = async () => {
    const entered = inputName.trim();
    if (!entered || !deviceId || isSubmitting) return;
    const name = withOSSuffix(entered);
    setIsSubmitting(true);
    setSubmitError('');
    try {
      const current = docId ?? deviceId;
      const existing = await getDocument('devices', current);
      if (existing.networkError) throw new Error('Could not reach the server');

      // Looked up again here: the lookup at startup may have failed for lack of a connection.
      const machineId = await getMachineId();
      const link = await findMachineLink(machineId);
      const own = existing.exists ? { id: current, data: existing.data } : null;

      if (link.record) {
        await applyRecord(chooseRecord(own, link)!);
        return;
      }

      if (own) {
        // Registered before name-based ids (doc id == device id): keep that document and
        // whatever status it already has.
        if (!(await mergeDocument('devices', own.id, { name }))) throw new Error('Could not save your name');
        if (machineId) await linkExistingRecord(own.id, machineId, link.linked);
        await applyRecord({ id: own.id, data: { ...own.data, name } });
        return;
      }

      // Document id = the name. Only if a DIFFERENT device already has that exact name do we
      // add a number, so one device can never overwrite another's registration.
      const baseId = cleanDeviceName(name);
      let newDocId = baseId;
      for (let n = 2; ; n++) {
        const clash = await getDocument('devices', newDocId);
        if (clash.networkError) throw new Error('Could not reach the server');
        if (!clash.exists) break;
        if (n > 50) throw new Error('Too many devices with this name');
        newDocId = `${baseId} ${n}`;
      }

      const now = new Date().toISOString();
      const data = {
        id:         deviceId,
        // boolean: false = blocked, true = allowed. Without a machine id a block could not be
        // enforced, so the admin decides.
        status:     isAutoApproved() && !!machineId,
        name,
        os:         getOS(),
        brand:      getBrand(),
        ...(await getDeviceDetails()),
        appVersion: APP_VERSION,
        firstSeen:  now,
        lastActive: now,
        ...(machineId ? { machineId } : {}),
      };
      const saved = machineId
        ? await commitDocuments([
            { collection: 'devices', docId: newDocId, data, exists: false },
            { collection: MACHINES, docId: machineId, data: { docId: newDocId }, exists: link.linked },
          ])
        : await setDocument('devices', newDocId, data);

      if (!saved) {
        // Another window on this computer may have registered in the meantime.
        const other = (await findMachineLink(machineId)).record;
        if (!other) throw new Error('Could not save your name');
        await applyRecord(other);
        return;
      }
      localStorage.setItem(STORAGE_DOC_ID, newDocId);
      localStorage.setItem(STORAGE_STATUS, normalizeStatus(data.status, 'blocked'));
      setDocId(newDocId);
      setDeviceData({ ...data, status: normalizeStatus(data.status, 'blocked') });
    } catch (err: any) {
      console.error('[DeviceGuard] name update failed:', err);
      setSubmitError(`${err?.message || 'Something went wrong'}. Check your connection and try again.`);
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
              {isAutoApproved() ? 'Enter your name to get started.' : (
                <>This app requires admin approval.<br />Enter your name to request access.</>
              )}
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
                {isAutoApproved()
                  ? (isSubmitting ? 'Saving…' : 'Continue')
                  : (isSubmitting ? 'Sending request…' : 'Request Access')}
              </button>
              {submitError && (
                <p role="alert" style={{ margin: '12px 0 0', fontSize: 13, lineHeight: 1.5, color: '#f87171' }}>
                  {submitError}
                </p>
              )}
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
