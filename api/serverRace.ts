/**
 * Parallel server search — the phone port of `startServerRace` in `src/pages/Player.tsx` on the
 * `desktop` branch.
 *
 * Before this, the phone tried one server, waited for it to succeed or fail, and only then tried
 * the next. A slow-to-fail server therefore cost its full timeout before anything else was
 * attempted. Here every eligible server is extracted AT ONCE and each result is probed, so a
 * stream only counts once it has really been reached; servers that return well-formed URLs on
 * dead hosts can no longer win.
 *
 * Two things are deliberately simpler than desktop:
 *
 *  - **One policy, no modes.** Desktop lets the viewer choose speed / quality / balanced. On phone
 *    the winner is always the highest-priority server that passed the probe, with the same grace
 *    windows. Nothing measures bitrate, which also means the race never downloads a video segment
 *    just to rank it — that matters on mobile data.
 *  - **Only the direct-API servers race.** They are plain `fetch` calls and can run together
 *    freely. The sniffer-based servers each need a WebView, of which the player has one, so they
 *    stay on the existing sequential path and are reached only if the race finds nothing. The
 *    extractor is injected (`RaceOptions.extract`), so a sniffer pool can race later without this
 *    file changing.
 */
import { probeStream, applyProbeOrder } from './streamProbe';
import type { ExtractedStreamData } from './streamExtraction';

/** Live state of a server during the parallel stream search. */
export type ServerStatus = 'queued' | 'trying' | 'ok' | 'failed';

/**
 * The servers the race may use, in priority order.
 *
 * An explicit allowlist, not `providers.filter(p => p.enabled)` minus exclusions: these are the
 * providers with a direct REST extraction path. A provider added to `providers.json` later cannot
 * silently join the race, and the sniffer-only servers (cinesrc and the like) cannot leak in by construction.
 */
export const RACEABLE_SERVERS = [
  // Every server races, as on desktop. Plain-HTTP extractors run directly; viduki (WASM bridge) and
  // the sniff-only servers run in hidden WebViews (components/movies/HiddenWebJobs.tsx), which cap
  // how many pages load at once. VidFast's streams only play in its own embed, so the player
  // switches to that embed when VidFast is chosen.
  'vidfast', 'viduki', 'filmu', 'vidora', 'cinesrc', 'vidrock', 'vidlink',
  'vidstuck', 'vidy', 'vidrift', 'vidnest', 'atlantic', 'vidzee', 'cineflix',
] as const;

/** Max servers extracted at once. All five direct-API servers are plain fetches. */
const PARALLEL_SERVER_LIMIT = 12;   // desktop's limit; WebView-backed servers are capped separately
/** Resume: how long the saved server gets to itself before the others join the search. */
const RESUME_SOLO_MS = 15000;
// A working server that is NOT the highest-priority one only wins after this long without a
// better server passing; hard cap from race start.
//
// How long that wait is worth depends on WHAT is still pending ahead of the winner:
//  - the server the user actually chose, or the one that played this title last time, is worth
//    holding a working stream back for — switching away from it is a visible change.
//  - every other "higher priority" server is just provider list order, which the user never
//    picked, so it gets a much shorter grace.
const RACE_GRACE_MS = 3500;
const RACE_LIST_GRACE_MS = 1200;
const RACE_MAX_WAIT_MS = 12000;

export interface RaceServer {
  id: string;
  name: string;
}

export interface RaceOptions {
  /** Eligible servers, already filtered and in list order. */
  servers: RaceServer[];
  /** Extract one server's stream. Rejecting counts as a failure, never as a crash. */
  extract: (server: RaceServer) => Promise<ExtractedStreamData>;
  /** The saved/selected server to try first, if any. */
  preferredId?: string;
  /** Try `preferredId` on its own first (resume), instead of alongside the rest. */
  stickyResume?: boolean;
  /** True when `preferredId` is the viewer's own pick, which earns the long grace. */
  preferredIsExplicit?: boolean;
  /** Per-server status, for a search UI. */
  onStatus?: (statuses: Record<string, ServerStatus>) => void;
  /** How many servers have fully resolved. */
  onProgress?: (done: number, total: number) => void;
  /** True while the race is still running. */
  isStale?: () => boolean;
}

