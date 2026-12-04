/**
 * SettingsPage — Modernized App Settings & System Diagnostics for FantasyFlix
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  RefreshCw,
  Download,
  CheckCircle,
  AlertCircle,
  Zap,
  Info,
  ExternalLink,
  Loader2,
  MonitorSmartphone,
  Monitor,
  Smartphone,
  Tv,
  Link2,
  Link2Off,
  Wifi,
  ShieldCheck,
  Gauge,
  ChevronRight,
  ArrowLeft,
  Rocket,
  Gem,
  Scale,
  Clapperboard,
} from 'lucide-react';
import { gsap } from 'gsap';
import { useUpdateStore } from '../store/updateStore';
import { useContinuityStore } from '../store/continuityStore';
import { useModalStore } from '../store/modalStore';
import { clearRecommendationCache } from './HomePage';
import appLogo from '../assets/app-logo.png';
import type { UpdateState } from '../types/electron';
import { buttonPressProps } from '../utils/animations';
import { openExternal } from '../utils/openExternal';
import { PermissionsPanel } from '../components/settings/PermissionsPanel';
import { RegionControl } from '../components/settings/RegionControl';
import { EffectsControl } from '../components/settings/EffectsControl';
import { usePlayerPreferencesStore, type StreamPreference } from '../store/playerPreferencesStore';
import { useEffectsStore } from '../store/effectsStore';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number) {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bps: number) {
  if (!bps || isNaN(bps) || bps <= 0) return '';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function VersionBadge({ version, glow = true }: { version: string; glow?: boolean }) {
  return (
    <span
      className="tabular-nums"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        background: 'rgba(139, 92, 247, 0.12)',
        border: '1px solid rgba(139, 92, 247, 0.35)',
        color: '#d8b4fe',
        borderRadius: 20,
        padding: '3px 12px',
        fontSize: 12.5,
        fontWeight: 600,
        letterSpacing: '0.01em',
        boxShadow: glow ? '0 0 12px rgba(139, 92, 247, 0.2)' : 'none',
      }}
    >
      v{version}
    </span>
  );
}

// ─── Live Update Status Card ──────────────────────────────────────────────────

function StatusCard({
  state,
  checking,
  onCheck,
  onInstall,
  onPostpone,
  onDownload,
}: {
  state: UpdateState;
  checking: boolean;
  onCheck: () => void;
  onInstall: () => void;
  onPostpone: () => void;
  onDownload: () => void;
}) {
  const s = checking ? 'checking' : state.status;
  const p = state.progress;

  const totalBytes = p?.total ?? 0;
  const transferredBytes =
    p?.transferred && p.transferred > 0
      ? p.transferred
      : totalBytes > 0 && (p?.percent ?? 0) > 0
      ? Math.round(((p?.percent ?? 0) / 100) * totalBytes)
      : p?.transferred ?? 0;

  const speedTrackerRef = useRef<{ lastBytes: number; lastTime: number; calculatedSpeed: number }>({
    lastBytes: 0,
    lastTime: 0,
    calculatedSpeed: 0,
  });

  useEffect(() => {
    if (s !== 'downloading') {
      speedTrackerRef.current = { lastBytes: 0, lastTime: 0, calculatedSpeed: 0 };
      return;
    }

    const now = Date.now();
    if (speedTrackerRef.current.lastTime > 0 && transferredBytes > speedTrackerRef.current.lastBytes) {
      const dt = (now - speedTrackerRef.current.lastTime) / 1000;
      const db = transferredBytes - speedTrackerRef.current.lastBytes;
      if (dt >= 0.25 && db > 0) {
        const instantSpeed = db / dt;
        speedTrackerRef.current.calculatedSpeed =
          speedTrackerRef.current.calculatedSpeed > 0
            ? Math.round(0.7 * speedTrackerRef.current.calculatedSpeed + 0.3 * instantSpeed)
            : Math.round(instantSpeed);
        speedTrackerRef.current.lastBytes = transferredBytes;
        speedTrackerRef.current.lastTime = now;
      }
    } else if (speedTrackerRef.current.lastTime === 0 && transferredBytes > 0) {
      speedTrackerRef.current.lastBytes = transferredBytes;
      speedTrackerRef.current.lastTime = now;
    }
  }, [s, transferredBytes]);

  const activeSpeed =
    p?.bytesPerSecond && p.bytesPerSecond > 0
      ? p.bytesPerSecond
      : speedTrackerRef.current.calculatedSpeed;

  // Theming based on status
  const getTheme = () => {
    if (s === 'up-to-date') {
      return {
        bg: 'rgba(16, 185, 129, 0.05)',
        border: 'rgba(16, 185, 129, 0.25)',
        iconColor: '#34d399',
        iconBg: 'rgba(16, 185, 129, 0.12)',
        icon: <CheckCircle size={22} color="#34d399" />,
      };
    }
    if (s === 'available' || s === 'downloading' || s === 'extracting') {
      return {
        bg: 'rgba(139, 92, 247, 0.06)',
        border: 'rgba(139, 92, 247, 0.35)',
        iconColor: '#a78bfa',
        iconBg: 'rgba(139, 92, 247, 0.15)',
        icon: s === 'available' ? <Download size={22} color="#c4b5fd" /> : <Loader2 size={22} color="#c4b5fd" className="animate-spin" />,
      };
    }
    if (s === 'ready') {
      return {
        bg: 'rgba(245, 158, 11, 0.08)',
        border: 'rgba(245, 158, 11, 0.35)',
        iconColor: '#fbbf24',
        iconBg: 'rgba(245, 158, 11, 0.15)',
        icon: <Zap size={22} color="#fbbf24" />,
      };
    }
    if (s === 'error') {
      return {
        bg: 'rgba(239, 68, 68, 0.06)',
        border: 'rgba(239, 68, 68, 0.3)',
        iconColor: '#f87171',
        iconBg: 'rgba(239, 68, 68, 0.12)',
        icon: <AlertCircle size={22} color="#f87171" />,
      };
    }
    if (s === 'checking') {
      return {
        bg: 'rgba(139, 92, 247, 0.04)',
        border: 'rgba(139, 92, 247, 0.2)',
        iconColor: '#c4b5fd',
        iconBg: 'rgba(139, 92, 247, 0.1)',
        icon: <Loader2 size={22} color="#c4b5fd" className="animate-spin" />,
      };
    }
    // unsupported or idle
    return {
      bg: 'rgba(255, 255, 255, 0.02)',
      border: 'rgba(255, 255, 255, 0.08)',
      iconColor: 'var(--muted)',
      iconBg: 'rgba(255, 255, 255, 0.05)',
      icon: <Info size={22} color="var(--muted)" />,
    };
  };

  const theme = getTheme();

  const headline = () => {
    if (s === 'checking') return 'Checking for updates…';
    if (s === 'up-to-date') return "You're running the latest version";
    if (s === 'available') return `Update available — v${state.latestVersion}`;
    if (s === 'downloading') return `Downloading update… ${p ? `${Math.round(p.percent)}%` : ''}`;
    if (s === 'extracting') return 'Extracting update package…';
    if (s === 'ready') return `Update ready to install — v${state.latestVersion}`;
    if (s === 'error') return 'Update check failed';
    if (s === 'unsupported') return 'Automatic updates not active';
    return 'Check for updates';
  };

  const subline = () => {
    if (s === 'up-to-date' && state.currentVersion)
      return `FantasyFlix v${state.currentVersion} is completely up to date with the latest features and security fixes.`;
    if (s === 'available' && state.installMode === 'manual')
      return state.manualReason ?? 'Download the update to install.';
    if (s === 'available')
      return 'An update is ready for download in the background.';
    if (s === 'downloading') {
      const speedPart = activeSpeed > 0 ? ` · ${formatSpeed(activeSpeed)}` : '';
      if (totalBytes > 0) {
        return `${formatBytes(transferredBytes)} / ${formatBytes(totalBytes)}${speedPart}`;
      }
      if (transferredBytes > 0) {
        return `${formatBytes(transferredBytes)}${speedPart}`;
      }
      return 'Downloading update in the background…';
    }
    if (s === 'extracting') return 'Unpacking and verifying the new release…';
    if (s === 'ready')
      return 'The update is downloaded and verified. Restart now to apply, or it will automatically apply on your next launch.';
    if (s === 'error') return state.error ?? 'An unknown network error occurred while checking for updates.';
    if (s === 'idle') return 'Click to check if a new version is available.';
    if (s === 'unsupported')
      return state.isDev
        ? 'Updates are disabled in development mode. Running with live HMR.'
        : 'Your platform or package format does not support automatic background updates.';
    return null;
  };

  return (
    <div
      style={{
        background: theme.bg,
        border: `1px solid ${theme.border}`,
        borderRadius: 16,
        padding: '20px 22px',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        backdropFilter: 'blur(16px)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: theme.iconBg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            border: `1px solid ${theme.border}`,
          }}
        >
          {theme.icon}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            className="tabular-nums"
            style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)', letterSpacing: '-0.01em' }}
          >
            {headline()}
          </div>
          <AnimatePresence mode="wait">
            {subline() && (
              <motion.div
                key={s}
                initial={{ opacity: 0, y: -3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 3 }}
                transition={{ duration: 0.18 }}
                className="tabular-nums"
                style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4, lineHeight: 1.45 }}
              >
                {subline()}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Download progress bar */}
      {(s === 'downloading' || s === 'extracting') && (() => {
        const pct = s === 'extracting'
          ? 100
          : Math.max(0, Math.min(100, p?.percent ?? 0));
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div
              style={{
                height: 6,
                background: 'rgba(255, 255, 255, 0.08)',
                borderRadius: 999,
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${pct}%`,
                  background: 'linear-gradient(90deg, #8B5CF7 0%, #c4b5fd 100%)',
                  boxShadow: '0 0 10px rgba(139, 92, 247, 0.55)',
                  borderRadius: 999,
                  transition: 'width 180ms ease-out',
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)' }}>
              <span>{s === 'extracting' ? 'Extracting files…' : 'Downloading…'}</span>
              <span className="tabular-nums">{s === 'extracting' ? '100%' : `${Math.round(pct)}%`}</span>
            </div>
          </div>
        );
      })()}

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {(s === 'idle' || s === 'up-to-date' || s === 'error' || s === 'unsupported') && (
          <motion.button
            {...buttonPressProps}
            onClick={onCheck}
            disabled={checking}
            className="btn-primary"
            style={{
              padding: '8px 18px',
              fontSize: 13,
              borderRadius: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              cursor: checking ? 'not-allowed' : 'pointer',
              opacity: checking ? 0.7 : 1,
            }}
          >
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Checking…' : 'Check for updates'}
          </motion.button>
        )}

        {s === 'available' && state.installMode === 'manual' && state.releaseUrl && (
          <motion.button
            {...buttonPressProps}
            onClick={() => openExternal(state.releaseUrl!)}
            className="btn-primary"
            style={{
              padding: '8px 18px',
              fontSize: 13,
              borderRadius: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Download size={14} /> Download Update
          </motion.button>
        )}

        {s === 'available' && state.installMode !== 'manual' && (
          <motion.button
            {...buttonPressProps}
            onClick={onDownload}
            className="btn-primary"
            style={{
              padding: '8px 18px',
              fontSize: 13,
              borderRadius: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Download size={14} /> Download update now
          </motion.button>
        )}

        {s === 'ready' && (
          <>
            <motion.button
              {...buttonPressProps}
              onClick={onInstall}
              style={{
                padding: '8px 18px',
                fontSize: 13,
                borderRadius: 10,
                background: '#fbbf24',
                color: '#07060C',
                fontWeight: 600,
                border: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                cursor: 'pointer',
                boxShadow: '0 0 16px rgba(251, 191, 36, 0.4)',
              }}
            >
              <Zap size={14} fill="#07060C" /> Restart &amp; install now
            </motion.button>
            <motion.button
              {...buttonPressProps}
              onClick={onPostpone}
              className="btn-secondary"
              style={{
                padding: '8px 16px',
                fontSize: 13,
                borderRadius: 10,
              }}
            >
              Later
            </motion.button>
          </>
        )}
      </div>
    </div>
  );
}



// ─── Main Settings Page ───────────────────────────────────────────────────────

const DEFAULT_STATE: UpdateState = {
  status: 'idle',
  currentVersion: '1.0.41',
  latestVersion: null,
  releaseNotes: null,
  releaseUrl: null,
  progress: null,
  error: null,
  lastCheckedAt: null,
  autoCheck: true,
  installMode: 'auto',
  manualReason: null,
  platform: '',
  isDev: false,
};

export function SettingsPage() {
  const state = useUpdateStore((s) => s.state);
  const checking = useUpdateStore((s) => s.checking);
  const check = useUpdateStore((s) => s.check);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);
  const postpone = useUpdateStore((s) => s.postpone);
  const refresh = useUpdateStore((s) => s.refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateState = state ?? DEFAULT_STATE;

  const handleCheck = useCallback(() => {
    void check();
  }, [check]);

  const handleInstall = useCallback(() => {
    void install();
  }, [install]);

  const handlePostpone = useCallback(() => {
    void postpone();
  }, [postpone]);

  const handleDownload = useCallback(() => {
    void download();
  }, [download]);

  // Continuity / Linked devices store
  const isLinked = useContinuityStore((s) => s.isLinked);
  const deviceId = useContinuityStore((s) => s.deviceId);
  const deviceName = useContinuityStore((s) => s.deviceName);
  const linkedDevices = useContinuityStore((s) => s.linkedDevices);
  const isLanMode = useContinuityStore((s) => s.isLanMode);
  const unlinkDevice = useContinuityStore((s) => s.unlinkDevice);
  const openLinkDevices = useModalStore((s) => s.openLinkDevices);

  const otherDevices = linkedDevices.filter((d) => d.id !== deviceId);

  /**
   * Settings used to be one long scroll, so anything past the first screen went unseen. It is now a
   * list of categories that opens one at a time: the landing view shows what each category holds and
   * what it is currently set to, and choosing one replaces the list with just those settings.
   */
  const [activeCat, setActiveCat] = useState<CategoryId | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const streamPreference = usePlayerPreferencesStore((s) => s.streamPreference);
  const effectsOn = useEffectsStore((s) => s.enabled);

  // One orchestrated move per navigation: the outgoing pane is already gone when this runs, so the
  // incoming one is eased in and its rows are staggered just enough to read as a list arriving.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gsap.set(el, { opacity: 1, x: 0 });
      return;
    }
    const ctx = gsap.context(() => {
      gsap.fromTo(el, { opacity: 0, x: activeCat ? 26 : -18 }, { opacity: 1, x: 0, duration: 0.34, ease: 'power3.out' });
      const rows = el.querySelectorAll('[data-settings-row]');
      if (rows.length) {
        gsap.fromTo(rows, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out', stagger: 0.035, delay: 0.04 });
      }
    }, el);
    return () => ctx.revert();
  }, [activeCat]);

  const CATEGORIES: Array<{ id: CategoryId; label: string; desc: string; value: string; icon: React.ReactNode }> = [
    {
      id: 'streaming',
      label: 'Streaming',
      desc: 'How servers are searched and which picture is chosen',
      value: STREAM_MODES.find((m) => m.id === streamPreference)?.label ?? 'Balanced',
      icon: <Clapperboard size={17} />,
    },
    {
      id: 'updates',
      label: 'Updates',
      desc: 'Version, release channel and graphics',
      value: updateState.currentVersion ? `v${String(updateState.currentVersion).replace(/^v/, '')}` : '',
      icon: <Download size={17} />,
    },
    {
      id: 'permissions',
      label: 'Permissions',
      desc: 'Microphone, camera and local network access',
      value: '',
      icon: <ShieldCheck size={17} />,
    },
    {
      id: 'effects',
      label: 'Animations & effects',
      desc: 'Motion and visual effects across the app',
      value: effectsOn ? 'On' : 'Off',
      icon: <Gauge size={17} />,
    },
    {
      id: 'devices',
      label: 'Linked devices',
      desc: 'Hand playback between your devices',
      value: otherDevices.length ? `${otherDevices.length} linked` : 'None linked',
      icon: <MonitorSmartphone size={17} />,
    },
    {
      id: 'recommendations',
      label: 'Recommendations',
      desc: 'Home banner region and personalised picks',
      value: '',
      icon: <RefreshCw size={17} />,
    },
  ];

  const activeMeta = CATEGORIES.find((c) => c.id === activeCat) ?? null;

  const [recResetDone, setRecResetDone] = useState(false);
  const handleResetRecs = () => {
    clearRecommendationCache();
    setRecResetDone(true);
    setTimeout(() => setRecResetDone(false), 3000);
  };

  return (
    // Outer wrapper: fills the page-content area, flex column, with sticky copyright at bottom
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        position: 'relative',
      }}
    >
      {/* Scrollable content area */}
      <div
        className="page-content"
        style={{
          maxWidth: 820,
          margin: '0 auto',
          paddingTop: 50,
          paddingBottom: 32,
          position: 'relative',
          flex: 1,
          width: '100%',
          overflowY: 'auto',
        }}
      >
      {/* Ambient background light */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 700,
          height: 320,
          background: 'radial-gradient(ellipse 450px 220px at 50% -20px, rgba(139, 92, 247, 0.14), transparent)',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />

      {/* ─── Hero App Identity Banner ─── */}
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        style={{
          background: 'linear-gradient(135deg, rgba(21, 18, 31, 0.9) 0%, rgba(14, 12, 22, 0.75) 100%)',
          border: '1px solid rgba(139, 92, 247, 0.22)',
          borderRadius: 20,
          padding: '24px 26px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: 20,
          marginBottom: 32,
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.04) inset',
          position: 'relative',
          backdropFilter: 'blur(20px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: 16,
              background: 'var(--raised)',
              border: '1px solid rgba(139, 92, 247, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              boxShadow: '0 4px 20px rgba(139, 92, 247, 0.25)',
              flexShrink: 0,
            }}
          >
            <img
              src={appLogo}
              alt="FantasyFlix"
              style={{ width: 44, height: 44, objectFit: 'contain' }}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = './app-logo.png';
              }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: '1.65rem',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                }}
              >
                FantasyFlix
              </h1>
              <VersionBadge version={updateState.currentVersion} />
              <span
                style={{
                  fontSize: 11.5,
                  padding: '2px 8px',
                  borderRadius: 12,
                  background: updateState.isDev ? 'rgba(245, 158, 11, 0.15)' : 'rgba(52, 211, 153, 0.15)',
                  color: updateState.isDev ? '#fbbf24' : '#34d399',
                  border: `1px solid ${updateState.isDev ? 'rgba(245, 158, 11, 0.3)' : 'rgba(52, 211, 153, 0.3)'}`,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                {updateState.isDev ? 'Dev Build' : 'Stable'}
              </span>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Back out of a category. Sits above the pane so it does not animate in with the content. */}
      {activeMeta && (
        <button
          onClick={() => setActiveCat(null)}
          style={{
            display: 'flex', alignItems: 'center', gap: 9,
            background: 'transparent', border: 'none', cursor: 'pointer',
            color: 'var(--muted)', fontFamily: 'inherit', fontSize: 13,
            padding: '6px 2px', marginBottom: 14,
          }}
        >
          <ArrowLeft size={16} />
          All settings
        </button>
      )}

      <div ref={paneRef}>

      {/* ─── Category list (landing) ─── */}
      {!activeCat && (
        <div
          style={{
            background: 'rgba(14, 12, 22, 0.8)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: 18,
            overflow: 'hidden',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
            backdropFilter: 'blur(16px)',
          }}
        >
          {CATEGORIES.map((c, i) => (
            <button
              key={c.id}
              data-settings-row
              onClick={() => setActiveCat(c.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 14,
                width: '100%', textAlign: 'left', cursor: 'pointer',
                padding: '15px 18px',
                background: 'transparent',
                border: 'none',
                borderTop: i === 0 ? 'none' : '1px solid rgba(255,255,255,0.05)',
                fontFamily: 'inherit',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.035)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span
                style={{
                  width: 34, height: 34, borderRadius: 11, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'var(--accent-soft)', color: 'var(--accent)',
                }}
              >
                {c.icon}
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{c.label}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.45 }}>{c.desc}</span>
              </span>
              {/* The current setting, so the list answers "what is this on?" without opening it. */}
              {c.value && (
                <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {c.value}
                </span>
              )}
              <ChevronRight size={16} style={{ color: 'var(--muted)', flexShrink: 0 }} />
            </button>
          ))}
        </div>
      )}

      {/* ─── Streaming ─── */}
      {activeCat === 'streaming' && (
        <Section title="Finding a stream" icon={<Clapperboard size={16} />}>
          {/* Full width rather than the usual label/value row: these options need room to explain
              the trade they make, and a narrow label column would squeeze them into slivers. */}
          <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5, maxWidth: '58ch' }}>
              Every server is checked at once when a title starts. This decides what happens when more
              than one of them can play it.
            </p>
            <StreamPreferenceControl />
          </div>
        </Section>
      )}

      {/* ─── Updates Section ─── */}
      {activeCat === 'updates' && (
      <Section title="Software Updates & Channel" icon={<Download size={16} />}>
        <Row label="Current installed version">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <VersionBadge version={updateState.currentVersion} glow={false} />
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>Official Desktop Release</span>
          </div>
        </Row>

        <Row label="Graphics">
          <GraphicsStatus />
        </Row>

        <Row label="Update delivery behavior">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, color: 'var(--text)' }}>
              Auto-download &amp; install on next relaunch
            </span>
            <span
              style={{
                fontSize: 11,
                padding: '2px 8px',
                borderRadius: 10,
                background: 'rgba(139, 92, 247, 0.12)',
                color: '#c4b5fd',
                fontWeight: 600,
              }}
            >
              Background
            </span>
          </div>
        </Row>

        {/* Live StatusCard inside the updates panel */}
        <div style={{ padding: '16px 20px' }}>
          <StatusCard
            state={updateState}
            checking={checking}
            onCheck={handleCheck}
            onInstall={handleInstall}
            onPostpone={handlePostpone}
            onDownload={handleDownload}
          />
        </div>
      </Section>
      )}

      {/* ─── Permissions Section ─── */}
      {activeCat === 'permissions' && (
      <Section title="Permissions" icon={<ShieldCheck size={16} />}>
        <PermissionsPanel />
      </Section>
      )}

      {/* ─── App Animations & Effects Section ─── */}
      {activeCat === 'effects' && (
      <Section title="App Animations & Effects" icon={<Gauge size={16} />}>
        <EffectsControl />
      </Section>
      )}

      {/* ─── Linked Devices & Continuity Section ─── */}
      {activeCat === 'devices' && (
      <Section title="Linked Devices & Continuity" icon={<MonitorSmartphone size={16} />}>
        {/* Device identity */}
        <Row label="This device">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
              {deviceName}
            </span>
            <span
              style={{
                fontSize: 11,
                padding: '2px 8px',
                borderRadius: 8,
                background: 'rgba(139, 92, 247, 0.12)',
                color: '#c4b5fd',
                fontWeight: 600,
              }}
            >
              Current Device
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: 11.5,
                color: 'var(--muted)',
                fontFamily: 'monospace',
                background: 'rgba(255, 255, 255, 0.04)',
                padding: '2px 6px',
                borderRadius: 6,
              }}
            >
              {deviceId.slice(0, 14)}…
            </span>
          </div>
        </Row>

        {/* Sync status */}
        <Row label="Continuous playback sync">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                background: isLinked ? '#34d399' : 'var(--muted)',
                boxShadow: isLinked ? '0 0 8px rgba(52, 211, 153, 0.5)' : 'none',
              }}
            />
            <span style={{ fontSize: 13, color: isLinked ? '#34d399' : 'var(--muted)', fontWeight: 600 }}>
              {isLinked ? 'Active Sync' : 'Not paired'}
            </span>
            {isLinked && isLanMode && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontSize: 10,
                  fontWeight: 700,
                  color: '#34d399',
                  background: 'rgba(52, 211, 153, 0.15)',
                  padding: '1px 6px',
                  borderRadius: 6,
                }}
              >
                <Wifi size={10} /> LAN
              </span>
            )}
          </div>
        </Row>

        {/* If linked: list other devices and unlink action */}
        {isLinked ? (
          <div>
            {otherDevices.map((d) => (
              <Row key={d.id} label={d.name}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {d.id.startsWith('tv_') || /\btv\b/i.test(d.name) ? (
                    <Tv size={15} color="var(--muted)" />
                  ) : d.id.startsWith('desktop') ? (
                    <Monitor size={15} color="var(--muted)" />
                  ) : (
                    <Smartphone size={15} color="var(--muted)" />
                  )}
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>Paired peer</span>
                  <span style={{ width: 6, height: 6, borderRadius: 3, background: '#34d399' }} />
                </div>
              </Row>
            ))}

            <div
              style={{
                padding: '14px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                Playback handoff occurs instantly when streaming on another paired device.
              </span>
              <button
                onClick={() => unlinkDevice()}
                style={{
                  background: 'rgba(239, 68, 68, 0.08)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  color: '#f87171',
                  padding: '7px 15px',
                  borderRadius: 10,
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  transition: 'all 0.18s ease',
                }}
              >
                <Link2Off size={14} /> Unlink devices
              </button>
            </div>
          </div>
        ) : (
          /* Not linked: call to action button to open pairing modal */
          <div
            style={{
              padding: '16px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 14,
            }}
          >
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>
                No secondary devices paired
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>
                Pair another phone, tablet, or PC to seamlessly transfer continuous playback.
              </div>
            </div>

            <motion.button
              {...buttonPressProps}
              onClick={openLinkDevices}
              className="btn-primary"
              style={{
                padding: '8px 18px',
                fontSize: 13,
                borderRadius: 10,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Link2 size={15} /> Pair a device
            </motion.button>
          </div>
        )}
      </Section>
      )}
      {/* ─── Recommendations Section ─── */}
      {activeCat === 'recommendations' && (
      <Section title="Recommendations" icon={<RefreshCw size={16} />}>
        <Row label="Home banner region">
          <RegionControl />
        </Row>
        <Row label="Personalized Recommendations">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <p style={{ fontSize: 12.5, color: 'var(--muted)', margin: 0, maxWidth: 340, lineHeight: 1.5 }}>
              Recommendations are tailored to your watch history. Reset to get fresh, genre-independent suggestions.
            </p>
            <motion.button
              {...buttonPressProps}
              onClick={handleResetRecs}
              style={{
                padding: '8px 18px',
                fontSize: 13,
                borderRadius: 10,
                alignSelf: 'flex-start',
                marginTop: 4,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                background: recResetDone
                  ? 'rgba(52,211,153,0.15)'
                  : 'linear-gradient(135deg, #8B5CF7 0%, #7C3AED 100%)',
                border: recResetDone
                  ? '1px solid rgba(52,211,153,0.4)'
                  : '1px solid rgba(139,92,247,0.5)',
                color: recResetDone ? '#34d399' : '#fff',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: recResetDone ? 'none' : '0 4px 14px rgba(139,92,247,0.35)',
              }}
            >
              <RefreshCw size={14} />
              {recResetDone ? 'Reset! Refresh home to update' : 'Reset Recommendations'}
            </motion.button>
          </div>
        </Row>
      </Section>
      )}

      </div>{/* end animated pane */}

      </div>{/* end scrollable page-content */}

      {/* Sticky copyright \u2014 always visible at the bottom, content scrolls behind it */}
      <div
        style={{
          borderTop: '1px solid rgba(255, 255, 255, 0.06)',
          padding: '10px 0 12px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 3,
          color: 'var(--muted)',
          fontSize: 12.5,
          fontWeight: 500,
          letterSpacing: '0.02em',
          background: 'var(--bg, #07060C)',
          flexShrink: 0,
        }}
      >
        <span>Copyright &copy; 2026 Fantasy Group. All rights reserved.</span>
        <span style={{ fontSize: 10.5, fontWeight: 400, opacity: 0.55, letterSpacing: '0.06em' }}>
          Developed By Rakshak Rao
        </span>
      </div>
    </div>
  );
}

// ─── Layout helpers ───────────────────────────────────────────────────────────

type CategoryId = 'streaming' | 'updates' | 'permissions' | 'effects' | 'devices' | 'recommendations';

/**
 * How the parallel server search spends the viewer's time. Each option says what it does to the
 * wait and to the picture, because that is the trade the viewer is actually making.
 */
const STREAM_MODES: Array<{ id: StreamPreference; label: string; blurb: string; icon: React.ReactNode }> = [
  {
    id: 'speed',
    label: 'Start fastest',
    blurb: 'Plays the first server that works. No quality check, so it starts sooner and the picture is whatever that server offers.',
    icon: <Rocket size={16} />,
  },
  {
    id: 'balanced',
    label: 'Balanced',
    blurb: 'Gives the better servers a moment, then takes the best picture on offer — judged on the bitrate a server really delivers, not the one it claims.',
    icon: <Scale size={16} />,
  },
  {
    id: 'quality',
    label: 'Best picture',
    blurb: 'Tries the servers that carry the better encodes first and only falls back to the rest if none of them has the title. Can take longer to start.',
    icon: <Gem size={16} />,
  },
];

/** The three-way choice, as rows so each option can explain its trade-off. */
function StreamPreferenceControl() {
  const streamPreference = usePlayerPreferencesStore((s) => s.streamPreference);
  const setStreamPreference = usePlayerPreferencesStore((s) => s.setStreamPreference);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
      {STREAM_MODES.map((m) => {
        const active = streamPreference === m.id;
        return (
          <button
            key={m.id}
            onClick={() => setStreamPreference(m.id)}
            aria-pressed={active}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 12,
              width: '100%',
              textAlign: 'left',
              padding: '12px 14px',
              borderRadius: 14,
              cursor: 'pointer',
              fontFamily: 'inherit',
              background: active ? 'var(--accent-soft)' : 'rgba(255,255,255,0.025)',
              border: `1px solid ${active ? 'rgba(139,92,247,0.55)' : 'rgba(255,255,255,0.07)'}`,
              transition: 'background-color .18s ease, border-color .18s ease',
            }}
          >
            <span style={{ color: active ? 'var(--accent)' : 'var(--muted)', marginTop: 1, flexShrink: 0 }}>
              {m.icon}
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: active ? 'var(--accent)' : 'var(--text)' }}>
                {m.label}
              </span>
              <span style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--muted)' }}>{m.blurb}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 28 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 13,
          fontWeight: 700,
          color: 'var(--text)',
          marginBottom: 12,
          letterSpacing: '-0.01em',
        }}
      >
        {icon && <span style={{ color: 'var(--accent)' }}>{icon}</span>}
        {title}
      </div>
      <div
        style={{
          background: 'rgba(14, 12, 22, 0.8)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          borderRadius: 18,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
          backdropFilter: 'blur(16px)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '16px 20px',
        borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
      }}
    >
      <span style={{ fontSize: 13.5, color: 'var(--muted)', fontWeight: 500 }}>{label}</span>
      <div style={{ fontSize: 13.5, color: 'var(--text)', fontWeight: 500 }}>{children}</div>
    </div>
  );
}


/** Shows whether Chromium is compositing on the GPU or falling back to the CPU. */
function GraphicsStatus() {
  const [text, setText] = useState('Checking…');
  const [ok, setOk] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      let renderer = '';
      try {
        const gl = document.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null;
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        renderer = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      } catch { /* no WebGL at all */ }
      let compositing = 'unknown';
      try {
        const st = await (window as any).gpuAPI?.getStatus?.();
        compositing = st?.features?.gpu_compositing ?? 'unknown';
      } catch { /* ignore */ }
      const software = /swiftshader|software|basic render|llvmpipe/i.test(renderer) || (compositing !== 'enabled' && compositing !== 'unknown');
      if (!alive) return;
      setOk(!software);
      setText(`${software ? 'Software (CPU)' : 'GPU accelerated'} · ${renderer || 'no WebGL'} · compositing ${compositing}`);
    })();
    return () => { alive = false; };
  }, []);

  return (
    <span style={{ fontSize: 12, color: ok === false ? '#fbbf24' : 'var(--muted)', textAlign: 'right', maxWidth: 420 }}>
      {text}
    </span>
  );
}
