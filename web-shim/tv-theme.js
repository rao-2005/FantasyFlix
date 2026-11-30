/*
 * FantasyFlix TV — 10-foot theme: viewport normalisation + overscan safe area.
 *
 * Flix_Win is laid out for a ~1200px-wide desktop window. Android TVs report a
 * wildly varying CSS viewport (e.g. 960px on a 4K/xxxhdpi emulator, 1440px on a
 * 1080p tvdpi box), which changes how big everything looks from the couch.
 *
 *  - Viewport: when the device CSS width is much larger than the desktop design
 *    width we pin the layout viewport to TARGET_W CSS px. The WebView then scales
 *    the page up uniformly, so the UI keeps the desktop proportions (fidelity)
 *    but gets 10-foot-sized text/targets. Narrower viewports are left untouched.
 *  - Safe area: an ~2.4% inset (clamped) keeps content and the sidebar away from
 *    the edges on TVs with overscan, without touching the full-bleed player.
 *
 * Kill switch (set from a debugger): localStorage.flix_tv_theme = 'off'
 */
(function () {
  'use strict';

  try { if (localStorage.getItem('flix_tv_theme') === 'off') return; } catch (e) {}

  var TARGET_W = 1100;

  // ── Viewport meta ───────────────────────────────────────────────────────────
  function fitViewport() {
    var meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return false;
    var deviceW = (window.screen && window.screen.width) || window.innerWidth;
    if (deviceW > TARGET_W * 1.15) {
      var want = 'width=' + TARGET_W + ', initial-scale=1.0';
      if (meta.getAttribute('content') !== want) meta.setAttribute('content', want);
    }
    return true;
  }

  // The original <meta viewport> is parsed after this script (we run first in
  // <head>), so watch for it instead of racing the parser.
  if (!fitViewport()) {
    var mo = new MutationObserver(function () { if (fitViewport()) mo.disconnect(); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('DOMContentLoaded', function () { fitViewport(); mo.disconnect(); });
  }

  // ── Overscan-safe area + TV chrome ───────────────────────────────────────────
  var css =
    ':root{--tv-safe-x:clamp(16px,2.4vw,44px);--tv-safe-y:clamp(12px,2.4vh,30px);}' +
    // Sidebar rail floats inside the safe area (content padding below compensates).
    'html[data-platform="tv"] .nav-rail{left:var(--tv-safe-x);top:var(--tv-safe-y);' +
    'bottom:var(--tv-safe-y);height:auto;}' +
    'html[data-platform="tv"] .page-content{' +
    'padding:calc(44px + var(--tv-safe-y)) calc(48px + var(--tv-safe-x)) 48px calc(84px + var(--tv-safe-x));}' +
    // No scrollbars / text selection / tap flash on a TV.
    'html[data-platform="tv"] ::-webkit-scrollbar{display:none;}' +
    'html[data-platform="tv"]{-webkit-tap-highlight-color:transparent;overscroll-behavior:none;}' +
    'html[data-platform="tv"] body{-webkit-user-select:none;user-select:none;}' +
    'html[data-platform="tv"] input,html[data-platform="tv"] textarea{-webkit-user-select:text;user-select:text;}' +
    // The desktop CSS always puts brightness(1) saturate(1) contrast(1) on <video> for the in-app
    // brightness boost. Numerically a no-op, but any filter makes the WebView composite the video
    // through the GPU instead of handing it to the TV's hardware video plane, which costs frames
    // on TV boxes. Only filter while a boost is actually set (AppBrightnessOverlay writes the
    // variables onto <html> then).
    'html[data-platform="tv"]:not([style*="--app-video-brightness"]) video{filter:none !important;}';

  var style = document.createElement('style');
  style.setAttribute('data-flix-tv-theme', '');
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
})();
