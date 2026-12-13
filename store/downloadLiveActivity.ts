/**
 * Mirrors the running download into an iOS Live Activity, so the Dynamic Island shows the app
 * logo and a progress ring while the app is in the background, and says the download finished.
 *
 * Driven from the download store rather than from startDownload: every way a download can end
 * (done, failed, cancelled, row removed) already lands there, so the activity cannot be left
 * spinning after the download has stopped.
 *
 * Android and non-island iPhones get nothing: `isSupported()` is false there and every call
 * below turns into a no-op.
 */
import { Platform } from 'react-native';
import * as LiveActivity from '../modules/live-activity';
import { DownloadItem, useDownloadStore } from './downloadStore';

/** How often the island is allowed to redraw, and how much progress is worth a redraw. */
const UPDATE_INTERVAL_MS = 1500;
const UPDATE_PROGRESS_STEP = 0.01;

let activityId: string | null = null;
let activityKey: string | null = null;      // download the activity belongs to
let starting = false;
let lastSentAt = 0;
let lastSentProgress = -1;
let lastSubtitle = '';

function formatBytes(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function titleOf(item: DownloadItem): string {
  return item.media_type === 'tv' && item.season != null && item.episode != null
    ? `${item.title} · S${item.season}:E${item.episode}`
    : item.title;
}

function subtitleOf(item: DownloadItem, others: number): string {
  const parts: string[] = [];
  if (item.waitingForNetwork) {
    parts.push('Waiting for the network');
  } else if (item.stage === 'waiting') {
    parts.push('Queued');
  } else if (item.stage === 'finding') {
    parts.push('Finding a stream');
  } else if (item.stage === 'finalizing') {
    parts.push('Finishing up');
  } else {
    const done = formatBytes(item.downloadedBytes);
    const total = formatBytes(item.totalBytes);
    if (done && total) parts.push(`${done} of ${total}`);
    else if (item.quality) parts.push(item.quality);
    else parts.push('Downloading');
  }
  if (item.quality && parts.length === 1 && !parts[0].includes(item.quality)) parts.push(item.quality);
  if (others > 0) parts.push(`+${others} more`);
  return parts.join(' · ');
}

function completedSubtitle(item: DownloadItem): string {
  const size = formatBytes(item.sizeBytes);
  return [item.quality, size, 'Ready to watch'].filter(Boolean).join(' · ');
}

async function handle(downloads: DownloadItem[]) {
  const running = downloads.filter((d) => d.status === 'downloading');
  // The process stays alive for exactly as long as something is downloading, whether or not this
  // phone has a Dynamic Island: the keep-alive is about the downloader, not the island.
  if (running.length > 0) LiveActivity.startKeepAlive();
  else LiveActivity.stopKeepAlive();
  const current = running.find((d) => d.key === activityKey) ?? running[0];

  // Nothing running: close out whatever the activity was tracking.
  if (!current) {
    if (!activityId || !activityKey) return;
    const id = activityId;
    const previous = downloads.find((d) => d.key === activityKey);
    activityId = null;
    activityKey = null;
    if (previous?.status === 'completed') {
      await LiveActivity.finish(id, false, completedSubtitle(previous));
    } else if (previous?.status === 'error') {
      await LiveActivity.finish(id, true, previous.error ? 'Tap to try again' : 'Something went wrong');
    } else {
      // Cancelled downloads drop their row entirely.
      await LiveActivity.cancel(id);
    }
    return;
  }

  const progress = Math.max(0, Math.min(1, current.progress ?? 0));
  const subtitle = subtitleOf(current, running.length - 1);

  if (!activityId) {
    if (starting) return;
    starting = true;
    try {
      const id = await LiveActivity.start(titleOf(current), subtitle, progress);
      if (!id) return;                       // unsupported device, or the user said no
      activityId = id;
      activityKey = current.key;
      lastSentAt = Date.now();
      lastSentProgress = progress;
      lastSubtitle = subtitle;
    } finally {
      starting = false;
    }
    return;
  }

  // The tracked download ended while another one runs: hand the island over to the new one.
  if (activityKey !== current.key) {
    const id = activityId;
    activityId = null;
    activityKey = null;
    await LiveActivity.cancel(id);
    await handle(downloads);
    return;
  }

  const now = Date.now();
  const worthSending =
    subtitle !== lastSubtitle ||
    progress - lastSentProgress >= UPDATE_PROGRESS_STEP ||
    progress >= 1;
  if (!worthSending || now - lastSentAt < UPDATE_INTERVAL_MS) return;
  lastSentAt = now;
  lastSentProgress = progress;
  lastSubtitle = subtitle;
  await LiveActivity.update(activityId, progress, subtitle);
}

let queue: Promise<void> = Promise.resolve();
let unsubscribe: (() => void) | null = null;

/** Starts mirroring downloads into the Dynamic Island. Safe to call more than once. */
export function startDownloadLiveActivityBridge(): () => void {
  if (Platform.OS !== 'ios') return () => {};
  if (unsubscribe) return unsubscribe;

  // A force quit mid-download leaves an activity on screen that nothing is updating.
  queue = queue.then(() => LiveActivity.endAll()).catch(() => {});

  const run = (downloads: DownloadItem[]) => {
    // One at a time: ActivityKit calls are async and the store can fire faster than they finish.
    queue = queue.then(() => handle(downloads)).catch(() => {});
  };

  const stop = useDownloadStore.subscribe((state) => run(state.downloads));
  run(useDownloadStore.getState().downloads);

  unsubscribe = () => {
    stop();
    unsubscribe = null;
  };
  return unsubscribe;
}
