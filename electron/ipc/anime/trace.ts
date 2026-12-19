/**
 * Dev-only step tracing for the anime pipeline.
 *
 * Ported from the sibling anime app's logger. The shared `../logger` only
 * configures electron-log, and the anime code traces each step of a capture or
 * download (which host, which mirror, how long) so a stuck provider can be read
 * off the terminal. In a packaged build every call is a no-op, so nothing here
 * costs anything or leaks a URL into a user's log file.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { app } from 'electron';
import log from '../logger';

const devTerminal = !app.isPackaged && process.env.NODE_ENV !== 'production';
const traces = new AsyncLocalStorage<{ label: string; started: number }>();
let nextTraceId = 0;

/** Reduce any URL in a string to its origin, so logs never carry tokens or paths. */
export function redactLogUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s"'<>]+/gi, (url) => {
    try { return new URL(url).origin; }
    catch { return '[URL]'; }
  });
}

export function withDevTrace<T>(label: string, work: () => Promise<T>): Promise<T> {
  if (!devTerminal) return work();
  return traces.run({ label: `${label} #${++nextTraceId}`, started: performance.now() }, async () => {
    try {
      return await work();
    } catch (error) {
      traceDevStep('Failed', { reason: String(error) });
      throw error;
    }
  });
}

export function traceDevStep(
  message: string,
  fields?: Record<string, string | number | boolean | undefined>,
): void {
  if (!devTerminal) return;
  const trace = traces.getStore();
  const prefix = trace ? `${trace.label} +${Math.round(performance.now() - trace.started)}ms` : 'Anime';
  const details = Object.entries(fields ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? JSON.stringify(redactLogUrls(value)) : value}`)
    .join(' ');
  log.debug(`[${prefix}] ${message}${details ? ` | ${details}` : ''}`);
}
