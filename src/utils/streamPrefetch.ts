/**
 * Server search that starts BEFORE the player opens.
 *
 * The title page and the playing episode ("next episode prep") start the same parallel search the
 * player runs: every enabled server is extracted and probed, in priority order, under one native
 * run id. Nothing here decides which server wins. The player's own race (grace periods,
 * speed/balanced/quality preference, resume order) ADOPTS the entry and reads each server's
 * outcome from it instead of extracting again, so the choice logic exists exactly once.
 *
 * Lifetime: an entry that nobody adopts is cancelled (hidden windows destroyed natively) as soon
 * as its owner goes away, and expires on its own after PREFETCH_MAX_AGE_MS.
 */
import { useEffect, useRef, useState } from 'react';
import { buildEmbedUrl } from '../constants/providers';
import { fetchProviderStream, cancelStreamRun, probeStream, applyProbeOrder } from '../api/streamApi';
import { QUALITY_FIRST_SERVERS, usePlayerPreferencesStore } from '../store/playerPreferencesStore';
import { PROJECTOR_UI } from '../components/player/playerMotion';

const PREFETCH_PARALLEL = 12;          // same as the player: natives queue the sniffers themselves
const PREFETCH_SOLO_MS = 15000;        // a saved/known server runs alone this long before the rest join
const PREFETCH_DEADLINE_MS = 45000;    // same ceiling as the player's own search
const PREFETCH_MAX_AGE_MS = 5 * 60_000; // stream URLs go stale; older results are not adopted

export interface PrefetchOutcome {
  ok: boolean;
  res: any;
  why: string;
  extractMs: number;
  probeMs: number;
  /** Extracted real streams but the native probe could not confirm them (player may still use it). */
  unproven: boolean;
}

export interface PrefetchEntry {
  key: string;
  runId: string;
  total: number;
  done: number;
  state: 'running' | 'done' | 'stopped';
  startedAt: number;
  /** The owner is handing over to the player: its cleanup must not cancel. */
  handoff: boolean;
  /** Outcome promise for one server (undefined if that server was not part of this search). */
  outcome(providerId: string): Promise<PrefetchOutcome> | undefined;
  stop(): void;
  /** The adopting race let go of it: stop shortly, unless a race adopts it again first (dev remounts). */
  release(): void;
  cancelRelease(): void;
  subscribe(fn: () => void): () => void;
}

export interface PrefetchParams {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  season: number;
  episode: number;
  imdbId?: string;
  providers: any[];
  /** Server tried first (saved for this title, else the one that played last). */
  preferredId?: string;
  /** Run `preferredId` alone first (only for a server saved for this very episode/movie). */
  solo?: boolean;
  /** With `solo`: if the first server plays, stop there and do not check the others (next-episode prep). */
  firstOnly?: boolean;
}

export const prefetchKey = (mediaType: string, id: string | number, season: number, episode: number) =>
  mediaType === 'tv' ? `tv|${id}|${season}|${episode}` : `movie|${id}|0|0`;

const entries = new Map<string, PrefetchEntry>();

export function prefetchEnabled(): boolean {
  // Desktop only: the TV build shares this renderer but its sniffers are WebViews on a small box.
  return PROJECTOR_UI && !!(window as any).electronAPI?.stream?.extractStream;
}

