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
})();
true;
`;
