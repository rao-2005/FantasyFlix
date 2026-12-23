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
import { MUTE_MEDIA_JS, SILENT_WEBVIEW_PROPS } from '../../constants/snifferScripts';
import { acceptCineflixLink, CINEFLIX_PAGE, CINEFLIX_TIMEOUT_MS } from '../../api/cineflixCheck';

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
  /** Load `uri` inside an iframe of a blank page (FilmU's player only runs framed). */
  framed?: boolean;
  /** Survives cancelAllWebJobs(): a download in the background must outlive the player screen. */
  keep?: boolean;
  /** Owner of the job (a server search); cancelWebJobsByTag() ends every job with the tag. */
  tag?: string;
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
const waiting: Array<{ run: () => void; drop: () => void; keep?: boolean; tag?: string }> = [];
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
      keep: opts.keep,
      tag: opts.tag,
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

/**
 * Cancel every job (the player went away). Running and queued jobs resolve with their timeout value.
 * Jobs marked `keep` (downloads) stay unless `all` is set.
 */
export function cancelAllWebJobs(all = false) {
  for (let i = waiting.length - 1; i >= 0; i--) {
    if (all || !waiting[i].keep) waiting.splice(i, 1)[0].drop();
  }
  for (const job of [...useJobs.getState().jobs]) if (all || !job.keep) finish(job, job.onTimeout());
}

/** Cancel the jobs (running and queued) that belong to one server search. */
export function cancelWebJobsByTag(tag: string) {
  for (let i = waiting.length - 1; i >= 0; i--) {
    if (waiting[i].tag === tag) waiting.splice(i, 1)[0].drop();
  }
  for (const job of [...useJobs.getState().jobs]) if (job.tag === tag) finish(job, job.onTimeout());
}

/** Rendition playlists of a master (alone they are silent or subtitle-only), never a mirror. */
const CHILD_PLAYLIST = /\/(audio|subtitles?|subs)_[^/]*\.m3u8|\/(audio|subs|subtitles?)\/[^/]+\/index\.m3u8/i;

