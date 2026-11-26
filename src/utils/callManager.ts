/**
 * Mesh P2P voice/video call manager (no media server).
 *
 * - Media flows directly between peers over WebRTC (STUN for NAT traversal).
 * - Signaling (offer / answer / ICE) goes through Firestore REST by polling,
 *   the same transport the watch party already uses.
 * - Newcomer always sends the offers (no glare). Audio + video transceivers are
 *   created up front, so toggling the camera is a `replaceTrack`, never a renegotiation.
 *
 * This file is platform-agnostic: pass the WebRTC bindings in (browser globals on
 * desktop/PWA, `react-native-webrtc` on phone). Keep the desktop and phone copies identical.
 */

import { setDocument, deleteDocument, queryDocuments } from './firestoreRest';
import { controlBus } from './controlBus';

// ─── Tunables ────────────────────────────────────────────────────────────────
/** Hard cap on participants per room (mesh cost grows as N·(N-1)). */
export const MAX_PARTICIPANTS = 8;
/** Video is only offered while the room is at or below this size. */
export const MAX_VIDEO_PARTICIPANTS = 4;

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  // Add a TURN server here if some users can't connect (symmetric NAT / mobile carriers):
  // { urls: 'turn:YOUR_TURN_HOST:3478', username: '...', credential: '...' },
];

const PEERS_COLLECTION = 'callPeers';
const SIGNALS_COLLECTION = 'callSignals';
const HEARTBEAT_MS = 30_000;
const STALE_MS = 75_000;
const FAST_POLL_MS = 1500;
// Once nothing is being negotiated, only a newcomer's offer is awaited.
const IDLE_POLL_MS = 10_000;
const FAST_WINDOW_MS = 30_000;

// ─── Types ───────────────────────────────────────────────────────────────────
export interface WebRTCImpl {
  RTCPeerConnection: any;
  RTCSessionDescription?: any;
  RTCIceCandidate?: any;
  mediaDevices: any;
  MediaStream: any;
}

export interface CallPeer {
  id: string;
  name: string;
  stream: any | null;
  micOn: boolean;
  camOn: boolean;
  state: 'connecting' | 'connected' | 'failed';
}

export interface CallSnapshot {
  status: 'idle' | 'joining' | 'connected' | 'error';
  error: string | null;
  selfId: string | null;
  localStream: any | null;
  micOn: boolean;
  camOn: boolean;
  videoAllowed: boolean;
  voiceOn: boolean;
  peers: CallPeer[];
}

type Listener = (s: CallSnapshot) => void;

interface PeerEntry {
  id: string;
  name: string;
  pc: any;
  stream: any | null;
  micOn: boolean;
  camOn: boolean;
  state: CallPeer['state'];
  pendingIce: any[];
  outIce: any[];
  iceTimer: ReturnType<typeof setTimeout> | null;
  remoteSet: boolean;
  videoSender: any | null;
  audioSender: any | null;
  dc: any | null;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
}

const rand = () => Math.random().toString(36).slice(2, 10);

export class CallManager {
  private rtc: WebRTCImpl;
  private listener: Listener;

  private roomId: string | null = null;
  private selfId: string | null = null;
  private selfName = '';
  private peers = new Map<string, PeerEntry>();
  private seenSignals = new Set<string>();

  private localStream: any | null = null;
  private videoTrack: any | null = null;
  private micOn = false;
  private voiceOn = false;
  private camOn = false;
  private status: CallSnapshot['status'] = 'idle';
  private error: string | null = null;

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private joinedAt = 0;
  private polling = false;

  constructor(rtc: WebRTCImpl, listener: Listener) {
    this.rtc = rtc;
    this.listener = listener;
  }

  // ── Snapshot ──────────────────────────────────────────────────────────────
  private emit() {
    this.listener(this.snapshot());
  }

