/**
 * SettingsPage — App settings for FantasyFlix (Electron)
 *
 * Update lifecycle:
 *  1. App launches → auto-check fires 2s after window shows (main.ts)
 *  2. If update found  → auto-download starts silently
 *  3. After download   → update installs the NEXT time the user quits + reopens
 *  4. User can also click "Check for Updates" here for a manual check
 *  5. "Restart & Install Now" applies the downloaded update immediately
 */

import { useEffect, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Settings, RefreshCw, Download, CheckCircle, AlertCircle, Zap, Info } from 'lucide-react'

// ─── Types ────────────────────────────────────────────────────────────────────

type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

interface UpdateStatus {
  state: UpdateState
  version?: string
  releaseNotes?: string
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  message?: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatSpeed(bps: number) {
  if (bps < 1024) return `${bps} B/s`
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

function StatusCard({ status, onCheck, onInstall }: {
  status: UpdateStatus
  onCheck: () => void
  onInstall: () => void
}) {
  const s = status.state

  const iconEl = () => {
    if (s === 'checking') return (
      <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}>
        <RefreshCw size={22} color="#a78bfa" />
      </motion.div>
    )
    if (s === 'not-available') return <CheckCircle size={22} color="#34d399" />
    if (s === 'available') return <Download size={22} color="#60a5fa" />
    if (s === 'downloading') return (
      <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.5, ease: 'linear' }}>
        <Download size={22} color="#60a5fa" />
      </motion.div>
    )
    if (s === 'downloaded') return <Zap size={22} color="#fbbf24" />
    if (s === 'error') return <AlertCircle size={22} color="#f87171" />
    return <RefreshCw size={22} color="var(--text-secondary)" />
  }

  const headline = () => {
    if (s === 'checking') return 'Checking for updates…'
    if (s === 'not-available') return `You're up to date`
    if (s === 'available') return `Update available — v${status.version}`
    if (s === 'downloading') return `Downloading update… ${status.percent ?? 0}%`
    if (s === 'downloaded') return `Update ready — v${status.version}`
    if (s === 'error') return 'Update check failed'
    return 'Check for updates'
  }

  const subline = () => {
    if (s === 'not-available' && status.version) return `FantasyFlix ${status.version} is the latest version.`
    if (s === 'available') return 'Downloading automatically in the background…'
    if (s === 'downloading' && status.bytesPerSecond != null && status.total != null) {
      return `${formatBytes(status.transferred ?? 0)} / ${formatBytes(status.total)} · ${formatSpeed(status.bytesPerSecond)}`
    }
    if (s === 'downloaded') return 'The update has been downloaded. Restart now to install, or it will install automatically next time you reopen the app.'
    if (s === 'error') return status.message ?? 'An unknown error occurred.'
    if (s === 'idle') return 'Click to check if a new version is available.'
    return null
  }

  const accentColor = {
    idle: 'rgba(255,255,255,0.06)',
    checking: 'rgba(139,92,246,0.08)',
    'not-available': 'rgba(52,211,153,0.08)',
    available: 'rgba(96,165,250,0.08)',
    downloading: 'rgba(96,165,250,0.08)',
    downloaded: 'rgba(251,191,36,0.08)',
    error: 'rgba(248,113,113,0.08)',
  }[s]

  const borderColor = {
    idle: 'rgba(255,255,255,0.06)',
    checking: 'rgba(139,92,246,0.2)',
    'not-available': 'rgba(52,211,153,0.2)',
    available: 'rgba(96,165,250,0.2)',
    downloading: 'rgba(96,165,250,0.2)',
    downloaded: 'rgba(251,191,36,0.3)',
    error: 'rgba(248,113,113,0.2)',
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
        {s === 'downloading' && (
          <motion.div
            initial={{ opacity: 0, scaleY: 0 }}
            animate={{ opacity: 1, scaleY: 1 }}
            exit={{ opacity: 0, scaleY: 0 }}
            style={{ height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}
          >
            <motion.div
              style={{ height: '100%', background: 'linear-gradient(90deg, #3b82f6, #8b5cf6)', borderRadius: 3 }}
              initial={{ width: '0%' }}
              animate={{ width: `${status.percent ?? 0}%` }}
              transition={{ ease: 'easeOut', duration: 0.3 }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {(s === 'idle' || s === 'not-available' || s === 'error') && (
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
        {s === 'downloaded' && (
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
            <Zap size={14} /> Restart & Install Now
          </button>
        )}
      </div>
    </motion.div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function SettingsPage() {
  const [version, setVersion] = useState<string>('…')
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' })

  // ── Resolve app version ──────────────────────────────────────────────────
  useEffect(() => {
    const bridge = (window as any).updaterBridge
    if (bridge?.getVersion) {
      bridge.getVersion().then((v: string) => setVersion(v)).catch(() => {})
    } else {
      // Fallback in dev without Electron
      setVersion('dev')
    }
  }, [])

  // ── Subscribe to updater status events ──────────────────────────────────
  // The auto-check might have already fired before this page mounted;
  // if main sends a new event the component will update immediately.
  useEffect(() => {
    const bridge = (window as any).updaterBridge
    if (!bridge?.onStatus) return
    const unsub = bridge.onStatus((s: UpdateStatus) => setStatus(s))
    return unsub
  }, [])

  const handleCheck = useCallback(() => {
    setStatus({ state: 'checking' })
    const bridge = (window as any).updaterBridge
    bridge?.checkForUpdates?.()
  }, [])

  const handleInstall = useCallback(() => {
    const bridge = (window as any).updaterBridge
    bridge?.installNow?.()
  }, [])

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ marginTop: 60, maxWidth: 680, marginLeft: 'auto', marginRight: 'auto', paddingBottom: 60 }}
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
          <VersionBadge version={version} />
        </Row>

        <Row label="Update Behaviour">
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            Auto-download &amp; install on next relaunch
          </span>
        </Row>

        {/* Live update status card */}
        <div style={{ marginTop: 4 }}>
          <StatusCard status={status} onCheck={handleCheck} onInstall={handleInstall} />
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
