/**
 * Tiny pub/sub that carries watch-party control messages (play / pause / seek / server / …)
 * over the WebRTC data channels opened by CallManager, so guests react instantly
 * instead of waiting for the next Firestore poll. Firestore stays as the fallback and
 * source of truth for late joiners.
 */
type Handler = (msg: any) => void;

let sender: ((msg: any) => void) | null = null;
const handlers = new Set<Handler>();

export const controlBus = {
  setSender(fn: ((msg: any) => void) | null) { sender = fn; },
  send(msg: any) { try { sender?.(msg); } catch {} },
  subscribe(h: Handler) { handlers.add(h); return () => { handlers.delete(h); }; },
  emit(msg: any) { handlers.forEach(h => { try { h(msg); } catch {} }); },
};
