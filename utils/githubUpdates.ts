/**
 * Android update feed: GitHub Releases.
 *
 * The Android app no longer talks to the Expo update server at all — every
 * update is a full APK published to the releases repo below. iOS is unaffected
 * and still uses expo-updates.
 *
 * Primary source is `latest.json` on the repo's default branch, served by
 * raw.githubusercontent.com (CDN-backed, no API rate limit). If that file is
 * missing or malformed we fall back to the GitHub Releases API, which is rate
 * limited to 60 requests/hour per IP for unauthenticated clients.
 */
import * as Device from 'expo-device';

export const RELEASES_REPO = 'rao-2005/FantasyFlix-Android-Releases';

const MANIFEST_URL = `https://raw.githubusercontent.com/${RELEASES_REPO}/main/latest.json`;
const RELEASES_API_URL = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;

const REQUEST_TIMEOUT_MS = 15000;

export interface AndroidRelease {
  /** Semver string without a leading "v", e.g. "1.2.5". */
  version: string;
  /** Direct download URL for the APK asset. */
  apkUrl: string;
  /** Android versionCode, when the manifest publishes one. */
  versionCode?: number;
  /** Release notes shown in the update prompt. */
  notes?: string;
  /** APK size in bytes, used to show a total before the download starts. */
  sizeBytes?: number;
}

/**
 * Release APKs are split per ABI (armeabi-v7a, arm64-v8a), so the manifest maps
 * each ABI to its own download. Device.supportedCpuArchitectures is ordered
 * best-first on Android, so the first hit is the right binary; `apkUrl` is the
 * fallback for a universal APK or an older manifest with no `abis` map.
 */
function pickApk(
  abis: unknown,
  fallbackUrl: unknown,
  fallbackSize: unknown
): { url: string; sizeBytes?: number } | null {
  if (abis && typeof abis === 'object') {
    const map = abis as Record<string, any>;
    for (const abi of Device.supportedCpuArchitectures || []) {
      const entry = map[abi];
      if (typeof entry === 'string' && entry) return { url: entry };
      if (entry && typeof entry.url === 'string' && entry.url) {
        return {
          url: entry.url,
          sizeBytes: typeof entry.sizeBytes === 'number' ? entry.sizeBytes : undefined,
        };
      }
    }
  }
  if (typeof fallbackUrl === 'string' && fallbackUrl) {
    return {
      url: fallbackUrl,
      sizeBytes: typeof fallbackSize === 'number' ? fallbackSize : undefined,
    };
  }
  return null;
}

/** Strips a leading "v" and any build metadata GitHub tags tend to carry. */
function normalizeVersion(raw: string): string {
  return String(raw || '').trim().replace(/^v/i, '');
}

/**
 * Semver-ish comparison. Returns true when `latest` is strictly newer than
 * `current`. Missing segments count as 0, so "1.3" beats "1.2.9".
 */
export function isNewerVersion(latest: string, current: string): boolean {
  const l = normalizeVersion(latest);
  const c = normalizeVersion(current);
  if (!l || !c) return false;

  const lParts = l.split('.').map((n) => parseInt(n, 10) || 0);
  const cParts = c.split('.').map((n) => parseInt(n, 10) || 0);

  for (let i = 0; i < Math.max(lParts.length, cParts.length); i++) {
    const a = lParts[i] || 0;
    const b = cParts[i] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return false;
}

async function fetchJson(url: string, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      // raw.githubusercontent caches aggressively; never serve a stale manifest.
      headers: { 'Cache-Control': 'no-cache', Accept: 'application/json', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseManifest(data: any): AndroidRelease | null {
  const version = normalizeVersion(data?.version ?? data?.versionName);
  const apk = pickApk(data?.abis, data?.apkUrl ?? data?.url, data?.sizeBytes);
  if (!version || !apk) return null;

  return {
    version,
    apkUrl: apk.url,
    versionCode: typeof data.versionCode === 'number' ? data.versionCode : undefined,
    notes: typeof data.notes === 'string' ? data.notes : undefined,
    sizeBytes: apk.sizeBytes,
  };
}

function parseApiRelease(data: any): AndroidRelease | null {
  if (!data || data.draft) return null;
  const version = normalizeVersion(data.tag_name);
  const apks = (data.assets || []).filter((a: any) =>
    String(a?.name || '').toLowerCase().endsWith('.apk')
  );
  // Prefer an asset whose filename carries this device's ABI, else take the
  // first APK on the release (a universal build).
  const abis = Device.supportedCpuArchitectures || [];
  const asset =
    apks.find((a: any) => abis.some((abi) => String(a?.name || '').includes(abi))) ?? apks[0];
  if (!version || !asset?.browser_download_url) return null;

  return {
    version,
    apkUrl: asset.browser_download_url,
    notes: typeof data.body === 'string' ? data.body : undefined,
    sizeBytes: typeof asset.size === 'number' ? asset.size : undefined,
  };
}

/**
 * Resolves the newest published Android release, or null when the feed can't
 * be read. Never throws — a dead feed must not break app startup.
 */
export async function fetchLatestAndroidRelease(): Promise<AndroidRelease | null> {
  try {
    // Cache-buster on top of no-cache: raw.githubusercontent honours one or the
    // other depending on edge node.
    const manifest = await fetchJson(`${MANIFEST_URL}?t=${Date.now()}`);
    const parsed = parseManifest(manifest);
    if (parsed) return parsed;
    console.warn('[GithubUpdates] latest.json present but unusable, trying API');
  } catch (err: any) {
    console.log('[GithubUpdates] latest.json unavailable:', err?.message || err);
  }

  try {
    const release = await fetchJson(RELEASES_API_URL, {
      Accept: 'application/vnd.github+json',
    });
    return parseApiRelease(release);
  } catch (err: any) {
    console.warn('[GithubUpdates] releases API failed:', err?.message || err);
    return null;
  }
}
