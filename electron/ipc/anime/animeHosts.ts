/**
 * Which hosts serve anime streams, and what Referer each one demands.
 *
 * Anime embeds hand out HLS from a rotating set of CDNs that refuse any request
 * without the right Referer. This module is the single source of truth for those
 * rules, and it is consumed in two deliberately different ways:
 *
 *  1. `animeRefererFor` — the FULL ruleset, including suffix heuristics
 *     (`.top`, `.site`, `.space` → MegaPlay) and a fall-back to the last embed
 *     origin. It is used only by code that handles anime URLs exclusively: the
 *     private sniffer session and the anime downloader.
 *
 *  2. `ANIME_STREAM_HOSTS` / `ANIME_HOST_REFERERS` — the EXPLICIT entries only,
 *     seeded into the movie pipeline's shared host tables so the player can fetch
 *     anime segments through the one session handler the app already has.
 *
 * The split exists because those suffix heuristics are poison anywhere else.
 * Movie CDNs live on `.top` too (`obj1.top`, `obj3.top`, `goldenkite.top`), and a
 * blanket ".top means MegaPlay" rule applied to the shared session would stamp the
 * wrong Referer on them and break movie playback. The shared tables therefore
 * receive named hosts, never patterns.
 */

/** MegaPlay and its GogoAnime mirror serve HLS segments as extensionless image URLs. */
export function isMegaPlaySegmentHost(host: string): boolean {
  return /(?:^|\.)(?:pixelnode\.(?:best|store)|fluxnode\.ink|shadowcdn\.lol)$/.test(host);
}

const MEGAPLAY = 'https://megaplay.buzz/';

/** Hosts known to serve anime streams. */
export const ANIME_STREAM_HOSTS: readonly string[] = [
  'vidnest.fun', 'new.vidnest.fun', 'upcloud.animanga.fun',
  // MegaPlay family
  'megap.shiora.top', 'jwcif.vyrnex.top', 'megaplay.buzz', 'hiddenvertex.top',
  'streamzone1.site', 'nexabloom.top', 'velvetcomet.top', 'silverorbit.top',
  'shiora.site', 'mistyhorizon.space', 'midnightvoyage.site', 'mysubsplay.com',
  // Their extensionless-image segment hosts
  'pixelnode.best', 'pixelnode.store', 'fluxnode.ink', 'shadowcdn.lol',
  // Vidplays
  'tryembed.us.cc', 'god.anixx.cloud', 'sora.anixx.cloud', 'anixx.cloud', '1embed.buzz',
  // SupaPlay
  'supaplay.fun', 'cdn.imgnex.top', 'imgnex.top',
  // GogoAnime
  'gogoanime.com.by',
  // Videasy / Vidlink / Nontongo
  'player.videasy.net', 'player.videasy.to', 'videasy.net', 'videasy.to',
  'vidlink.pro', 'nontongo.win',
];

/** host → Referer. Explicit entries only; see the module comment for why. */
export const ANIME_HOST_REFERERS: ReadonlyArray<readonly [string, string]> = [
  ['upcloud.animanga.fun', 'https://vidnest.fun/'],
  ['vidnest.fun', 'https://vidnest.fun/'],
  ['new.vidnest.fun', 'https://vidnest.fun/'],
  ['megap.shiora.top', MEGAPLAY], ['jwcif.vyrnex.top', MEGAPLAY], ['hiddenvertex.top', MEGAPLAY],
  ['streamzone1.site', MEGAPLAY], ['nexabloom.top', MEGAPLAY], ['velvetcomet.top', MEGAPLAY],
  ['silverorbit.top', MEGAPLAY], ['shiora.site', MEGAPLAY], ['megaplay.buzz', MEGAPLAY],
  ['mistyhorizon.space', MEGAPLAY], ['midnightvoyage.site', MEGAPLAY], ['mysubsplay.com', MEGAPLAY],
  ['pixelnode.best', MEGAPLAY], ['pixelnode.store', MEGAPLAY], ['fluxnode.ink', MEGAPLAY],
  ['shadowcdn.lol', MEGAPLAY],
  ['tryembed.us.cc', 'https://tryembed.us.cc/'], ['god.anixx.cloud', 'https://tryembed.us.cc/'],
  ['sora.anixx.cloud', 'https://tryembed.us.cc/'], ['anixx.cloud', 'https://tryembed.us.cc/'],
  ['1embed.buzz', 'https://tryembed.us.cc/'],
  ['supaplay.fun', 'https://supaplay.fun/'], ['cdn.imgnex.top', 'https://supaplay.fun/'],
  ['imgnex.top', 'https://supaplay.fun/'],
  ['gogoanime.com.by', 'https://gogoanime.com.by/'],
  ['player.videasy.net', 'https://player.videasy.net/'], ['player.videasy.to', 'https://player.videasy.to/'],
  ['videasy.net', 'https://player.videasy.net/'], ['videasy.to', 'https://player.videasy.to/'],
  ['vidlink.pro', 'https://vidlink.pro/'], ['nontongo.win', 'https://nontongo.win/'],
];

