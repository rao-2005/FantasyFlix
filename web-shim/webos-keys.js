/*
 * FantasyFlix webOS — remote-control keys. Loaded AFTER spatial-nav.js and tv-media-keys.js.
 * Does what MainActivity.kt does on Android TV: Back, the media keys the page misses, and the
 * system keyboard's shown / hidden state.
 *
 * webOS delivers Back as keyCode 461 (no `key`), Pause as 19, Stop as 413. With
 * `disableBackHistoryAPI` set in appinfo.json the platform does NOT navigate for us, so Back is
 * handled here: keyboard, fullscreen, overlays/player menus (spatial-nav's __flixHandleBack), then
 * history, then leave the app.
 * Play 415, Rewind 412, Fast-forward 417 are already mapped in tv-media-keys.js. The colour keys
 * (403-406) are not used by anything.
 */
(function () {
  'use strict';

  var TV = window.__flixTV = window.__flixTV || {};

  function exitApp() {
    // webOS.platformBack comes from LG's webOSTV.js (not bundled); the system object has the same call.
    var hosts = [window.webOS, window.webOSSystem, window.PalmSystem];
    for (var i = 0; i < hosts.length; i++) {
      try { if (hosts[i] && typeof hosts[i].platformBack === 'function') { hosts[i].platformBack(); return; } } catch (e) {}
    }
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
  // WebView.canGoBack() of the Android host. react-router numbers its history entries (state.idx);
  // an entry made by a plain hash change (voice search) has no number.
  function canGoBack() {
    var idx = history.state && history.state.idx;
    if (typeof idx === 'number') return idx > 0;
    return history.length > 1 && !atRoot();
  }

  // ── System keyboard ─────────────────────────────────────────────────────────
  // It opens by itself when a text box gets focus, and closes when the box loses it.
  var imeUp = false, imeHiddenAt = 0;
  document.addEventListener('keyboardStateChange', function (e) {
    var up = !!(e.detail && e.detail.visibility);
    if (up === imeUp) return;
    imeUp = up;
    if (up) { if (window.__flixImeShown) window.__flixImeShown(); return; }
    imeHiddenAt = Date.now();
    if (window.__flixImeHidden) window.__flixImeHidden();
  });

  // The pointer went away (an arrow was pressed, or it timed out): make sure the ring is there.
  document.addEventListener('cursorStateChange', function (e) {
    if (e.detail && e.detail.visibility === false && TV.refocus) TV.refocus();
  });

  function onBack() {
    // Back with the keyboard open only closes the keyboard. The system may close it and still send
    // the key here, before or after the event above.
    if (imeUp) { if (window.__flixImeHidden) window.__flixImeHidden(); return; }
    if (Date.now() - imeHiddenAt < 400) return;
    if (document.fullscreenElement && document.exitFullscreen) {
      try { document.exitFullscreen(); } catch (err) {}
      return;
    }
    var handled = false;
    try { handled = !!(window.__flixHandleBack && window.__flixHandleBack()); } catch (err) {}
    if (handled) return;
    if (canGoBack()) history.back(); else leave();
  }

  window.addEventListener('keydown', function (e) {
    if (e.__flixSynth) return;
    var k = e.keyCode;

    if (k === 461 || k === 10009) { // 10009 = Tizen back, harmless here
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) onBack();      // holding Back must not run through the whole history
      return;
    }

    if ((k === 19 || k === 413) && !e.repeat) {
      var name = k === 19 ? 'pause' : 'stop';
      try {
        if (window.__flixMediaKey && window.__flixMediaKey(name)) { e.preventDefault(); e.stopPropagation(); }
      } catch (err) {}
    }
  }, true);
})();
