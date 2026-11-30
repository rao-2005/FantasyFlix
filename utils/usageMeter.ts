/**
 * Counts the Firestore operations this app makes, until usageBudget.ts reports them to the shared
 * daily total. Imports nothing but storage, so firestoreRest.ts can feed it.
 *
 * Ported from `src/utils/usageMeter.ts` on the `desktop` branch. Two things differ on phone:
 *
 *  - Storage is AsyncStorage, which has no synchronous read. The counts are therefore held in
 *    memory and written behind; `hydrateUsageMeter()` loads them back once at startup. A count
 *    lost to a kill before the first hydrate only understates today's total, which is the safe
 *    direction (the budget pauses watch party too late rather than too early).
 *  - Hermes does not always ship the full ICU timezone database, so `quotaDay()` cannot simply
 *    trust `Intl`; see `pacificDay` below.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface Usage { reads: number; writes: number; deletes: number }

const STORAGE_KEY = 'ff_usage_pending';
const none = (): Usage => ({ reads: 0, writes: 0, deletes: 0 });

/** Server time minus this phone's time, so a wrong clock cannot pick the wrong quota day. */
let clockOffsetMs = 0;
let exhausted = false;

export const serverNow = (): number => Date.now() + clockOffsetMs;

/**
 * Firestore's daily quota resets at midnight Pacific time.
 *
 * `Intl.DateTimeFormat` with a timeZone is the correct answer and is used whenever it really
 * works. On a Hermes build without full ICU it either throws or quietly ignores the zone and
 * formats in UTC, which would park every device on the wrong quota day for most of the day. So the
 * zone support is proved once against a known instant, and a fixed -08:00 is used otherwise: that
 * is an hour out during Pacific daylight time, which shifts the bucket boundary by an hour and
 * never stops it rolling over.
 */
const PACIFIC_FALLBACK_OFFSET_MS = 8 * 60 * 60 * 1000;

const pacificFormatter: Intl.DateTimeFormat | null = (() => {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    });
    // 2026-01-01T04:00:00Z is 2025-12-31 in Los Angeles. A build that ignores the zone formats it
    // as 2026-01-01 and is rejected here.
    return fmt.format(Date.UTC(2026, 0, 1, 4, 0, 0)) === '2025-12-31' ? fmt : null;
  } catch {
    return null;
  }
})();

function pacificDay(at: number): string {
  if (pacificFormatter) {
    try { return pacificFormatter.format(at); } catch { /* fall through to the fixed offset */ }
  }
  return new Date(at - PACIFIC_FALLBACK_OFFSET_MS).toISOString().slice(0, 10);
}

export const quotaDay = (at: number = serverNow()): string => pacificDay(at);

/** Unreported operations, kept across restarts but only for the day they happened. */
let pending: Usage & { day: string } = { day: quotaDay(), ...none() };
let hydrated = false;

function save() {
  // Write-behind: the counts are authoritative in memory, so a failed write is simply retried by
  // the next recordUsage/takeUsage rather than surfaced.
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(pending)).catch(() => {});
}

/**
 * Load the counts left over from a previous run. Call once at startup, before reportUsage(). Safe
 * to call again; it only ever adds what was stored to what is already in memory.
 */
export async function hydrateUsageMeter(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) || 'null');
    if (saved && saved.day === quotaDay()) {
      pending = {
        day: saved.day,
        reads: (saved.reads || 0) + pending.reads,
        writes: (saved.writes || 0) + pending.writes,
        deletes: (saved.deletes || 0) + pending.deletes,
      };
    }
  } catch { /* start from nothing */ }
}

/** Drop counts belonging to a day that has since rolled over. */
function rollDay() {
  const today = quotaDay();
  if (pending.day !== today) pending = { day: today, ...none() };
}

export function recordUsage(delta: Partial<Usage>) {
  rollDay();
  pending.reads += delta.reads ?? 0;
  pending.writes += delta.writes ?? 0;
  pending.deletes += delta.deletes ?? 0;
  save();
}

/** Remove and return up to `max` of each unreported count. */
export function takeUsage(max: number): Usage {
  rollDay();
  const taken: Usage = {
    reads: Math.min(pending.reads, max),
    writes: Math.min(pending.writes, max),
    deletes: Math.min(pending.deletes, max),
  };
  pending = {
    day: pending.day,
    reads: pending.reads - taken.reads,
    writes: pending.writes - taken.writes,
    deletes: pending.deletes - taken.deletes,
  };
  save();
  return taken;
}

/** Give back counts that could not be reported, so they are not lost. */
export function returnUsage(used: Usage) {
  recordUsage(used);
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
