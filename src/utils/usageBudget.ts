/**
 * Daily database budget. Firestore's free plan allows 50,000 reads, 20,000 writes and 20,000
 * deletes a day, shared by every user. Each app adds what it used to usage/<Pacific date>, and the
 * same write returns the day's totals. Watch party is by far the heaviest feature, so it is paused
 * early, leaving the rest for the device gate and other basics:
 *
 *   no-new : past BLOCK_NEW_AT, no party can be created or joined; running ones continue
 *   over   : past END_ALL_AT, running parties are ended too
 *
 * Both last until the quota resets. If the total cannot be reached, nothing is blocked.
 */
import { create } from 'zustand';
import { addToCounters } from './firestoreRest';
import { quotaDay, recordUsage, serverNow, takeExhausted, takeUsage, type Usage } from './usageMeter';

export const BLOCK_NEW_AT: Usage = { reads: 30_000, writes: 13_000, deletes: 14_000 };
export const END_ALL_AT: Usage = { reads: 37_500, writes: 16_000, deletes: 17_000 };

/** firestore.rules refuses a larger step than this in one write. */
const MAX_STEP = 5_000;
const STORAGE_KEY = 'ff_usage_level';

export type BudgetLevel = 'open' | 'no-new' | 'over';
const RANK: Record<BudgetLevel, number> = { open: 0, 'no-new': 1, over: 2 };

export const levelFor = (total: Usage): BudgetLevel => {
  const past = (limit: Usage) => total.reads >= limit.reads || total.writes >= limit.writes || total.deletes >= limit.deletes;
  return past(END_ALL_AT) ? 'over' : past(BLOCK_NEW_AT) ? 'no-new' : 'open';
};

function storedLevel(): { day: string; level: BudgetLevel } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && saved.day === quotaDay() && saved.level in RANK) return saved;
  } catch { /* nothing stored */ }
  return { day: quotaDay(), level: 'open' };
}

export const useUsageBudget = create<{ day: string; level: BudgetLevel }>(() => storedLevel());

/** Today's level. Totals only grow, so a level is never lowered before the day changes. */
function raise(level: BudgetLevel): BudgetLevel {
  const current = storedLevel();
  const next = { day: current.day, level: RANK[level] > RANK[current.level] ? level : current.level };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* held in memory */ }
  useUsageBudget.setState(next);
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
