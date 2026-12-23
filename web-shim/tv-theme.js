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
    // The desktop UI lays a full-screen SVG film-grain layer (feTurbulence, 3% opacity) over EVERYTHING
    // (body::before, z-index 99999). A TV scales that tiny tile up and its panel shows it as a dotted
    // moire / noisy dither across the whole app, and the always-on fixed layer costs GPU every frame.
    'html[data-platform="tv"] body::before{display:none !important;content:none !important;}' +
    // The desktop window-drag strip (44px, fixed, highest z-index) has no use on a TV. It sat over the top
    // of the screen and swallowed hit-tests, so every card partly under it counted as "covered": Up skipped
    // the nearest rows and jumped far up the page.
    '.titlebar-drag-region{display:none !important;pointer-events:none !important;}' +
    // Elements the build overrides mark as not for TV (e.g. Download buttons): gone, and not focusable.
    '[data-tv-hide]{display:none !important;}' +
    // Card rows: room on the left for the focus ring of the first card (it was cut off), and cards run
    // to the screen edge. The desktop edge-fade mask is dropped: masking a scrolling row makes the GPU
    // redraw the whole row off-screen every frame, which is slow on TV boxes.
    'html[data-platform="tv"] .row-scroll-track{padding-left:12px;margin-left:-12px;padding-right:48px;margin-right:-48px;' +
    '-webkit-mask-image:none;mask-image:none;}' +
    // Desktop gives every poster its own GPU layer for the hover lift. 60+ layers exhaust a TV's memory.
    'html[data-platform="tv"] .poster-tile-image-wrap,html[data-platform="tv"] .poster-card{transform:none;}' +
    // Mouse-hover panels on posters: invisible on a TV, but their buttons still caught the D-pad.
    'html[data-platform="tv"] .poster-card-overlay{display:none !important;}' +
    // The focus ring follows the element's corners; these tiles had square ones.
    'html[data-platform="tv"] .landscape-tile{border-radius:14px;}' +
    // Server lists in two columns, first half left and second half right, so all of them show at once.
    'html[data-platform="tv"] .ss-block{width:min(820px,86%);}' +
    'html[data-platform="tv"] .rec-panel{max-width:820px !important;}' +
    'html[data-platform="tv"] .ss-list,html[data-platform="tv"] .rec-list{columns:2;column-gap:40px;max-height:none;overflow:visible;}' +
    'html[data-platform="tv"] .ss-row,html[data-platform="tv"] .rec-row{break-inside:avoid;}' +
    // Ten rows a side have to fit a 540px high TV page below the player's top bar.
    'html[data-platform="tv"] .ss-screen{padding-bottom:20px;}' +
    'html[data-platform="tv"] .ss-progress{margin-bottom:18px;}' +
    'html[data-platform="tv"] .ss-sub{margin-bottom:14px;}' +
    'html[data-platform="tv"] .ss-row{min-height:29px;}' +
    'html[data-platform="tv"] .rec-row{padding-top:5px !important;padding-bottom:5px !important;}' +
    // No scrollbars / text selection / tap flash on a TV.
    'html[data-platform="tv"] ::-webkit-scrollbar{display:none;}' +
    'html[data-platform="tv"]{-webkit-tap-highlight-color:transparent;overscroll-behavior:none;}' +
    'html[data-platform="tv"] body{-webkit-user-select:none;user-select:none;}' +
    'html[data-platform="tv"] input,html[data-platform="tv"] textarea{-webkit-user-select:text;user-select:text;}';

  var style = document.createElement('style');
  style.setAttribute('data-flix-tv-theme', '');
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
})();
