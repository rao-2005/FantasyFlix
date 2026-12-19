/**
 * The anime "find a server" race, as a plain engine with no React in it.
 *
 * It follows the same rules as the movie player's race so both feel alike:
 *  - every server starts at once, in priority order; the native layer caps how many hidden
 *    browser windows really run and queues the rest by `priority`,
 *  - the first working server does NOT win outright if a higher-priority one is still pending:
 *    a server the viewer chose or last used is worth a short wait, an arbitrary list-order
 *    one barely any,
 *  - a hard cap from the start of the race, and a final deadline after which the race ends,
 *  - the moment a winner is picked every other extraction is cancelled, so nothing keeps
 *    loading pages in the background while the video plays.
 *
 * It is separate from the movie race because the two have different inputs (embed URLs built
 * from MAL/AniList ids, Sub/Dub) and because a bug fixed in one must not change the other.
 */

import type { AnimeStreamOutcome } from '../api/animeStreamApi';

export type ServerState = 'queued' | 'trying' | 'ok' | 'failed';

export interface RaceServer {
  id: string;
  name: string;
  embedUrl: string;
}

export interface RaceSnapshot {
  states: Record<string, ServerState>;
  done: number;
  total: number;
}

export interface RaceWinner {
  server: RaceServer;
  outcome: Extract<AnimeStreamOutcome, { ok: true }>;
}

export interface RaceOptions {
  servers: RaceServer[];
  /** Servers worth holding a working stream back for (the viewer's pick, or last used). */
  favouredIds?: string[];
  /** How many rows read as "trying" at once; the rest read "queued" until a slot frees. */
  concurrency?: number;
  runId: string;
  refresh?: boolean;
  fetchStream: (server: RaceServer, ctx: { runId: string; priority: number; refresh: boolean }) => Promise<AnimeStreamOutcome>;
  cancelRun: (runId: string) => void;
  onUpdate: (snapshot: RaceSnapshot) => void;
  onWinner: (winner: RaceWinner) => void;
  onAllFailed: () => void;
  /** Tunables, in ms. Defaults match the movie player's. */
  graceMs?: number;
  listGraceMs?: number;
  maxWaitMs?: number;
  deadlineMs?: number;
}

export interface RaceHandle {
  cancel: () => void;
  /** Working servers other than the winner, best first. Lets a failover skip a fresh search. */
  spares: () => RaceWinner[];
}

export function startAnimeRace(options: RaceOptions): RaceHandle {
  const {
    servers, runId, fetchStream, cancelRun, onUpdate, onWinner, onAllFailed,
    refresh = false,
    concurrency = 4,
    graceMs = 3500,
    listGraceMs = 1200,
    maxWaitMs = 12000,
    deadlineMs = 45000,
  } = options;
  const favoured = new Set(options.favouredIds ?? []);

  const states: ServerState[] = servers.map((_, i) => (i < concurrency ? 'trying' : 'queued'));
  const outcomes: Array<Extract<AnimeStreamOutcome, { ok: true }> | undefined> = servers.map(() => undefined);
  const startedAt = Date.now();
  let finished = false;
  let winnerIndex = -1;
  let bestIndex = -1;
  let bestSince = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const snapshot = (): RaceSnapshot => ({
    states: Object.fromEntries(servers.map((s, i) => [s.id, states[i]])),
    done: states.filter((s) => s === 'ok' || s === 'failed').length,
    total: servers.length,
  });
  const publish = () => onUpdate(snapshot());

  function stop() {
    finished = true;
    if (timer) clearTimeout(timer);
    clearTimeout(deadline);
    cancelRun(runId);
  }

  function pick(index: number) {
    if (finished) return;
    winnerIndex = index;
    stop();
    onWinner({ server: servers[index], outcome: outcomes[index]! });
  }

  function evaluate() {
    if (finished) return;
    if (timer) { clearTimeout(timer); timer = undefined; }

    const okIndex = states.findIndex((s) => s === 'ok');
    const pending: number[] = [];
    states.forEach((s, i) => { if (s === 'queued' || s === 'trying') pending.push(i); });

    if (okIndex === -1) {
      if (pending.length === 0) { stop(); onAllFailed(); }
      return;
    }
    if (okIndex !== bestIndex) { bestIndex = okIndex; bestSince = Date.now(); }

    const ahead = pending.filter((i) => i < okIndex);
    if (ahead.length === 0) { pick(okIndex); return; }

    const grace = ahead.some((i) => favoured.has(servers[i].id)) ? graceMs : listGraceMs;
    const remaining = Math.min(grace - (Date.now() - bestSince), maxWaitMs - (Date.now() - startedAt));
    if (remaining <= 0) { pick(okIndex); return; }
    timer = setTimeout(evaluate, remaining);
  }

  const deadline = setTimeout(() => {
    if (finished) return;
    const okIndex = states.findIndex((s) => s === 'ok');
    if (okIndex >= 0) pick(okIndex);
    else { stop(); onAllFailed(); }
  }, deadlineMs);

  function promoteQueued() {
    const trying = states.filter((s) => s === 'trying').length;
    for (let i = 0, free = concurrency - trying; i < states.length && free > 0; i++) {
      if (states[i] === 'queued') { states[i] = 'trying'; free--; }
    }
  }

  if (servers.length === 0) {
    clearTimeout(deadline);
    finished = true;
    queueMicrotask(onAllFailed);
    return { cancel: () => {}, spares: () => [] };
  }

  publish();
  servers.forEach((server, i) => {
    fetchStream(server, { runId, priority: i, refresh }).then((outcome) => {
      // Results that arrive after the race ended are still useful as spares for a failover.
      if (outcome.ok) outcomes[i] = outcome;
      if (finished && winnerIndex !== -1) {
        if (outcome.ok && i !== winnerIndex) states[i] = 'ok';
        return;
      }
      if (finished) return;
      states[i] = outcome.ok ? 'ok' : 'failed';
      promoteQueued();
      publish();
      evaluate();
    });
  });

  return {
    cancel: () => { if (!finished) stop(); },
    spares: () => servers
      .map((server, i) => ({ server, outcome: outcomes[i], i }))
      .filter((x) => x.outcome && x.i !== winnerIndex)
      .map((x) => ({ server: x.server, outcome: x.outcome! })),
  };
}
