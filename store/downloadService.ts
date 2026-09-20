/**
 * Download Service
 *
 * Uses the StreamSniffer to extract the real .mp4/.m3u8 stream URL from a
 * provider embed page, then downloads the file to the device using
 * expo-file-system.  Progress is reported back through the downloadStore.
 *
 * 403 fix: Providers use hotlink protection checking Referer/Origin headers.
 * We pass the embed page's origin as Referer + Origin, plus a browser UA, so
 * the CDN thinks the request originates from the embedded player page.
 *
 * Robustness: every sniffed stream is a CANDIDATE, not a single pick. We try
 * them in sniffer order (real HLS first), skipping decoy/demo URLs and any
 * MP4 whose size probe says it's a trailer. HLS master playlists are tried
 * per-variant (highest bandwidth first, falling back on segment 404s). Only
 * if every candidate fails do we surface an error to the user.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { useStreamExtractorStore, SniffedStream } from './streamExtractorStore';
import { useDownloadStore, buildDownloadKey } from './downloadStore';
import { buildEmbedUrl } from '../constants/providers';
import { useProviderStore } from './providerStore';

const DOWNLOADS_DIR = `${FileSystem.documentDirectory}Downloads/`;

/** Direct MP4s smaller than this are decoy trailers/demos, not real movies. */
const MIN_MP4_BYTES = 30 * 1024 * 1024;
/** Absolute floor for a finished single-file download (MP4) — catches empties. */
const MIN_FILE_BYTES = 2 * 1024 * 1024;
/** Sanity floor for the number of segments in a downloaded HLS rendition. */
const MIN_SEGMENT_COUNT = 3;

/** Ensure the Downloads folder exists */
async function ensureDownloadsDir() {
  const info = await FileSystem.getInfoAsync(DOWNLOADS_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(DOWNLOADS_DIR, { intermediates: true });
  }
}

/** Sanitise a filename for the filesystem */
function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._\-() ]/g, '_').substring(0, 120);
}

/** Extract the origin (scheme + host) from a URL, silently returns '' on error */
function getOrigin(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/** Reject provider placeholder / preview / ad files (mirrors the sniffer). */
function isDecoyUrl(url: string): boolean {
  return /demo[-_.]?video|placeholder|dummy|\/ads?\/|[-_](sample|preview|intro|trailer|teaser|promo|advert)[-_.]|blank\.mp4|sample\.mp4|test\.mp4|videoplayback\?quality=small|\/streaming\/preview/i.test(url);
}

/**
 * Build request headers that bypass hotlink / CORS protection.
 *
 * Most video CDNs validate:
 *   - Referer   → must be the embed page host (or at least the same origin)
 *   - Origin    → same
 *   - User-Agent → must look like a real browser
 *
 * We merge the sniffer-captured headers (which already include the correct
 * tokens from the in-page fetch) on top, so any auth tokens are preserved.
 */
function buildHeaders(
  embedUrl: string,
  sniffedHeaders: Record<string, string> | null | undefined
): Record<string, string> {
  const origin = getOrigin(embedUrl);

  const base: Record<string, string> = {
    'Referer':    origin + '/',
    'Origin':     origin,
    'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    'Accept':     '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Connection': 'keep-alive',
  };

  // Layer the sniffer-captured headers on top so any auth/token headers win
  if (sniffedHeaders && typeof sniffedHeaders === 'object') {
    Object.entries(sniffedHeaders).forEach(([k, v]) => {
      // Skip headers that expo-file-system manages itself
      if (['content-type', 'content-length'].includes(k.toLowerCase())) return;
      base[k] = v;
    });
  }

  return base;
}

/** Fetch a URL as raw bytes (for HLS segments). */
async function fetchBytes(url: string, headers: Record<string, string>): Promise<Uint8Array> {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`Segment fetch failed (${r.status})`);
  const ab = await r.arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Best-effort size probe for a direct video URL. HEAD first; fall back to a
 * 1-byte range GET (some CDNs reject HEAD). Returns null when the size can't
 * be determined — caller should proceed (no false aborts).
 */
async function fetchContentLength(
  url: string,
  headers: Record<string, string>
): Promise<number | null> {
  try {
    const head = await fetch(url, { method: 'HEAD', headers });
    const len = parseInt(head.headers.get('content-length') || '', 10);
    if (Number.isFinite(len) && len > 0) return len;
  } catch {}
  try {
    const range = await fetch(url, {
      headers: { ...headers, Range: 'bytes=0-0' },
    });
    const cr = range.headers.get('content-range'); // "bytes 0-0/123456789"
    if (cr) {
      const total = parseInt(cr.split('/')[1] || '', 10);
      if (Number.isFinite(total) && total > 0) return total;
    }
    const len = parseInt(range.headers.get('content-length') || '', 10);
    if (Number.isFinite(len) && len > 0) return len;
  } catch {}
  return null;
}

type HlsSegment = { url: string; duration: number };

type HlsPlan = {
  mediaUrl: string;
  segments: HlsSegment[];
  initUrl: string | null;
  isFmp4: boolean;
  bandwidth: number;
  durationSeconds: number;
};

/** Parse an HLS media playlist into segments (with per-seg EXTINF durations). */
function parseHlsPlaylist(mediaUrl: string, playlist: string): HlsPlan {
  const abs = (ref: string) => new URL(ref, mediaUrl).toString();
  const segments: HlsSegment[] = [];
  let initUrl: string | null = null;
  let isFmp4 = false;
  let pendingDur = 0;
  const lines = playlist.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^#EXT-X-MAP/i.test(line)) {
      const m = /URI="([^"]+)"/i.exec(line);
      if (m) { initUrl = abs(m[1]); isFmp4 = true; }
      continue;
    }
    if (/^#EXTINF:/i.test(line)) {
      const dm = /^#EXTINF:\s*([\d.]+)/i.exec(line);
      pendingDur = dm ? parseFloat(dm[1]) : 0;
      continue;
    }
    if (line.startsWith('#')) continue;
    // A non-# line right after (or separated by comment-free lines) is a segment.
    segments.push({ url: abs(line), duration: pendingDur || 0 });
    pendingDur = 0;
  }
  if (segments.length === 0) throw new Error('HLS playlist has no segments');
  let durationSeconds = 0;
  for (const s of segments) durationSeconds += s.duration;
  return { mediaUrl, segments, initUrl, isFmp4, bandwidth: 0, durationSeconds };
}