// Mutable copies the anime-only code can learn into while sniffing.
const learnedHosts = new Set<string>(ANIME_STREAM_HOSTS);
const learnedReferers = new Map<string, string>(ANIME_HOST_REFERERS as Array<[string, string]>);

let lastSniffedEmbedOrigin = MEGAPLAY;
export function setLastSniffedEmbedOrigin(origin: string): void {
  lastSniffedEmbedOrigin = origin.endsWith('/') ? origin : `${origin}/`;
}

/**
 * Called whenever the anime sniffer learns a new CDN host. The movie pipeline
 * registers a hook here so a host discovered mid-sniff also reaches the shared
 * session tables the player reads, without this module importing that one.
 */
let onHostLearned: ((host: string, referer: string) => void) | undefined;
export function setHostLearnedHook(hook: (host: string, referer: string) => void): void {
  onHostLearned = hook;
}

export function addHostReferer(host: string, referer: string): void {
  if (!host) return;
  // GogoAnime embeds the MegaPlay player; its CDNs want MegaPlay, never GogoAnime.
  let safe = referer.includes('gogoanime.com.by') ? MEGAPLAY : referer;
  if (!safe.endsWith('/')) safe += '/';
  learnedHosts.add(host);
  learnedReferers.set(host, safe);
  onHostLearned?.(host, safe);
}

/** True when a requested URL looks like a media asset worth learning a host for. */
export function looksLikeMediaAsset(rawUrl: string): boolean {
  try {
    return /\.(?:m3u8|ts|m4s|mp4|key|vtt|srt|ass)$/i.test(new URL(rawUrl).pathname);
  } catch { return false; }
}

/**
 * The Referer for a request that is known to be an anime request. Full ruleset;
 * never call this for a URL that could belong to a movie stream.
 */
export function animeRefererFor(host: string, url: string, fallbackReferer?: string): string {
  const h = host.toLowerCase();
  const u = url.toLowerCase();

  // MegaPlay CDNs (also used by GogoAnime) must ALWAYS carry Referer: megaplay.buzz
  if (
    /megaplay|shiora|vyrnex|hiddenvertex|streamzone|nexabloom|velvetcomet|silverorbit|mistyhorizon|midnightvoyage|mysubsplay/.test(h) ||
    isMegaPlaySegmentHost(h) ||
    h.endsWith('.space') ||
    (h.endsWith('.site') && !h.includes('nontongo')) ||
    (h.endsWith('.top') && !h.includes('imgnex')) ||
    u.includes('megaplay.buzz')
  ) return MEGAPLAY;

  const exact = learnedReferers.get(host);
  if (exact) return exact;
  for (const [known, ref] of learnedReferers) {
    if (host === known || host.endsWith(`.${known}`)) return ref;
  }

  try {
    const param = new URL(url).searchParams;
    const ref = param.get('ref') || param.get('referer');
    if (ref) return ref.endsWith('/') ? ref : `${ref}/`;
  } catch { /* not a URL we can parse; fall through */ }

  if (/vidnest|animanga\.fun/.test(h) || /vidnest\.fun|animanga\.fun/.test(u)) return 'https://vidnest.fun/';
  if (/tryembed|anixx\.cloud|1embed/.test(h) || u.includes('tryembed.us.cc')) return 'https://tryembed.us.cc/';
  if (/supaplay|imgnex/.test(h) || u.includes('supaplay.fun')) return 'https://supaplay.fun/';
  if (h.includes('gogoanime') || u.includes('gogoanime.com.by')) return 'https://gogoanime.com.by/';
  if (h.includes('videasy') || u.includes('videasy.')) return 'https://player.videasy.net/';
  if (h.includes('vidlink') || u.includes('vidlink.pro')) return 'https://vidlink.pro/';
  if (h.includes('nontongo') || u.includes('nontongo.win')) return 'https://nontongo.win/';

  return fallbackReferer || lastSniffedEmbedOrigin || MEGAPLAY;
}

export function isKnownAnimeHost(host: string): boolean {
  return learnedHosts.has(host);
}

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
export { CHROME_UA };

/**
 * Request headers for an anime media URL (playlist, segment, key, subtitle).
 *
 * Anime-only: it applies the full Referer ruleset, so it must never be handed a
 * movie stream. The movie pipeline has its own `headersForUrl`.
 */
export function animeHeadersForUrl(
  url: string,
  extra: Record<string, string> = {},
  fallbackReferer?: string,
): Record<string, string> {
  const headers: Record<string, string> = { 'User-Agent': CHROME_UA, ...extra };
  try {
    const parsed = new URL(url);
    let referer = animeRefererFor(parsed.host, url, fallbackReferer);
    if (referer) {
      if (!fallbackReferer || referer !== fallbackReferer) {
        if (!referer.endsWith('/')) referer += '/';
      }
      headers['Referer'] = referer;
      headers['Origin'] = new URL(referer).origin;
    }
  } catch { /* unparseable URL: send it with just the User-Agent */ }
  return headers;
}
