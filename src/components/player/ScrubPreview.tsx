import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import { gsap } from 'gsap';
import { EASE, motionOn } from './playerMotion';
import { isHlsStreamUrl } from '../../api/streamApi';
import './scrubPreview.css';

/**
 * Hover preview for the timeline (desktop): a floating box with the hovered time and a frame from
 * that moment.
 *
 * There is no thumbnail data for most servers, so the frame comes from the video itself: a hidden,
 * muted, lowest-quality copy of the stream seeks to the hovered moment and paints one frame into a
 * small canvas. Costs are kept low on purpose:
 *  - nothing is created until the pointer is over the timeline, and everything is torn down
 *    IDLE_MS after it leaves (the cached frames stay);
 *  - frames are bucketed in BUCKET_S slots and cached (CACHE_MAX), so scrubbing back and forth is free;
 *  - one request in flight, latest hover wins; the lowest quality level only, ~4 s of buffer.
 * If the preview video can't load, the box quietly becomes a time label.
 */
const W = 192;
const H = 108;
const TIP_W = W + 16;
const BUCKET_S = 10;          // wider slots: more cache hits, and 10 s is invisible at 192px wide
const CACHE_MAX = 48;
const IDLE_MS = 15000;       // the decoder is expensive to rebuild; hold it a little longer
const SEEK_DEBOUNCE_MS = 40; // only to coalesce a fast sweep, not to delay a frame
/** How long after the stream starts the hidden decoder is built, before anyone hovers. */
const WARM_DELAY_MS = 1200;
/** Nearest cached frame shown while the exact one loads, in slots either side. */
const NEAR_SLOTS = 2;