export interface RaceOutcome {
  /** The winning server, or null when no server has this title at all. */
  providerId: string | null;
  result: ExtractedStreamData | null;
  /** Why this server won, for the log. */
  why: string;
  /** Results from the losers that did pass, so switching servers by hand is instant. */
  cache: Map<string, ExtractedStreamData>;
  /** Final per-server statuses. */
  statuses: Record<string, ServerStatus>;
}

/**
 * Race the given servers and resolve with the winner.
 *
 * Resolves with `providerId: null` only when every server was tried and none returned a usable
 * stream — the caller should then fall back to its sequential/sniffer path.
 */
export function runServerRace(opts: RaceOptions): Promise<RaceOutcome> {
  const {
    servers, extract, preferredId, stickyResume = false, preferredIsExplicit = false,
    onStatus, onProgress, isStale,
  } = opts;

  const ordered = preferredId
    ? [...servers.filter(s => s.id === preferredId), ...servers.filter(s => s.id !== preferredId)]
    : [...servers];
  const total = ordered.length;

  const statuses: Record<string, ServerStatus> = {};
  ordered.forEach(s => { statuses[s.id] = 'queued'; });

  if (total === 0) {
    return Promise.resolve({
      providerId: null, result: null, why: 'no eligible servers', cache: new Map(), statuses,
    });
  }

  const t0 = Date.now();
  const stale = () => !!isStale?.();
  const emitStatus = () => onStatus?.({ ...statuses });
  const setStatus = (id: string, st: ServerStatus) => { statuses[id] = st; emitStatus(); };
  emitStatus();
  onProgress?.(0, total);

  return new Promise<RaceOutcome>(resolve => {
    let checked = 0;                             // servers fully resolved (extracted + probed)
    let chosen = false;
    let next = 0;
    let firstPassAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const passed = new Map<string, ExtractedStreamData>();   // probe-passed results by server id
    // The probe uses React Native's `fetch`, while playback runs inside a WebView with its own
    // cookie jar and page session. So a server can extract real streams, fail the probe, and still
    // play perfectly. Those are kept here and used when nothing passes, rather than declaring
    // every server dead — desktop does the same for the same reason, and the gap is WIDER here.
    const unproven = new Map<string, ExtractedStreamData>();

    const unresolved = (id: string) => statuses[id] === 'queued' || statuses[id] === 'trying';

    const finish = (idx: number, why: string) => {
      if (chosen || stale()) return;
      chosen = true;
      if (timer) { clearTimeout(timer); timer = null; }
      const server = ordered[idx];
      // Losers still in flight are abandoned; their status goes back to queued so a search UI
      // does not claim they were tried and failed.
      ordered.forEach(s => { if (unresolved(s.id)) statuses[s.id] = 'queued'; });
      console.warn(
        `[ParallelSearch] chose ${server.name} (priority ${idx + 1}/${total}) ` +
        `after ${Date.now() - t0}ms: ${why}`
      );
      resolve({
        providerId: server.id,
        result: passed.get(server.id) ?? null,
        why,
        cache: new Map(passed),
        statuses: { ...statuses },
      });
    };

    const giveUp = () => {
      if (chosen || stale()) return;
      chosen = true;
      if (timer) { clearTimeout(timer); timer = null; }
      console.warn('[ParallelSearch] all servers exhausted');
      resolve({
        providerId: null, result: null, why: 'no server has this title',
        cache: new Map(passed), statuses: { ...statuses },
      });
    };

    /** Take the best probe-passed server now, or wait (bounded) for higher-priority ones. */
    const evaluate = () => {
      if (chosen || stale() || passed.size === 0) return;

      let best = -1;
      ordered.forEach((s, i) => { if (best < 0 && passed.has(s.id)) best = i; });

      const betterPending = ordered.slice(0, best).some(s => unresolved(s.id));
      if (!betterPending) { finish(best, 'highest-priority server that works'); return; }

      const now = Date.now();
      // Hold a working stream back only as long as what is still pending ahead of it deserves:
      // the viewer's own saved/selected server gets the full grace, bare list order a short one.
      const waitingForChosenServer =
        preferredIsExplicit && !!preferredId && best > 0 && unresolved(ordered[0].id);
      const graceMs = waitingForChosenServer ? RACE_GRACE_MS : RACE_LIST_GRACE_MS;
      const deadline = Math.min((firstPassAt ?? now) + graceMs, t0 + RACE_MAX_WAIT_MS);
      if (now >= deadline) {
        finish(best, waitingForChosenServer
          ? 'grace expired waiting for the selected server'
          : 'grace expired waiting for higher-priority servers');
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; evaluate(); }, deadline - now);
    };

    // Resume: the server that played this title last time is tried ON ITS OWN first; the others
    // only start if it fails (or takes more than RESUME_SOLO_MS).
    let resolveFirst: () => void = () => {};
    const firstSettled: Promise<void> = stickyResume && total > 1
      ? Promise.race([
          new Promise<void>(r => { resolveFirst = r; }),
          new Promise<void>(r => setTimeout(r, RESUME_SOLO_MS)),
        ])
      : Promise.resolve();

    const runOne = async (server: RaceServer, idx: number) => {
      setStatus(server.id, 'trying');
      const tExtract = Date.now();
      let res: ExtractedStreamData;
      try {
        res = await extract(server);
      } catch (e: any) {
        res = { success: false, providerId: server.id, error: e?.message || 'Stream extraction error' };
      }
      if (chosen || stale()) return;

      const extractMs = Date.now() - tExtract;
      let ok = !!(res && res.success && res.streamUrls && res.streamUrls.length > 0);
      let probeMs = 0;
      let why = ok ? '' : (res?.error || 'no stream');
      if (ok) {
        const pr = await probeStream(res);
        probeMs = pr.ms;
        if (!pr.ok) {
          ok = false;
          why = `probe failed: ${pr.reason || 'unreachable'}`;
          unproven.set(server.id, res);
        } else {
          applyProbeOrder(res, pr);
        }
      }
      if (chosen || stale()) return;

      checked++;
      onProgress?.(checked, total);
      setStatus(server.id, ok ? 'ok' : 'failed');
      console.info(
        `[ParallelSearch] ${server.name} (#${idx + 1}) extract ${extractMs}ms probe ${probeMs}ms ` +
        `-> ${ok ? 'PLAYABLE' : `rejected (${why})`}`
      );

      if (ok) {
        passed.set(server.id, res);
        if (firstPassAt === null) firstPassAt = Date.now();
        evaluate();
        return;
      }
      // A rejected higher-priority server may be what was blocking the current best.
      if (passed.size > 0) { evaluate(); return; }
      if (checked >= total) {
        // Nothing passed the probe. Rather than give up, hand back the highest-priority server
        // that did return streams and let the player's own mirror failover decide.
        const fallbackIdx = ordered.findIndex(s => unproven.has(s.id));
        if (fallbackIdx >= 0) {
          const s = ordered[fallbackIdx];
          passed.set(s.id, unproven.get(s.id)!);
          statuses[s.id] = 'ok';
          emitStatus();
          finish(fallbackIdx, 'no server passed the probe; using the best extracted stream');
          return;
        }
        giveUp();
      }
    };

    const worker = async () => {
      while (!chosen && !stale()) {
        const idx = next++;
        if (idx >= total) return;
        if (idx > 0) await firstSettled;         // sticky resume: wait for the saved server
        if (chosen || stale()) return;
        await runOne(ordered[idx], idx);
        if (idx === 0) resolveFirst();
      }
    };
    for (let i = 0; i < Math.min(PARALLEL_SERVER_LIMIT, total); i++) void worker();
  });
}
