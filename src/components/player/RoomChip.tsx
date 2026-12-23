import React, { useEffect, useState } from 'react';
import { Users, Copy, Check, Phone, Mic, MicOff, Video, VideoOff, LogOut } from 'lucide-react';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { useCallStore } from '../../store/callStore';
import { menuRefTopRight } from './playerMotion';
import './roomChip.css';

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
  display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 10, width: '100%', padding: '9px 12px',
  borderRadius: 8, border: 'none', background: 'transparent', color: '#F3F1FA',
  fontSize: 13.5, cursor: 'pointer', textAlign: 'left',
};

export const RoomChip: React.FC<Props> = ({ open, onToggle, onClose, onCreate }) => {
  const roomId = useWatchPartyStore(s => s.roomId);
  const creating = useWatchPartyStore(s => s.creating);
  const leaveRoom = useWatchPartyStore(s => s.leaveRoom);
  const call = useCallStore();
  const [copied, setCopied] = useState(false);

  useEffect(() => { if (!open) setCopied(false); }, [open]);

  const inCall = call.status === 'connected';
  const here = call.peers.length + 1;
  const copy = async () => {
    if (!roomId) return;
    try { await navigator.clipboard.writeText(roomId); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
  };

  return (
    <div style={{ position: 'relative' }} onMouseDown={e => e.stopPropagation()}>
      {/* One button for all three states, so remote and keyboard focus stays on it while the room is made. */}
      <button
        className={`player-glass-btn${roomId ? '' : ' player-room-btn'}`}
        aria-expanded={open && (creating || !!roomId)}
        aria-busy={creating}
        aria-label={roomId ? `Room ${roomId}` : creating ? 'Creating your room' : 'Start watch party'}
        title={roomId || creating ? undefined : 'Start watch party'}
        onClick={roomId || creating ? onToggle : onCreate}
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', whiteSpace: 'nowrap' }}
      >
        {creating && !roomId ? <span className="room-ring" aria-hidden /> : <Users size={16} />}
        {roomId && (
          <>
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>Room {roomId}</span>
            <span style={{ opacity: 0.6, fontSize: 12.5 }}>{here} here</span>
          </>
        )}
      </button>

      {open && (creating || roomId) && (
        <div
          ref={menuRefTopRight}
          className="player-dropdown-glass"
          onClick={e => e.stopPropagation()}
          style={{ top: 48, right: 0, minWidth: 250, padding: 8 }}
        >
          <div style={{ padding: '8px 12px 10px' }}>
            <div role="status" style={{ fontSize: 12.5, color: '#8D88A3' }}>
              {roomId ? 'Share this code to invite people' : 'Creating your room…'}
            </div>
            {/* Six places wait in a wave, then the digits of the code rise into them. */}
            <div className="room-code" aria-label={roomId ? `Room code ${roomId}` : undefined}>
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className="room-slot" style={{ ['--i' as any]: i }} aria-hidden>
                  {roomId ? <span className="room-digit">{roomId[i]}</span> : <span className="room-dot" />}
                </span>
              ))}
            </div>
          </div>
          {roomId && <>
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
            <LogOut size={16} /> Exit room
          </button>
          </>}
        </div>
      )}
    </div>
  );
};