/**
 * Fetch an HLS playlist and return ONE download plan per variant, ordered
 * highest-bandwidth first. A plain (non-master) playlist yields a single plan.
 *
 * Variants are returned rather than collapsed to one so the caller can fall
 * back to a lower rendition if the top variant's segments 404 (some CDNs
 * advertise broken top renditions).
 */
async function resolveHlsPlans(m3u8Url: string, headers: Record<string, string>): Promise<HlsPlan[]> {
  const fetchText = async (u: string) => {
    const r = await fetch(u, { headers });
    if (!r.ok) throw new Error(`HLS playlist fetch failed (${r.status})`);
    return r.text();
  };
  const abs = (base: string, ref: string) => new URL(ref, base).toString();

  let playlist = await fetchText(m3u8Url);

  // ── Master playlist → enumerate every variant, highest bandwidth first ──
  if (/#EXT-X-STREAM-INF/i.test(playlist)) {
    const lines = playlist.split(/\r?\n/);
    const variants: { bw: number; uri: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (/^#EXT-X-STREAM-INF/i.test(lines[i])) {
        const m = /BANDWIDTH=(\d+)/i.exec(lines[i]);
        const bw = m ? parseInt(m[1], 10) : 0;
        const uri = (lines[i + 1] || '').trim();
        if (uri && !uri.startsWith('#')) variants.push({ bw, uri });
      }
    }
    if (variants.length === 0) throw new Error('HLS master playlist has no variants');
    variants.sort((a, b) => b.bw - a.bw);

    const plans: HlsPlan[] = [];
    const failures: string[] = [];
    for (const v of variants) {
      try {
        const mediaUrl = abs(m3u8Url, v.uri);
        const body = await fetchText(mediaUrl);
        const plan = parseHlsPlaylist(mediaUrl, body);
        plan.bandwidth = v.bw;
        plans.push(plan);
      } catch (e: any) {
        failures.push(`${v.uri}: ${e.message}`);
      }
    }
    if (plans.length === 0) {
      throw new Error(`All HLS variants failed (${failures.join('; ')})`);
    }
    return plans;
  }

  // ── Single media playlist → one plan ──
  return [parseHlsPlaylist(m3u8Url, playlist)];
}

/**
 * Convert a path (with or without a file:// prefix) into an absolute, URI-safe
 * file:// URI. Players (VLC) resolve segment URIs in the playlist against it.
 */
