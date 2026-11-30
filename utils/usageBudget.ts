/**
 * Daily database budget. Firestore's free plan allows 50,000 reads, 20,000 writes and 20,000
 * deletes a day, shared by every user of every platform. Each app adds what it used to
 * usage/<Pacific date>, and the same write returns the day's totals. Watch party is by far the
 * heaviest feature, so it is paused early, leaving the rest for the device gate and other basics:
 *
 *   no-new : past BLOCK_NEW_AT, no party can be created or joined; running ones continue
 *   over   : past END_ALL_AT, running parties are ended too
 *
 * Both last until the quota resets. If the total cannot be reached, nothing is blocked.
 *
 * Ported from `src/utils/usageBudget.ts` on the `desktop` branch; the limits and the
 * usage/<day> document are shared with desktop, TV and the PWA, so they must stay identical.
 */
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { addToCounters } from './firestoreRest';
import {
  hydrateUsageMeter, quotaDay, recordUsage, serverNow, takeExhausted, takeUsage, type Usage,
} from './usageMeter';

export const BLOCK_NEW_AT: Usage = { reads: 30_000, writes: 13_000, deletes: 14_000 };
export const END_ALL_AT: Usage = { reads: 37_500, writes: 16_000, deletes: 17_000 };

/** firestore.rules refuses a larger step than this in one write. */
const MAX_STEP = 5_000;
const STORAGE_KEY = 'ff_usage_level';

export type BudgetLevel = 'open' | 'no-new' | 'over';
const RANK: Record<BudgetLevel, number> = { open: 0, 'no-new': 1, over: 2 };

export const levelFor = (total: Usage): BudgetLevel => {
  const past = (limit: Usage) =>
    total.reads >= limit.reads || total.writes >= limit.writes || total.deletes >= limit.deletes;
  return past(END_ALL_AT) ? 'over' : past(BLOCK_NEW_AT) ? 'no-new' : 'open';
};

export const useUsageBudget = create<{ day: string; level: BudgetLevel }>(() => ({
  day: quotaDay(),
  level: 'open',
}));

/**
 * Load the level this device last saw today, and the unreported counts, from storage. Call once at
 * startup: until it resolves the level reads 'open', which is the same thing a first run sees.
 */
export async function hydrateUsageBudget(): Promise<void> {
  await hydrateUsageMeter();
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) || 'null');
    if (saved && saved.day === quotaDay() && saved.level in RANK) useUsageBudget.setState(saved);
  } catch { /* nothing stored */ }
}

/** Today's level. Totals only grow, so a level is never lowered before the day changes. */
function raise(level: BudgetLevel): BudgetLevel {
  const current = useUsageBudget.getState();
  const today = quotaDay();
  // A new day starts over from whatever the fresh totals say.
  const base: BudgetLevel = current.day === today ? current.level : 'open';
  const next = { day: today, level: RANK[level] > RANK[base] ? level : base };
  useUsageBudget.setState(next);
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  return next.level;
}

let inFlight: Promise<BudgetLevel> | null = null;

/** Add this app's unreported usage to the day's total and return today's level. */
export function reportUsage(): Promise<BudgetLevel> {
  inFlight ??= (async () => {
    const used = takeUsage(MAX_STEP - 1);
    // The report is itself one write.
    const totals = await addToCounters('usage', quotaDay(), { ...used, writes: used.writes + 1 });
    if (!totals) recordUsage(used);
    if (takeExhausted()) return raise('over');
    return raise(totals ? levelFor(totals as unknown as Usage) : 'open');
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/** When today's pause lifts, in the viewer's own time, e.g. "1:30 PM". */
export function resetTimeText(): string {
  const today = quotaDay();
  const quarter = 15 * 60_000;
  let at = Math.ceil(serverNow() / quarter) * quarter;
  while (quotaDay(at) === today) at += quarter;
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export const pausedMessage = (): string =>
  `Watch party is paused to stay within today's server limit. It returns at ${resetTimeText()}.`;
