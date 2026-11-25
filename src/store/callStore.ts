import { create } from 'zustand';
import { CallManager, CallSnapshot } from '../utils/callManager';

interface CallState extends CallSnapshot {
  join: (roomId: string, name: string, opts?: { voice?: boolean }) => Promise<boolean>;
  enableVoice: () => Promise<boolean>;
  leave: () => Promise<void>;
  toggleMic: () => void;
  toggleCamera: () => Promise<void>;
  clearError: () => void;
}

const initial: CallSnapshot = {
  status: 'idle', error: null, selfId: null, localStream: null,
  micOn: false, camOn: false, videoAllowed: true, voiceOn: false, peers: [],
};

let manager: CallManager | null = null;

export const useCallStore = create<CallState>((set, get) => {
  const getManager = () => {
    if (!manager) {
      manager = new CallManager(
        {
          RTCPeerConnection: window.RTCPeerConnection,
          mediaDevices: navigator.mediaDevices,
          MediaStream: window.MediaStream,
        },
        (snap) => set(snap)
      );
    }
    return manager;
  };

  return {
    ...initial,
    join: (roomId, name, opts) => getManager().join(roomId, name, opts),
    enableVoice: () => getManager().enableVoice(),
    leave: () => getManager().leave(),
    toggleMic: () => getManager().setMic(!get().micOn),
    toggleCamera: async () => { await getManager().setCamera(!get().camOn); },
    clearError: () => set({ error: null }),
  };
});
