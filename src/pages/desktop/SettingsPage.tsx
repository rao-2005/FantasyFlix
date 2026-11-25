import { motion } from 'framer-motion'
import { Settings, Info } from 'lucide-react'

// ─── Main Page ────────────────────────────────────────────────────────────────

export function SettingsPage() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="page-content"
      style={{ maxWidth: 680, marginLeft: 'auto', marginRight: 'auto', paddingBottom: 60 }}
    >
      {/* Page header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
        <Settings size={28} />
        <h1 style={{ margin: 0 }}>Settings</h1>
      </div>

      {/* ── About section ── */}
      <Section title="About" icon={<Info size={16} />}>
        <Row label="App">FantasyFlix for Desktop</Row>
        <Row label="Environment">PWA</Row>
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
