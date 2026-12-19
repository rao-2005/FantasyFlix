import fs, { promises as files } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DOWNLOAD_ROOT, activeDownloads, broadcastProgress, safeFilename } from './downloadRegistry';
import type { ActiveDownload } from './downloadRegistry';
import { downloadHlsParallel } from './animeHls';
import type { StagedMedia, TransferProgress } from './animeHls';
import { traceDevStep, withDevTrace } from './trace';
import { saveEpisodeCaption } from './episodeCaptions';
import { EPISODE_MEDIA_PREFIX, EPISODE_SUFFIX } from './episodeLibrary';
import type { EpisodeManifest } from './episodeLibrary';
import { packageEpisodeMedia } from './episodeMedia';
import type { StagedCut } from './episodeMedia';
import { fetchStreamOptions } from './episodeSources';
import { isExpiredStream, requestStream, StreamRetries, withRequestTimeout } from './http';
import type {
  AudioMode, LocalSubtitle, StartStreamDownloadParams, StreamQualityOption, StreamSource, StreamVersion,
} from './types';

function animeFolder(title: string): string {
  return path.join(DOWNLOAD_ROOT, safeFilename(title).replace(/[. ]+$/, '') || 'anime');
}

export function findExistingEpisode(animeTitle: string, episodeNum: number): string | null {
  try {
    for (const file of fs.readdirSync(animeFolder(animeTitle), { withFileTypes: true })) {
      if (!file.isFile()) continue;
      const match = /_ep(\d+(?:\.\d+)?)_([^_]+)_([^_]+?)(?:\.episode\.json|\.(?:mp4|mkv|ts|m3u8))$/i.exec(file.name);
      if (match && Number(match[1]) === episodeNum) return `${match[3]}, ${match[2]}`;
    }
  } catch {}
  return null;
}

function sameQuality(previous: StreamVersion, current?: StreamVersion): boolean {
  return Boolean(current && previous.quality === current.quality && previous.video.kind === current.video.kind
    && Boolean(previous.audio.source) === Boolean(current.audio.source));
}

async function downloadDirect(
  source: StreamSource,
  target: string,
  signal: AbortSignal,
  retries: StreamRetries,
  onProgress: (progress: TransferProgress) => void,
): Promise<StagedMedia> {
  let downloaded = 0;
  let total = 0;
  let validator: string | undefined;
  await retries.run(signal, async () => {
    const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
    if (downloaded) {
      headers.Range = `bytes=${downloaded}-`;
      if (validator) headers['If-Range'] = validator;
    }
    const response = await requestStream(source.url, source.request, signal, headers);

    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    if (response.status === 206 && (!range || Number(range[1]) !== downloaded)) {
      void response.body?.cancel().catch(() => {});
      throw new Error('The provider returned an invalid MP4 resume range');
    }
    if (response.status !== 206) downloaded = 0;
    validator = response.headers.get('etag') ?? response.headers.get('last-modified') ?? undefined;
    total = Number(range?.[2] ?? response.headers.get('content-length') ?? 0);
    traceDevStep('Receiving MP4 media', { status: response.status, offset: downloaded, totalBytes: total || undefined });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('The provider returned an empty video');

    async function* chunks() {
      try {
        for (;;) {
          const { value, done } = await reader!.read();
          if (done) break;
          yield Buffer.from(value);
          downloaded += value.byteLength;
          onProgress({ percent: total > 0 ? downloaded / total * 100 : 0, downloadedBytes: downloaded, totalBytes: total });
        }
      } finally {
        void reader!.cancel().catch(() => {});
      }
    }

    try {
      await pipeline(chunks(), fs.createWriteStream(target, { flags: downloaded ? 'a' : 'w' }), { signal });
    } catch (error) {
      downloaded = (await files.stat(target).catch(() => null))?.size ?? 0;
      throw error;
    }
    if (!downloaded || (total && downloaded !== total)) throw new Error('The video transfer ended early');
  });
  onProgress({ percent: 100, downloadedBytes: downloaded, totalBytes: downloaded });
  return { path: target, mpegTs: false };
}

