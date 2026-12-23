/**
 * Minimum version. config/appConfig.minDesktopVersion in Firebase (edited in the console) names
 * the oldest desktop version still allowed to run. Anything older shows only the update screen.
 * The last value seen is remembered, so going offline does not lift the requirement. Android TV
 * has its own version numbers and is not affected.
 */
import React, { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw, Zap } from 'lucide-react';
import appLogo from '../assets/app-logo.png';
import { getDocument } from '../utils/firestoreRest';
import { APP_VERSION, isOlder } from '../utils/appVersion';
import { openExternal } from '../utils/openExternal';
import { useUpdateStore } from '../store/updateStore';

const STORAGE_KEY = 'ff_min_version';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const RELEASES_URL = 'https://github.com/rao-2005/FantasyFlix-Releases/releases/latest';

const isTV = () => !!(window as any).electronAPI?.isTV;

function cachedMinimum(): string {
  try { return localStorage.getItem(STORAGE_KEY) ?? ''; } catch { return ''; }
}

export default function UpdateGate({ children }: { children: React.ReactNode }) {
  const [minimum, setMinimum] = useState(cachedMinimum);
  const [killed, setKilled] = useState(() => { try { return localStorage.getItem('ff_kill_switch') === 'true'; } catch { return false; } });

  // Android TV has no main process to brick itself (desktop does that in electron/killSwitch.ts), so
  // it enforces config/killSwitch here as a lock screen. Cached so going offline cannot lift it.
  useEffect(() => {
    if (!isTV()) return;
    void getDocument('config', 'killSwitch').then((r) => {
      if (r.networkError) return;
      const on = r.data?.enabled === true;
      try { localStorage.setItem('ff_kill_switch', String(on)); } catch { /* checked again next launch */ }
      setKilled(on);
    });
  }, []);

  useEffect(() => {
    if (isTV()) return;
    const check = async () => {
      const result = await getDocument('config', 'appConfig');
      if (result.networkError) return;   // keep what was last seen
      const value = String(result.data?.minDesktopVersion ?? '');
      try { localStorage.setItem(STORAGE_KEY, value); } catch { /* checked again next launch */ }
      setMinimum(value);
    };
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  if (isTV() && killed) return <Locked />;
  if (!isTV() && minimum && isOlder(APP_VERSION, minimum)) return <UpdateRequired minimum={minimum} />;
  return <>{children}</>;
}

function UpdateRequired({ minimum }: { minimum: string }) {
  const state = useUpdateStore((s) => s.state);
  const check = useUpdateStore((s) => s.check);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);
  const [installError, setInstallError] = useState('');

  // The updater downloads by itself once it finds a release (except where it cannot install).
  useEffect(() => { void check(); }, [check]);

  const status = state?.status ?? 'checking';
  const manual = state?.installMode === 'manual';
  const percent = Math.round(state?.progress?.percent ?? 0);

  let note = 'Looking for the new version…';
  let action: { label: string; icon: React.ReactNode; run: () => void } | null = null;

  if (manual) {
    note = state?.manualReason ?? 'Download the new version and install it.';
    action = { label: 'Download update', icon: <Download size={16} />, run: () => openExternal(state?.releaseUrl || RELEASES_URL) };
  } else if (status === 'downloading') {
    note = `Downloading the update… ${percent}%`;
  } else if (status === 'extracting') {
    note = 'Preparing the update…';
  } else if (status === 'ready') {
    note = 'The update is ready.';
    action = {
      label: 'Restart and update',
      icon: <Zap size={16} />,
      run: () => void install().then((r) => setInstallError(r.ok ? '' : r.error ?? 'Could not start the update')),
    };
  } else if (status === 'available') {
    note = `Version ${state?.latestVersion ?? minimum} is available.`;
    action = { label: 'Download update', icon: <Download size={16} />, run: () => void download() };
  } else if (status !== 'checking') {
    note = status === 'error' ? state?.error ?? 'The update check failed.' : 'The new version could not be found yet.';
    action = { label: 'Try again', icon: <RefreshCw size={16} />, run: () => void check() };
  }

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 100000, padding: 32,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        background: 'var(--void, #07060C)', textAlign: 'center',
      }}
    >
      {/* the window is moved by its top strip, which the app normally provides */}
      <div className="titlebar-drag-region" />
      <img src={appLogo} alt="FantasyFlix" style={{ width: 64, height: 64, borderRadius: 16, marginBottom: 24 }} />
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 10px', color: 'var(--text, #F3F1FA)' }}>
        Update required
      </h1>
      <p style={{ margin: 0, maxWidth: 380, fontSize: 14, lineHeight: 1.65, color: 'var(--muted, #8D88A3)' }}>
        This version of FantasyFlix ({APP_VERSION}) is no longer supported. Install version {minimum} or
        newer to continue.
      </p>
      <p
        role="status"
        style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '24px 0 0', maxWidth: 380, fontSize: 13, color: 'var(--text, #F3F1FA)' }}
      >
        {!action && <Loader2 size={15} className="animate-spin" />}
        {installError || note}
      </p>
      {action && (
        <button
          type="button"
          className="btn-primary"
          onClick={action.run}
          style={{ marginTop: 18, padding: '12px 24px', borderRadius: 14, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 8 }}
        >
          {action.icon}
          {action.label}
        </button>
      )}
    </div>
  );
}

function Locked() {
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 100001, padding: 32,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        background: 'var(--void, #07060C)', textAlign: 'center',
      }}
    >
      <img src={appLogo} alt="FantasyFlix" style={{ width: 64, height: 64, borderRadius: 16, marginBottom: 24 }} />
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 10px', color: 'var(--text, #F3F1FA)' }}>Unavailable</h1>
      <p style={{ margin: 0, maxWidth: 380, fontSize: 14, lineHeight: 1.65, color: 'var(--muted, #8D88A3)' }}>
        FantasyFlix is not available on this device.
      </p>
    </div>
  );
}
