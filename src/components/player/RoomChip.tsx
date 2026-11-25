import React, { useEffect, useState } from 'react';
import { Users, Copy, Check, Phone, Mic, MicOff, Video, VideoOff, LogOut } from 'lucide-react';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { useCallStore } from '../../store/callStore';
import { menuRefTopRight } from './playerMotion';

/**
 * Watch party control for the Projector top bar. One chip replaces the "created" toast, the
 * floating voice pill and the red Leave button: it shows the room and who is in it, and its
 * panel holds the code, voice chat and leave.
 */
interface Props {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onCreate: () => void;
}

const ROW: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 12px',
  borderRadius: 8, border: 'none', background: 'transparent', color: '#F3F1FA',
  fontSize: 13.5, cursor: 'pointer', textAlign: 'left',
};

export const RoomChip: React.FC<Props> = ({ open, onToggle, onClose, onCreate }) => {
  const roomId = useWatchPartyStore(s => s.roomId);
  const leaveRoom = useWatchPartyStore(s => s.leaveRoom);
  const call = useCallStore();
  const [copied, setCopied] = useState(false);

  useEffect(() => { if (!open) setCopied(false); }, [open]);

  if (!roomId) {
    return (
      <button className="player-glass-btn player-room-btn" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
        title="Start watch party" aria-label="Start watch party" onClick={onCreate}>
        <Users size={16} />
      </button>
    );
  }

  const inCall = call.status === 'connected';
  const here = call.peers.length + 1;
  const copy = async () => {
    try { await navigator.clipboard.writeText(roomId); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
  };

  return (
    <div style={{ position: 'relative' }} onMouseDown={e => e.stopPropagation()}>
      <button className="player-glass-btn" aria-expanded={open} aria-label={`Room ${roomId}`} onClick={onToggle}
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', whiteSpace: 'nowrap' }}>
        <Users size={16} />
        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>Room {roomId}</span>
        <span style={{ opacity: 0.6, fontSize: 12.5 }}>{here} here</span>
      </button>

      {open && (
        <div
          ref={menuRefTopRight}
          className="player-dropdown-glass"
          onClick={e => e.stopPropagation()}
          style={{ top: 48, right: 0, minWidth: 250, padding: 8 }}
        >
          <div style={{ padding: '8px 12px 10px' }}>
            <div style={{ fontSize: 12.5, color: '#8D88A3' }}>Share this code to invite people</div>
            <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 26, fontWeight: 600, letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
              {roomId}
            </div>
          </div>
          <button className="player-dropdown-item" style={ROW} onClick={copy}>
            {copied ? <Check size={16} color="#8B5CF7" /> : <Copy size={16} />}
            {copied ? 'Copied' : 'Copy code'}
          </button>

          {/* Voice/video chat is dev-build only; production watch party is sync-only. */}
          {import.meta.env.DEV && (!inCall ? (
            <div style={{ ...ROW, cursor: 'default', color: '#8D88A3' }}>
              {call.status === 'error' ? 'Chat unavailable' : 'Connecting chat…'}
            </div>
          ) : !call.voiceOn ? (
            <button className="player-dropdown-item" style={ROW} onClick={() => call.enableVoice()}>
              <Phone size={16} /> Join voice chat
            </button>
          ) : (
            <>
              <button className="player-dropdown-item" style={ROW} onClick={call.toggleMic}>
                {call.micOn ? <Mic size={16} /> : <MicOff size={16} color="#f87171" />}
                {call.micOn ? 'Mute microphone' : 'Unmute microphone'}
              </button>
              <button className="player-dropdown-item" style={{ ...ROW, opacity: call.videoAllowed || call.camOn ? 1 : 0.4 }} onClick={call.toggleCamera}>
                {call.camOn ? <Video size={16} /> : <VideoOff size={16} />}
                {call.camOn ? 'Turn camera off' : 'Turn camera on'}
              </button>
            </>
          ))}
          {import.meta.env.DEV && call.error && <div style={{ padding: '4px 12px', fontSize: 12, color: '#fca5a5' }}>{call.error}</div>}

          <div style={{ height: 1, background: 'rgba(243,241,250,0.14)', margin: '6px 4px' }} />
          <button className="player-dropdown-item" style={{ ...ROW, color: '#f87171' }} onClick={() => { onClose(); leaveRoom(); }}>
            <LogOut size={16} /> Leave room
          </button>
        </div>
      )}
    </div>
  );
};