  snapshot(): CallSnapshot {
    const total = this.peers.size + 1;
    return {
      status: this.status,
      error: this.error,
      selfId: this.selfId,
      localStream: this.localStream,
      micOn: this.micOn,
      camOn: this.camOn,
      videoAllowed: total <= MAX_VIDEO_PARTICIPANTS,
      voiceOn: this.voiceOn,
      peers: [...this.peers.values()].map(p => ({
        id: p.id, name: p.name, stream: p.stream, micOn: p.micOn, camOn: p.camOn, state: p.state,
      })),
    };
  }

  // ── Join / leave ──────────────────────────────────────────────────────────
  /**
   * Join the room's peer mesh. Data-only by default (instant watch-party sync, no mic prompt);
   * call enableVoice() to start talking. Pass { voice: true } to turn the mic on right away.
   */
  async join(roomId: string, name: string, opts: { voice?: boolean } = {}): Promise<boolean> {
    if (this.status === 'joining' || this.status === 'connected') return true;
    this.status = 'joining';
    this.error = null;
    this.emit();

    this.localStream = new this.rtc.MediaStream();
    this.voiceOn = false;
    if (opts.voice) {
      const ok = await this.captureMic();
      if (!ok) { this.localStream = null; return false; }
    }

    this.roomId = roomId;
    this.selfId = rand();
    this.selfName = name || 'Guest';
    this.joinedAt = Date.now();
    this.camOn = false;

    // 2. Check room size, then announce presence
    const existing = (await this.livePeers()).filter(p => p.peerId !== this.selfId);
    if (existing.length + 1 > MAX_PARTICIPANTS) {
      this.cleanupLocal();
      return this.fail(`Call is full (max ${MAX_PARTICIPANTS} people)`);
    }
    await this.writePresence();
    this.heartbeat = setInterval(() => this.writePresence(), HEARTBEAT_MS);

    // 3. Newcomer offers to everyone already present
    for (const p of existing) {
      await this.connectTo(p.peerId, p.name, true);
    }

    this.status = 'connected';
    controlBus.setSender((m) => this.sendControl(m));
    this.emit();
    this.schedulePoll();
    return true;
  }

  private async captureMic(): Promise<boolean> {
    try {
      const s = await this.rtc.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      const track = s.getAudioTracks()[0];
      this.localStream?.addTrack(track);
      this.voiceOn = true;
      this.micOn = true;
      for (const p of this.peers.values()) {
        try { await p.audioSender?.replaceTrack(track); } catch {}
      }
      return true;
    } catch (e: any) {
      this.fail(e?.name === 'NotAllowedError' ? 'Microphone permission denied' : 'Could not access microphone');
      return false;
    }
  }

  /** Turn the microphone on (asks for permission the first time). */
  async enableVoice(): Promise<boolean> {
    if (this.voiceOn) return true;
    const ok = await this.captureMic();
    if (ok) { this.error = null; this.broadcastState(); }
    this.emit();
    return ok;
  }

  /** Send a control message to every connected peer over data channels. */
  sendControl(msg: any) {
    const raw = JSON.stringify(msg);
    for (const p of this.peers.values()) {
      try { if (p.dc?.readyState === 'open') p.dc.send(raw); } catch {}
    }
  }

