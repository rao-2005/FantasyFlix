/**
 * PermissionsPanel — what FantasyFlix is allowed to use, why it would ask, and how to change it.
 *
 * Every row says what the permission is FOR, shows the current state, and offers only the
 * actions that actually work on this system:
 *   - allowed        -> revoke it (macOS: reset, so it asks again) and open the system page
 *   - not asked yet  -> ask now, or open the system page
 *   - blocked        -> open the system page (the OS will not show the prompt a second time)
 *
 * Streaming servers can never trigger any of these prompts; the app refuses their requests.
 * Only the app's own watch-party calls use the microphone and camera.
 */
import { useCallback, useEffect, useState } from 'react';
import { Mic, Camera, Wifi, ExternalLink, Loader2, ShieldCheck, MapPin } from 'lucide-react';

type Kind = 'microphone' | 'camera' | 'localNetwork';
type State = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
interface Status { platform: string; isPackaged?: boolean; isDev?: boolean; microphone: State; camera: State; localNetwork: State }

const api = () => (window as any).electronAPI?.permissions;

interface RowSpec {
  kind: Kind;
  icon: React.ReactNode;
  title: string;
  why: string;
}

const ROWS: RowSpec[] = [
  {
    kind: 'microphone',
    icon: <Mic size={16} />,
    title: 'Microphone',
    why: 'Used only for voice chat in a watch party. It is never on while you watch, and no streaming server can ask for it.',
  },
  {
    kind: 'camera',
    icon: <Camera size={16} />,
    title: 'Camera',
    why: 'Used only for video chat in a watch party. It stays off unless you start a video call.',
  },
  {
    kind: 'localNetwork',
    icon: <Wifi size={16} />,
    title: 'Local network',
    why: 'Used to find your other devices on the same Wi-Fi, so playback can hand off directly between them instead of going through the internet.',
  },
];

function label(kind: Kind, state: State, platform: string): { text: string; tone: 'on' | 'off' | 'idle' } {
  if (kind === 'localNetwork') {
    return platform === 'darwin'
      ? { text: 'Managed by macOS', tone: 'idle' }
      : { text: 'Not needed here', tone: 'idle' };
  }
  switch (state) {
    case 'granted': return { text: 'Allowed', tone: 'on' };
    case 'denied': return { text: 'Blocked', tone: 'off' };
    case 'restricted': return { text: 'Restricted by your system', tone: 'off' };
    case 'not-determined': return { text: 'Not asked yet', tone: 'idle' };
    default: return { text: 'Set in system settings', tone: 'idle' };
  }
}

const TONE: Record<string, { bg: string; fg: string }> = {
  on: { bg: 'rgba(74, 222, 128, 0.14)', fg: '#86efac' },
  off: { bg: 'rgba(248, 113, 113, 0.14)', fg: '#fca5a5' },
  idle: { bg: 'rgba(243, 241, 250, 0.08)', fg: 'var(--muted)' },
};

