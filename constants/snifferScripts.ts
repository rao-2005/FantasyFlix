/**
 * Scripts shared by every hidden WebView that loads a provider's own page (stream sniffers, the
 * race's job pool, the downloads sniffer).
 *
 * Those pages are real players and autoplay with sound. The old sniffers only muted videos on a
 * 400 ms timer, and only in the top frame, while most embeds play inside an iframe — so the
 * viewer heard the provider's audio behind the "Extracting…" screen, and then the real player
 * started over the top of it. MUTE_MEDIA_JS runs before any page script, in every frame, and
 * makes silence the only state a media element can be in.
 *
 * Inject it with `injectedJavaScriptBeforeContentLoaded` and both
 * `injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}` and
 * `injectedJavaScriptForMainFrameOnly={false}` so it reaches cross-origin iframes too.
 */
export const MUTE_MEDIA_JS = `
(function() {
  if (window.__fxMuteHooked) return;
  window.__fxMuteHooked = true;
  try {
    var P = HTMLMediaElement.prototype;
    var origPlay = P.play;
    P.play = function() {
      try { this.muted = true; this.volume = 0; } catch (e) {}
      return origPlay.apply(this, arguments);
    };
    var vol = Object.getOwnPropertyDescriptor(P, 'volume');
    if (vol && vol.set) {
      Object.defineProperty(P, 'volume', {
        get: vol.get, set: function() { vol.set.call(this, 0); }, configurable: true,
      });
    }
    var mut = Object.getOwnPropertyDescriptor(P, 'muted');
    if (mut && mut.set) {
      Object.defineProperty(P, 'muted', {
        get: mut.get, set: function() { mut.set.call(this, true); }, configurable: true,
      });
    }
  } catch (e) {}
  // Belt and braces for elements created before the prototype patch took (or by another realm).
  document.addEventListener('play', function(e) {
    try { e.target.muted = true; e.target.volume = 0; } catch (_) {}
  }, true);
  document.addEventListener('volumechange', function(e) {
    try { if (!e.target.muted) e.target.muted = true; } catch (_) {}
  }, true);
  // Sweep: an element built by a player that captured the prototype before this script ran, or
  // inside a realm the patch never reached, still answers to a direct assignment.
  setInterval(function() {
    try {
      var els = document.querySelectorAll('video,audio');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!el.muted) { try { el.muted = true; } catch (_) {} }
        if (el.volume !== 0) { try { el.volume = 0; } catch (_) {} }
      }
    } catch (_) {}
  }, 250);
  // Web Audio: players that decode their own audio never touch a media element's volume, so the
  // patches above do not silence them. Every context is born suspended and stays that way, and
  // its destination sits behind a zero gain in case something resumes it natively.
  try {
    ['AudioContext', 'webkitAudioContext'].forEach(function(key) {
      var Ctx = window[key];
      if (!Ctx || Ctx.__fxMuted) return;
      var Patched = function() {
        var ctx = new (Function.prototype.bind.apply(Ctx, [null].concat([].slice.call(arguments))))();
        try { ctx.suspend(); } catch (_) {}
        try {
          var gain = ctx.createGain();
          gain.gain.value = 0;
          gain.connect(ctx.destination);
          var origDest = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ctx), 'destination');
          Object.defineProperty(ctx, 'destination', { get: function() { return gain; }, configurable: true });
          void origDest;
        } catch (_) {}
        try { ctx.resume = function() { return Promise.resolve(); }; } catch (_) {}
        return ctx;
      };
      Patched.prototype = Ctx.prototype;
      Patched.__fxMuted = true;
      window[key] = Patched;
    });
  } catch (_) {}
  // new Audio(...) elements never enter the document, so the sweep above cannot reach them.
  try {
    var OrigAudio = window.Audio;
    if (OrigAudio && !OrigAudio.__fxMuted) {
      var PatchedAudio = function() {
        var a = new (Function.prototype.bind.apply(OrigAudio, [null].concat([].slice.call(arguments))))();
        try { a.muted = true; a.volume = 0; } catch (_) {}
        return a;
      };
      PatchedAudio.prototype = OrigAudio.prototype;
      PatchedAudio.__fxMuted = true;
      window.Audio = PatchedAudio;
    }
  } catch (_) {}
})();
true;
`;