  private wireDataChannel(entry: PeerEntry, dc: any) {
    entry.dc = dc;
    dc.onmessage = (ev: any) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg?.t === 'peer') {
          entry.micOn = msg.mic ?? entry.micOn;
          entry.camOn = msg.cam ?? entry.camOn;
          this.emit();
        } else {
          controlBus.emit(msg);
        }
      } catch {}
    };
  }

  async leave() {
    if (!this.roomId || !this.selfId) {
      this.reset();
      return;
    }
    const room = this.roomId;
    const self = this.selfId;
    for (const id of [...this.peers.keys()]) {
      await this.sendSignal(id, 'bye', {});
    }
    deleteDocument(PEERS_COLLECTION, `${room}_${self}`).catch(() => {});
    this.reset();
  }

  private fail(msg: string): false {
    this.status = 'error';
    this.error = msg;
    this.emit();
    return false;
  }

  private cleanupLocal() {
    try { this.localStream?.getTracks().forEach((t: any) => t.stop()); } catch {}
    try { this.videoTrack?.stop(); } catch {}
    this.localStream = null;
    this.videoTrack = null;
  }

  private reset() {
    controlBus.setSender(null);
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.pollTimer = null;
    this.heartbeat = null;
    for (const p of this.peers.values()) this.closePeer(p, false);
    this.peers.clear();
    this.seenSignals.clear();
    this.cleanupLocal();
    this.roomId = null;
    this.selfId = null;
    this.status = 'idle';
    this.error = null;
    this.camOn = false;
    this.voiceOn = false;
    this.micOn = false;
    this.emit();
  }

  // ── Mic / camera ──────────────────────────────────────────────────────────
  setMic(on: boolean) {
    if (!this.voiceOn) { this.enableVoice(); return; }
    this.micOn = on;
    this.localStream?.getAudioTracks().forEach((t: any) => { t.enabled = on; });
    this.broadcastState();
    this.emit();
  }

  async setCamera(on: boolean): Promise<boolean> {
    if (on) {
      if (this.peers.size + 1 > MAX_VIDEO_PARTICIPANTS) {
        this.error = `Video is limited to ${MAX_VIDEO_PARTICIPANTS} people — audio only`;
        this.emit();
        return false;
      }
      try {
        const s = await this.rtc.mediaDevices.getUserMedia({
          video: { width: 480, height: 360, frameRate: 24, facingMode: 'user' },
          audio: false,
        });
        this.videoTrack = s.getVideoTracks()[0];
      } catch {
        this.error = 'Could not access camera';
        this.emit();
        return false;
      }
      try { this.localStream?.addTrack(this.videoTrack); } catch {}
    } else {
      try { this.localStream?.removeTrack(this.videoTrack); } catch {}
      try { this.videoTrack?.stop(); } catch {}
      this.videoTrack = null;
    }
    this.camOn = on;
    for (const p of this.peers.values()) this.attachVideo(p);
    this.broadcastState();
    this.emit();
    return true;
  }

  private attachVideo(p: PeerEntry) {
    try { p.videoSender?.replaceTrack(this.videoTrack ?? null); } catch {}
  }

  // ── Peer connections ──────────────────────────────────────────────────────
  private async connectTo(peerId: string, name: string, initiator: boolean): Promise<PeerEntry> {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new this.rtc.RTCPeerConnection({ iceServers: ICE_SERVERS });
    const entry: PeerEntry = {
      id: peerId, name, pc, stream: null, micOn: true, camOn: false, state: 'connecting',
      pendingIce: [], outIce: [], iceTimer: null, remoteSet: false, videoSender: null, audioSender: null, dc: null, disconnectTimer: null,
    };
    this.peers.set(peerId, entry);

    // Audio + video transceivers up front → camera toggle never needs renegotiation.
    // Only the offerer creates them. The answerer must NOT: transceivers made with addTransceiver
    // are not matched to the offer's m-lines, so its tracks would go out on unused extra lines and
    // the offerer would never receive its audio/video. The answerer binds to the offered
    // transceivers after setRemoteDescription instead (see bindAnswererSenders).
    if (initiator) {
      const audioTrack = this.localStream?.getAudioTracks()[0];
      const aTrans = pc.addTransceiver('audio', { direction: 'sendrecv' });
      entry.audioSender = aTrans.sender;
      if (audioTrack) { try { await aTrans.sender.replaceTrack(audioTrack); } catch {} }
      const vTrans = pc.addTransceiver('video', { direction: 'sendrecv' });
      entry.videoSender = vTrans.sender;
      if (this.videoTrack) { try { await vTrans.sender.replaceTrack(this.videoTrack); } catch {} }
    }

    if (initiator) this.wireDataChannel(entry, pc.createDataChannel('ctl'));
    else pc.ondatachannel = (ev: any) => this.wireDataChannel(entry, ev.channel);

    pc.ontrack = (ev: any) => {
      // Tracks added through transceivers carry no stream, so collect them into one per peer
      let stream = ev.streams?.[0] ?? entry.stream;
      if (!stream) stream = new this.rtc.MediaStream();
      if (!stream.getTracks().some((t: any) => t.id === ev.track.id)) stream.addTrack(ev.track);
      entry.stream = stream;
      this.emit();
    };
    pc.onicecandidate = (ev: any) => {
      if (!ev.candidate) return;
      entry.outIce.push(ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
      if (!entry.iceTimer) {
        entry.iceTimer = setTimeout(() => {
          entry.iceTimer = null;
          const batch = entry.outIce.splice(0);
          if (batch.length) this.sendSignal(peerId, 'ice', batch);
        }, 300);
      }
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (entry.disconnectTimer) { clearTimeout(entry.disconnectTimer); entry.disconnectTimer = null; }
      if (st === 'connected') entry.state = 'connected';
      else if (st === 'failed' || st === 'closed') entry.state = 'failed';
      else if (st === 'disconnected') {
        // Often recovers by itself; drop it if it does not
        entry.disconnectTimer = setTimeout(() => this.dropPeer(peerId), 15_000);
      }
      this.emit();
    };

    if (initiator) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.sendSignal(peerId, 'offer', {
        sdp: pc.localDescription?.sdp ?? offer.sdp, type: 'offer', name: this.selfName,
        mic: this.micOn, cam: this.camOn,
      });
    }
    this.emit();
    return entry;
  }

  /** Answerer side: attach our tracks to the transceivers created from the remote offer. */
  private async bindAnswererSenders(entry: PeerEntry) {
    for (const t of entry.pc.getTransceivers?.() ?? []) {
      const kind = t.receiver?.track?.kind;
      try { t.direction = 'sendrecv'; } catch {}
      if (kind === 'audio') {
        entry.audioSender = t.sender;
        const track = this.localStream?.getAudioTracks()[0];
        if (track) { try { await t.sender.replaceTrack(track); } catch {} }
      } else if (kind === 'video') {
        entry.videoSender = t.sender;
        if (this.videoTrack) { try { await t.sender.replaceTrack(this.videoTrack); } catch {} }
      }
    }
  }

  private closePeer(p: PeerEntry, notify = true) {
    if (p.iceTimer) clearTimeout(p.iceTimer);
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    try { p.pc.close(); } catch {}
    if (notify) this.emit();
  }

  private dropPeer(peerId: string) {
    const p = this.peers.get(peerId);
    if (!p) return;
    this.closePeer(p, false);
    this.peers.delete(peerId);
    this.emit();
  }

  private broadcastState() {
    // Instant over data channels, Firestore signal as fallback
    const raw = JSON.stringify({ t: 'peer', mic: this.micOn, cam: this.camOn });
    for (const p of this.peers.values()) {
      try { if (p.dc?.readyState === 'open') p.dc.send(raw); } catch {}
    }
    for (const id of this.peers.keys()) {
      this.sendSignal(id, 'state', { mic: this.micOn, cam: this.camOn });
    }
  }

  // ── Firestore signaling ───────────────────────────────────────────────────
  private async writePresence() {
    if (!this.roomId || !this.selfId) return;
    await setDocument(PEERS_COLLECTION, `${this.roomId}_${this.selfId}`, {
      roomId: this.roomId, peerId: this.selfId, name: this.selfName, ts: Date.now(),
    });
  }

  private async livePeers(): Promise<Array<{ peerId: string; name: string }>> {
    if (!this.roomId) return [];
    const docs = await queryDocuments(PEERS_COLLECTION, [{ field: 'roomId', op: 'EQUAL', value: this.roomId }]);
    const now = Date.now();
    return docs
      .map(d => d.data as any)
      .filter(d => d && d.peerId && now - (d.ts || 0) < STALE_MS)
      .map(d => ({ peerId: d.peerId as string, name: (d.name as string) || 'Guest' }));
  }

  private async sendSignal(to: string, kind: 'offer' | 'answer' | 'ice' | 'state' | 'bye', data: any) {
    if (!this.roomId || !this.selfId) return;
    const id = `${Date.now()}_${rand()}`;
    await setDocument(SIGNALS_COLLECTION, id, {
      roomId: this.roomId, from: this.selfId, to, kind, data: JSON.stringify(data), ts: Date.now(),
    });
  }

  private schedulePoll() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.status === 'idle') return;
    const negotiating = [...this.peers.values()].some(p => p.state === 'connecting');
    const fast = negotiating || Date.now() - this.joinedAt < FAST_WINDOW_MS;
    this.pollTimer = setTimeout(() => this.poll(), fast ? FAST_POLL_MS : IDLE_POLL_MS);
  }

  private async poll() {
    if (this.polling || !this.roomId || !this.selfId) return;
    this.polling = true;
    try {
      const docs = await queryDocuments(SIGNALS_COLLECTION, [
        { field: 'roomId', op: 'EQUAL', value: this.roomId },
        { field: 'to', op: 'EQUAL', value: this.selfId },
      ]);
      docs.sort((a, b) => ((a.data as any)?.ts ?? 0) - ((b.data as any)?.ts ?? 0));
      for (const d of docs) {
        if (this.seenSignals.has(d.id)) continue;
        this.seenSignals.add(d.id);
        deleteDocument(SIGNALS_COLLECTION, d.id).catch(() => {});
        try {
          await this.handleSignal(d.data as any);
        } catch (e) {
          console.warn('[Call] signal error', e);
        }
      }
    } finally {
      this.polling = false;
      this.schedulePoll();
    }
  }

  private async handleSignal(sig: { from: string; kind: string; data: string }) {
    const data = JSON.parse(sig.data || '{}');
    const from = sig.from;

    if (sig.kind === 'offer') {
      if (this.peers.size + 1 >= MAX_PARTICIPANTS && !this.peers.has(from)) return; // room full
      const entry = await this.connectTo(from, data.name || 'Guest', false);
      entry.name = data.name || entry.name;
      entry.micOn = data.mic ?? true;
      entry.camOn = data.cam ?? false;
      await entry.pc.setRemoteDescription(this.desc(data));
      entry.remoteSet = true;
      await this.bindAnswererSenders(entry);
      await this.flushIce(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await this.sendSignal(from, 'answer', {
        sdp: entry.pc.localDescription?.sdp ?? answer.sdp, type: 'answer',
        name: this.selfName, mic: this.micOn, cam: this.camOn,
      });
      this.emit();
      return;
    }

    const entry = this.peers.get(from);
    if (!entry) return;

    if (sig.kind === 'answer') {
      entry.name = data.name || entry.name;
      entry.micOn = data.mic ?? true;
      entry.camOn = data.cam ?? false;
      await entry.pc.setRemoteDescription(this.desc(data));
      entry.remoteSet = true;
      await this.flushIce(entry);
      this.emit();
    } else if (sig.kind === 'ice') {
      const list: any[] = Array.isArray(data) ? data : [];
      for (const c of list) {
        if (entry.remoteSet) await this.addIce(entry, c);
        else entry.pendingIce.push(c);
      }
    } else if (sig.kind === 'state') {
      entry.micOn = data.mic ?? entry.micOn;
      entry.camOn = data.cam ?? entry.camOn;
      this.emit();
    } else if (sig.kind === 'bye') {
      this.dropPeer(from);
    }
  }

  private desc(d: { sdp: string; type: string }) {
    const Ctor = this.rtc.RTCSessionDescription;
    return Ctor ? new Ctor({ sdp: d.sdp, type: d.type }) : { sdp: d.sdp, type: d.type };
  }

  private async addIce(entry: PeerEntry, c: any) {
    try {
      const Ctor = this.rtc.RTCIceCandidate;
      await entry.pc.addIceCandidate(Ctor ? new Ctor(c) : c);
    } catch (e) {
      console.warn('[Call] addIceCandidate failed', e);
    }
  }

  private async flushIce(entry: PeerEntry) {
    const list = entry.pendingIce.splice(0);
    for (const c of list) await this.addIce(entry, c);
  }
}
