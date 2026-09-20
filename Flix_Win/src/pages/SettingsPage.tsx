/**
 * SettingsPage — App settings for FantasyFlix (Electron)
 *
 * Update lifecycle (new modular updater):
 *  1. App launches → auto-check fires 12s after ready (updater.ts)
 *  2. If update found  → auto-download starts silently
 *  3. After download   → update installs the NEXT time the user quits + reopens
 *  4. User can also click "Check for Updates" here for a manual check
 *  5. "Restart & Install Now" applies the downloaded update immediately
 *  6. "Later" suppresses the prompt for the session; background checks run silently
 */

import { useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Settings, RefreshCw, Download, CheckCircle, AlertCircle, Zap, Info, ExternalLink, Loader2 } from 'lucide-react'
import { useUpdateStore } from '../store/updateStore'
import type { UpdateState, UpdateStatus, UpdateProgress } from '../types/electron'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number) {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatSpeed(bps: number) {
  if (!bps || isNaN(bps) || bps <= 0) return ''
  if (bps < 1024) return `${Math.round(bps)} B/s`
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function VersionBadge({ version }: { version: string }) {
  return (
    <span style={{
      background: 'rgba(139,92,246,0.15)',
      border: '1px solid rgba(139,92,246,0.3)',
      color: '#a78bfa',
      borderRadius: 20,
      padding: '3px 12px',
      fontSize: 13,
      fontWeight: 600,
      letterSpacing: '0.02em',
    }}>
      v{version}
    </span>
  )
}

function StatusCard({ state, onCheck, onInstall, onPostpone, onDownload }: {
  state: UpdateState
  onCheck: () => void
  onInstall: () => void
  onPostpone: () => void
  onDownload: () => void
}) {
  const s = state.status
  const p = state.progress

  const totalBytes = p?.total ?? 0
  const transferredBytes = (p?.transferred && p.transferred > 0)
    ? p.transferred
    : totalBytes > 0 && (p?.percent ?? 0) > 0
      ? Math.round(((p?.percent ?? 0) / 100) * totalBytes)
      : (p?.transferred ?? 0)

  // Frontend rolling speed measurement in case OS/electron emits 0 or intermittent ticks
  const speedTrackerRef = useRef<{ lastBytes: number; lastTime: number; calculatedSpeed: number }>({
    lastBytes: 0,
    lastTime: 0,
    calculatedSpeed: 0,
  })

  useEffect(() => {
    if (s !== 'downloading') {
      speedTrackerRef.current = { lastBytes: 0, lastTime: 0, calculatedSpeed: 0 }
      return
    }

    const now = Date.now()
    if (speedTrackerRef.current.lastTime > 0 && transferredBytes > speedTrackerRef.current.lastBytes) {
      const dt = (now - speedTrackerRef.current.lastTime) / 1000
      const db = transferredBytes - speedTrackerRef.current.lastBytes
      if (dt >= 0.25 && db > 0) {
        const instantSpeed = db / dt
        speedTrackerRef.current.calculatedSpeed = speedTrackerRef.current.calculatedSpeed > 0
          ? Math.round(0.7 * speedTrackerRef.current.calculatedSpeed + 0.3 * instantSpeed)
          : Math.round(instantSpeed)
        speedTrackerRef.current.lastBytes = transferredBytes
        speedTrackerRef.current.lastTime = now
      }
    } else if (speedTrackerRef.current.lastTime === 0 && transferredBytes > 0) {
      speedTrackerRef.current.lastBytes = transferredBytes
      speedTrackerRef.current.lastTime = now
    }
  }, [s, transferredBytes])

  const activeSpeed = (p?.bytesPerSecond && p.bytesPerSecond > 0)
    ? p.bytesPerSecond
    : speedTrackerRef.current.calculatedSpeed

  const iconEl = () => {
    if (s === 'checking') return (
      <Loader2 size={22} color="#a78bfa" className="animate-spin" />
    )
    if (s === 'up-to-date') return <CheckCircle size={22} color="#34d399" />
    if (s === 'available') return <Download size={22} color="#60a5fa" />
    if (s === 'downloading') return (
      <Loader2 size={22} color="#60a5fa" className="animate-spin" />
    )
    if (s === 'extracting') return (
      <Loader2 size={22} color="#a78bfa" className="animate-spin" />
    )
    if (s === 'ready') return <Zap size={22} color="#fbbf24" />
    if (s === 'error') return <AlertCircle size={22} color="#f87171" />
    if (s === 'unsupported') return <Info size={22} color="var(--text-secondary)" />
    return <RefreshCw size={22} color="var(--text-secondary)" />
  }

  const headline = () => {
    if (s === 'checking') return 'Checking for updates…'
    if (s === 'up-to-date') return `You're up to date`
    if (s === 'available') return state.installMode === 'manual'
      ? `Update available — v${state.latestVersion}`
      : `Update available — v${state.latestVersion}`
    if (s === 'downloading') return `Downloading update… ${p ? `${Math.round(p.percent)}%` : ''}`
    if (s === 'extracting') return 'Extracting update…'
    if (s === 'ready') return `Update ready — v${state.latestVersion}`
    if (s === 'error') return 'Update check failed'
    if (s === 'unsupported') return 'Updates not available'
    return 'Check for updates'
  }

  const subline = () => {
    if (s === 'up-to-date' && state.currentVersion)
      return `FantasyFlix v${state.currentVersion} is the latest version.`
    if (s === 'available' && state.installMode === 'manual')
      return state.manualReason ?? 'Download it from the releases page.'
    if (s === 'available')
      return 'Downloading automatically in the background…'
    if (s === 'downloading') {
      const speedPart = activeSpeed > 0 ? ` · ${formatSpeed(activeSpeed)}` : ''
      if (totalBytes > 0) {
        return `${formatBytes(transferredBytes)} / ${formatBytes(totalBytes)}${speedPart}`
      }
      if (transferredBytes > 0) {
        return `${formatBytes(transferredBytes)}${speedPart}`
      }
      return 'Downloading update in the background…'
    }
    if (s === 'extracting')
      return 'Unpacking the new version…'
    if (s === 'ready')
      return 'The update is ready. Restart now to install, or it will install automatically next time you open the app.'
    if (s === 'error')
      return state.error ?? 'An unknown error occurred.'
    if (s === 'idle')
      return 'Click to check if a new version is available.'
    if (s === 'unsupported')
      return state.isDev ? 'Updates are disabled in development mode.' : 'Your platform does not support automatic updates.'
    return null
  }

  const accentColor = {
    idle: 'rgba(255,255,255,0.06)',
    checking: 'rgba(139,92,246,0.08)',
    'up-to-date': 'rgba(52,211,153,0.08)',
    available: 'rgba(96,165,250,0.08)',
    downloading: 'rgba(96,165,250,0.08)',
    extracting: 'rgba(139,92,246,0.08)',
    ready: 'rgba(251,191,36,0.08)',
    error: 'rgba(248,113,113,0.08)',
    unsupported: 'rgba(255,255,255,0.04)',
  }[s]

  const borderColor = {
    idle: 'rgba(255,255,255,0.06)',
    checking: 'rgba(139,92,246,0.2)',
    'up-to-date': 'rgba(52,211,153,0.2)',
    available: 'rgba(96,165,250,0.2)',
    downloading: 'rgba(96,165,250,0.2)',
    extracting: 'rgba(139,92,246,0.2)',
    ready: 'rgba(251,191,36,0.3)',
    error: 'rgba(248,113,113,0.2)',
    unsupported: 'rgba(255,255,255,0.06)',
  }[s]

  return (
    <motion.div
      layout
      style={{
        background: accentColor,
        border: `1px solid ${borderColor}`,
        borderRadius: 16,
        padding: '20px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {iconEl()}
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'white' }}>{headline()}</div>
          <AnimatePresence mode="wait">
            {subline() && (
              <motion.div
                key={subline()}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}
              >
                {subline()}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Download progress bar */}
      <AnimatePresence>
        {(s === 'downloading' || s === 'extracting') && (
          <motion.div
            initial={{ opacity: 0, scaleY: 0 }}
            animate={{ opacity: 1, scaleY: 1 }}
            exit={{ opacity: 0, scaleY: 0 }}
            style={{ height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}
          >
            <motion.div
              style={{ height: '100%', background: 'linear-gradient(90deg, #3b82f6, #8b5cf6)', borderRadius: 3 }}
              initial={{ width: '0%' }}
              animate={{ width: s === 'extracting' ? '100%' : `${p?.percent ?? 0}%` }}
              transition={{ ease: 'easeOut', duration: 0.3 }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {(s === 'idle' || s === 'up-to-date' || s === 'error') && (
          <button
            onClick={onCheck}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'rgba(139,92,246,0.2)',
              border: '1px solid rgba(139,92,246,0.35)',
              color: '#a78bfa', padding: '8px 20px',
              borderRadius: 10, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', transition: 'all 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(139,92,246,0.35)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'rgba(139,92,246,0.2)')}
          >
            <RefreshCw size={14} /> Check for Updates
          </button>
        )}
        {s === 'available' && state.installMode === 'manual' && state.releaseUrl && (
          <button
            onClick={() => window.open(state.releaseUrl!, '_blank')}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'rgba(96,165,250,0.2)',
              border: '1px solid rgba(96,165,250,0.35)',
              color: '#60a5fa', padding: '8px 20px',
              borderRadius: 10, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', transition: 'all 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(96,165,250,0.35)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'rgba(96,165,250,0.2)')}
          >
            <ExternalLink size={14} /> Download from GitHub
          </button>
        )}
        {s === 'available' && state.installMode !== 'manual' && (
          <button
            onClick={onDownload}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'rgba(96,165,250,0.2)',
              border: '1px solid rgba(96,165,250,0.35)',
              color: '#60a5fa', padding: '8px 20px',
              borderRadius: 10, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', transition: 'all 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(96,165,250,0.35)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'rgba(96,165,250,0.2)')}
          >
            <Download size={14} /> Download Update Now
          </button>
        )}
        {s === 'ready' && (
          <>
            <button
              onClick={onInstall}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: 'rgba(251,191,36,0.2)',
                border: '1px solid rgba(251,191,36,0.4)',
                color: '#fbbf24', padding: '8px 20px',
                borderRadius: 10, fontSize: 13, fontWeight: 700,
                cursor: 'pointer', transition: 'all 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(251,191,36,0.35)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'rgba(251,191,36,0.2)')}
            >
              <Zap size={14} /> Restart &amp; Install Now
            </button>
            <button
              onClick={onPostpone}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.1)',
                color: 'var(--text-secondary)', padding: '8px 16px',
                borderRadius: 10, fontSize: 13, fontWeight: 500,
                cursor: 'pointer', transition: 'all 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.1)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
            >
              Later
            </button>
          </>
        )}
      </div>
    </motion.div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const DEFAULT_STATE: UpdateState = {
  status: 'idle',
  currentVersion: '…',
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
}

export function SettingsPage() {
  const state = useUpdateStore((s) => s.state)
  const checking = useUpdateStore((s) => s.checking)
  const check = useUpdateStore((s) => s.check)
  const download = useUpdateStore((s) => s.download)
  const install = useUpdateStore((s) => s.install)
  const postpone = useUpdateStore((s) => s.postpone)
  const refresh = useUpdateStore((s) => s.refresh)

  useEffect(() => {
    void refresh()
  }, [refresh])

  const updateState = state ?? DEFAULT_STATE

  const handleCheck = useCallback(() => {
    void check()
  }, [check])

  const handleInstall = useCallback(() => {
    void install()
  }, [install])

  const handlePostpone = useCallback(() => {
    void postpone()
  }, [postpone])

  const handleDownload = useCallback(() => {
    void download()
  }, [download])

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ marginTop: 100, maxWidth: 680, marginLeft: 'auto', marginRight: 'auto', paddingBottom: 60 }}
    >
      {/* Page header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
        <Settings size={28} />
        <h1 style={{ margin: 0 }}>Settings</h1>
      </div>

      {/* ── Updates section ── */}
      <Section title="Updates" icon={<Download size={16} />}>
        {/* Current version */}
        <Row label="Current Version">
          <VersionBadge version={updateState.currentVersion} />
        </Row>

        <Row label="Update Behaviour">
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            Auto-download &amp; install on next relaunch
          </span>
        </Row>

        {/* Live update status card */}
        <div style={{ margin: '4px 16px 16px' }}>
          <StatusCard
            state={updateState}
            onCheck={handleCheck}
            onInstall={handleInstall}
            onPostpone={handlePostpone}
            onDownload={handleDownload}
          />
        </div>
      </Section>

      {/* ── About section ── */}
      <Section title="About" icon={<Info size={16} />}>
        <Row label="App">FantasyFlix for Desktop</Row>
        <Row label="Electron">{(window as any).process?.versions?.electron ?? '—'}</Row>
        <Row label="Node">{(window as any).process?.versions?.node ?? '—'}</Row>
        <Row label="Chrome">{(window as any).process?.versions?.chrome ?? '—'}</Row>
        <Row label="Platform">{(window as any).process?.platform ?? '—'}</Row>
      </Section>
    </motion.div>
  )
}

// ─── Layout helpers ───────────────────────────────────────────────────────────

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 32 }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        fontSize: 11, fontWeight: 700, letterSpacing: '0.1em',
        textTransform: 'uppercase', color: 'var(--text-secondary)',
        marginBottom: 12,
      }}>
        {icon}
        {title}
      </div>
      <div style={{
        background: 'var(--card-bg)',
        border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: 16,
        overflow: 'hidden',
        display: 'flex', flexDirection: 'column',
      }}>
        {children}
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 20px',
      borderBottom: '1px solid rgba(255,255,255,0.04)',
    }}>
      <span style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{label}</span>
      <span style={{ fontSize: 14, color: 'white', fontWeight: 500 }}>{children}</span>
    </div>
  )
}
