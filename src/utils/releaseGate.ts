/**
 * releaseGate — "is this out yet?" for a movie or a single episode.
 *
 * TMDB lists episodes (and films) long before they air. Playing one started the full parallel
 * server race, which can only ever fail: no server has a file for something that does not exist.
 * The race then burned the usage budget and ended on a generic "no stream found" error, which
 * reads as a broken app rather than "come back on the 11th".
 *
 * So the date is checked first, on the details screen and again in the player (the player can be
 * reached directly — deep link, next-episode, watch-party follow — without passing the details
 * screen), and nothing is searched when the date is still ahead.
 *
 * An unknown/empty date never blocks: TMDB simply omits the field for plenty of released
 * catalogue items, and refusing to play those would be far worse than one wasted search.
 */

/** Midnight UTC of today, the moment anything dated today counts as out. */
function todayUtcMs(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/** Parse a TMDB `YYYY-MM-DD` (or full ISO) date as UTC midnight. NaN when unusable. */
function parseReleaseMs(iso?: string | null): number {
  if (!iso) return NaN;
  const day = String(iso).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  return Date.parse(`${day}T00:00:00Z`);
}

/**
 * True only when the date is known AND still in the future.
 * Released today counts as released.
 */
export function isUnreleased(iso?: string | null): boolean {
  const ms = parseReleaseMs(iso);
  if (Number.isNaN(ms)) return false;
  return ms > todayUtcMs();
}

/** "11 Dec 2026", or '' when there is no usable date. */
export function formatReleaseDate(iso?: string | null): string {
  const ms = parseReleaseMs(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Whole days until release; 0 or less once it is out. */
export function daysUntilRelease(iso?: string | null): number {
  const ms = parseReleaseMs(iso);
  if (Number.isNaN(ms)) return 0;
  return Math.ceil((ms - todayUtcMs()) / 86_400_000);
}

/** "tomorrow" / "in 7 days" — the human half of the message. */
export function releaseCountdown(iso?: string | null): string {
  const d = daysUntilRelease(iso);
  if (d <= 0) return '';
  if (d === 1) return 'tomorrow';
  return `in ${d} days`;
}

/**
 * One sentence for the UI, e.g.
 *   "Episode 9 airs on 11 Dec 2026 (in 7 days)."
 * Returns '' when the thing is already out or has no date.
 */
export function releaseNotice(iso: string | undefined | null, subject: string): string {
  if (!isUnreleased(iso)) return '';
  const when = formatReleaseDate(iso);
  const soon = releaseCountdown(iso);
  return `${subject} ${/^Episode|^S\d/.test(subject) ? 'airs' : 'releases'} on ${when}${soon ? ` (${soon})` : ''}.`;
}
