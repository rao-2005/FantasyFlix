/**
 * Hidden WebView jobs for the parallel server race.
 *
 * Some servers can only be extracted inside a browser: VidFast is sniffed from its embed page,
 * and Viduki's decryption needs WebAssembly, which Hermes lacks. The player's own sniffer is a
 * single WebView tied to the selected server, so these servers used to sit out the race and were
 * only tried one at a time after it — unlike desktop, where they race with everything else.
 *
 * This is a small pool: each job gets its own invisible, muted WebView, and resolves with the
 * same ExtractedStreamData shape the plain-HTTP extractors return. Mount <HiddenWebJobsHost/>
 * once inside the player; jobs still running when it unmounts are rejected.
 */
import React from 'react';
import { View, Dimensions } from 'react-native';

const WIN = Dimensions.get('window');
import WebView from 'react-native-webview';
import { create } from 'zustand';
import { MUTE_MEDIA_JS } from '../../constants/snifferScripts';

type Settle = (data: any) => void;

interface Job {
  id: number;
  uri: string;
  /** Runs after the page loads (all frames). */
  script?: string;
  /** Runs before page scripts (all frames). Always preceded by MUTE_MEDIA_JS. */
  earlyScript?: string;
  /** Called for every message; return a value (not undefined) to finish the job with it. */
  onMessage: (data: any) => any;
  /** Called on timeout; its return value finishes the job. */
  onTimeout: () => any;
  timeoutMs: number;
  resolve: Settle;
}

interface JobsState {
  jobs: Job[];
  add: (job: Job) => void;
  remove: (id: number) => void;
}

const useJobs = create<JobsState>((set) => ({
  jobs: [],
  add: (job) => set((s) => ({ jobs: [...s.jobs, job] })),
  remove: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
}));

let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function finish(job: Job, value: any) {
  const t = timers.get(job.id);
  if (t) clearTimeout(t);
  timers.delete(job.id);
  useJobs.getState().remove(job.id);
  job.resolve(value);
}

/**
 * At most this many provider pages load at once. Each is a full browser page with its own player,
 * so racing all of them together on a phone costs more memory and CPU than the race saves; the
 * rest wait their turn (their timeout starts when they start, not when they were queued).
 */
const MAX_PAGES = 3;
const waiting: Array<{ run: () => void; drop: () => void }> = [];
let running = 0;
function startNext() {
  while (running < MAX_PAGES && waiting.length) { running++; waiting.shift()!.run(); }
}

export function runWebJob<T>(opts: Omit<Job, 'id' | 'resolve'>): { promise: Promise<T>; finishNow: (v: T) => void } {
  let job: Job | null = null;
  let early: { v: T } | null = null;
  const promise = new Promise<T>((resolve) => {
    const settle = (v: any) => { running--; startNext(); resolve(v); };
    waiting.push({
      run: () => {
        if (early) { settle(early.v); return; }
        job = { ...opts, id: nextId++, resolve: settle };
        timers.set(job.id, setTimeout(() => finish(job!, job!.onTimeout()), opts.timeoutMs));
        useJobs.getState().add(job);
      },
      // Never started: resolve without touching the running count.
      drop: () => resolve(opts.onTimeout()),
    });
    startNext();
  });
  return {
    promise,
    finishNow: (v: T) => {
      if (!job) { early = { v }; return; }
      if (useJobs.getState().jobs.some((j) => j.id === job!.id)) finish(job, v);
    },
  };
}

/** Cancel every job (the player went away). Running and queued jobs resolve with their timeout value. */
export function cancelAllWebJobs() {
  for (const w of waiting.splice(0)) w.drop();
  for (const job of [...useJobs.getState().jobs]) finish(job, job.onTimeout());
}

const SNIFF_JS = `
(function() {
  if (window.__fxSniffHooked) return;
  window.__fxSniffHooked = true;
  function post(u) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'FX_STREAM', url: u })); } catch (e) {}
  }
  function check(u) {
    if (!u || typeof u !== 'string' || u.indexOf('http') !== 0) return;
    if (/\\/audio\\/|audio\\.m3u8|_audio|-audio|\\/audios\\/|track\\/audio|\\.aac|\\.m4a|demo|preview|trailer/i.test(u)) return;
    if (/\\.m3u8/i.test(u) || (/\\.mp4/i.test(u) && !/init\\.mp4|\\/segment/i.test(u))) post(u);
  }
  var f = window.fetch;
  if (f) window.fetch = function(i) { try { check(typeof i === 'string' ? i : (i && i.url)); } catch (e) {} return f.apply(this, arguments); };
  var o = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(m, u) { try { check(u); } catch (e) {} return o.apply(this, arguments); };
  window.alert = function() {}; window.confirm = function() { return true; }; window.open = function() { return null; };
  setInterval(function() {
    try {
      document.querySelectorAll('video').forEach(function(v) {
        check(v.currentSrc || v.src);
        // Forced play is what made the hidden page audible; silence the element first.
        try { v.muted = true; v.volume = 0; } catch (e) {}
        var p = v.play(); if (p && p.catch) p.catch(function() {});
      });
      document.querySelectorAll('.vjs-big-play-button, .jw-display-icon-container, [aria-label*="Play" i], .plyr__control--overlaid').forEach(function(b) {
        try { b.click(); } catch (e) {}
      });
    } catch (e) {}
  }, 500);
})();
true;
`;

