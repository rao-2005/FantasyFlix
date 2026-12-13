/*
 * FantasyFlix webOS — bridge shim. Runs BEFORE the app bundle.
 *
 * Recreates the slice of `window.electronAPI` the desktop renderer needs on a TV, with no native
 * layer behind it (web app only; a webOS Node service for stream extraction is a later phase).
 * `electronAPI.stream` is deliberately absent, so the renderer uses its in-page web extractors.
 */
(function () {
  'use strict';

  var KEY = 'flix.webos.deviceId';
  function deviceId() {
    try {
      var id = localStorage.getItem(KEY);
      if (!id) {
        id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
          : 'webos-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(KEY, id);
      }
      return id;
    } catch (e) { return null; }
  }

  var noop = function () { return function () {}; };

  window.electronAPI = Object.assign({}, window.electronAPI, {
    // Sideloaded / store apps update outside the app: no in-app updater.
    updates: {
      getState: function () { return Promise.resolve(null); },
      check: function () { return Promise.resolve(null); },
      checkForUpdates: function () { return Promise.resolve(null); },
      download: function () { return Promise.resolve(null); },
      install: function () { return Promise.resolve({ ok: false, error: 'Updates unavailable' }); },
      installNow: function () { return Promise.resolve({ ok: false, error: 'Updates unavailable' }); },
      postpone: function () { return Promise.resolve(null); },
      setAutoCheck: function () { return Promise.resolve(null); },
      onState: noop
    },
    // Downloads need native storage access: unavailable in this phase.
    download: {
      start: function () { return Promise.resolve({ success: false, error: 'Downloads are not available on webOS' }); },
      cancel: function () {},
      getDir: function () { return Promise.resolve(''); },
      checkExists: function () { return Promise.resolve(false); },
      deleteFile: function () { return Promise.resolve(false); },
      openFolder: function () {},
      onProgress: noop
    },
    device: {
      machineId: function () { return Promise.resolve(deviceId()); },
      linuxInfo: function () { return Promise.resolve({ model: 'LG webOS TV', osVersion: '' }); }
    },
    platform: 'webos',
    isTV: true
  });
  window.updaterBridge = window.electronAPI.updates;

  // Several shims call these; keep the event bus contract of the Android TV shim.
  window.__flixEmit = window.__flixEmit || function () {};
  window.__flixOn = window.__flixOn || noop;

  try { document.documentElement.setAttribute('data-platform', 'tv'); } catch (e) {}
})();