const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (secs: number): string => {
  const t = Math.max(0, Math.floor(secs));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

const isHlsUrl = isHlsStreamUrl;

interface Props {
  /** The stream that is playing. */
  src?: string;
  duration: number;
}

export const ScrubPreview: React.FC<Props> = ({ src, duration }) => {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // The box is portalled into the player root so it can sit above the captions layer.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setHost((anchorRef.current?.closest('.player-controls')?.parentElement as HTMLElement) || null);
  }, []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const durationRef = useRef(duration);
  durationRef.current = duration;

  useEffect(() => {
    const root = rootRef.current;
    const track = anchorRef.current?.parentElement;
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    const timeEl = timeRef.current;
    if (!root || !track || !host || !canvas || !frame || !timeEl || !src) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cache = new Map<number, HTMLCanvasElement>();
    let video: HTMLVideoElement | null = null;
    let hls: Hls | null = null;
    let ready = false;
    let failed = false;
    let wantBucket = -1;          // slot the pointer is on now
    let seekingBucket = -1;       // slot currently being fetched
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const xTo = gsap.quickTo(root, 'x', { duration: 0.12, ease: EASE.out });

    /** Paints slot `b` if it is cached. True only for an exact hit. */
    const paintFromCache = (b: number): boolean => {
      const c = cache.get(b);
      if (!c) return false;
      ctx.drawImage(c, 0, 0, W, H);
      frame.classList.add('has');
      return true;
    };

    /**
     * Paints the nearest cached frame within NEAR_SLOTS.
     *
     * Blanking the box on every new slot is what made the preview feel slow even when a frame was
     * a few hundred milliseconds away: the eye reads an empty box as "nothing is happening". A
     * neighbouring frame is a few seconds off at worst and is replaced the moment the real one
     * lands.
     */
    const paintNearest = (b: number) => {
      for (let step = 1; step <= NEAR_SLOTS; step++) {
        if (paintFromCache(b - step * BUCKET_S) || paintFromCache(b + step * BUCKET_S)) return;
      }
      frame.classList.remove('has');
    };

    const teardown = () => {
      if (debounce) clearTimeout(debounce);
      try { hls?.destroy(); } catch { /* ignore */ }
      hls = null;
      if (video) {
        video.removeEventListener('seeked', onSeeked);
        video.removeAttribute('src');
        try { video.load(); } catch { /* ignore */ }
      }
      video = null;
      ready = false;
      seekingBucket = -1;
    };

    const markFailed = () => {
      failed = true;
      root.classList.add('nopreview');
      teardown();
    };

    const onSeeked = () => {
      if (!video) return;
      try {
        ctx.drawImage(video, 0, 0, W, H);
        const copy = document.createElement('canvas');
        copy.width = W; copy.height = H;
        copy.getContext('2d')?.drawImage(canvas, 0, 0);
        cache.set(seekingBucket, copy);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as number);
        if (seekingBucket === wantBucket) frame.classList.add('has');
      } catch { markFailed(); return; }
      // The pointer moved on while this frame was loading: fetch the slot it is on now.
      if (wantBucket >= 0 && wantBucket !== seekingBucket && !cache.has(wantBucket)) seekTo(wantBucket);
      else seekingBucket = -1;
    };

    const seekTo = (b: number) => {
      if (failed) return;
      if (!video) createVideo();
      if (!video || !ready) return;       // 'ready' handler seeks to wantBucket when it arrives
      seekingBucket = b;
      try { video.currentTime = b; } catch { markFailed(); }
    };

    const createVideo = () => {
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('error', markFailed);
      const onReady = () => {
        ready = true;
        if (wantBucket >= 0 && !cache.has(wantBucket)) seekTo(wantBucket);
      };
      if (isHlsUrl(src) && Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startLevel: 0,
          capLevelToPlayerSize: true,
          maxBufferLength: 4,
          maxMaxBufferLength: 8,
          backBufferLength: 0,
          fragLoadingMaxRetry: 1,
          manifestLoadingMaxRetry: 1,
          levelLoadingMaxRetry: 1,
          xhrSetup: (xhr) => { xhr.withCredentials = false; },
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!hls) return;
          hls.currentLevel = 0;                // lowest quality: previews are 192px wide
          onReady();
        });
        hls.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) markFailed(); });
        hls.loadSource(src);
        hls.attachMedia(video);
      } else {
        video.addEventListener('loadedmetadata', onReady, { once: true });
        video.src = src;
      }
    };

    const onEnter = () => {
      if (idle) { clearTimeout(idle); idle = undefined; }
      if (motionOn()) gsap.fromTo(root, { autoAlpha: 0, y: 6 }, { autoAlpha: 1, y: 0, duration: 0.14, ease: EASE.out, overwrite: 'auto' });
      else gsap.set(root, { autoAlpha: 1, y: 0 });
    };

    const onMove = (e: MouseEvent) => {
      const dur = durationRef.current;
      if (!isFinite(dur) || dur <= 0) return;
      const rect = track.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const t = pct * dur;
      timeEl.textContent = fmt(t);
      const hr = host.getBoundingClientRect();
      root.style.bottom = `${Math.round(hr.bottom - rect.top + 14)}px`;
      const x = rect.left - hr.left + Math.min(Math.max(pct * rect.width - TIP_W / 2, 0), Math.max(0, rect.width - TIP_W));
      if (motionOn()) xTo(x);
      else gsap.set(root, { x });

      if (failed) return;
      const b = Math.round(t / BUCKET_S) * BUCKET_S;
      if (b === wantBucket) return;
      wantBucket = b;
      if (paintFromCache(b)) return;
      paintNearest(b);                         // keep something on screen while this slot loads
      if (debounce) clearTimeout(debounce);
      // Nothing in flight: go straight there. The debounce exists only to avoid queueing a seek
      // for every slot crossed during a fast sweep, not to put a delay in front of the first frame.
      if (seekingBucket === -1 && ready) seekTo(b);
      else debounce = setTimeout(() => { if (seekingBucket === -1 || !ready) seekTo(b); }, SEEK_DEBOUNCE_MS);
    };

    const onLeave = () => {
      if (motionOn()) gsap.to(root, { autoAlpha: 0, y: 6, duration: 0.1, ease: EASE.in, overwrite: 'auto' });
      else gsap.set(root, { autoAlpha: 0 });
      wantBucket = -1;
      if (idle) clearTimeout(idle);
      idle = setTimeout(teardown, IDLE_MS);    // free the hidden decoder; cached frames stay
    };

    // Build the decoder up front. Creating it on the first hover meant the first frame waited for
    // a manifest fetch, a fragment fetch and a decode — seconds, every time the player opened.
    // It is one lowest-quality rendition with a 4 s buffer, and it is torn down IDLE_MS after the
    // pointer leaves the timeline.
    const warm = setTimeout(() => { if (!failed && !video) createVideo(); }, WARM_DELAY_MS);

    track.addEventListener('mouseenter', onEnter);
    track.addEventListener('mousemove', onMove);
    track.addEventListener('mouseleave', onLeave);
    return () => {
      clearTimeout(warm);
      track.removeEventListener('mouseenter', onEnter);
      track.removeEventListener('mousemove', onMove);
      track.removeEventListener('mouseleave', onLeave);
      if (idle) clearTimeout(idle);
      teardown();
      gsap.killTweensOf(root);
      cache.clear();
    };
  }, [src, host]);

  return (
    <>
      <span ref={anchorRef} style={{ display: 'none' }} />
      {host && createPortal(
        <div ref={rootRef} className="scrub-tip" aria-hidden="true">
          <div ref={frameRef} className="scrub-frame">
            <canvas ref={canvasRef} width={W} height={H} />
          </div>
          <span ref={timeRef} className="scrub-time">00:00</span>
        </div>,
        host,
      )}
    </>
  );
};
