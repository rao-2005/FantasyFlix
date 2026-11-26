/**
 * Counts the Firestore operations this app makes, until usageBudget.ts reports them to the shared
 * daily total. Imports nothing, so firestoreRest.ts can feed it.
 */
export interface Usage { reads: number; writes: number; deletes: number }

const STORAGE_KEY = 'ff_usage_pending';
const none = (): Usage => ({ reads: 0, writes: 0, deletes: 0 });

/** Server time minus this computer's time, so a wrong clock cannot pick the wrong quota day. */
let clockOffsetMs = 0;
let exhausted = false;

export const serverNow = (): number => Date.now() + clockOffsetMs;

/** Firestore's daily quota resets at midnight Pacific time. */
const pacificDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const quotaDay = (at: number = serverNow()): string => pacificDate.format(at);

/** Unreported operations, kept across restarts but only for the day they happened. */
function load(): Usage & { day: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && saved.day === quotaDay()) return saved;
  } catch { /* start from nothing */ }
  return { day: quotaDay(), ...none() };
}

function save(usage: Usage & { day: string }) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(usage)); } catch { /* counted next time */ }
}

export function recordUsage(delta: Partial<Usage>) {
  const pending = load();
  pending.reads += delta.reads ?? 0;
  pending.writes += delta.writes ?? 0;
  pending.deletes += delta.deletes ?? 0;
  save(pending);
}

/** Remove and return up to `max` of each unreported count. */
export function takeUsage(max: number): Usage {
  const pending = load();
  const taken: Usage = {
    reads: Math.min(pending.reads, max),
    writes: Math.min(pending.writes, max),
    deletes: Math.min(pending.deletes, max),
  };
  save({ day: pending.day, reads: pending.reads - taken.reads, writes: pending.writes - taken.writes, deletes: pending.deletes - taken.deletes });
  return taken;
}

/** Note what a response says about the server's clock and quota. */
export function noteResponse(res: Response) {
  const date = Date.parse(res.headers.get('date') ?? '');
  if (Number.isFinite(date)) {
    const offset = date - Date.now();
    clockOffsetMs = Math.abs(offset) > 60_000 ? offset : 0;
  }
  if (res.status === 429) exhausted = true;
}

/** True once after Firestore has refused a request because the quota is used up. */
export function takeExhausted(): boolean {
  const was = exhausted;
  exhausted = false;
  return was;
}
