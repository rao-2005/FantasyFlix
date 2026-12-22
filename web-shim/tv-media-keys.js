/*
 * FantasyFlix TV — remote media keys + player D-pad mode.
 *
 * Loaded AFTER spatial-nav.js. Shares state with it through `window.__flixTV`.
 *
 * Player page (#/play/...) has two input modes:
 *   playback mode (default)  Left/Right = seek -/+10s, Up/Down = enter "controls mode"
 *                            (the app has no volume control on TV), OK = play/pause.
 *                            spatial-nav stands down completely, so the focus ring
 *                            never fights the player's own key handler.
 *   controls mode            spatial-nav drives the D-pad over the control bar
 *                            (settings, subtitles, server, next episode…). While
 *                            active, arrow keys are NOT forwarded to the player
 *                            (no accidental seeking). BACK leaves this mode (and
 *                            closes any open player menu) before leaving the page.
 *
 * Remote media keys (Play/Pause, FF, Rew, Next, Prev, Stop) are delivered two
 * ways, both funnelled into the same handler:
 *   - DOM keydown (e.key = MediaPlayPause / MediaFastForward / …), and
 *   - window.__flixMediaKey(name), called by webos-keys.js for the webOS keycodes
 *     that are not mapped below (Pause 19, Stop 413).
 */
