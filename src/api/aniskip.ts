export interface SkipTime {
  interval: { startTime: number; endTime: number };
  skipType: string;
  episodeLength: number;
}

// Namespaced for this app. No Flix build has ever written the old "fr-desktop-"
// key, so there is nothing to migrate.
const DOWNLOAD_SKIP_CACHE = "ff-desktop-download-skip-times";

function validSkipTimes(value: unknown): SkipTime[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => {
    const { startTime, endTime } = item?.interval ?? {};
    return typeof item?.skipType === "string"
      && Number.isFinite(startTime) && Number.isFinite(endTime)
      && startTime >= 0 && endTime > startTime;
  });
}

export async function getSkipTimes(malId: number, episode: number): Promise<SkipTime[]> {
  if (!Number.isFinite(malId) || malId <= 0 || !Number.isFinite(episode) || episode <= 0) return [];
  try {
    const res = await fetch(
      `https://api.aniskip.com/v2/skip-times/${malId}/${episode}?types[]=op&types[]=ed&episodeLength=0`
    );
    if (!res.ok) return [];
    const data = await res.json();
    return validSkipTimes(data.results);
  } catch {
    return [];
  }
}

function readDownloadSkipCache(): Record<string, SkipTime[]> {
  try {
    const cache = JSON.parse(localStorage.getItem(DOWNLOAD_SKIP_CACHE) ?? "null");
    return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

export async function getDownloadSkipTimes(malId: number, episode: number): Promise<SkipTime[]> {
  const key = `${malId}:${episode}`;
  const cached = validSkipTimes(readDownloadSkipCache()[key]);
  if (cached.length > 0) return cached;

  const times = await getSkipTimes(malId, episode);
  if (times.length > 0) {
    try {
      const cache = readDownloadSkipCache();
      cache[key] = times;
      localStorage.setItem(DOWNLOAD_SKIP_CACHE, JSON.stringify(cache));
    } catch {
      // Fetched timestamps still work when local storage is unavailable.
    }
  }
  return times;
}
