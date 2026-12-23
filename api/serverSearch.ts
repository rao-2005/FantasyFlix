/**
 * Title-keyed server searches that outlive the screen that started them.
 *
 * The parallel search (`runServerRace`) used to live inside the player component, so nothing could
 * start before Play was pressed and nothing could be handed over afterwards. Here a search is a
 * session in a small registry, keyed `titleId:type:season:episode` (the player's `raceKey`):
 *
 *  - the media details screen starts one when it opens, for what Play would start;
 *  - the player, when it mounts, ADOPTS the session for its key (running or finished) instead of
 *    starting a new one, so Play never searches twice;
 *  - near the end of an episode the player starts one for the next episode, and the next
 *    episode's player adopts that in the same way;
 *  - leaving cancels: `cancelServerSearches()` stops the search and tears down its hidden pages.
 *
 * Every hidden page a session opens carries the session's tag, so cancelling one search never
 * touches another's pages.
 */
import { runServerRace, RACEABLE_SERVERS, type RaceOutcome, type ServerStatus } from './serverRace';
import {
  extractVaPlayerStream, extractVidRockStream, extractVidLinkStream, extractVidukiStream,
  getVidukiWasmExtractorScript, VIDUKI_BRIDGE_PAGE, fetchSubtitlesForTitle,
  type ExtractedStreamData,
} from './streamExtraction';
import { extractVidoraStream } from './vidoraExtraction';
import { extractVidzeeForPlayer } from './vidzeeExtraction';
import { sniffEmbed, runPageScript, cancelWebJobsByTag } from '../components/movies/HiddenWebJobs';
import { buildEmbedUrl, type ProviderConfig } from '../constants/providers';

export interface SearchTarget {
  tmdbId: number | string;
  imdbId?: string;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
}

type DirectParams = { tmdbId: number | string; type: 'movie' | 'tv'; season?: number; episode?: number; imdbId?: string };

/** Servers with a plain-HTTP extraction path. */
export const DIRECT_EXTRACTORS: Record<string, (p: DirectParams) => Promise<ExtractedStreamData>> = {
  vaplayer: extractVaPlayerStream,
  vidrock: extractVidRockStream,
  vidlink: extractVidLinkStream,
  vidzee: extractVidzeeForPlayer,
};
// Hermes has no WebAssembly: Viduki then goes through a hidden WebView bridge instead.
if (typeof WebAssembly !== 'undefined') DIRECT_EXTRACTORS.viduki = extractVidukiStream;

