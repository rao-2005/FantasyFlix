/*
 * FantasyFlix webOS — boot loader. The ONLY script in <head> at load time.
 *
 *  1. Starts the Node service through Luna (PalmServiceBridge) and keeps it alive with a subscription.
 *  2. Waits for its loopback HTTP server, publishes window.__flixSvc = {base, token}.
 *  3. Loads the shims in order, then the app bundle (so every shim sees FlixNative before the UI runs).
 *
 * Dev in a desktop browser: open index.html?svc=38417&tok=<token> against `node service/lib/main.js`.
 */
(function () {
  'use strict';
  var CFG = window.__FLIX_BOOT || { scripts: [], bundle: '' };
  var SERVICE = 'luna://app.fantasyflix.webos.service/';

  function splash(msg, bad) {
    var el = document.getElementById('loading-fallback');
    if (!el) return;
    el.style.color = bad ? '#ff6b6b' : '#fff';
    el.textContent = msg;
  }
  window.__flixSplash = splash;

  function luna(method, params, cb) {
    if (typeof window.PalmServiceBridge === 'undefined') return false;
    var b = new window.PalmServiceBridge();
    b.onservicecallback = function (raw) { var r; try { r = JSON.parse(raw); } catch (e) { r = { returnValue: false, errorText: 'bad reply' }; } cb(r); };
    b.call(SERVICE + method, JSON.stringify(params || {}));
    return true;
  }
  window.__flixLuna = function (uri, params, cb) {
    if (typeof window.PalmServiceBridge === 'undefined') return false;
    var b = new window.PalmServiceBridge();
    b.onservicecallback = function (raw) { var r; try { r = JSON.parse(raw); } catch (e) { r = null; } if (cb) cb(r); };
    b.call(uri, JSON.stringify(params || {}));
    return true;
  };

  function ping(base, ok, bad) {
    var x = new XMLHttpRequest();
    x.open('GET', base + '/ping'); x.timeout = 1500;
    x.onload = function () { x.status === 200 ? ok() : bad(); };
    x.onerror = x.ontimeout = bad;
    x.send();
  }

  function loadAll(i) {
    if (i >= CFG.scripts.length) return loadScript(CFG.bundle, function () {});
    loadScript(CFG.scripts[i], function () { loadAll(i + 1); });
  }
  function loadScript(src, next) {
    var s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = next;
    s.onerror = function () { splash('Failed to load ' + src, true); };
    document.head.appendChild(s);
  }

  function ready(port, token) {
    var base = 'http://127.0.0.1:' + port;
    var tries = 0;
    (function wait() {
      ping(base, function () {
        window.__flixSvc = { base: base, token: token, port: port };
        loadAll(0);
      }, function () {
        if (++tries > 60) return splash('FantasyFlix service did not start. Reinstall the app.', true);
        setTimeout(wait, 250);
      });
    })();
  }

  var q = /[?&]svc=(\d+)&tok=([0-9a-zA-Z]+)/.exec(location.search);
  if (q) return ready(q[1], q[2]);                       // desktop-browser dev mode

  splash('Starting FantasyFlix…');
  var got = false;
  var started = luna('start', { subscribe: true }, function (r) {
    if (got) return;
    if (!r || r.returnValue === false || !r.port) {
      return splash('Could not start the FantasyFlix service' + (r && r.errorText ? ': ' + r.errorText : ''), true);
    }
    got = true;
    ready(r.port, r.token);
  });
  if (!started) splash('Not running on webOS (no Luna bridge). Use ?svc=PORT&tok=TOKEN for dev.', true);
})();
