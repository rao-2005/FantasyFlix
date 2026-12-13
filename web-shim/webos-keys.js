/*
 * FantasyFlix webOS — remote-control keys. Loaded AFTER spatial-nav.js and tv-media-keys.js.
 *
 * webOS delivers Back as keyCode 461 (no `key`), Pause as 19, Stop as 413. With
 * `disableBackHistoryAPI` set in appinfo.json the platform does NOT navigate for us, so Back is
 * handled here: overlays/player menus first (spatial-nav's __flixHandleBack), then history, then
 * leave the app from the root.
 * Play 415, Rewind 412, Fast-forward 417 are already mapped in tv-media-keys.js.
 */
(function () {
  'use strict';

  function exitApp() {
    try { if (window.webOS && webOS.platformBack) return webOS.platformBack(); } catch (e) {}
    try { window.close(); } catch (e) {}
  }
  // Leave a hosted watch-party room first (webos-native.js), then exit.
  function leave() {
    if (window.__flixBeforeExit) window.__flixBeforeExit(exitApp); else exitApp();
  }

  function atRoot() {
    var h = location.hash || '';
    return h === '' || h === '#' || h === '#/' || h === '#/home';
  }

  window.addEventListener('keydown', function (e) {
    if (e.__flixSynth) return;
    var k = e.keyCode;

    if (k === 461 || k === 10009) { // 10009 = Tizen back, harmless here
      e.preventDefault(); e.stopPropagation();
      var handled = false;
      try { handled = !!(window.__flixHandleBack && window.__flixHandleBack()); } catch (err) {}
      if (handled) return;
      if (atRoot() || history.length <= 1) leave();
      else history.back();
      return;
    }

    if (k === 19 || k === 413) {
      var name = k === 19 ? 'pause' : 'stop';
      try {
        if (window.__flixMediaKey && window.__flixMediaKey(name)) { e.preventDefault(); e.stopPropagation(); }
      } catch (err) {}
    }
  }, true);
})();