async function saveEpisode(
  params: StartStreamDownloadParams,
  data: ActiveDownload,
  directory: string,
  destination: string,
  signal: AbortSignal,
) {
  const { option, lookup, selectedSubtitleIds } = params;
  const modes = (['sub', 'dub'] as const).filter(mode => option[mode]);
  const onlyMode = modes.length === 1 ? modes[0] : undefined;
  const defaultMode = onlyMode ?? params.defaultMode;
  const selected = option.subtitles.filter(track => selectedSubtitleIds.includes(track.id));
  traceDevStep('Preparing temporary episode files', { subtitles: selected.length, sharedVideo: option.sharedVideo });
  const stage = await files.mkdtemp(path.join(directory, EPISODE_MEDIA_PREFIX));
  let published = false;
  try {
    const inputs = path.join(stage, 'inputs');
    await files.mkdir(inputs);
    const parts = new Map<string, TransferProgress>();
    const totalParts = (option.sharedVideo ? 1 : modes.length) + modes.filter(mode => option[mode]?.audio.source).length;
    const samples: Array<[number, number]> = [[Date.now(), 0]];
    let lastUpdate = 0;
    let lastTrace = 0;

    const report = (part: string, progress: TransferProgress) => {
      if (signal.aborted) return;
      parts.set(part, progress);
      const aggregate = [...parts.values()];
      const bytes = aggregate.reduce((sum, entry) => sum + entry.downloadedBytes, 0);
      const estimated = aggregate.reduce((sum, entry) => sum + entry.totalBytes, 0);
      const complete = aggregate.reduce((sum, entry) => sum + entry.percent, 0);
      data.progress = Math.max(data.progress, Math.min(98, 0.98 * complete / totalParts));
      data.downloadedBytes = bytes;
      data.totalBytes = Math.max(option.estimatedBytes ?? 0, estimated, bytes) || undefined;

      const now = Date.now();
      if (now - lastUpdate < 300) return;
      lastUpdate = now;
      samples.push([now, bytes]);
      while (samples.length > 2 && now - samples[1][0] >= 6000) samples.shift();
      const [firstTime, firstBytes] = samples[0];
      if (!data.waitingForNetwork && now > firstTime) {
        data.speed = Math.round(Math.max(0, bytes - firstBytes) * 1000 / (now - firstTime));
      }
      if (now - lastTrace >= 2000) {
        lastTrace = now;
        traceDevStep('Download progress', {
          percent: Math.floor(data.progress), bytes, totalBytes: data.totalBytes, bytesPerSecond: data.speed,
        });
      }
      broadcastProgress();
    };

    const retries = new StreamRetries(waiting => {
      if (signal.aborted) return;
      data.waitingForNetwork = waiting;
      if (waiting) data.speed = 0;
      traceDevStep(waiting ? 'Waiting for the network' : 'Network recovered; resuming download');
      broadcastProgress();
    });

    let refresh: Promise<StreamQualityOption> | undefined;
    const refreshOption = () => {
      refresh ??= fetchStreamOptions(lookup, withRequestTimeout(signal, 90_000), { refresh: true, onlyMode }).then(result => {
        const matches = result.options.filter(current =>
          option.sharedVideo === current.sharedVideo
          && modes.every(mode => sameQuality(option[mode]!, current[mode])));
        const match = matches.find(current =>
          modes.every(mode => option[mode]?.bandwidth === current[mode]?.bandwidth))
          ?? (matches.length === 1 ? matches[0] : undefined);
        if (!match) throw new Error('The provider could not refresh the selected stream quality');
        traceDevStep('Refreshed the selected stream', { provider: lookup.providerId, quality: data.quality });
        return match;
      });
      return refresh;
    };

    const transfer = async (name: string, source: (value: StreamQualityOption) => StreamSource) => {
      const output = path.join(inputs, name);
      const fetchMedia = async (current: StreamSource) => {
        traceDevStep('Downloading media part', { part: name, kind: current.kind, url: current.url });
        const media = current.kind === 'hls'
          ? await downloadHlsParallel(current, output, signal, retries, progress => report(name, progress))
          : await downloadDirect(current, output, signal, retries, progress => report(name, progress));
        traceDevStep('Media part downloaded', { part: name, bytes: parts.get(name)?.downloadedBytes });
        return media;
      };
      const current = refresh ? await refresh : option;
      try {
        return { media: await fetchMedia(source(current)), option: current };
      } catch (error) {
        if (refresh || !isExpiredStream(error)) throw error;
        traceDevStep('Refreshing an expired stream link', { provider: lookup.providerId, part: name, reason: String(error) });
        await files.rm(output, { force: true });
        const fresh = await refreshOption();
        return { media: await fetchMedia(source(fresh)), option: fresh };
      }
    };

    const videos: Partial<Record<AudioMode, { media: StagedMedia; option: StreamQualityOption }>> = {};
    const cuts: Partial<Record<AudioMode, StagedCut>> = {};
    for (const mode of modes) {
      videos[mode] = (option.sharedVideo ? videos.sub : undefined)
        ?? await transfer(`${mode}-video`, value => value[mode]!.video);
    }
    for (const mode of modes) {
      const { media, option: videoOption } = videos[mode]!;
      const version = videoOption[mode]!;
      const track = version.audio;
      let audio = { media, index: track.index, lang: track.lang };
      if (track.source) {
        const staged = await transfer(`${mode}-audio`, value => value[mode]!.audio.source!);
        audio = { media: staged.media, index: 0, lang: staged.option[mode]!.audio.lang };
      }
      cuts[mode] = { video: media, audio, bandwidth: version.bandwidth };
    }

    data.progress = 99;
    data.speed = 0;
    data.finalizing = true;
    broadcastProgress();

    traceDevStep('Packaging video and audio for offline playback', { sharedVideo: option.sharedVideo, defaultAudio: defaultMode });
    const paths = await packageEpisodeMedia(stage, cuts, option.sharedVideo, defaultMode, signal);
    const subtitles: Record<AudioMode, LocalSubtitle[]> = { sub: [], dub: [] };
    let failedSubtitleCount = 0;
    for (const [index, selection] of selected.entries()) {
      const name = `caption-${index}.vtt`;
      const target = path.join(stage, name);
      const mode = selection.mode === 'dub' ? 'dub' : 'sub';
      const video = videos[mode];
      if (!video) continue;
      try {
        traceDevStep('Saving subtitle track', { label: selection.label, mode: selection.mode, kind: selection.input.kind });
        const current = refresh ? (await refresh).subtitles.find(track => track.id === selection.id) : selection;
        // Embedded captions must keep the original index when their input has already been downloaded.
        const track = selection.input.kind === 'embedded'
          ? video.option.subtitles.find(item => item.id === selection.id)
          : current;
        if (!track) throw new Error('The provider could not refresh this subtitle');
        let label: string;
        try {
          label = await saveEpisodeCaption(track, video.media, target, signal, retries);
        } catch (error) {
          if (refresh || !isExpiredStream(error)) throw error;
          const fresh = (await refreshOption()).subtitles.find(item => item.id === selection.id);
          if (!fresh) throw error;
          label = await saveEpisodeCaption(fresh, video.media, target, signal, retries);
        }
        const caption = { path: name, label, lang: track.lang, forced: track.forced };
        if (track.mode !== 'dub') subtitles.sub.push(caption);
        if (track.mode !== 'sub') subtitles.dub.push(caption);
      } catch (error) {
        signal.throwIfAborted();
        await files.rm(target, { force: true });
        failedSubtitleCount++;
        traceDevStep('Subtitle track failed', { label: selection.label, reason: String(error) });
      }
    }

    await files.rm(inputs, { recursive: true, force: true });
    const outputFiles = await files.readdir(stage);
    const size = (await Promise.all(outputFiles.map(name => files.stat(path.join(stage, name)))))
      .reduce((bytes, stat) => bytes + stat.size, 0);
    const playbackModes: EpisodeManifest['modes'] = {};
    for (const mode of modes) {
      const file = paths[mode];
      if (!file) throw new Error('Could not package the selected video');
      playbackModes[mode] = { path: file, subtitles: subtitles[mode] };
    }
    const manifest: EpisodeManifest = {
      version: 1,
      mediaDirectory: path.basename(stage),
      size,
      failedSubtitleCount: failedSubtitleCount || undefined,
      defaultMode,
      modes: playbackModes,
    };
    const pointer = path.join(stage, 'publish.json');
    traceDevStep('Publishing episode to the download library', {
      bytes: size, files: outputFiles.length, subCaptions: subtitles.sub.length, dubCaptions: subtitles.dub.length, failedSubtitles: failedSubtitleCount,
    });
    await files.writeFile(pointer, JSON.stringify(manifest));
    signal.throwIfAborted();
    fs.renameSync(pointer, destination);
    published = true;
    data.localPath = destination;
    data.status = 'done';
    data.progress = 100;
    data.totalBytes = data.downloadedBytes;
    data.finalizing = false;
    data.waitingForNetwork = false;
    broadcastProgress();
    traceDevStep('Saved offline episode', { id: data.id, bytes: size, audio: modes.join(', ') });
  } finally {
    if (!published) {
      await files.rm(stage, { recursive: true, force: true });
      traceDevStep('Removed incomplete episode files');
    }
  }
}

