/*
 * FantasyFlix webOS — offline downloads shim (copied from android-tv; origin remapped to the local service).
 *
 * Runs after tv-bridge.js. Two jobs:
 *
 * 1. Replace `window.electronAPI.download` with an implementation backed by the native
 *    DownloadBridge (Kotlin). Contract matches electron/preload.ts exactly:
 *      start(params)   -> Promise<{success, localPath?, error?}> that resolves only when
 *                         the download FINISHES (DownloadModal unsubscribes progress in a
 *                         `finally` after awaiting it, so it must not resolve early)
 *      cancel(key)     -> Promise<{success, error?}>
 *      getDir()        -> Promise<string>
 *      checkExists(p)  -> Promise<boolean>
 *      deleteFile(p)   -> Promise<{success, error?}>
 *      openFolder()    -> Promise<void>   (no file manager on TV: no-op)
 *      onProgress(cb)  -> unsubscribe fn  (payload {key,status,progress,downloadedBytes,
 *                         totalBytes,speed,providerName,localPath?,subtitlePath?,error?})
 *
 * 2. Make downloaded files playable. The renderer plays offline items from
 *    `file://${localPath}` (Player.tsx), which Chromium blocks from an https page. The
 *    native side serves the downloads folder at
 *      https://appassets.androidplatform.net/downloads/<relative path>
 *    (with HTTP Range, so seeking works) and this shim rewrites `file://…` URLs that point
 *    into the downloads folder to that origin for <video>/<source>/<track> src, XHR (hls.js
 *    playlists, segments, keys) and fetch (subtitles). The renderer is left untouched.
 *
 *    The desktop renderer also hands the *remote* subtitle URL to the offline player as
 *    `file://https://…`; that is unwrapped to the plain https URL here.
 */
