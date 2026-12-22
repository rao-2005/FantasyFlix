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
  // The service listens on several ports because the browser allows 6 connections to each: a server search
  // would otherwise starve the video and freeze blocking calls. ports[0] short calls, [1] sniffer, rest long calls.
  var turn = 0;
  function portBase(i) { var p = (S.ports || [])[i]; return p ? 'http://127.0.0.1:' + p : S.base; }
  function rpcUrl(name, long) {
    var n = (S.ports || []).length - 2;
    return portBase(long && n > 0 ? 2 + (turn++ % n) : 0) + '/rpc/' + name + '?t=' + S.token;
  }
  var LONG = { httpFetch: 1, solveAltcha: 1, probeStream: 1 };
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
    nativeFetch(rpcUrl(name, LONG[name]), { method: 'POST', body: JSON.stringify(args || []) })
      .then(function (r) { return r.json(); })
      .then(function (j) { cb(j && j.r !== undefined ? j.r : null); })
      .catch(function (e) { cb(null, e); });
  }
  // Calls without a result go out one after the other: two `updateState` calls must not overtake each
  // other, and afterFires() lets a probe wait until the hosts it depends on are registered.
  var fires = Promise.resolve(), firing = 0;
  function rpcFire(name, args) {
    firing++;
    fires = fires.then(function () {
      return new Promise(function (resolve) { rpcAsync(name, args, function () { firing--; resolve(); }); });
    });
  }
  function afterFires(fn) { if (firing) fires.then(fn); else fn(); }
  function emitNow(channel, payload) { if (window.__flixEmit) window.__flixEmit(channel, payload); }

  // ── Service events → __flixEmit ────────────────────────────────────────────
  // The browser reconnects by itself (and gets what it missed); a service that stays away or no longer
  // accepts our token was restarted or killed, which __flixRecover in webos-boot.js repairs.
  var es = null, esErrors = 0, lastEvent = '', updState = null, activeDownloads = {};
  function connectEvents() {
    if (es && es.readyState === 1) return;
    try {
      if (es) es.close();
      var me = es = new EventSource(S.base + '/events?t=' + S.token + '&last=' + lastEvent);
      esErrors = 0;
      me.onopen = function () { esErrors = 0; };
      me.onerror = function () {
        if (me !== es) return;
        if (me.readyState === 2 || ++esErrors >= 2) { me.close(); recover(); }
      };
      me.onmessage = function (ev) {
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (ev.lastEventId) lastEvent = ev.lastEventId;
        if (m.c === 'svc:hello') {
          if (m.p.instance !== S.instance) recover();       // learns the new ports, then restore()
          return;
        }
        if (m.c === 'update:state') updState = JSON.stringify(m.p);
        if (m.c === 'download:result' && m.p) delete activeDownloads[m.p.key];
        emitNow(m.c, m.p);
      };
    } catch (e) { log('EventSource unavailable'); }
  }
  var recoverTimer = null;
  function recover() {
    clearTimeout(recoverTimer);
    recoverTimer = setTimeout(recover, 15000);      // until __flixSvcUp reports success
    if (window.__flixRecover) window.__flixRecover();
  }
  window.__flixSvcUp = function (restarted) {
    clearTimeout(recoverTimer);
    if (restarted) restore();
    connectEvents();
  };
  // A new service process knows nothing: give it back what the page had told the old one.
  var hosts = {}, touReferer = null, contState = null, contActive = null;
  function restore() {
    log('service restarted, restoring its state');
    Object.keys(hosts).forEach(function (h) { rpcFire('registerStreamHost', [h, hosts[h]]); });
    if (touReferer) rpcFire('setTouReferer', [touReferer]);
    if (contState) rpcFire('continuityUpdateState', [contState]);
    if (contActive) rpcFire('continuitySetActive', [contActive]);
    Object.keys(activeDownloads).forEach(function (k) {
      delete activeDownloads[k];
      emitNow('download:progress', { key: k, status: 'error', error: 'Download interrupted' });
      emitNow('download:result', { key: k, success: false, error: 'Download interrupted' });
    });
    rpcAsync('updateGetState', [], function (st) { if (st) { updState = st; emitNow('update:state', JSON.parse(st)); } });
  }
  connectEvents();

  // ── FlixNative (sync) ──────────────────────────────────────────────────────
  // Each is a blocking request. `lost` = what the page gets while the service is away, in the shape
  // Android returns; values the service sent at boot (S.info) need no request at all.
  var info = S.info || {}, N = {};
  updState = info.updateState || null;
  function sync(name, lost) {
    N[name] = function () {
      var v = rpcSync(name, Array.prototype.slice.call(arguments));
      return v === null || v === undefined ? (typeof lost === 'function' ? lost() : lost) : v;
    };
  }
  var NO_SERVICE = JSON.stringify({ success: false, error: 'FantasyFlix service is not running' });
  ['updateGetState', 'updateCheck', 'updateDownload', 'updatePostpone', 'updateSetAutoCheck'].forEach(function (n) {
    sync(n, function () { return updState; });
  });
  sync('updateInstall', JSON.stringify({ ok: false, error: 'FantasyFlix service is not running' }));
  sync('downloadStart', NO_SERVICE); sync('downloadCancel', NO_SERVICE); sync('downloadDeleteFile', NO_SERVICE);
  sync('downloadCheckExists', false); sync('continuityLocalIp', '');
  var startDownload = N.downloadStart;
  N.downloadStart = function (json) {
    var out = startDownload(json);
    try { if (JSON.parse(out).accepted) activeDownloads[JSON.parse(json).key] = 1; } catch (e) {}
    return out;
  };
  N.downloadGetDir = function () { return info.downloadDir || (info.downloadDir = rpcSync('downloadGetDir', [])) || ''; };
  N.deviceName = function () { return info.deviceName || (info.deviceName = rpcSync('deviceName', [])) || 'LG webOS TV'; };
  N.continuityUpdateState = function (json) {
    var p; try { p = JSON.parse(json); } catch (e) { return; }
    contState = Object.assign(contState || {}, p);
    rpcFire('continuityUpdateState', [p]);
  };
  N.continuitySetActive = function (json) {
    try { contActive = JSON.parse(json); } catch (e) { return; }
    rpcFire('continuitySetActive', [contActive]);
  };
  N.downloadOpenFolder = function () {};
  N.log = function (m) { rpcFire('log', [String(m)]); };
  N.platform = function () { return 'webos'; };
  N.appVersion = function () { return S.version || ''; };

  // machineId: service-persisted id (survives reinstall of the web app, not of the service data dir).
  N.machineId = function () {
    var id = info.machineId || (info.machineId = rpcSync('machineId', []));
    if (id) return id;
    try { return localStorage.getItem('flix.webos.deviceId') || ''; } catch (e) { return ''; }
  };

  // Camera presence: TVs rarely have one. enumerateDevices fills this in after load.
  var camera = false, micState = 'not-determined';
  try {
    navigator.mediaDevices.enumerateDevices().then(function (ds) { camera = ds.some(function (d) { return d.kind === 'videoinput'; }); }).catch(function () {});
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
    if (leaveDone) return;                 // Back pressed again while already leaving
    if (!hosting) return then();
    var fired = false;
    function fin() { if (fired) return; fired = true; hosting = false; leaveDone = null; then(); }
    leaveDone = fin;
    if (window.__flixEmit) window.__flixEmit('watchparty:leave', null);
    setTimeout(fin, 4000);
  };
  window.FlixNative = N;

  // ── Stream proxy patching ──────────────────────────────────────────────────
  // The headers are chosen here (rf / og): this copy of the policy knows a host as soon as it is registered.
  function px(u) {
    var p = P.policyFor(u), strip = p.stripReferer;
    return S.base + '/px?t=' + S.token + '&rf=' + encodeURIComponent((!strip && p.referer) || '') +
      '&og=' + encodeURIComponent((!strip && p.origin) || '') + '&u=' + encodeURIComponent(u);
  }
  var PX = /^http:\/\/127\.0\.0\.1:\d+\/px\?.*?&u=([^&]*)/;
  function maybe(u, blockedUrl) {
    var s = typeof u === 'string' ? u : (u && typeof u.href === 'string' ? u.href : null);
    if (!s || !/^https?:\/\//i.test(s) || s.indexOf(S.base) === 0) return u;
    if (P && P.shouldProxy(s)) return px(s);
    return P && P.isBlocked(s) ? (blockedUrl || 'data:text/plain,') : u;    // ads / trackers (Android AdBlocker)
  }
  // hls.js resolves a playlist's relative lines against responseURL, so it must be the address of the
  // stream (after redirects), not of our proxy.
  var ru = Object.getOwnPropertyDescriptor(XHR.prototype, 'responseURL');
  if (ru && ru.get) Object.defineProperty(XHR.prototype, 'responseURL', { configurable: true, enumerable: true, get: function () {
    var v = ru.get.call(this), m = PX.exec(v || '');
    return m ? this.getResponseHeader('X-Flix-Url') || decodeURIComponent(m[1]) : v;
  } });
  XHR.prototype.open = function (m, url) {
    var a = Array.prototype.slice.call(arguments); a[1] = maybe(url);
    return xhrOpen.apply(this, a);
  };
  window.fetch = function (input, init) {
    try {
      if (typeof input === 'string' || (input && typeof input.href === 'string')) input = maybe(input);
      else if (input && typeof input.url === 'string') { var r = maybe(input.url); if (r !== input.url) input = new Request(r, input); }
    } catch (e) {}
    return nativeFetch.call(this, input, init).then(function (res) {
      var m = PX.exec(res.url || '');
      if (m) try { Object.defineProperty(res, 'url', { value: res.headers.get('X-Flix-Url') || decodeURIComponent(m[1]) }); } catch (e) {}
      return res;
    });
  };
  function maybeScript(v) { return maybe(v, 'data:text/javascript,'); }
  [window.HTMLMediaElement, window.HTMLSourceElement, window.HTMLTrackElement, window.HTMLScriptElement].forEach(function (C) {
    if (!C) return;
    var d = Object.getOwnPropertyDescriptor(C.prototype, 'src');
    if (!d || !d.set || !d.configurable) return;
    var route = C === window.HTMLScriptElement ? maybeScript : function (v) { return maybe(v); };
    Object.defineProperty(C.prototype, 'src', { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, route(v)); } });
  });
  var setAttr = Element.prototype.setAttribute, MEDIA = { VIDEO: 1, AUDIO: 1, SOURCE: 1, TRACK: 1, SCRIPT: 1 };
  Element.prototype.setAttribute = function (n, v) {
    if (MEDIA[this.tagName] && String(n).toLowerCase() === 'src') v = this.tagName === 'SCRIPT' ? maybeScript(v) : maybe(v);
    return setAttr.call(this, n, v);
  };

  // ── FlixExtract (async) ────────────────────────────────────────────────────
  // Always later, never inside the call that asked: Android answers through a posted message too.
  function emitX(cb, payload) { setTimeout(function () { emitNow('x:' + cb, payload); }, 0); }
  function register(host, ref) {
    if (!host) return;
    if (P) P.register(host, ref);
    if (hosts[host] !== undefined && (!ref || hosts[host] === ref)) return;      // the service knows it already
    hosts[host] = ref || '';
    rpcFire('registerStreamHost', [host, ref]);
  }
  function setTou(url) { touReferer = url; if (P) P.setTouReferer(url); rpcFire('setTouReferer', [url]); }

  // Embed sniffer: hidden iframe loading the embed through the service (see service/lib/sniff.js).
  // 6 at once, as on Android: with 2, the later servers of a race waited in the queue and looked like
  // servers checked one after another. Lower this if a low-RAM TV struggles.
  var MAX_SNIFF = 6, QUEUE_TIMEOUT = 25000, RUN_TIMEOUT = 12000, SETTLE = 1200;
  var active = [], queue = [];
  function embedParts(url) { var m = /^(https?:\/\/[^\/]+)/i.exec(url); return { origin: m ? m[1] : '', host: m ? m[1].replace(/^https?:\/\//, '').replace(/:\d+$/, '') : '' }; }

  function registerHosts(streamUrl, embedUrl) {
    var e = embedParts(embedUrl), sh = embedParts(streamUrl).host;
    if (!sh) return;
    register(sh, e.origin);
    if (e.host) register(e.host, e.origin);
    if (/ngcorp\.dad|celestialdreamer/.test(sh)) ['p16-sg.tiktokcdn.com', 'tiktokcdn.com', 'p16-ttam-va.ibyteimg.com', 'ibyteimg.com'].forEach(function (h) { register(h, 'https://vidrock.net/'); });
    if (sh.indexOf('toustream.xyz') !== -1) { setTou(embedUrl); register('streams.toustream.xyz', embedUrl); register('toustream.xyz', embedUrl); }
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
      if (d.kind === 'fail') { if (!streams.length) finish(false); return; }       // page gone: do not wait 12 s
      if (d.kind === 'streams') {                                                   // read from the player itself: final
        (d.urls || []).forEach(function (u) { if (typeof u === 'string' && streams.indexOf(u) < 0) { streams.push(u); registerHosts(u, q.embedUrl); } });
        if (streams.length) finish(true);
        return;
      }
      if (typeof d.url !== 'string') return;
      if (d.kind === 'sub') { if (subs.indexOf(d.url) < 0) subs.push(d.url); return; }
      if (streams.indexOf(d.url) >= 0) return;
      streams.push(d.url); registerHosts(d.url, q.embedUrl);
      timers.push(setTimeout(function () { finish(true); }, SETTLE));
    }
    s.cancel = teardown;
    window.addEventListener('message', onMsg);
    active.push(s);
    iframe = document.createElement('iframe');
    iframe.setAttribute('allow', 'autoplay; encrypted-media');
    iframe.style.cssText = 'position:fixed;left:-6000px;top:0;width:1280px;height:720px;border:0;opacity:0.01;pointer-events:none';
    iframe.src = portBase(1) + '/sniffpage?t=' + S.token + '&id=' + encodeURIComponent(q.cb) + '&u=' + encodeURIComponent(q.embedUrl);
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
      // A sniffer that cannot start must not keep its slot.
      try { startSniff(q); } catch (e) { active.filter(function (s) { return s.cb === q.cb; }).forEach(function (s) { s.cancel(); }); emitX(q.cb, null); }
    }
  }
  var cancelledRuns = {}, cancelledOrder = [];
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
      afterFires(function () { rpcAsync('probeStream', [r], function (out) { emitX(cb, out || { ok: false, reason: 'probe error' }); }); });
    },
    registerStreamHost: function (host, referer) { register(host, referer); },
    streamHeaders: function (url) { return JSON.stringify(P ? P.probeHeaders(url) : {}); },
    setTouReferer: setTou,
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
      if (!cancelledRuns[runId]) { cancelledRuns[runId] = 1; if (cancelledOrder.push(runId) > 256) delete cancelledRuns[cancelledOrder.shift()]; }
      rpcAsync('cancelRun', [runId], function () {});    // not queued behind anything: it frees bandwidth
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
  // The query may come before the UI is up, and the launch event and the parameters may both report it.
  var wanted = '', waiting = null, tries = 0, launchSeen = false;
  function handleLaunch(params) {
    var q = launchQuery(params);
    if (!q) return;
    wanted = q; tries = 0;
    clearTimeout(waiting);
    (function go() {
      if (window.__flixVoiceSearch) { var w = wanted; wanted = ''; window.__flixVoiceSearch(w); return; }
      if (++tries < 240) waiting = setTimeout(go, 250);
    })();
  }
  function initial(params) { if (launchSeen) return; launchSeen = true; handleLaunch(params); }
  document.addEventListener('webOSLaunch', function (e) { initial(e.detail); });
  document.addEventListener('webOSRelaunch', function (e) { launchSeen = true; handleLaunch(e.detail); });
  try { var lp = (window.webOSSystem || window.PalmSystem || {}).launchParams; if (launchQuery(lp)) initial(lp); } catch (e) {}

  // ── Background / foreground (MainActivity.onPause / onResume) ──────────────
  // Android's WebView stops video when the app leaves the screen and continues it on return.
  var stopped = [];
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      Array.prototype.forEach.call(document.querySelectorAll('video,audio'), function (v) {
        if (v.paused || v.ended) return;
        stopped.push({ el: v, src: v.currentSrc });
        v.pause();
      });
      return;
    }
    if (window.__flixRecover) window.__flixRecover();      // the service may not have survived standby
    stopped.splice(0).forEach(function (s) {
      if (!s.el.isConnected || !s.el.paused || s.el.currentSrc !== s.src) return;
      try { var p = s.el.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    });
  });
})();
