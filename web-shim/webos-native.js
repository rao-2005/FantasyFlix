/*
 * FantasyFlix webOS — native layer, backed by the local Node service (service/).
 * Defines the same objects the Android WebView host did, so the android-tv shims run unchanged:
 *   window.FlixNative   sync methods (sync XHR to the service)  — tv-bridge.js / tv-downloads.js / tv-calls.js
 *   window.FlixExtract  async helpers (callback ids)             — tv-extract.js
 * Also: stream-proxy patching (Referer/CORS for stream CDNs), the iframe embed sniffer, the service
 * event stream (→ window.__flixEmit), permissions, watch-party exit hook and voice-search launch.
 */
(function () {
  'use strict';
  var S = window.__flixSvc;
  var P = window.FlixPolicy;
  var nativeFetch = window.fetch;
  var XHR = XMLHttpRequest;
  var xhrOpen = XHR.prototype.open;
  var log = function (m) { try { console.log('[webos] ' + m); } catch (e) {} };

  // ── RPC ────────────────────────────────────────────────────────────────────
  function rpcUrl(name) { return S.base + '/rpc/' + name + '?t=' + S.token; }
  function rpcSync(name, args) {
    try {
      var x = new XHR();
      xhrOpen.call(x, 'POST', rpcUrl(name), false);
      x.send(JSON.stringify(args || []));
      if (x.status !== 200) return null;
      return JSON.parse(x.responseText).r;
    } catch (e) { return null; }
  }
  function rpcAsync(name, args, cb) {
    nativeFetch(rpcUrl(name), { method: 'POST', body: JSON.stringify(args || []) })
      .then(function (r) { return r.json(); })
      .then(function (j) { cb(j && j.r !== undefined ? j.r : null); })
      .catch(function (e) { cb(null, e); });
  }
  function rpcFire(name, args) { rpcAsync(name, args, function () {}); }

  // ── Service events → __flixEmit ────────────────────────────────────────────
  try {
    var es = new EventSource(S.base + '/events?t=' + S.token);
    es.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (window.__flixEmit) window.__flixEmit(m.c, m.p);
    };
  } catch (e) { log('EventSource unavailable'); }

  // ── FlixNative (sync) ──────────────────────────────────────────────────────
  var SYNC = ['updateGetState', 'updateCheck', 'updateDownload', 'updateInstall', 'updatePostpone', 'updateSetAutoCheck',
    'downloadStart', 'downloadCancel', 'downloadGetDir', 'downloadCheckExists', 'downloadDeleteFile',
    'continuityUpdateState', 'continuitySetActive', 'continuityLocalIp', 'deviceName'];
  var N = {};
  SYNC.forEach(function (n) { N[n] = function () { return rpcSync(n, Array.prototype.slice.call(arguments)); }; });
  N.downloadOpenFolder = function () {};
  N.log = function (m) { rpcFire('log', [String(m)]); };
  N.platform = function () { return 'webos'; };
  N.appVersion = function () { return ''; };

  // machineId: service-persisted id (survives reinstall of the web app, not of the service data dir).
  N.machineId = function () {
    var id = rpcSync('machineId', []);
    if (id) return id;
    try { return localStorage.getItem('flix.webos.deviceId') || ''; } catch (e) { return ''; }
  };

  // Camera presence: TVs rarely have one. enumerateDevices fills this in after load.
  var camera = false, micState = 'not-determined';
  try {
    navigator.mediaDevices.enumerateDevices().then(function (ds) { camera = ds.some(function (d) { return d.kind === 'videoinput'; }); });
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'microphone' }).then(function (p) {
        function sync() { micState = p.state === 'prompt' ? 'not-determined' : p.state; }
        sync(); p.onchange = sync;
      }).catch(function () {});
    }
  } catch (e) {}
  N.hasCamera = function () { return camera; };

  // Permissions (Settings › Permissions)
  N.permissionsStatus = function () {
    return JSON.stringify({ platform: 'webos', isPackaged: true, isDev: false, microphone: micState, camera: camera ? 'not-determined' : 'restricted', localNetwork: 'granted' });
  };
  N.permissionsRequest = function (kind) {
    function done(state) { if (kind === 'microphone') micState = state; if (window.__flixEmit) window.__flixEmit('permissions:result', { kind: kind, state: state }); }
    if (kind !== 'microphone' && kind !== 'camera') return;
    if (kind === 'camera' && !camera) return done('restricted');
    try {
      navigator.mediaDevices.getUserMedia(kind === 'camera' ? { video: true } : { audio: true }).then(function (s) {
        s.getTracks().forEach(function (t) { t.stop(); }); done('granted');
      }).catch(function () { done('denied'); });
    } catch (e) { done('denied'); }
  };
  N.permissionsOpenSettings = function () {
    window.__flixLuna && window.__flixLuna('luna://com.webos.applicationManager/launch', { id: 'com.palm.app.settings' });
  };

  // Watch party: leave the hosted room before the app exits (Back from root / app close).
  var hosting = false, leaveDone = null;
  N.watchPartySetHosting = function (h) { hosting = !!h; };
  N.watchPartyLeft = function () { var f = leaveDone; leaveDone = null; if (f) f(); };
  window.__flixBeforeExit = function (then) {
    if (!hosting) return then();
    var fired = false;
    function fin() { if (fired) return; fired = true; hosting = false; then(); }
    leaveDone = fin;
    if (window.__flixEmit) window.__flixEmit('watchparty:leave', null);
    setTimeout(fin, 3000);
  };
  window.FlixNative = N;

  // ── Stream proxy patching ──────────────────────────────────────────────────
  function px(u) { return S.base + '/px?t=' + S.token + '&u=' + encodeURIComponent(u); }
  function maybe(u) {
    var s = typeof u === 'string' ? u : (u && typeof u.href === 'string' ? u.href : null);
    if (!s || !/^https?:\/\//i.test(s) || s.indexOf(S.base) === 0) return u;
    return P && P.shouldProxy(s) ? px(s) : u;
  }
  XHR.prototype.open = function (m, url) {
    var a = Array.prototype.slice.call(arguments); a[1] = maybe(url);
    return xhrOpen.apply(this, a);
  };
  window.fetch = function (input, init) {
    try {
      if (typeof input === 'string' || (input && typeof input.href === 'string')) input = maybe(input);
      else if (input && typeof input.url === 'string') { var r = maybe(input.url); if (r !== input.url) input = new Request(r, input); }
    } catch (e) {}
    return nativeFetch.call(this, input, init);
  };
  [window.HTMLMediaElement, window.HTMLSourceElement, window.HTMLTrackElement].forEach(function (C) {
    if (!C) return;
    var d = Object.getOwnPropertyDescriptor(C.prototype, 'src');
    if (!d || !d.set || !d.configurable) return;
    Object.defineProperty(C.prototype, 'src', { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, maybe(v)); } });
  });
  var setAttr = Element.prototype.setAttribute, MEDIA = { VIDEO: 1, AUDIO: 1, SOURCE: 1, TRACK: 1 };
  Element.prototype.setAttribute = function (n, v) {
    if (MEDIA[this.tagName] && String(n).toLowerCase() === 'src') v = maybe(v);
    return setAttr.call(this, n, v);
  };

  // ── FlixExtract (async) ────────────────────────────────────────────────────
  function emitX(cb, payload) { if (window.__flixEmit) window.__flixEmit('x:' + cb, payload); }
  function register(host, ref) { if (P) P.register(host, ref); rpcFire('registerStreamHost', [host, ref]); }

  // Embed sniffer: hidden iframe loading the embed through the service (see service/lib/sniff.js).
  var MAX_SNIFF = 2, QUEUE_TIMEOUT = 25000, RUN_TIMEOUT = 12000, SETTLE = 1200;
  var active = [], queue = [];
  function embedParts(url) { var m = /^(https?:\/\/[^\/]+)/i.exec(url); return { origin: m ? m[1] : '', host: m ? m[1].replace(/^https?:\/\//, '').replace(/:\d+$/, '') : '' }; }

  function registerHosts(streamUrl, embedUrl) {
    var e = embedParts(embedUrl), sh = embedParts(streamUrl).host;
    if (!sh) return;
    register(sh, e.origin);
    if (e.host) register(e.host, e.origin);
    if (/ngcorp\.dad|celestialdreamer/.test(sh)) ['p16-sg.tiktokcdn.com', 'tiktokcdn.com', 'p16-ttam-va.ibyteimg.com', 'ibyteimg.com'].forEach(function (h) { register(h, 'https://vidrock.net/'); });
    if (sh.indexOf('toustream.xyz') !== -1) { if (P) P.setTouReferer(embedUrl); rpcFire('setTouReferer', [embedUrl]); register('streams.toustream.xyz', embedUrl); register('toustream.xyz', embedUrl); }
    if (sh.indexOf('videasy.to') !== -1 || embedUrl.indexOf('videasy.to') !== -1) ['player.videasy.to', 'videasy.to', 'api.speedracelight.com'].forEach(function (h) { register(h, 'https://player.videasy.to/'); });
  }

  function startSniff(q) {
    var streams = [], subs = [], finished = false, iframe = null, timers = [];
    var s = { cb: q.cb, runId: q.runId };
    function teardown() {
      if (finished) return false;
      finished = true;
      timers.forEach(clearTimeout);
      window.removeEventListener('message', onMsg);
      if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
      var i = active.indexOf(s); if (i >= 0) active.splice(i, 1);
      pump();
      return true;
    }
    function finish(ok) {
      if (finished) return;
      var st = streams.slice(), sb = subs.slice();
      if (!teardown()) return;
      if (ok && st.length) emitX(q.cb, { streamUrls: st, subtitles: sb.map(function (u) { return { label: 'Provider Subtitle', lang: 'en', url: u }; }) });
      else emitX(q.cb, null);
    }
    function onMsg(ev) {
      var d = ev.data;
      if (!d || !d.__flixSniff || d.id !== q.cb || finished) return;
      if (d.kind === 'sub') { if (subs.indexOf(d.url) < 0) subs.push(d.url); return; }
      if (streams.indexOf(d.url) >= 0) return;
      streams.push(d.url); registerHosts(d.url, q.embedUrl);
      timers.push(setTimeout(function () { finish(true); }, SETTLE));
    }
    s.cancel = function () { teardown(); };
    window.addEventListener('message', onMsg);
    active.push(s);
    iframe = document.createElement('iframe');
    iframe.setAttribute('allow', 'autoplay; encrypted-media');
    iframe.style.cssText = 'position:fixed;left:-6000px;top:0;width:1280px;height:720px;border:0;opacity:0.01;pointer-events:none';
    iframe.src = S.base + '/sniffpage?t=' + S.token + '&id=' + encodeURIComponent(q.cb) + '&u=' + encodeURIComponent(q.embedUrl);
    document.body.appendChild(iframe);
    timers.push(setTimeout(function () { if (!finished) finish(streams.length > 0); }, RUN_TIMEOUT));
  }
  function pump() {
    while (active.length < MAX_SNIFF && queue.length) {
      var best = 0;
      for (var i = 1; i < queue.length; i++) if (queue[i].priority < queue[best].priority) best = i;
      var q = queue.splice(best, 1)[0];
      clearTimeout(q.timer);
      if (cancelledRuns[q.runId]) { emitX(q.cb, null); continue; }
      try { startSniff(q); } catch (e) { emitX(q.cb, null); }
    }
  }
  var cancelledRuns = {};
  function enqueue(embedUrl, cb, runId, priority) {
    if (runId && cancelledRuns[runId]) return emitX(cb, null);
    var q = { embedUrl: embedUrl, cb: cb, runId: runId || '', priority: priority < 0 || priority == null ? 1e9 : priority };
    q.timer = setTimeout(function () { var i = queue.indexOf(q); if (i >= 0) { queue.splice(i, 1); emitX(q.cb, null); } }, QUEUE_TIMEOUT);
    queue.push(q); pump();
  }
  function dropQueued(match) {
    queue.filter(match).forEach(function (q) { queue.splice(queue.indexOf(q), 1); clearTimeout(q.timer); emitX(q.cb, null); });
  }

  window.FlixExtract = {
    httpFetch: function (reqJson, cb) {
      var r; try { r = JSON.parse(reqJson); } catch (e) { return emitX(cb, { ok: false, status: 0, error: 'bad request' }); }
      rpcAsync('httpFetch', [r], function (out, err) { emitX(cb, out || { ok: false, status: 0, error: (err && err.message) || 'service error' }); });
    },
    solveAltcha: function (chJson, cb) {
      var c; try { c = JSON.parse(chJson); } catch (e) { return emitX(cb, { number: -1 }); }
      rpcAsync('solveAltcha', [c], function (out) { emitX(cb, out || { number: -1 }); });
    },
    probeStream: function (reqJson, cb) {
      var r; try { r = JSON.parse(reqJson); } catch (e) { return emitX(cb, { ok: false, reason: 'bad request' }); }
      rpcAsync('probeStream', [r], function (out) { emitX(cb, out || { ok: false, reason: 'probe error' }); });
    },
    registerStreamHost: function (host, referer) { register(host, referer); },
    streamHeaders: function (url) { return JSON.stringify(P ? P.probeHeaders(url) : {}); },
    setTouReferer: function (url) { if (P) P.setTouReferer(url); rpcFire('setTouReferer', [url]); },
    sniffEmbed: function (url, cb) { enqueue(url, cb, '', -1); },
    sniffEmbedRun: function (url, cb, runId) { enqueue(url, cb, runId, -1); },
    sniffEmbedPrio: function (url, cb, runId, prio) { enqueue(url, cb, runId, prio); },
    cancelSniff: function (cb) {
      if (!cb) return;
      dropQueued(function (q) { return q.cb === cb; });
      active.filter(function (s) { return s.cb === cb; }).forEach(function (s) { s.cancel(); });
    },
    cancelRun: function (runId) {
      if (!runId) return;
      cancelledRuns[runId] = 1;
      rpcFire('cancelRun', [runId]);
      dropQueued(function (q) { return q.runId === runId; });
      active.filter(function (s) { return s.runId === runId; }).forEach(function (s) { s.cancel(); });
    }
  };

  // ── Voice search / launch params (webOS voice remote → "search for X in FantasyFlix") ──
  function launchQuery(params) {
    if (!params) return '';
    if (typeof params === 'string') { try { params = JSON.parse(params); } catch (e) { return ''; } }
    return String(params.query || params.searchText || params.keyword || (params.intent && (params.intent.value || params.intent.query)) || '').trim();
  }
  function handleLaunch(params) {
    var q = launchQuery(params);
    if (q && window.__flixVoiceSearch) window.__flixVoiceSearch(q);
  }
  document.addEventListener('webOSLaunch', function (e) { handleLaunch(e.detail); });
  document.addEventListener('webOSRelaunch', function (e) { handleLaunch(e.detail); });
  (function initialLaunch() {
    var tries = 0;
    (function go() {
      if (window.__flixVoiceSearch) { try { handleLaunch(window.webOSSystem && window.webOSSystem.launchParams); } catch (e) {} return; }
      if (++tries < 80) setTimeout(go, 250);
    })();
  })();
})();