/** Sniff-only servers: load the embed in a hidden, muted page and capture its stream. */
export async function sniffServer(
  provider: ProviderConfig | undefined, t: SearchTarget, timeoutMs = 14000, tag?: string,
): Promise<ExtractedStreamData> {
  if (!provider) return { success: false, providerId: 'unknown', error: 'Server is not configured' } as ExtractedStreamData;
  const template = t.type === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
  const url = buildEmbedUrl(template, { tmdbId: t.tmdbId, imdbId: t.imdbId, season: t.season, episode: t.episode });
  // Masters first: a captured variant playlist (index-s1080p-…) has no quality or audio choice.
  const rank = (u: string) => (/\/init-|init\.mp4|\/(audio|subtitles?|subs)_[^/]*\.m3u8|\/(audio|subs|subtitles?)\/[^/]+\/index\.m3u8/i.test(u) ? 3 : /master|\/playlist\//i.test(u) ? 0 : /index-s\d+p|video_\d+p|\/v\d+\/|audio_\d/i.test(u) ? 2 : 1);
  const ranked = (await sniffEmbed(url, timeoutMs, tag)).filter(u => rank(u) < 3).sort((a, b) => rank(a) - rank(b));
  const urls = ranked.some(u => rank(u) === 0) ? ranked.filter(u => rank(u) < 2) : ranked;
  if (urls.length === 0) return { success: false, providerId: provider.id, error: `No stream found on ${provider.name}` } as ExtractedStreamData;
  console.info(`[ParallelSearch] ${provider.name} sniffed ${urls.length} stream(s): ${urls[0]}`);
  const subtitles = await fetchSubtitlesForTitle({ tmdbId: t.tmdbId, imdbId: t.imdbId, type: t.type, season: t.season, episode: t.episode, defaultSubs: [], providerId: provider.id, embedUrl: url });
  return { success: true, providerId: provider.id, streamUrls: urls, subtitles, embedUrl: url } as ExtractedStreamData;
}

/** Vidora: direct backends first (403 to anything but its own page), else sniff its embed. */
export async function vidoraServer(provider: ProviderConfig | undefined, t: SearchTarget, tag?: string): Promise<ExtractedStreamData> {
  const direct = await extractVidoraStream({ tmdbId: t.tmdbId, type: t.type, season: t.season, episode: t.episode, imdbId: t.imdbId }).catch(() => null);
  if (direct?.success && direct.streamUrls?.length) return direct;
  return sniffServer(provider, t, 22000, tag);
}

/** Viduki through its WebAssembly bridge page. */
export async function vidukiBridgeServer(t: SearchTarget, tag?: string): Promise<ExtractedStreamData> {
  const result = await runPageScript<any>(
    VIDUKI_BRIDGE_PAGE,
    getVidukiWasmExtractorScript({ tmdbId: t.tmdbId, imdbId: t.imdbId, type: t.type, season: t.season, episode: t.episode }),
    (data) => data?.type === 'VIDUKI_SUCCESS' ? data.result : data?.type === 'VIDUKI_ERROR' ? null : undefined,
    null, 15000, tag,
  );
  if (!result?.streamUrls?.length) return { success: false, providerId: 'viduki', error: 'No stream found on Viduki' } as ExtractedStreamData;
  const subtitles = await fetchSubtitlesForTitle({ tmdbId: t.tmdbId, imdbId: t.imdbId, type: t.type, season: t.season, episode: t.episode, providerId: 'viduki' });
  return {
    success: true, providerId: 'viduki', streamUrls: result.streamUrls, languages: result.languages,
    selectedLanguage: result.selectedLanguage, title: result.title, subtitles,
  } as ExtractedStreamData;
}

/** Extract one server for the search. */
export function extractForSearch(serverId: string, providers: ProviderConfig[], t: SearchTarget, tag?: string): Promise<ExtractedStreamData> {
  const provider = providers.find(p => p.id === serverId);
  if (serverId === 'viduki' && !DIRECT_EXTRACTORS.viduki) return vidukiBridgeServer(t, tag);
  if (serverId === 'vidora') return vidoraServer(provider, t, tag);
  const direct = DIRECT_EXTRACTORS[serverId];
  if (direct) return direct({ tmdbId: t.tmdbId, type: t.type, season: t.season, episode: t.episode, imdbId: t.imdbId });
  return sniffServer(provider, t, 14000, tag);
}

// ─── Sessions ───────────────────────────────────────────────────────────────

export interface SearchSession {
  key: string;
  tag: string;
  statuses: Record<string, ServerStatus>;
  progress: { done: number; total: number } | null;
  /** Set once the search has decided (also when no server has the title: providerId null). */
  outcome: RaceOutcome | null;
  cancelled: boolean;
  createdAt: number;
  subscribe: (fn: (s: SearchSession) => void) => () => void;
  cancel: () => void;
}

export interface StartSearchOptions {
  key: string;
  target: SearchTarget;
  providers: ProviderConfig[];
  /** Server that leads the search (saved for this title, else the one that played last). */
  preferredId?: string;
  /** Try `preferredId` alone first: only for a server saved for this exact episode/movie. */
  stickyResume?: boolean;
  preferredIsExplicit?: boolean;
  /** Servers whose stream failed to play for this title: not offered again. */
  exclude?: Set<string>;
}

const sessions = new Map<string, SearchSession>();
let nextTag = 1;
/** A finished search's stream links go stale; past this age it is not adopted. */
const SESSION_TTL_MS = 6 * 60 * 1000;

export function getServerSearch(key: string): SearchSession | undefined {
  const s = sessions.get(key);
  if (!s) return undefined;
  if (s.outcome && Date.now() - s.createdAt > SESSION_TTL_MS) { s.cancel(); return undefined; }
  return s;
}

/** Cancel every search (or all but `exceptKey`): they stop and their hidden pages are torn down. */
export function cancelServerSearches(exceptKey?: string) {
  for (const s of [...sessions.values()]) if (s.key !== exceptKey) s.cancel();
}

/** Start a search, or return the live one for the same key. */
export function startServerSearch(opts: StartSearchOptions): SearchSession {
  const existing = getServerSearch(opts.key);
  if (existing) return existing;

  const tag = `search-${nextTag++}`;
  const listeners = new Set<(s: SearchSession) => void>();
  const session: SearchSession = {
    key: opts.key, tag, statuses: {}, progress: null, outcome: null, cancelled: false, createdAt: Date.now(),
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    cancel: () => {
      if (session.cancelled) return;
      session.cancelled = true;
      if (sessions.get(opts.key) === session) sessions.delete(opts.key);
      cancelWebJobsByTag(tag);
      listeners.forEach(fn => fn(session));
    },
  };
  const notify = () => listeners.forEach(fn => fn(session));
  sessions.set(opts.key, session);

  const exclude = opts.exclude;
  const servers = opts.providers
    .filter(p => p.enabled && RACEABLE_SERVERS.includes(p.id as any) && !exclude?.has(p.id))
    .map(p => ({ id: p.id, name: p.name }));
  const preferred = servers.some(s => s.id === opts.preferredId) ? opts.preferredId : undefined;

  console.info(`[ParallelSearch] starting for ${opts.key} across ${servers.length} server(s) (${tag})`);
  runServerRace({
    servers,
    preferredId: preferred,
    stickyResume: !!preferred && !!opts.stickyResume,
    preferredIsExplicit: !!preferred && !!opts.preferredIsExplicit,
    isStale: () => session.cancelled,
    onStatus: (st) => { session.statuses = st; notify(); },
    onProgress: (done, total) => { session.progress = { done, total }; notify(); },
    extract: (server) => extractForSearch(server.id, opts.providers, opts.target, tag),
  }).then(outcome => {
    if (session.cancelled) return;
    session.outcome = outcome;
    session.progress = null;
    session.createdAt = Date.now();
    // Decided: the pages still loading losers are of no use now.
    cancelWebJobsByTag(tag);
    notify();
  });
  return session;
}

/**
 * Which server leads a title's search, and whether it gets a solo try first.
 *
 *  - the server saved for THIS title leads, and gets the solo try only when it was saved for this
 *    exact movie/episode (a show's server saved from another episode starts together with the
 *    rest: waiting on it alone cost 13 s when it failed slowly);
 *  - else the server that last played (any title) leads as a head start, with no solo try.
 */
export function pickSearchLeader(args: {
  providers: ProviderConfig[];
  history?: { selectedProvider?: string; seasonNumber?: number; episodeNumber?: number } | null;
  type: 'movie' | 'tv';
  season?: number;
  episode?: number;
  lastPlayedId?: string;
}): { preferredId?: string; stickyResume: boolean; preferredIsExplicit: boolean } {
  const { providers, history, type, season, episode, lastPlayedId } = args;
  const raceable = (id?: string) => !!id && RACEABLE_SERVERS.includes(id as any) && providers.some(p => p.id === id && p.enabled);
  const saved = history?.selectedProvider ? providers.find(p => p.name === history.selectedProvider) : undefined;
  if (saved && raceable(saved.id)) {
    const exact = type === 'movie' || (history!.seasonNumber === season && history!.episodeNumber === episode);
    return { preferredId: saved.id, stickyResume: exact, preferredIsExplicit: exact };
  }
  if (raceable(lastPlayedId)) return { preferredId: lastPlayedId, stickyResume: false, preferredIsExplicit: false };
  return { stickyResume: false, preferredIsExplicit: false };
}