(function () {
  'use strict';

  var N = window.FlixNative;
  if (typeof N === 'undefined' || typeof N.downloadStart !== 'function') return;

  // webOS: the local service serves the downloads dir at <base>/d/<token>/<relative path> (Range supported).
  // The token sits in the PATH so hls.js's relative segment URLs keep it.
  // Read at use time: the service can come back on another port (webos-boot.js).
  function origin() { var S = window.__flixSvc || {}; return (S.base || '') + '/d/' + (S.token || ''); }
  var SERVED_PREFIX = '/';

  function parse(json) {
    try { return JSON.parse(json); } catch (e) { return null; }
  }

  // Absolute downloads dir on device, e.g. /storage/emulated/0/Android/data/<pkg>/files/downloads
  var dir = '';
  try { dir = String(N.downloadGetDir() || '').replace(/\/+$/, ''); } catch (e) { /* ignore */ }
  window.__flixDownloadsDir = dir;

  // ── 1. electronAPI.download ────────────────────────────────────────────────

  var pending = Object.create(null); // key -> resolve(result)

  if (typeof window.__flixOn === 'function') {
    window.__flixOn('download:result', function (r) {
      if (!r || r.key == null) return;
      var resolve = pending[r.key];
      if (!resolve) return;
      delete pending[r.key];
      resolve({ success: !!r.success, localPath: r.localPath, error: r.error });
    });
  }

  var downloadAPI = {
    start: function (params) {
      params = params || {};
      var key = String(params.key == null ? '' : params.key);
      return new Promise(function (resolve) {
        // Starting the same key again replaces the running job natively; settle the old promise.
        if (pending[key]) {
          var old = pending[key];
          delete pending[key];
          old({ success: false, error: 'Download restarted' });
        }
        pending[key] = resolve;

        var r;
        try {
          r = parse(N.downloadStart(JSON.stringify(params)));
        } catch (e) {
          r = { success: false, error: (e && e.message) || 'Download failed to start' };
        }
        // Native answers {accepted:true} and reports completion on `download:result`.
        if (!r || r.accepted !== true) {
          delete pending[key];
          resolve(r || { success: false, error: 'Download failed to start' });
        }
      });
    },

    cancel: function (key) {
      var r = null;
      try { r = parse(N.downloadCancel(String(key == null ? '' : key))); } catch (e) { /* ignore */ }
      return Promise.resolve(r || { success: false, error: 'No active download found' });
    },

    getDir: function () {
      return Promise.resolve(dir);
    },

    checkExists: function (p) {
      var ok = false;
      try { ok = !!N.downloadCheckExists(String(p || '')); } catch (e) { /* ignore */ }
      return Promise.resolve(ok);
    },

    deleteFile: function (p) {
      var r = null;
      try { r = parse(N.downloadDeleteFile(String(p || ''))); } catch (e) { /* ignore */ }
      return Promise.resolve(r || { success: false, error: 'Delete failed' });
    },

    openFolder: function () {
      // No file manager on a TV. Surface the location for debugging only.
      try { console.info('[Downloads] folder: ' + dir); } catch (e) { /* ignore */ }
      return Promise.resolve();
    },

    onProgress: function (cb) {
      if (typeof window.__flixOn !== 'function') return function () {};
      return window.__flixOn('download:progress', cb);
    }
  };

  window.electronAPI = window.electronAPI || {};
  window.electronAPI.download = downloadAPI;

  // ── 2. file:// → served https URL mapping ──────────────────────────────────

  /** Relative path inside the downloads dir for an absolute path, or null. */
  function relInsideDir(path) {
    // hls.js percent-encodes when resolving relative URLs. Native file names never contain a
    // literal '%' (sanitised), so decoding first is safe and avoids double-encoding below.
    var candidates = [];
    try {
      var d = decodeURIComponent(path);
      if (d !== path) candidates.push(d);
    } catch (e) { /* malformed % sequence: raw only */ }
    candidates.push(path);

    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (dir && c.indexOf(dir + '/') === 0) return c.slice(dir.length + 1);
      // Fallback if the dir string differs (e.g. /sdcard vs /storage/emulated/0 aliasing).
      var m = c.match(/\/files\/downloads\/(.+)$/);
      if (m) return m[1];
    }
    return null;
  }

  function toServedUrl(u) {
    if (typeof u !== 'string' || u.indexOf('file://') !== 0) return u;
    var rest = u.slice(7);

    // Desktop passes the remote subtitle URL to the offline player as "file://https://…"
    if (/^https?:\/\//i.test(rest)) return rest;

    // Split off ?query / #hash so they are not treated as part of the file name.
    var tail = '';
    var cut = rest.search(/[?#]/);
    if (cut >= 0) { tail = rest.slice(cut); rest = rest.slice(0, cut); }

    var rel = relInsideDir(rest);
    if (rel == null) return u;
    return origin() + SERVED_PREFIX + rel.split('/').map(encodeURIComponent).join('/') + tail;
  }

  function mapAny(u) {
    if (typeof u === 'string') return toServedUrl(u);
    if (u && typeof u.href === 'string') return toServedUrl(u.href); // URL object
    return u;
  }

  // XHR (hls.js manifests, segments, keys)
  var xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    var args = Array.prototype.slice.call(arguments);
    args[1] = mapAny(url);
    return xhrOpen.apply(this, args);
  };

  // fetch (subtitle files, etc.)
  if (typeof window.fetch === 'function') {
    var nativeFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        if (typeof input === 'string' || (input && typeof input.href === 'string')) {
          input = mapAny(input);
        } else if (input && typeof input.url === 'string' && input.url.indexOf('file://') === 0) {
          input = new Request(toServedUrl(input.url), input);
        }
      } catch (e) { /* fall through with the original input */ }
      return nativeFetch.call(this, input, init);
    };
  }

  // <video>/<audio>/<source>/<track>  `.src = …`
  [window.HTMLMediaElement, window.HTMLSourceElement, window.HTMLTrackElement].forEach(function (Ctor) {
    if (!Ctor) return;
    var desc = Object.getOwnPropertyDescriptor(Ctor.prototype, 'src');
    if (!desc || !desc.set || !desc.configurable) return;
    Object.defineProperty(Ctor.prototype, 'src', {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function (v) { desc.set.call(this, mapAny(v)); }
    });
  });

  // `setAttribute('src', …)` on media-related elements
  var MEDIA_TAGS = { VIDEO: 1, AUDIO: 1, SOURCE: 1, TRACK: 1 };
  var setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (MEDIA_TAGS[this.tagName] && String(name).toLowerCase() === 'src') value = mapAny(value);
    return setAttr.call(this, name, value);
  };

  window.__flixToServedUrl = toServedUrl; // handy for debugging from chrome://inspect
})();
