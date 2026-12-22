/*
 * FantasyFlix webOS — native bridge shim (copied from android-tv, platform strings changed).
 *
 * Runs BEFORE the web app bundle. It recreates the `window.electronAPI` surface
 * the Flix_Win renderer expects, backed by the native `window.FlixNative`
 * JavascriptInterface, so the web code runs unchanged.
 *
 * Design notes:
 *  - Stream extraction is intentionally NOT exposed here. With electronAPI.stream
 *    absent, the renderer falls back to its built-in in-page web extractors
 *    (fetch + crypto.subtle), which work because the app is served from a secure
 *    https origin (WebViewAssetLoader). Native sniffer extraction is added later.
 *  - Downloads are bridged but currently return "unavailable" from native.
 *  - Updates are fully native (GitHub Releases + Android package installer).
 */
(function () {
  'use strict';

  var hasNative = typeof window.FlixNative !== 'undefined';

  // ── Event bus: native → web (window.__flixEmit(channel, payload)) ──────────
  var listeners = Object.create(null); // channel -> [fn]
  window.__flixEmit = function (channel, payload) {
    var fns = listeners[channel];
    if (!fns) return;
    fns = fns.slice();   // a listener may unsubscribe itself, which made the next one miss the event
    for (var i = 0; i < fns.length; i++) {
      try { fns[i](payload); } catch (e) { /* ignore listener errors */ }
    }
  };
  function on(channel, fn) {
    (listeners[channel] || (listeners[channel] = [])).push(fn);
    return function off() {
      var fns = listeners[channel];
      if (!fns) return;
      var idx = fns.indexOf(fn);
      if (idx >= 0) fns.splice(idx, 1);
    };
  }

  // Let later shims (tv-downloads.js, …) subscribe to native events.
  window.__flixOn = on;

  function parse(json) {
    try { return JSON.parse(json); } catch (e) { return null; }
  }

  // ── Updates API (mirrors ElectronUpdatesAPI) ───────────────────────────────
  var updatesAPI = {
    getState: function () {
      return Promise.resolve(hasNative ? parse(window.FlixNative.updateGetState()) : null);
    },
    check: function () {
      return Promise.resolve(hasNative ? parse(window.FlixNative.updateCheck()) : null);
    },
    checkForUpdates: function () { return this.check(); },
    download: function () {
      return Promise.resolve(hasNative ? parse(window.FlixNative.updateDownload()) : null);
    },
    install: function () {
      if (!hasNative) return Promise.resolve({ ok: false, error: 'Updates unavailable' });
      return Promise.resolve(parse(window.FlixNative.updateInstall()));
    },
    installNow: function () { return this.install(); },
    postpone: function () {
      return Promise.resolve(hasNative ? parse(window.FlixNative.updatePostpone()) : null);
    },
    setAutoCheck: function (enabled) {
      return Promise.resolve(hasNative ? parse(window.FlixNative.updateSetAutoCheck(!!enabled)) : null);
    },
    onState: function (cb) {
      return on('update:state', function (payload) {
        // payload arrives as an already-parsed object literal from __flixEmit
        cb(payload);
      });
    }
  };

  // ── Downloads API (bridged; native currently returns "unavailable") ─────────
  var downloadAPI = {
    start: function (params) {
      if (!hasNative) return Promise.resolve({ success: false, error: 'Downloads unavailable' });
      return Promise.resolve(parse(window.FlixNative.downloadStart(JSON.stringify(params || {}))));
    },
    cancel: function (key) { if (hasNative) window.FlixNative.downloadCancel(String(key || '')); },
    getDir: function () { return Promise.resolve(hasNative ? window.FlixNative.downloadGetDir() : ''); },
    checkExists: function (p) {
      return Promise.resolve(hasNative ? window.FlixNative.downloadCheckExists(String(p || '')) : false);
    },
    deleteFile: function (p) {
      return Promise.resolve(hasNative ? window.FlixNative.downloadDeleteFile(String(p || '')) : false);
    },
    openFolder: function () { if (hasNative) window.FlixNative.downloadOpenFolder(); },
    onProgress: function (cb) { return on('download:progress', cb); }
  };

  // ── Continuity (LAN "continue watching here" hand-off) ──────────────────────
  // The renderer's continuityStore talks to the desktop main process through
  // `window.require('electron').ipcRenderer` and reads `window.require('os')`
  // for hostname/IP. There is no Node here, so provide a tiny `require` that
  // serves ONLY those two modules, backed by the native ContinuityServer.
  var nativeCont = hasNative && typeof window.FlixNative.continuitySetActive === 'function';

  var ipcShim = {
    send: function (channel, data) {
      if (!nativeCont) return;
      try {
        if (channel === 'continuity:update-state') {
          window.FlixNative.continuityUpdateState(JSON.stringify(data || {}));
        } else if (channel === 'continuity:set-active') {
          window.FlixNative.continuitySetActive(JSON.stringify(data || {}));
        }
      } catch (e) { /* never break the renderer */ }
    },
    // Electron listeners are (event, payload); __flixEmit delivers just payload.
    on: function (channel, fn) {
      var off = on(channel, function (payload) { fn({}, payload); });
      (ipcShim._offs[channel] = ipcShim._offs[channel] || []).push({ fn: fn, off: off });
      return ipcShim;
    },
    removeListener: function (channel, fn) {
      var list = ipcShim._offs[channel] || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].fn === fn) { list[i].off(); list.splice(i, 1); break; }
      }
      return ipcShim;
    },
    _offs: Object.create(null)
  };

  var osShim = {
    hostname: function () {
      try { return (hasNative && window.FlixNative.deviceName()) || 'LG webOS TV'; }
      catch (e) { return 'LG webOS TV'; }
    },
    networkInterfaces: function () {
      var ip = '';
      try { ip = nativeCont ? window.FlixNative.continuityLocalIp() : ''; } catch (e) {}
      return ip ? { eth0: [{ internal: false, family: 'IPv4', address: ip }] } : {};
    }
  };

  if (typeof window.require !== 'function') {
    window.require = function (name) {
      if (name === 'electron') return { ipcRenderer: ipcShim };
      if (name === 'os') return osShim;
      throw new Error("Cannot find module '" + name + "'");
    };
  }

  window.continuityBridge = window.continuityBridge || {
    updateState: function (state) { ipcShim.send('continuity:update-state', state); },
    setActive: function (data) { ipcShim.send('continuity:set-active', data); },
    onTransferRequested: function (cb) {
      return on('continuity:transfer-requested', function (payload) { cb(payload); });
    }
  };

  // ── Device identity (DeviceGuard: one registration per TV box) ─────────────
  var deviceAPI = {
    machineId: function () {
      try {
        var id = hasNative && typeof window.FlixNative.machineId === 'function' ? window.FlixNative.machineId() : '';
        return Promise.resolve(id || null);
      } catch (e) { return Promise.resolve(null); }
    },
    linuxInfo: function () { return Promise.resolve({ model: '', osVersion: '' }); }
  };

  // ── Permissions (Settings › Permissions panel) ──────────────────────────────
  var hasPerms = hasNative && typeof window.FlixNative.permissionsStatus === 'function';
  function permStatus() { return parse(window.FlixNative.permissionsStatus()); }
  var permissionsAPI = hasPerms ? {
    status: function () { return Promise.resolve(permStatus()); },
    request: function (kind) {
      return new Promise(function (resolve) {
        var off = on('permissions:result', function (r) {
          if (r && r.kind !== kind) return;
          off(); clearTimeout(t);
          resolve({ ok: !!r && r.state === 'granted', state: r && r.state });
        });
        // A prompt the user never answers must not hang the panel forever.
        var t = setTimeout(function () { off(); resolve({ ok: false }); }, 120000);
        window.FlixNative.permissionsRequest(String(kind));
      });
    },
    // Android has no in-app revoke: send the user to the app's system Settings page.
    revoke: function () {
      window.FlixNative.permissionsOpenSettings();
      return Promise.resolve({ ok: false, reason: 'Turn this off in the TV Settings, now open.' });
    },
    openSettings: function () { window.FlixNative.permissionsOpenSettings(); return Promise.resolve({ ok: true }); }
  } : undefined;

  // ── Watch party: leave the hosted room before the app exits ─────────────────
  var hasParty = hasNative && typeof window.FlixNative.watchPartySetHosting === 'function';
  var watchPartyAPI = hasParty ? {
    setHosting: function (hosting) { try { window.FlixNative.watchPartySetHosting(!!hosting); } catch (e) {} },
    onLeaveRequest: function (leave) {
      return on('watchparty:leave', function () {
        Promise.resolve().then(leave).catch(function () {}).then(function () {
          try { window.FlixNative.watchPartyLeft(); } catch (e) {}
        });
      });
    }
  } : undefined;

  // ── Assemble window.electronAPI (no `stream` key → web fallback is used) ────
  window.electronAPI = Object.assign({}, window.electronAPI, {
    updates: updatesAPI,
    download: downloadAPI,
    device: deviceAPI,
    permissions: permissionsAPI,
    watchParty: watchPartyAPI,
    platform: 'webos',
    isTV: true
  });
  window.updaterBridge = updatesAPI;

  // Expose a plain platform flag the renderer / CSS can branch on.
  try { document.documentElement.setAttribute('data-platform', 'tv'); } catch (e) {}
})();