export function PermissionsPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    try { setStatus(await api()?.status()); } catch { /* panel simply shows nothing */ }
  }, []);

  useEffect(() => {
    void refresh();
    // Coming back from System Settings: show what the user just changed.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const run = async (kind: Kind, action: 'request' | 'revoke' | 'openSettings') => {
    setBusy(`${kind}:${action}`);
    setNote(n => ({ ...n, [kind]: '' }));
    try {
      const res = await api()?.[action](kind);
      if (action === 'revoke' && res?.ok) setNote(n => ({ ...n, [kind]: 'Reset. It will ask again the next time it is needed.' }));
      else if (action === 'request' && kind === 'localNetwork') setNote(n => ({ ...n, [kind]: 'If macOS showed a prompt, answer it. Otherwise open System Settings.' }));
      else if (res && res.ok === false && res.reason) setNote(n => ({ ...n, [kind]: res.reason }));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  if (!status) return null;
  const isMac = status.platform === 'darwin';
  // Microphone/camera exist only for voice/video watch-party chat, which is dev-build only.
  const rows = ROWS.filter(r => (r.kind !== 'localNetwork' || isMac) && (r.kind !== 'microphone' && r.kind !== 'camera' || status.isDev));
  // A dev build is not FantasyFlix.app as far as macOS is concerned: it borrows the permissions of
  // whatever started it. Ask / Revoke would act on Electron's own entry, not the one in force.
  const devBorrowed = isMac && status.isPackaged === false;

  const btn = (text: string, onClick: () => void, opts: { primary?: boolean; danger?: boolean; key: string; icon?: React.ReactNode }) => (
    <button
      key={opts.key}
      type="button"
      className={opts.primary ? 'btn-primary' : 'btn-secondary'}
      onClick={onClick}
      disabled={busy !== null}
      style={{
        padding: '7px 14px', fontSize: 12.5, borderRadius: 10,
        display: 'inline-flex', alignItems: 'center', gap: 6,
        ...(opts.danger ? { color: '#fca5a5', borderColor: 'rgba(248,113,113,0.35)' } : {}),
      }}
    >
      {busy === opts.key ? <Loader2 size={12} className="animate-spin" /> : opts.icon}
      {text}
    </button>
  );

  return (
    <>
      {devBorrowed && (
        <div style={{ padding: '14px 20px', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(251,191,36,0.07)' }}>
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: '#fcd34d', maxWidth: '72ch' }}>
            Development build. macOS applies the permissions of the app that started it (usually Terminal), not
            FantasyFlix's own, so the states below can differ from the FantasyFlix entry in System Settings. In the
            installed app they are FantasyFlix's own, and Ask and Revoke work on them.
          </p>
        </div>
      )}
      {rows.map((r) => {
        const state = (status as any)[r.kind] as State;
        const lab = label(r.kind, state, status.platform);
        const tone = TONE[lab.tone];

        // Which actions make sense in this state.
        const actions: React.ReactNode[] = [];
        if (r.kind === 'localNetwork') {
          actions.push(btn('Ask now', () => run(r.kind, 'request'), { primary: true, key: `${r.kind}:request` }));
        } else if (devBorrowed) {
          // no Ask / Revoke: they would not change what is actually in force
        } else if (state === 'granted') {
          if (isMac) actions.push(btn('Revoke', () => run(r.kind, 'revoke'), { danger: true, key: `${r.kind}:revoke` }));
        } else if (state === 'not-determined' || state === 'unknown') {
          if (isMac) actions.push(btn('Ask now', () => run(r.kind, 'request'), { primary: true, key: `${r.kind}:request` }));
        }
        actions.push(btn('Open settings', () => run(r.kind, 'openSettings'), { key: `${r.kind}:openSettings`, icon: <ExternalLink size={12} /> }));

        const revokeHint =
          (state === 'granted' && !isMac) || r.kind === 'localNetwork'
            ? `To switch it off, use ${isMac ? 'System Settings' : 'your system settings'}.`
            : '';

        return (
          <div
            key={r.kind}
            style={{ padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ color: 'var(--accent)', display: 'grid' }}>{r.icon}</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{r.title}</span>
                <span style={{ fontSize: 11.5, fontWeight: 600, padding: '2px 9px', borderRadius: 999, background: tone.bg, color: tone.fg }}>
                  {lab.text}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>{actions}</div>
            </div>

            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--muted)', maxWidth: '62ch' }}>
              {r.why}
            </p>

            {(note[r.kind] || revokeHint) && (
              <p style={{ margin: 0, fontSize: 12, color: note[r.kind] ? 'var(--text)' : 'var(--muted)' }}>
                {note[r.kind] || revokeHint}
              </p>
            )}
          </div>
        );
      })}

      {/* Location: explained here because people expect to find it, but it is never requested. */}
      <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ color: 'var(--accent)', display: 'grid' }}><MapPin size={16} /></span>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Location</span>
          <span style={{ fontSize: 11.5, fontWeight: 600, padding: '2px 9px', borderRadius: 999, background: TONE.idle.bg, color: TONE.idle.fg }}>
            Never requested
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--muted)', maxWidth: '66ch' }}>
          FantasyFlix does not ask for your location. To show films and series that are popular in your country on the
          home banner (more Indian titles in India, more US titles in the US), it reads the region set in your system
          under Language &amp; Region, which needs no permission. If that is not set, or you turn it off under
          Recommendations, you simply see the standard worldwide picks from TMDB.
        </p>
      </div>

      <div style={{ padding: '14px 20px', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span style={{ color: 'var(--accent)', display: 'grid', marginTop: 1 }}><ShieldCheck size={15} /></span>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--muted)', maxWidth: '70ch' }}>
          Streaming servers can never ask for permissions. FantasyFlix blocks every request from them, so nothing
          appears while you watch. It does not use Bluetooth or notifications, and never asks for them.
        </p>
      </div>
    </>
  );
}