(function () {
  'use strict';

  var TV = window.__flixTV = window.__flixTV || {};
  TV.playerNav = false;

  function inPlayer() { return /^#\/play\//.test(location.hash); }

  function getVideo() {
    var vids = document.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      if (vids[i].getClientRects().length) return vids[i];
    }
    return vids[0] || null;
  }

  // Does the player own the D-pad right now? Only while a picture is actually there to seek /
  // pause. On the player route with NO decoded video (searching servers, "no server has this",
  // a dead stream, an error panel, the iframe fallback) Left/Right/Up/Down used to be swallowed
  // as seek/volume and the server menu / "Check all servers" button could not be reached at all.
  // In those states the remote drives the page like any other screen.
  function playbackActive() {
    var v = getVideo();
    if (!v || !v.getClientRects().length) return false;
    return v.readyState >= 2 || v.currentTime > 0;
  }
  TV.inPlayer = function () { return inPlayer() && playbackActive(); };

  // A video appearing / failing changes who owns the D-pad without any DOM change the
  // spatial-nav observer would notice: tell it to re-evaluate (draws or clears the focus ring).
  ['loadeddata', 'playing', 'emptied', 'error', 'abort'].forEach(function (name) {
    document.addEventListener(name, function (e) {
      if (e.target && e.target.tagName === 'VIDEO' && TV.refocus) TV.refocus();
    }, true);
  });

  // Synthetic keys are tagged so spatial-nav / this file ignore them.
  // `code` matters: the player tests e.code === 'Space' as well as e.key.
  var CODES = { ' ': 'Space', k: 'KeyK', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown' };
  function sendKey(key, keyCode, type) {
    var ev = new KeyboardEvent(type || 'keydown', { key: key, code: CODES[key] || '', keyCode: keyCode, bubbles: true, cancelable: true });
    ev.__flixSynth = true;
    window.dispatchEvent(ev);
  }
  TV.sendKey = sendKey;

  // Play/pause as ONE action. The desktop player treats a Space keydown as the start of a
  // hold (250 ms later: 2x speed) and only toggles on keyup, so a lone Space keydown left the
  // video stuck at 2x and never paused. 'k' toggles immediately with the same feedback.
  function togglePlay() { sendKey('k', 75); }

  // The Skip intro / recap / credits button is offered for a few seconds only.
  function skipButton() {
    var b = document.querySelector('.skip-seg-btn');
    return b && b.getClientRects().length ? b : null;
  }

  // The player's container listens to onMouseMove to reveal its controls.
  var revealSeq = 0;
  function reveal() {
    var v = getVideo();
    var target = (v && v.parentElement) || document.body;
    revealSeq = (revealSeq + 1) % 4;
    target.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true,
      clientX: Math.floor(window.innerWidth / 2) + revealSeq,
      clientY: Math.floor(window.innerHeight / 2)
    }));
  }
  TV.revealControls = reveal;

  // ── Controls mode ────────────────────────────────────────────────────────────
  var keepAlive = null;
  var navLastKey = 0;                 // last D-pad/OK press while in controls mode
  var NAV_IDLE_MS = 5000;             // no key for this long -> leave controls mode so they auto-hide
  window.addEventListener('keydown', function () { if (TV.playerNav) navLastKey = Date.now(); }, true);

  function menuOpen() {
    var m = document.querySelector('.player-dropdown-glass');
    return !!(m && m.getClientRects().length);
  }
  TV.playerMenuOpen = menuOpen;

  function enterNav() {
    if (TV.playerNav) return;
    TV.playerNav = true;
    navLastKey = Date.now();
    reveal();
    // Controls are unmounted when hidden: keep them alive while navigating.
    clearInterval(keepAlive);
    keepAlive = setInterval(function () {
      if (!TV.playerNav || !inPlayer()) { exitNav(); return; }
      // Idle: stop holding the controls open. The player's own timer then fades them out.
      // Never while a player menu (settings, subtitles, server, audio) is open: the user is
      // reading it, and dropping out of controls mode left the menu on screen with the remote
      // driving the video underneath (Up = volume, OK = pause).
      if (menuOpen()) navLastKey = Date.now();
      else if (Date.now() - navLastKey > NAV_IDLE_MS) { exitNav(); return; }
      reveal();
    }, 1500);
    setTimeout(function () {
      if (!TV.playerNav || !TV.candidates || !TV.setFocus) return;
      var list = TV.candidates();
      if (!list.length) { exitNav(); return; }
      // Prefer the play/pause button, else the lowest control on screen.
      var best = null, bestScore = -Infinity;
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        var label = ((el.getAttribute('title') || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
        var r = el.getBoundingClientRect();
        var score = r.top + (/play|pause/.test(label) ? 5000 : 0);
        if (score > bestScore) { bestScore = score; best = el; }
      }
      if (best) TV.setFocus(best, 'down');
    }, 220);
  }

  function exitNav() {
    TV.playerNav = false;
    clearInterval(keepAlive);
    keepAlive = null;
    if (TV.clearFocus) TV.clearFocus();
    // The video may have died while the controls were open: its error screen needs the ring back.
    if (TV.refocus) TV.refocus();
  }

  TV.enterPlayerNav = enterNav;
  TV.exitPlayerNav = exitNav;

  window.addEventListener('flix:route', function () { if (TV.playerNav) exitNav(); });   // see spatial-nav.js

  /**
   * BACK while on the player. Returns true when consumed.
   * Order: close menus (Escape) → leave controls mode → let history go back.
   */
  TV.playerBack = function () {
    if (!inPlayer()) return false;
    // Player + header menus close on Escape and call preventDefault when they do.
    var ev = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
    ev.__flixSynth = true;
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) { reveal(); return true; }
    if (TV.playerNav) { exitNav(); return true; }
    return false;
  };

  // ── Media-key actions ────────────────────────────────────────────────────────
  var lastAct = { name: '', t: 0 };

  function mediaAction(name) {
    var now = Date.now();
    if (lastAct.name === name && now - lastAct.t < 150) return true; // de-dupe DOM+native
    lastAct = { name: name, t: now };

    if (!inPlayer()) return false;
    var v = getVideo();
    switch (name) {
      case 'playpause':
        togglePlay(); break;
      case 'play':
        if (!v || v.paused) togglePlay(); break;
      case 'pause':
        if (v && !v.paused) togglePlay(); break;
      case 'ff':
        sendKey('ArrowRight', 39); break;
      case 'rewind':
        sendKey('ArrowLeft', 37); break;
      case 'next': {
        var nb = document.querySelector('[title="Next Episode"]');
        if (nb) nb.click();
        else sendKey('ArrowRight', 39);
        break;
      }
      case 'prev':
        if (v) { try { v.currentTime = 0; } catch (e) {} }
        break;
      case 'stop':
        history.back(); return true;
      default:
        return false;
    }
    reveal();
    return true;
  }

  // Called from webos-keys.js (Android: MainActivity.dispatchKeyEvent). Returns true if handled.
  window.__flixMediaKey = function (name) { return mediaAction(name); };

  var KEY_NAMES = {
    MediaPlayPause: 'playpause', MediaPlay: 'play', MediaPause: 'pause',
    MediaFastForward: 'ff', MediaRewind: 'rewind',
    MediaTrackNext: 'next', MediaTrackPrevious: 'prev', MediaStop: 'stop'
  };
  var KEY_CODES = { 179: 'playpause', 250: 'play', 415: 'play', 19: null, 417: 'ff', 412: 'rewind', 176: 'next', 177: 'prev', 178: 'stop' };

  function isTyping(t) {
    return t && /^(input|textarea|select)$/i.test(t.tagName || '');
  }

  var okDown = false;                        // a synthetic Space is held for the OK key
  function releaseOk() {
    if (!okDown) return;
    okDown = false;
    sendKey(' ', 32, 'keyup');
  }
  window.addEventListener('keyup', function (e) {
    if (e.__flixSynth) return;
    if ((e.keyCode === 13 || e.keyCode === 23) && okDown) {
      e.preventDefault(); e.stopPropagation();
      releaseOk();
    }
  }, true);
  // Never leave a Space held across a route change or the app going to the background.
  window.addEventListener('flix:route', releaseOk);
  window.addEventListener('blur', releaseOk);
  document.addEventListener('visibilitychange', releaseOk);

  window.addEventListener('keydown', function (e) {
    if (e.__flixSynth) return;

    // 1) Media keys (work on any route that has a player; harmless elsewhere).
    var media = KEY_NAMES[e.key] || (KEY_CODES.hasOwnProperty(e.keyCode) ? KEY_CODES[e.keyCode] : null);
    if (media) {
      if (mediaAction(media)) { e.preventDefault(); e.stopPropagation(); }
      return;
    }

    // 2) Player playback-mode D-pad (spatial-nav has already stood down).
    if (!TV.inPlayer() || TV.playerNav || isTyping(e.target)) return;

    var k = e.keyCode;
    if (k === 13 || k === 23) {              // OK / DPAD_CENTER
      e.preventDefault(); e.stopPropagation();
      if (e.repeat || okDown) return;        // held: the player's own hold timer runs
      var skip = skipButton();
      if (skip) { skip.click(); reveal(); return; }
      // Tap = play/pause, hold = 2x while held — the desktop Space behaviour, so the remote's
      // OK gets the press-and-hold speed-up too. One press can arrive as keyCode 23 AND 13;
      // `okDown` keeps that to one Space press.
      okDown = true;
      sendKey(' ', 32);
      reveal();
    } else if (k === 40 || k === 38) {       // Up / Down → controls mode (no volume on TV: the TV's own remote does that)
      e.preventDefault(); e.stopPropagation();
      enterNav();
    } else if (k === 37 || k === 39) {
      reveal();                              // player's own handler seeks
    }
  }, true);
})();
