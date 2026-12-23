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
  // Mute on the very first moment an element exists, not on the next 250 ms sweep. An element
  // with the autoplay attribute starts by itself and never calls play(), so until the sweep it
  // was audible, and the browser asked the system for audio focus (pausing the user's music).
  try {
    var muteEl = function(el) {
      try { el.muted = true; el.defaultMuted = true; el.volume = 0; el.autoplay = false; } catch (_) {}
    };
    ['loadstart', 'loadedmetadata', 'canplay', 'playing', 'volumechange'].forEach(function(ev) {
      document.addEventListener(ev, function(e) { if (e.target && e.target.tagName) muteEl(e.target); }, true);
    });
    new MutationObserver(function(muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (!n || n.nodeType !== 1) continue;
          if (n.tagName === 'VIDEO' || n.tagName === 'AUDIO') muteEl(n);
          else if (n.querySelectorAll) { var l = n.querySelectorAll('video,audio'); for (var k = 0; k < l.length; k++) muteEl(l[k]); }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  } catch (_) {}
  // Media session: a hidden page must never appear on the lock screen / Now Playing, nor take the
  // media keys. The page gets a stand-in that accepts everything and does nothing.
  try {
    var fakeSession = {
      metadata: null, playbackState: 'none',
      setActionHandler: function() {}, setPositionState: function() {},
      setCameraActive: function() {}, setMicrophoneActive: function() {},
    };
    Object.defineProperty(Navigator.prototype, 'mediaSession', { get: function() { return fakeSession; }, configurable: true });
  } catch (_) {}
  // Speech and the Audio Output API are other ways to make sound that no media element reports.
  try { if (window.speechSynthesis) window.speechSynthesis.speak = function() {}; } catch (_) {}
})();
true;
`;


/**
 * WebView props for every hidden page (race jobs, the player's sniffers, the Viduki bridge).
 *
 * `mediaPlaybackRequiresUserAction` is the engine-level guard: the browser refuses to start any
 * UNMUTED playback without a user gesture, so nothing can sound (or take Android audio focus /
 * activate the iOS audio session) in the gap before MUTE_MEDIA_JS has run. Muted video autoplay is
 * still allowed, which is all stream capture needs. AirPlay and picture-in-picture are off so the
 * page cannot hand itself to another output either.
 */
export const SILENT_WEBVIEW_PROPS = {
  mediaPlaybackRequiresUserAction: true,
  allowsInlineMediaPlayback: true,
  allowsFullscreenVideo: false,
  allowsAirPlayForMediaPlayback: false,
  allowsPictureInPictureMediaPlayback: false,
  injectedJavaScriptBeforeContentLoadedForMainFrameOnly: false,
  injectedJavaScriptForMainFrameOnly: false,
} as const;