export function startStreamDownload(params: StartStreamDownloadParams): string {
  const { option, animeTitle, episodeNum, lookup, coverUrl, animeId } = params;
  if (!Number.isFinite(episodeNum) || episodeNum <= 0) throw new Error('Invalid episode number');
  const directory = animeFolder(animeTitle);
  const safeProvider = safeFilename(lookup.providerId).replace(/[_ ]/g, '-') || 'stream';
  const primary = option.sub ?? option.dub;
  if (!primary) throw new Error('Missing video stream');
  const safeQuality = safeFilename(primary.quality).replace(/[_ ]/g, '-') || 'source';
  const singleMode = option.sub && option.dub ? '' : option.sub ? '-sub' : '-dub';
  const base = `${path.basename(directory)}_ep${episodeNum}_${safeProvider}_${safeQuality}${singleMode}`;
  const destination = path.join(directory, base + EPISODE_SUFFIX);
  const previous = [...activeDownloads.values()].find(entry =>
    entry.destination === destination && entry.data.status === 'downloading' && !entry.abort?.signal.aborted);
  if (previous) return previous.data.id;

  fs.mkdirSync(directory, { recursive: true });
  if (!fs.lstatSync(directory).isDirectory()) throw new Error('Invalid anime download folder');
  const metaPath = path.join(directory, 'meta.json');
  if (!fs.existsSync(metaPath) && (animeId || coverUrl)) {
    try { fs.writeFileSync(metaPath, JSON.stringify({ animeId, animeTitle, coverUrl }, null, 2)); } catch {}
  }
  const coverPath = coverUrl ? path.join(directory, 'cover.jpg') : undefined;
  if (coverUrl && coverPath && !fs.existsSync(coverPath)) {
    void fetch(coverUrl).then(async response => {
      if (response.ok) await files.writeFile(coverPath, Buffer.from(await response.arrayBuffer()));
    }).catch(() => {});
  }

  const id = randomUUID();
  const abort = new AbortController();
  const quality = option.sub && option.dub && option.sub.quality !== option.dub.quality
    ? `Sub ${option.sub.quality} / Dub ${option.dub.quality}`
    : primary.quality;
  const data: ActiveDownload = {
    id, animeTitle, episodeNumber: episodeNum, quality, source: lookup.providerId, coverPath,
    status: 'downloading', localPath: '', progress: 0, downloadedBytes: 0, totalBytes: option.estimatedBytes,
  };
  activeDownloads.set(id, { data, abort, destination });
  broadcastProgress();

  void withDevTrace('Stream download', async () => {
    traceDevStep('Queued stream download', {
      id, anime: animeTitle, episode: episodeNum, provider: lookup.providerId, quality, estimatedBytes: option.estimatedBytes,
    });
    try {
      await saveEpisode(params, data, directory, destination, abort.signal);
    } catch (error) {
      if (abort.signal.aborted) {
        activeDownloads.delete(id);
        traceDevStep('Stream download cancelled', { id });
      } else {
        data.status = 'error';
        data.error = error instanceof Error ? error.message : 'Download failed';
        data.waitingForNetwork = false;
        data.finalizing = false;
        traceDevStep('Stream download failed', { id, reason: data.error });
      }
      broadcastProgress();
    }
  });
  return id;
}
