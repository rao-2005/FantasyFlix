/*
 * FantasyFlix webOS — boot loader. The ONLY script in <head> at load time.
 *
 *  0. Remote kill switch: an earlier launch received the kill -> show the disabled screen and stop here.
 *  1. Starts the Node service through Luna (PalmServiceBridge) and keeps it alive with a subscription.
 *  2. Waits for its loopback HTTP server, publishes window.__flixSvc = {base, token, port, ports, version, instance, info}.
 *  3. Loads the shims in order, then the app bundle (so every shim sees FlixNative before the UI runs).
 *  4. Checks the kill switch in the background, so a slow network never delays launch.
 *  5. window.__flixRecover() brings a service that died back while the app is running.
 *
 * Dev in a desktop browser: open index.html?svc=38417&tok=<token> against `node service/lib/main.js`.
 */
(function () {
  'use strict';
  var CFG = window.__FLIX_BOOT || { scripts: [], bundle: '' };
  var SERVICE = 'luna://app.fantasyflix.webos.service/';
  var KILL_KEY = 'flix.webos.killed';   // "corrupt" | "delete"; gone after an uninstall, like Android's prefs
  var failed = false;                   // a start-up error is on screen: OK tries again
  var bridges = [];                     // a bridge that is garbage-collected never delivers its reply

  // The platform does not handle Back for us (disableBackHistoryAPI) and webos-keys.js is not loaded yet.
  function bootKey(e) {
    if (e.keyCode === 461) {
      e.preventDefault();
      try { (window.webOSSystem || window.PalmSystem).platformBack(); } catch (er) { try { window.close(); } catch (e2) {} }
    } else if (e.keyCode === 13 && failed) location.reload();
  }
  window.addEventListener('keydown', bootKey, true);

  function splash(msg, bad) {
    var el = document.getElementById('loading-fallback');
    if (!el) return;
    el.style.color = bad ? '#ff6b6b' : '#fff';
    el.textContent = msg;
  }
  window.__flixSplash = splash;
  function fail(msg) { failed = true; splash(msg + ' Press OK to try again.', true); }

  // ── Kill switch (port of Android KillSwitch.kt; the service reads the flag) ────────────────
  function killedMode() { try { return localStorage.getItem(KILL_KEY); } catch (e) { return null; } }
  function showDisabled(mode) {
    function show() {
      document.body.innerHTML = '';
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;background:#000;color:#fff;display:flex;' +
        'flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:sans-serif;z-index:2147483647';
      [['FantasyFlix is no longer available', 'font-size:42px;font-weight:700'],
        [mode === 'delete' ? 'Please uninstall the app.' : 'This app has been turned off.', 'font-size:27px;margin-top:24px;opacity:.7']
      ].forEach(function (t) {
        var d = document.createElement('div'); d.textContent = t[0]; d.style.cssText = t[1]; box.appendChild(d);
      });
      document.body.appendChild(box);
    }
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }
  function checkKill() {
    rpc('killCheck', 6000, function (mode) {
      if (mode !== 'corrupt' && mode !== 'delete') return;   // fails open: only a clear answer counts
      try { localStorage.setItem(KILL_KEY, mode); } catch (e) {}
      // A reload is the cleanest way to stop the running app. Without storage it would only loop.
      if (killedMode() === mode) location.reload();
      else showDisabled(mode);
    });
  }

  // ── Luna ───────────────────────────────────────────────────────────────────
  window.__flixLuna = function (uri, params, cb) {
    if (typeof window.PalmServiceBridge === 'undefined') return false;
    var b = new window.PalmServiceBridge(), subscribed = !!(params && params.subscribe);
    bridges.push(b);
    b.onservicecallback = function (raw) {
      var r; try { r = JSON.parse(raw); } catch (e) { r = null; }
      if (!subscribed) { var i = bridges.indexOf(b); if (i >= 0) bridges.splice(i, 1); }
      if (cb) cb(r);
    };
    b.call(uri, JSON.stringify(params || {}));
    return b;
  };

  // ── Service ────────────────────────────────────────────────────────────────
  function get(method, url, body, timeout, ok, bad) {
    var x = new XMLHttpRequest();
    x.open(method, url); x.timeout = timeout;
    x.onload = function () { var j = null; try { j = JSON.parse(x.responseText); } catch (e) {} x.status === 200 && j ? ok(j) : bad(); };
    x.onerror = x.ontimeout = bad;
    x.send(body);
  }
  function ping(base, ok, bad) { get('GET', base + '/ping', null, 1500, ok, bad); }
  function rpc(name, timeout, cb) {
    var s = window.__flixSvc;
    get('POST', s.base + '/rpc/' + name + '?t=' + s.token, '[]', timeout, function (j) { cb(j.r); }, function () { cb(null); });
  }

  /** Start (or find) the service. cb(reply | null, errorText). Later losses go to __flixRecover. */
  var startBridge = null;
  function startService(hint, cb) {
    var tries = 0;
    (function attempt() {
      var mine = null, answered = false;
      function again(why) {
        if (answered) return;
        answered = true; clearTimeout(timer);
        if (++tries < 3) return setTimeout(attempt, 1500);
        cb(null, why);
      }
      var timer = setTimeout(function () { again('no answer'); }, 10000);
      if (startBridge && startBridge.cancel) { try { startBridge.cancel(); } catch (e) {} }
      mine = startBridge = window.__flixLuna(SERVICE + 'start', Object.assign({ subscribe: true }, hint), function (r) {
        if (startBridge !== mine && mine) return;                // an old subscription
        if (answered) {                                          // the bus says the running service is gone
          if (window.__flixSvc && (!r || r.returnValue === false)) window.__flixRecover();
          return;
        }
        if (!r || r.returnValue === false || !r.port) return again((r && r.errorText) || '');
        answered = true; clearTimeout(timer);
        cb(r);
      });
    })();
  }

  function waitPing(base, max, ok, bad) {
    var tries = 0;
    (function wait() {
      ping(base, ok, function () { if (++tries > max) bad(); else setTimeout(wait, 250); });
    })();
  }

  // The service can die while the app runs (low memory, TV standby). Bring it back on the same port and
  // token if possible, because playing URLs contain both, then let webos-native.js restore its state.
  var recovering = false;
  window.__flixRecover = function () {
    var s = window.__flixSvc;
    if (!s || recovering) return;
    recovering = true;
    function done(p) {
      recovering = false;
      var restarted = p && p.instance !== s.instance;
      if (p) { s.instance = p.instance; s.ports = p.ports || []; }
      if (p && window.__flixSvcUp) window.__flixSvcUp(restarted);
    }
    ping(s.base, done, function () {
      if (DEV) return waitPing(s.base, 40, done, function () { done(null); });
      startService({ port: s.port, token: s.token }, function (r) {
        if (!r) return done(null);
        var base = 'http://127.0.0.1:' + r.port;
        waitPing(base, 20, function (p) { s.base = base; s.port = r.port; s.token = r.token; done(p); }, function () { done(null); });
      });
    });
  };

  // ── Page ───────────────────────────────────────────────────────────────────
  function loadAll(i) {
    if (i >= CFG.scripts.length) {
      window.removeEventListener('keydown', bootKey, true);      // webos-keys.js has taken over
      return loadScript(CFG.bundle, function () { if (!DEV) checkKill(); });
    }
    loadScript(CFG.scripts[i], function () { loadAll(i + 1); });
  }
  function loadScript(src, next) {
    var s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = next;
    s.onerror = function () { fail('Failed to load ' + src + '.'); };
    document.head.appendChild(s);
  }

  function ready(port, token) {
    var base = 'http://127.0.0.1:' + port;
    waitPing(base, 60, function (p) {
      window.__flixSvc = { base: base, token: token, port: Number(port), version: p.version, instance: p.instance, ports: p.ports || [], info: null };
      // One request now instead of a blocking one per value while the shims load.
      rpc('bootInfo', 3000, function (info) { window.__flixSvc.info = info; loadAll(0); });
    }, function () { fail('FantasyFlix service did not start.'); });
  }

  // Development builds are never touched by the kill switch (Android: BuildConfig.DEBUG).
  var q = /[?&]svc=(\d+)&tok=([0-9a-zA-Z]+)/.exec(location.search);
  var DEV = !!q;
  if (q) return ready(q[1], q[2]);                       // desktop-browser dev mode

  var mode = killedMode();
  if (mode) return showDisabled(mode);

  if (typeof window.PalmServiceBridge === 'undefined') {
    return splash('Not running on webOS (no Luna bridge). Use ?svc=PORT&tok=TOKEN for dev.', true);
  }
  splash('Starting FantasyFlix…');
  startService({}, function (r, why) {
    if (!r) return fail('Could not start the FantasyFlix service' + (why ? ': ' + why : '') + '.');
    ready(r.port, r.token);
  });
})();
