import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, Phone, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { useCallStore } from '../../store/callStore';
import { useWatchPartyStore } from '../../store/watchPartyStore';
import { MAX_PARTICIPANTS } from '../../utils/callManager';
import { PROJECTOR_UI } from '../player/playerMotion';

function MediaTile({ stream, muted, label, camOn, micOn }: {
  stream: MediaStream | null; muted?: boolean; label: string; camOn: boolean; micOn: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  const showVideo = camOn && !!stream;
  return (
    <div style={{
      position: 'relative', width: 120, height: 90, borderRadius: 12, overflow: 'hidden',
      background: 'rgba(20,20,28,0.85)', border: '1px solid rgba(255,255,255,0.14)', flexShrink: 0,
    }}>
      {/* Always mounted so remote audio plays even when the camera is off */}
      <video
        ref={ref} autoPlay playsInline muted={muted}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: showVideo ? 'block' : 'none', transform: muted ? 'scaleX(-1)' : undefined }}
      />
      {!showVideo && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 28, fontWeight: 600, color: 'var(--accent, #a78bfa)',
        }}>
          {label.charAt(0).toUpperCase()}
        </div>
      )}
      <div style={{
        position: 'absolute', left: 0, right: 0, bottom: 0, padding: '2px 6px', fontSize: 11,
        display: 'flex', alignItems: 'center', gap: 4, color: '#fff',
        background: 'linear-gradient(transparent, rgba(0,0,0,0.75))',
      }}>
        {!micOn && <MicOff size={11} color="#f87171" />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      </div>
    </div>
  );
}

const BTN = (active: boolean, danger = false): React.CSSProperties => ({
  width: 38, height: 38, borderRadius: '50%', border: '1px solid rgba(255,255,255,0.16)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#fff',
  background: danger ? '#dc2626' : active ? 'rgba(255,255,255,0.14)' : 'rgba(239,68,68,0.35)',
});

/** Floating voice/video call controls for an active watch party room. */
export function CallPanel() {
  const roomId = useWatchPartyStore(s => s.roomId);
  const isHost = useWatchPartyStore(s => s.isHost);
  const call = useCallStore();
  const [collapsed, setCollapsed] = useState(false);

  // Auto-join the room's peer mesh (data-only, no mic prompt) so watch-party controls sync instantly
  useEffect(() => {
    if (roomId && useCallStore.getState().status === 'idle') {
      useCallStore.getState().join(roomId, isHost ? 'Host' : `Guest ${Math.floor(Math.random() * 90 + 10)}`);
    }
  }, [roomId, isHost]);

  // Leave the call when the watch party ends or the player closes
  useEffect(() => {
    if (!roomId && useCallStore.getState().status !== 'idle') useCallStore.getState().leave();
  }, [roomId]);
  useEffect(() => () => { useCallStore.getState().leave(); }, []);

  if (!roomId) return null;
  // Voice/video chat is dev-build only; production keeps only the data-only mesh join above
  // (needed for instant play/pause/seek sync via controlBus) with no call UI, mic or camera.
  if (!import.meta.env.DEV) return null;

  const inCall = call.status === 'connected';

  return (
    <div
      onClick={e => e.stopPropagation()}
      style={{
        position: 'absolute', left: 20, bottom: 90, zIndex: 40, maxWidth: '60vw',
        display: 'flex', flexDirection: 'column', gap: 8, WebkitAppRegion: 'no-drag',
      } as any}
    >
      {inCall && call.voiceOn && !collapsed && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <MediaTile stream={call.localStream} muted label="You" camOn={call.camOn} micOn={call.micOn} />
          {call.peers.map(p => (
            <MediaTile key={p.id} stream={p.stream} label={p.name} camOn={p.camOn} micOn={p.micOn} />
          ))}
        </div>
      )}

      {!PROJECTOR_UI && <div style={{
        display: 'flex', alignItems: 'center', gap: 8, padding: 6, borderRadius: 24, width: 'fit-content',
        background: 'rgba(20,20,28,0.75)', border: '1px solid rgba(255,255,255,0.14)', backdropFilter: 'blur(16px)',
      }}>
        {!inCall ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', fontSize: 13, color: '#fff' }}>
            <Loader2 size={15} className="spin" /> {call.status === 'error' ? 'Chat unavailable' : 'Connecting…'}
          </span>
        ) : !call.voiceOn ? (
          <>
            <button
              onClick={() => call.enableVoice()}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderRadius: 20,
                border: 'none', cursor: 'pointer', color: '#fff', fontSize: 13.5, fontWeight: 600,
                background: 'var(--accent, #8b5cf6)',
              }}
            >
              <Phone size={16} /> Join voice chat
            </button>
            <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', padding: '0 8px' }}>
              {call.peers.length + 1} in room
            </span>
          </>
        ) : (
          <>
            <button style={BTN(call.micOn)} onClick={call.toggleMic} title={call.micOn ? 'Mute' : 'Unmute'}>
              {call.micOn ? <Mic size={17} /> : <MicOff size={17} />}
            </button>
            <button
              style={{ ...BTN(call.camOn), opacity: call.videoAllowed || call.camOn ? 1 : 0.4 }}
              onClick={call.toggleCamera}
              title={call.videoAllowed ? (call.camOn ? 'Turn camera off' : 'Turn camera on') : 'Video is limited to small rooms'}
            >
              {call.camOn ? <Video size={17} /> : <VideoOff size={17} />}
            </button>
            <button style={BTN(true)} onClick={() => setCollapsed(v => !v)} title="Show / hide participants">
              {collapsed ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            </button>
            <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', padding: '0 8px' }}>
              {call.peers.length + 1}/{MAX_PARTICIPANTS}
            </span>
          </>
        )}
      </div>}

      {call.error && !PROJECTOR_UI && (
        <div
          onClick={call.clearError}
          style={{ fontSize: 12, color: '#fca5a5', background: 'rgba(0,0,0,0.7)', padding: '6px 10px', borderRadius: 10, width: 'fit-content', cursor: 'pointer' }}
        >
          {call.error}
        </div>
      )}
    </div>
  );
}