function toFileUri(path: string): string {
  const disk = path.replace(/^file:\/\//, '');
  return 'file://' + disk.split('/').map(s => encodeURIComponent(s)).join('/');
}

/** Write one raw byte buffer to a file (create + write + close). */
async function writeBytesFile(localPath: string, bytes: Uint8Array): Promise<void> {
  const f = new File(localPath);
  if (f.exists) f.delete();
  f.create({ overwrite: true, intermediates: true });
  const h = f.open();
  try {
    h.writeBytes(bytes);
  } finally {
    try { h.close(); } catch {}
  }
}

/**
 * Download an HLS rendition as a FOLDER of raw segment files + a generated
 * local `index.m3u8` media playlist.
 *
 * We deliberately do NOT concatenate segments into one .ts/.mp4: a blind
 * byte-concatenation has no index and often non-continuous timestamps, so
 * AVPlayer/ExoPlayer mis-report duration or refuse to play at all. Keeping the
 * segments and writing a playlist that carries EXTINF durations gives any
 * demuxer a complete timeline up front — correct duration and seeking — and is
 * exactly the HLS shape online players already understand. The playlist is
 * played back through VLC (which demuxes local HLS reliably on both OS).
 *
 * Returns total bytes written. Deletes the whole folder on any failure so a
 * later variant retry starts clean.
 */
async function downloadHlsToFolder(
  plan: HlsPlan,
  folderPath: string,          // e.g. ".../Downloads/Title_S1E1/"
  headers: Record<string, string>,
  onProgress: (pct: number) => void,
): Promise<number> {
  // Clean any previous attempt at this path (variant retry / re-download).
  try { await FileSystem.deleteAsync(folderPath, { idempotent: true }); } catch {}
  await FileSystem.makeDirectoryAsync(folderPath, { intermediates: true });

  const segExt = plan.isFmp4 ? 'm4s' : 'ts';
  const pad = String(plan.segments.length).length;
  // EXT-X-TARGETDURATION must be ≥ every segment duration (rounded up).
  let targetDur = 0;
  for (const s of plan.segments) {
    const d = s.duration > 0 ? s.duration : 0;
    if (d > targetDur) targetDur = d;
  }
  const lines: string[] = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-MEDIA-SEQUENCE:0',
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(targetDur))}`,
  ];
  let totalBytes = 0;

  try {
    if (plan.initUrl) {
      const initBytes = await fetchBytes(plan.initUrl, headers);
      await writeBytesFile(`${folderPath}init.mp4`, initBytes);
      totalBytes += initBytes.byteLength;
      lines.push(`#EXT-X-MAP:URI="${toFileUri(`${folderPath}init.mp4`)}"`);
    }

    for (let i = 0; i < plan.segments.length; i++) {
      const seg = plan.segments[i];
      const bytes = await fetchBytes(seg.url, headers);
      const name = `seg_${String(i + 1).padStart(pad, '0')}.${segExt}`;
      await writeBytesFile(`${folderPath}${name}`, bytes);
      totalBytes += bytes.byteLength;
      const d = seg.duration > 0 ? seg.duration : 0;
      lines.push(`#EXTINF:${d.toFixed(3)},`);
      lines.push(toFileUri(`${folderPath}${name}`));
      onProgress((i + 1) / plan.segments.length);
    }

    lines.push('#EXT-X-ENDLIST');
    await FileSystem.writeAsStringAsync(
      `${folderPath}index.m3u8`,
      lines.join('\n'),
    );
  } catch (err) {
    try { await FileSystem.deleteAsync(folderPath, { idempotent: true }); } catch {}
    throw err;
  }

  if (plan.segments.length < MIN_SEGMENT_COUNT) {
    try { await FileSystem.deleteAsync(folderPath, { idempotent: true }); } catch {}
    throw new Error(`HLS produced only ${plan.segments.length} segments`);
  }

  return totalBytes;
}

/**
 * Best-effort estimate of an HLS stream's runtime in seconds, used ONLY to
 * rank candidates longest-first. Providers sometimes surface a short preview
 * / lower-tier cut before (or alongside) the real episode — picking the
 * longest rendition avoids downloading a 28-minute teaser when a 43-minute
 * episode exists. Returns null when the playlist can't be probed (auth'd,
 * geo-blocked, transient) — the caller then treats that candidate as unknown
 * and ranks it after any candidates with a known, longer runtime.
 */
