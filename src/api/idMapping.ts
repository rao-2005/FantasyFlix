import axios from 'axios';

const ARM_BASE = 'https://arm.haglund.dev';

interface ArmIds {
  anidb: number | null;
  anilist: number | null;
  myanimelist: number | null;
  kitsu: number | null;
}

// In-memory cache keyed by "source:id" to avoid repeat network calls
const cache = new Map<string, ArmIds>();

export function recordIdMapping(malId: number, anilistId: number): void {
  const existing = cache.get(`mal:${malId}`) || {
    anidb: null,
    anilist: anilistId,
    myanimelist: malId,
    kitsu: null,
  };
  existing.anilist = anilistId;
  existing.myanimelist = malId;
  cache.set(`mal:${malId}`, existing);
  cache.set(`al:${anilistId}`, existing);
}

/**
 * Given a MAL ID, return the corresponding AniList ID (or null if unknown).
 */
export async function getAnilistIdFromMal(malId: number): Promise<number | null> {
  const key = `mal:${malId}`;
  if (cache.has(key)) return cache.get(key)!.anilist;

  // Query ARM and AniList in parallel so a slow/down ARM server never adds 4s latency.
  const armPromise = axios
    .get<ArmIds>(`${ARM_BASE}/api/ids`, {
      params: { source: 'myanimelist', id: malId },
      timeout: 3500,
    })
    .then(({ data }) => {
      if (!data?.anilist) return null;
      cache.set(key, data);
      cache.set(`al:${data.anilist}`, data);
      return data.anilist;
    })
    .catch(() => null);

  const anilistPromise = axios
    .post(
      'https://graphql.anilist.co',
      {
        query: 'query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }',
        variables: { idMal: malId },
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'FantasyFlix/1.0',
        },
        timeout: 3500,
      }
    )
    .then((res) => {
      const id = res.data?.data?.Media?.id;
      if (!id) return null;
      recordIdMapping(malId, id);
      return id as number;
    })
    .catch(() => null);

  return new Promise<number | null>((resolve) => {
    let remaining = 2;
    let settled = false;
    const onResult = (val: number | null) => {
      if (settled) return;
      if (val) {
        settled = true;
        resolve(val);
        return;
      }
      remaining -= 1;
      if (remaining === 0) {
        settled = true;
        resolve(null);
      }
    };
    void armPromise.then(onResult);
    void anilistPromise.then(onResult);
  });
}
