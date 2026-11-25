/**
 * Intro / recap / credits / preview timestamps from TheIntroDB (https://api.theintrodb.org, v4).
 * Free, no key needed for reads. Looked up by TMDB or IMDb id. Titles without data come back 404,
 * which simply means "no skip button". Results (including misses) are cached for the session.
 */
export type SegmentKind = 'intro' | 'recap' | 'credits' | 'preview';

export interface Segment {
  kind: SegmentKind;
  /** seconds */
  start: number;
  /** seconds; null = runs to the end of the video */
  end: number | null;
}

export type Segments = Segment[];

const BASE = 'https://api.theintrodb.org/v4/media';
const cache = new Map<string, Promise<Segments>>();

interface Raw { start_ms: number | null; end_ms: number | null }

export function fetchSegments(opts: {
  id: number | string;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  /** total runtime in seconds, lets the API pick the matching cut when several exist */
  duration?: number;
}): Promise<Segments> {
  const { id, mediaType, season, episode } = opts;
  if (id === undefined || id === null || id === '' || Number.isNaN(id)) return Promise.resolve([]);
  const key = `${mediaType}:${id}:${season ?? ''}:${episode ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const params = new URLSearchParams();
  if (typeof id === 'string' && id.startsWith('tt')) params.set('imdb_id', id);
  else params.set('tmdb_id', String(id));
  if (mediaType === 'tv' && season && episode) {
    params.set('season', String(season));
    params.set('episode', String(episode));
  }

  const p = (async (): Promise<Segments> => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(`${BASE}?${params}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return [];
      const data = await res.json();
      const out: Segments = [];
      (['intro', 'recap', 'credits', 'preview'] as SegmentKind[]).forEach(kind => {
        (data?.[kind] as Raw[] | undefined)?.forEach(r => {
          const start = r.start_ms == null ? 0 : r.start_ms / 1000;
          const end = r.end_ms == null ? null : r.end_ms / 1000;
          if (end !== null && end - start < 2) return;       // too short to be worth a button
          out.push({ kind, start, end });
        });
      });
      return out.sort((a, b) => a.start - b.start);
    } catch {
      cache.delete(key);                                      // network failure: allow a retry later
      return [];
    }
  })();
  cache.set(key, p);
  return p;
}