/**
 * Sniff an embed page for its stream. Resolves with the captured URLs once none has arrived for a
 * short quiet window (providers often load a teaser first), or with whatever was captured by the
 * deadline. Never rejects; an empty list means nothing was found.
 */
export function sniffEmbed(uri: string, timeoutMs = 12000): Promise<string[]> {
  const found: string[] = [];
  let quiet: ReturnType<typeof setTimeout> | null = null;
  const job = runWebJob<string[]>({
    uri,
    earlyScript: SNIFF_JS,
    timeoutMs,
    onTimeout: () => found.slice(),
    onMessage: (data) => {
      if (data?.type !== 'FX_STREAM' || !data.url || found.includes(data.url)) return undefined;
      found.push(data.url);
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => job.finishNow(found.slice()), 900);
      return undefined;
    },
  });
  return job.promise.finally(() => { if (quiet) clearTimeout(quiet); });
}

/**
 * Run a bridge script inside a real page and resolve with the first message `pick` accepts.
 * Resolves with `fallback` on timeout. Never rejects.
 */
export function runPageScript<T>(uri: string, script: string, pick: (data: any) => T | undefined, fallback: T, timeoutMs = 15000): Promise<T> {
  return runWebJob<T>({ uri, script, timeoutMs, onTimeout: () => fallback, onMessage: pick }).promise;
}

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

/**
 * Mounted hosts, oldest first. Only the oldest renders the pages: the player and the download
 * sheet each mount one, and two hosts rendering the same job would load every page twice and
 * settle it twice. When the last host goes, the jobs go with it.
 */
const useHosts = create<{ ids: number[] }>(() => ({ ids: [] }));
let nextHostId = 1;

export function HiddenWebJobsHost() {
  const jobs = useJobs((s) => s.jobs);
  const [hostId] = React.useState(() => nextHostId++);
  const primary = useHosts((s) => s.ids[0] === hostId);
  React.useEffect(() => {
    useHosts.setState((s) => ({ ids: [...s.ids, hostId] }));
    return () => {
      useHosts.setState((s) => ({ ids: s.ids.filter((id) => id !== hostId) }));
      if (useHosts.getState().ids.length === 0) cancelAllWebJobs();
    };
  }, [hostId]);
  if (!primary || jobs.length === 0) return null;
  return (
    <>
      {jobs.map((job) => (
        // Full-size and transparent, never off-screen or tiny: Android stops running JS in WebViews
        // it considers invisible, and players such as VidFast never start in a 10x10 view (desktop
        // sniffs in a 1280x800 hidden window for the same reason).
        <View
          key={job.id}
          pointerEvents="none"
          style={{ position: 'absolute', top: 0, left: 0, width: WIN.width, height: WIN.height, opacity: 0, zIndex: -9999 }}
        >
          <WebView
            source={{ uri: job.uri }}
            userAgent={MOBILE_UA}
            javaScriptEnabled
            domStorageEnabled
            mediaPlaybackRequiresUserAction={false}
            allowsInlineMediaPlayback
            allowsFullscreenVideo={false}
            originWhitelist={['*']}
            mixedContentMode="always"
            injectedJavaScriptBeforeContentLoaded={MUTE_MEDIA_JS + (job.earlyScript || '')}
            injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
            injectedJavaScript={job.script || 'true;'}
            injectedJavaScriptForMainFrameOnly={false}
            onShouldStartLoadWithRequest={(req) => {
              const u = req.url;
              if (u && u.startsWith('http') && /\.m3u8/i.test(u)) job.onMessage({ type: 'FX_STREAM', url: u });
              return true;
            }}
            onLoadEnd={() => { try { fetch('http://localhost:8899/?DBG=loadEnd&u=' + encodeURIComponent(job.uri)); } catch {} }}
            onError={(ev) => { try { fetch('http://localhost:8899/?DBG=error&u=' + encodeURIComponent(job.uri) + '&d=' + encodeURIComponent(JSON.stringify(ev.nativeEvent).slice(0, 200))); } catch {} }}
            onHttpError={(ev) => { try { fetch('http://localhost:8899/?DBG=http&u=' + encodeURIComponent(job.uri) + '&c=' + ev.nativeEvent.statusCode); } catch {} }}
            onMessage={(e) => {
              try { fetch('http://localhost:8899/?DBG=msg&m=' + encodeURIComponent(String(e.nativeEvent.data).slice(0, 300))); } catch {}
              let data: any;
              try { data = JSON.parse(e.nativeEvent.data); } catch { return; }
              const out = job.onMessage(data);
              if (out !== undefined) finish(job, out);
            }}
            style={{ width: WIN.width, height: WIN.height, backgroundColor: 'transparent' }}
          />
        </View>
      ))}
    </>
  );
}