async function estimateHlsSeconds(
  m3u8Url: string,
  headers: Record<string, string>
): Promise<number | null> {
  const sumExtinf = (text: string): number => {
    let s = 0;
    for (const raw of text.split(/\r?\n/)) {
      const m = /^#EXTINF:\s*([\d.]+)/i.exec(raw.trim());
      if (m) s += parseFloat(m[1]);
    }
    return s;
  };
  const fetchText = async (u: string): Promise<string | null> => {
    try {
      const r = await fetch(u, { headers });
      if (!r.ok) return null;
      return r.text();
    } catch { return null; }
  };
  try {
    const playlist = await fetchText(m3u8Url);
    if (!playlist) return null;
    // Master playlist → probe one variant's media playlist (all variants of a
    // single encode share the same runtime, so the top one is representative).
    if (/#EXT-X-STREAM-INF/i.test(playlist)) {
      const m = /#EXT-X-STREAM-INF[^\n]*\n\s*(\S+)/i.exec(playlist);
      if (!m || !m[1]) return null;
      const mediaUrl = new URL(m[1], m3u8Url).toString();
      const body = await fetchText(mediaUrl);
      if (!body) return null;
      const s = sumExtinf(body);
      return s > 0 ? s : null;
    }
    const s = sumExtinf(playlist);
    return s > 0 ? s : null;
  } catch { return null; }
}

/**
 * Main entry point.
 *
 * 1.  Builds the provider embed URL for the given media.
 * 2.  Fires the StreamSniffer to extract candidate stream URLs.
 * 3.  Walks the candidates (HLS first per sniffer order, MP4s after) and
 *     downloads the first one that produces a real file. MP4 decoys are
 *     skipped by URL regex + size probe; HLS falls back across variants.
 * 4.  Marks the store entry complete on success, error otherwise.
 */