export function startPrefetch(p: PrefetchParams): PrefetchEntry | null {
  if (!prefetchEnabled() || !p.tmdbId) return null;
  const key = prefetchKey(p.mediaType, p.tmdbId, p.season, p.episode);
  const existing = entries.get(key);
  if (existing && existing.state !== 'stopped' && Date.now() - existing.startedAt < PREFETCH_MAX_AGE_MS) return existing;
  // One search at a time: a new one replaces whatever else is still being prepared.
  entries.forEach((e) => e.stop());

  let list = p.providers.filter((x) => x.enabled && x.id !== 'vidking');
  if (list.length === 0) return null;
  if (usePlayerPreferencesStore.getState().streamPreference === 'quality') {
    const rank = (x: any) => { const i = QUALITY_FIRST_SERVERS.indexOf(x.id); return i < 0 ? QUALITY_FIRST_SERVERS.length : i; };
    list = [...list].sort((a, b) => rank(a) - rank(b));
  }
  const ordered = p.preferredId
    ? [...list.filter((x) => x.id === p.preferredId), ...list.filter((x) => x.id !== p.preferredId)]
    : list;
  const total = ordered.length;
  const runId = `pre-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const resolvers = new Map<string, (o: PrefetchOutcome) => void>();
  const promises = new Map<string, Promise<PrefetchOutcome>>();
  ordered.forEach((x) => promises.set(x.id, new Promise<PrefetchOutcome>((r) => resolvers.set(x.id, r))));
  const listeners = new Set<() => void>();
  const settled = new Set<string>();
  const okIds = new Set<string>();
  const settle = (pid: string, o: PrefetchOutcome) => {
    if (settled.has(pid)) return;
    settled.add(pid);
    if (o.ok) okIds.add(pid);
    resolvers.get(pid)?.(o);
    entry.done = settled.size;
    if (settled.size >= total && entry.state === 'running') entry.state = 'done';
    listeners.forEach((f) => f());
  };
  const fail = (why: string): PrefetchOutcome => ({ ok: false, res: null, why, extractMs: 0, probeMs: 0, unproven: false });

  let releaseTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = [...ordered];
  const entry: PrefetchEntry = {
    key, runId, total, done: 0, state: 'running', startedAt: Date.now(), handoff: false,
    outcome: (pid) => {
      const i = pending.findIndex((x) => x.id === pid);
      if (i > 0) pending.unshift(...pending.splice(i, 1));   // the player wants this one next
      return promises.get(pid);
    },
    stop: () => {
      if ((entry.state as string) === 'stopped') return;
      const wasRunning = entry.state === 'running';
      entry.state = 'stopped';
      if (entries.get(key) === entry) entries.delete(key);
      if (wasRunning) cancelStreamRun(runId);
      pending.length = 0;
      ordered.forEach((x) => settle(x.id, fail('search stopped')));
    },
    release: () => {
      if (entry.state === 'stopped' || releaseTimer) return;
      releaseTimer = setTimeout(() => { releaseTimer = null; entry.stop(); }, 150);
    },
    cancelRelease: () => { if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; } },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
  entries.set(key, entry);

  const tmdbId = p.tmdbId;
  const runOne = async (prov: any, idx: number) => {
    const template = p.mediaType === 'tv' ? (prov.tvUrl || prov.movieUrl) : prov.movieUrl;
    const embedUrl = buildEmbedUrl(template, { tmdbId, imdbId: p.imdbId, season: p.season, episode: p.episode });
    const t0 = Date.now();
    let res: any;
    try {
      res = await fetchProviderStream({
        providerId: prov.id, tmdbId, type: p.mediaType, season: p.season, episode: p.episode,
        embedUrl, imdbId: p.imdbId, runId, priority: idx,
      });
    } catch (e: any) {
      res = { success: false, error: e?.message || 'Stream extraction error' };
    }
    if ((entry.state as string) === 'stopped') return;
    const extractMs = Date.now() - t0;
    let ok = !!(res && res.success && res.streamUrls && res.streamUrls.length > 0);
    let why = ok ? '' : (res?.error || 'no stream');
    let probeMs = 0;
    let unproven = false;
    if (ok) {
      const pr = await probeStream(res, prov.id === 'vidzee' ? 9000 : undefined);
      probeMs = pr.ms;
      if (!pr.ok) { ok = false; unproven = true; why = `probe failed: ${pr.reason || 'unreachable'}`; }
      else applyProbeOrder(res, pr);
    }
    if ((entry.state as string) === 'stopped') return;
    settle(prov.id, { ok, res, why, extractMs, probeMs, unproven });
  };

  let resolveFirst: () => void = () => {};
  const firstSettled: Promise<void> = p.solo && total > 1
    ? Promise.race([new Promise<void>((r) => { resolveFirst = r; }), new Promise<void>((r) => setTimeout(r, PREFETCH_SOLO_MS))])
    : Promise.resolve();
  let startedCount = 0;
  let skipRest = false;
  const worker = async () => {
    while ((entry.state as string) !== 'stopped') {
      const prov = pending.shift();
      if (!prov) return;
      const idx = startedCount++;
      if (idx > 0) await firstSettled;
      if ((entry.state as string) === 'stopped') return;
      if (skipRest) { settle(prov.id, fail('not needed')); continue; }
      await runOne(prov, ordered.indexOf(prov));
      if (idx === 0) {
        if (p.firstOnly && okIds.has(prov.id)) skipRest = true;
        resolveFirst();
      }
    }
  };
  Array.from({ length: Math.min(PREFETCH_PARALLEL, total) }, () => worker());
  // Bounded like the player's own search; unanswered servers count as failed.
  setTimeout(() => {
    if (entry.state !== 'running') return;
    cancelStreamRun(runId);
    ordered.forEach((x) => settle(x.id, fail('search timed out')));
    entry.state = 'done';
  }, PREFETCH_DEADLINE_MS);
  return entry;
}

/** Player: take over the finished or running search for exactly this title/episode. */
export function adoptPrefetch(key: string): PrefetchEntry | null {
  const e = entries.get(key);
  if (!e) return null;
  if (e.state === 'stopped' || Date.now() - e.startedAt > PREFETCH_MAX_AGE_MS) { e.stop(); return null; }
  e.cancelRelease();
  return e;
}

export function cancelPrefetch(key: string) { entries.get(key)?.stop(); }
export function cancelAllPrefetchExcept(keepKey?: string) {
  entries.forEach((e, k) => { if (k !== keepKey) e.stop(); });
}
export function markPrefetchHandoff(key: string) { const e = entries.get(key); if (e) e.handoff = true; }

/**
 * Title page: run the search while the page is open. Re-targets when the item changes (short
 * debounce so flipping through episodes does not spawn a search per click) and cancels on leave
 * unless the page handed the entry to the player first.
 */
export function usePrefetchSearch(params: PrefetchParams | null): { done: number; total: number; running: boolean } {
  const [, bump] = useState(0);
  const ref = useRef<PrefetchEntry | null>(null);
  const key = params ? prefetchKey(params.mediaType, params.tmdbId, params.season, params.episode) : '';
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const ready = !!params && params.providers.length > 0;
  useEffect(() => {
    if (!key || !ready) return;
    let off: (() => void) | undefined;
    const t = setTimeout(() => {
      const p = paramsRef.current;
      if (!p) return;
      const e = startPrefetch(p);
      ref.current = e;
      if (e) { off = e.subscribe(() => bump((n) => n + 1)); bump((n) => n + 1); }
    }, 250);
    return () => {
      clearTimeout(t);
      off?.();
      const e = ref.current;
      ref.current = null;
      if (e && !e.handoff) e.stop();
    };
  }, [key, ready]);
  const e = ref.current;
  return { done: e?.done ?? 0, total: e?.total ?? 0, running: !!e && e.state === 'running' };
}
