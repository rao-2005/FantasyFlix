/**
 * Global Debug Log — shared across the entire app.
 *
 * Any module can call `debugLog('message')` to push a log entry.
 * The DebugOverlay subscribes to changes and re-renders.
 */

type Listener = (logs: string[]) => void;

const MAX_LOGS = 40;
let _logs: string[] = [];
const _listeners = new Set<Listener>();

export function debugLog(msg: string) {
  const ts = Date.now();
  const entry = `${ts}: ${msg}`;
  _logs = [entry, ..._logs].slice(0, MAX_LOGS);
  _listeners.forEach(fn => fn(_logs));
}

export function getDebugLogs(): string[] {
  return _logs;
}

export function subscribeDebugLogs(fn: Listener): () => void {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