export async function startDownload(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  posterPath: string;
  season?: number;
  episode?: number;
  imdbId?: string;
}): Promise<void> {
  const { tmdbId, mediaType, title, posterPath, season, episode, imdbId } = params;
  const key = buildDownloadKey({ tmdbId, mediaType, season, episode });

  const store = useDownloadStore.getState();

  // Guard: already downloading / completed with a local file
  const existing = store.downloads.find(d => d.key === key);
  if (existing?.status === 'downloading') return;
  if (existing?.status === 'completed' && existing.localUri) return;

  // ── 1. Build the provider embed URL ──────────────────────────────────────
  const providers = useProviderStore.getState().providers;
  const selectedId = useProviderStore.getState().selectedProviderId;
  const provider = providers.find(p => p.id === selectedId) || providers[0];
  if (!provider) throw new Error('No provider available');

  const template = mediaType === 'tv' ? provider.tvUrl : provider.movieUrl;
  const embedUrl = buildEmbedUrl(template, { tmdbId, imdbId, season, episode });

  // ── 2. Add "downloading" entry to store immediately ───────────────────────
  store.addDownload({
    key,
    tmdbId,
    title,
    poster_path: posterPath,
    media_type: mediaType,
    season,
    episode,
    downloadUrl: embedUrl,
    status: 'downloading',
    progress: 0,
  });

  const fileBase = mediaType === 'tv'
    ? `${sanitize(title)}_S${season}E${episode}`
    : sanitize(title);

  try {
    // ── 3. Extract candidate streams via the hidden WebView ───────────────
    const extractStream = useStreamExtractorStore.getState().extractStream;
    let streams: SniffedStream[];
    try {
      streams = await extractStream(embedUrl);
    } catch (err: any) {
      // Extraction can time out once on slow/ad-heavy provider pages (the
      // hidden WebView never got a playable stream in time). Retry once with
      // a fresh page before giving up — many providers just need two tries.
      const isTimeout = /timed out/i.test(err?.message || '');
      if (isTimeout) {
        console.warn('[DownloadService] Extraction timed out — retrying once...');
        streams = await extractStream(embedUrl);
      } else {
        throw err;
      }
    }

    if (!streams || streams.length === 0) {
      throw new Error('No stream URL found from provider. Try a different provider.');
    }

    // Drop known decoys up front.
    let candidates = streams.filter(s => !isDecoyUrl(s.url));
    if (candidates.length === 0) {
      throw new Error('Provider only served placeholder/demo files. Try a different provider.');
    }

    // ── Rank HLS candidates longest-first ─────────────────────────────────
    // Prefer the rendition with the biggest runtime: a preview/teaser HLS may
    // surface before the real episode stream, and we must not lock onto it.
    const hlsCands = candidates.filter(c => c.kind === 'hls');
    const mp4Cands = candidates.filter(c => c.kind !== 'hls');
    if (hlsCands.length > 1) {
      const scored = await Promise.all(
        hlsCands.map(async (c) => ({
          cand: c,
          seconds: await estimateHlsSeconds(c.url, buildHeaders(embedUrl, c.headers)),
        }))
      );
      const known = scored.filter(x => x.seconds).sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
      const unknown = scored.filter(x => !x.seconds);
      const ranked = [...known, ...unknown].map(x => x.cand);
      if (known[0]) console.log(`[DownloadService] Longest HLS ~${Math.round((known[0].seconds || 0) / 60)} min selected`);
      candidates = [...ranked, ...mp4Cands];
    }

    await ensureDownloadsDir();

    const update = (patch: Partial<any>) =>
      useDownloadStore.getState().updateDownload(key, patch);

    const errors: string[] = [];

    // ── 4. Candidate cascade ─────────────────────────────────────────────
    for (const candidate of candidates) {
      const headers = buildHeaders(embedUrl, candidate.headers);

      try {
        if (candidate.kind === 'mp4') {
          // Size probe: skip tiny demo/trailer MP4s instead of downloading junk
          const contentLength = await fetchContentLength(candidate.url, headers);
          if (contentLength !== null && contentLength < MIN_MP4_BYTES) {
            const mb = (contentLength / 1024 / 1024).toFixed(1);
            errors.push(`MP4 was a ${mb} MB demo/trailer`);
            console.warn(`[DownloadService] Skipping demo MP4 (${mb} MB):`, candidate.url.substring(0, 90));
            continue;
          }

          const localPath = `${DOWNLOADS_DIR}${fileBase}.mp4`;
          // Start clean — a previous failed candidate may have left a partial file
          try { await FileSystem.deleteAsync(localPath, { idempotent: true }); } catch {}
          console.log('[DownloadService] Downloading MP4', candidate.url.substring(0, 90));

          const downloadResumable = FileSystem.createDownloadResumable(
            candidate.url,
            localPath,
            { headers },
            (progress) => {
              const total = progress.totalBytesExpectedToWrite;
              const pct = total > 0 ? progress.totalBytesWritten / total : 0;
              update({ progress: pct });
            }
          );

          const result = await downloadResumable.downloadAsync();
          if (!result) throw new Error('Download returned no result (may have been cancelled)');
          // Some CDNs return 206 (partial content) for valid downloads
          if (result.status !== 200 && result.status !== 206) {
            throw new Error(`Download failed with status ${result.status}. The stream link may have expired — try downloading again.`);
          }

          const info = await FileSystem.getInfoAsync(localPath);
          const size = info.exists && 'size' in info ? (info as any).size : 0;
          if (size < MIN_FILE_BYTES) {
            errors.push(`MP4 produced only ${(size / 1024 / 1024).toFixed(2)} MB`);
            try { await FileSystem.deleteAsync(localPath, { idempotent: true }); } catch {}
            continue;
          }

          update({ status: 'completed', progress: 1, localUri: localPath, sizeBytes: size });
          console.log('[DownloadService] ✅ Download complete:', localPath);
          return;
        } else {
          // HLS: try each variant (highest bandwidth first), falling back on 404s
          const plans = await resolveHlsPlans(candidate.url, headers);
          const folderPath = `${DOWNLOADS_DIR}${fileBase}/`;
          for (const plan of plans) {
            const localPath = `${folderPath}index.m3u8`;
            console.log(`[DownloadService] HLS variant ${plan.bandwidth}bps, ${plan.segments.length} segs${plan.isFmp4 ? ' (fMP4)' : ' (TS)'} → ${folderPath}`);
            try {
              const size = await downloadHlsToFolder(plan, folderPath, headers, (pct) => update({ progress: pct }));
              if (size < MIN_FILE_BYTES) {
                throw new Error(`HLS produced only ${(size / 1024 / 1024).toFixed(2)} MB`);
              }
              update({
                status: 'completed',
                progress: 1,
                localUri: localPath,
                folderUri: folderPath,
                sizeBytes: size,
                durationSeconds: plan.durationSeconds > 0 ? plan.durationSeconds : undefined,
              });
              console.log('[DownloadService] ✅ Download complete:', folderPath);
              return;
            } catch (err: any) {
              errors.push(`${plan.bandwidth}bps: ${err.message}`);
              console.warn(`[DownloadService] HLS variant ${plan.bandwidth}bps failed:`, err.message);
              try { await FileSystem.deleteAsync(folderPath, { idempotent: true }); } catch {}
            }
          }
          throw new Error('All HLS variants failed');
        }
      } catch (err: any) {
        errors.push(`${candidate.kind}: ${err.message}`);
        console.warn('[DownloadService] Candidate failed, trying next:', candidate.url.substring(0, 90), err.message);
      }
    }

    // ── All candidates exhausted ──────────────────────────────────────────
    const detail = [...new Set(errors)].slice(0, 3).join(' · ');
    throw new Error(
      `Couldn't download from this provider (${detail || 'unknown error'}). Try a different provider.`
    );
  } catch (err: any) {
    console.error('[DownloadService]', err);
    useDownloadStore.getState().updateDownload(key, {
      status: 'error',
      progress: 0,
    });
    throw err;
  }
}