const SNIFF_JS = `
(function() {
  if (window.__fxSniffHooked) return;
  window.__fxSniffHooked = true;
  function post(u) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'FX_STREAM', url: u })); } catch (e) {}
  }
  // CineFlix works through several sources one after the other and starts with vixsrc (limited and
  // often refused). Links from that source are held back for the first 12 s (the page then tries the
  // next source), after which the page is reloaded once and every source is allowed.
  var CF = location.host === 'cineflix.click';
  var cfT0 = 0;
  if (CF) {
    try { cfT0 = +sessionStorage.getItem('fxCfT0') || 0; if (!cfT0) { cfT0 = Date.now(); sessionStorage.setItem('fxCfT0', String(cfT0)); } } catch (e) { cfT0 = Date.now(); }
    if (window.top === window) setTimeout(function() {
      try { if (!sessionStorage.getItem('fxCfR')) { sessionStorage.setItem('fxCfR', '1'); location.reload(); } } catch (e) {}
    }, Math.max(0, 12000 - (Date.now() - cfT0)));
  }
  function cfHeld(u) {
    if (!CF || typeof u !== 'string' || Date.now() - cfT0 > 12000) return false;
    var m = /\\/sp\\/hls\\/([^/.?]+)/.exec(u);
    if (!m) return false;
    try { return /\\/\\/vixsrc\\./.test(JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))).u || ''); } catch (e) { return false; }
  }
  var CF_BLOCKED = 'https://cineflix.click/sp/blocked';
  function check(u) {
    if (cfHeld(u)) return;
    if (!u || typeof u !== 'string' || u.indexOf('http') !== 0) return;
    if (/\\/(audio|subtitles?|subs)_[^/]*\\.m3u8|\\/(audio|subs|subtitles?)\\/[^/]+\\/index\\.m3u8/i.test(u)) return;
    if (u.indexOf('hakunaymatata') < 0 && /\\/audio\\/|audio\\.m3u8|_audio|-audio|\\/audios\\/|track\\/audio|\\.aac|\\.m4a|demo|preview|trailer/i.test(u)) return;
    if (/\\.m3u8/i.test(u) || (/\\.mp4/i.test(u) && !/init\\.mp4|\\/segment/i.test(u))) post(u);
  }
  // hls.js fetches its playlists from a worker, which the fetch/XHR hooks below never see, but the
  // page still hands the URL to loadSource(). Wrap it as soon as the library defines itself.
  try {
    var HlsRef = window.Hls;
    Object.defineProperty(window, 'Hls', {
      configurable: true,
      get: function() { return HlsRef; },
      set: function(v) {
        HlsRef = v;
        try {
          var ls = v.prototype.loadSource;
          v.prototype.loadSource = function(u) {
            try { var abs = new URL(u, location.href).href; if (cfHeld(abs)) return ls.call(this, CF_BLOCKED); check(abs); } catch (e) {}
            return ls.apply(this, arguments);
          };
        } catch (e) {}
      }
    });
  } catch (e) {}
  // A stream is captured when it is REQUESTED, before anyone knows it works. A page that asks its
  // servers one after another (403, 500, then one that plays) would hand over the first, dead one.
  // Tell the app when a captured URL's own response failed so it can drop it and keep listening.
  function bad(u, status) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'FX_STREAM_BAD', url: u, status: status })); } catch (e) {}
  }
  var f = window.fetch;
  if (f) window.fetch = function(i) {
    var fu; try { fu = typeof i === 'string' ? i : (i && i.url); if (cfHeld(fu)) return Promise.reject(new TypeError('blocked')); check(fu); } catch (e) {}
    var pr = f.apply(this, arguments);
    try { pr.then(function(r) { if (r && r.status >= 400 && fu) bad(fu, r.status); }, function() {}); } catch (e) {}
    return pr;
  };
  var o = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(m, u) {
    try {
      if (cfHeld(u)) return o.call(this, m, CF_BLOCKED);
      check(u);
      var xhr = this;
      xhr.addEventListener('loadend', function() { try { if (xhr.status >= 400) bad(u, xhr.status); } catch (e) {} });
    } catch (e) {}
    return o.apply(this, arguments);
  };
  window.alert = function() {}; window.confirm = function() { return true; }; window.open = function() { return null; };
  var seenRes = {};
  setInterval(function() {
    try {
      // Media element and player requests never pass through fetch/XHR hooks, but they are
      // listed in the page's resource timing.
      performance.getEntriesByType('resource').forEach(function(e) {
        if (!seenRes[e.name]) { seenRes[e.name] = 1; check(e.name); }
        if (e.responseStatus >= 400 && !seenRes['bad:' + e.name]) { seenRes['bad:' + e.name] = 1; bad(e.name, e.responseStatus); }
      });
    } catch (e) {}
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
export function sniffEmbed(uri: string, timeoutMs = 12000, tag?: string): Promise<string[]> {
  return sniffEmbedJob(uri, timeoutMs, false, tag).promise;
}

/** As sniffEmbed, but can be cancelled (resolving at once with what was captured) and can be kept alive for a download. */
export function sniffEmbedJob(uri: string, timeoutMs = 12000, keep = false, tag?: string): { promise: Promise<string[]>; cancel: () => void } {
  const found: string[] = [];
  // CineFlix tries its sources one after the other, so it gets longer than the rest, and a link is
  // taken only once it has passed the checks in api/cineflixCheck.ts.
  const cineflix = CINEFLIX_PAGE.test(uri);
  if (cineflix) timeoutMs = CINEFLIX_TIMEOUT_MS;
  const checking = new Set<string>();
  // FilmU's player (vidly.pro) redirects to /embed-only when opened directly; like any site that
  // embeds it, give it a page with an iframe.
  const framed = /^https:\/\/vidly\.pro\//i.test(uri);
  let quiet: ReturnType<typeof setTimeout> | null = null;
  const job = runWebJob<string[]>({
    uri,
    earlyScript: SNIFF_JS,
    timeoutMs,
    keep,
    tag,
    framed,
    onTimeout: () => found.slice(),
    onMessage: (data) => {
      if (data?.type === 'FX_STREAM_BAD' && data.url) {
        // That capture answered HTTP 4xx/5xx: not a mirror. Keep listening for the page's next one.
        const i = found.indexOf(data.url);
        if (i >= 0) {
          found.splice(i, 1);
          console.info(`[Sniffer] dropped capture that answered HTTP ${data.status}: ${String(data.url).slice(0, 90)}`);
        }
        return undefined;
      }
      if (data?.type !== 'FX_STREAM' || !data.url || found.includes(data.url)) return undefined;
      const take = (u: string) => {
        if (found.includes(u)) return;
        found.push(u);
        if (quiet) clearTimeout(quiet);
        quiet = setTimeout(() => { if (found.length > 0) job.finishNow(found.slice()); }, 900);
      };
      if (!cineflix) { take(data.url); return undefined; }
      // Only master playlists of the relay are candidates; each is checked once.
      if (!/\/sp\/hls\//.test(data.url) || checking.has(data.url)) return undefined;
      checking.add(data.url);
      acceptCineflixLink(data.url).then((ok) => { if (ok) take(data.url); });
      return undefined;
    },
  });
  return {
    promise: job.promise.finally(() => { if (quiet) clearTimeout(quiet); }),
    cancel: () => job.finishNow(found.slice()),
  };
}

/**
 * Run a bridge script inside a real page and resolve with the first message `pick` accepts.
 * Resolves with `fallback` on timeout. Never rejects.
 */
export function runPageScript<T>(uri: string, script: string, pick: (data: any) => T | undefined, fallback: T, timeoutMs = 15000, tag?: string): Promise<T> {
  return runWebJob<T>({ uri, script, timeoutMs, tag, onTimeout: () => fallback, onMessage: pick }).promise;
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
      if (useHosts.getState().ids.length === 0) cancelAllWebJobs(true);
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
            source={job.framed
              ? { html: `<body style="margin:0"><iframe src="${job.uri.replace(/"/g, '%22')}" allow="autoplay; fullscreen; encrypted-media" style="border:0;width:100vw;height:100vh"></iframe></body>`, baseUrl: 'https://embed.invalid/' }
              : { uri: job.uri }}
            userAgent={MOBILE_UA}
            javaScriptEnabled
            domStorageEnabled
            {...SILENT_WEBVIEW_PROPS}
            originWhitelist={['*']}
            mixedContentMode="always"
            injectedJavaScriptBeforeContentLoaded={MUTE_MEDIA_JS + (job.earlyScript || '')}
            injectedJavaScript={job.script || 'true;'}
            onShouldStartLoadWithRequest={(req) => {
              const u = req.url;
              // Some players (VidRift) jump to the next episode by themselves, which would make the
              // sniffer capture the wrong episode's stream.
              if (u && /autonext=1/i.test(u) && u !== job.uri) return false;
              if (u && u.startsWith('http') && /\.m3u8/i.test(u) && !CHILD_PLAYLIST.test(u)) job.onMessage({ type: 'FX_STREAM', url: u });
              return true;
            }}
            onMessage={(e) => {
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
