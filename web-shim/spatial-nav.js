/*
 * FantasyFlix TV — D-pad spatial navigation + remote integration.
 *
 * The Flix_Win UI is mouse/touch oriented (clickable <div>s, buttons). A TV
 * remote only emits arrow keys + OK/Back. This layer:
 *   - treats visible, clickable elements as focusable targets,
 *   - moves focus with the arrow keys using geometric nearest-neighbour,
 *   - activates the focused element on OK/Enter (fires React's onClick),
 *   - keeps the focused element scrolled into view,
 *   - draws a visible purple focus ring (TVs have no cursor),
 *   - remembers the last focused element per route and restores it on Back,
 *   - picks a sensible initial focus per page (Play Now / hero / first card),
 *   - makes the sidebar reachable with Left and returns to content with Right,
 *   - stands down on the player page's playback mode (see tv-media-keys.js),
 *   - exposes __flixHandleBack() and __flixVoiceSearch() for the host (webos-keys.js, webos-native.js),
 *   - webOS only: lets the Magic Remote pointer move the same ring (see "Magic Remote pointer").
 *
 * Shared state with tv-media-keys.js lives on window.__flixTV.
 */
(function () {
  'use strict';

  var TV = window.__flixTV = window.__flixTV || {};

  // ── Focus ring + helper styles ─────────────────────────────────────────────
  var style = document.createElement('style');
  style.textContent =
    // Purple (brand accent #8B5CF7) focus ring.
    '.flix-tv-focus{outline:3px solid #8B5CF7 !important;outline-offset:2px !important;' +
    'box-shadow:0 0 0 4px rgba(139,92,247,.28),0 0 22px rgba(139,92,247,.55) !important;' +
    'scroll-margin:120px;transition:outline-color .1s,box-shadow .1s,scale .14s ease;}' +
    // 10-foot "pop": cards/buttons grow slightly while focused. Uses the
    // independent `scale` property so it composes with any inline transform.
    '.flix-tv-focus.flix-tv-pop{scale:1.045;}' +
    '.flix-tv-focus.flix-tv-inset{outline-offset:-3px !important;}' +
    // Sidebar rail: the rail clips outside outlines and links are 44px wide.
    // Draw the ring INSIDE the pill, keep the pill radius, and expand the rail
    // (labels visible) while any rail item holds D-pad focus — same as mouse hover.
    '.nav-rail-link.flix-tv-focus{outline:none !important;border-radius:12px !important;' +
    'box-shadow:inset 0 0 0 2.5px #8B5CF7,0 0 14px rgba(139,92,247,.55) !important;' +
    'background:rgba(139,92,247,.18) !important;color:#fff !important;}' +
    '.nav-rail:focus-within{width:320px;background:linear-gradient(90deg,rgba(7,6,12,.98) 0%,rgba(7,6,12,.94) 180px,rgba(7,6,12,.65) 230px,rgba(7,6,12,.25) 275px,rgba(7,6,12,.05) 300px,transparent 100%);}' +
    '.nav-rail:focus-within .nav-rail-top{width:200px;justify-content:flex-start;}' +
    '.nav-rail:focus-within .nav-rail-logo{width:200px;overflow:visible;justify-content:flex-start;padding:0 2px;}' +
    '.nav-rail:focus-within .brand-logo{opacity:1;transform:translateX(0);pointer-events:auto;}' +
    // TV viewports are ~540 CSS px tall: logo + 8 items + spacer overflowed and the
    // centred column spilled upward under the logo. Compact the rail and use "safe"
    // centring so content can never overflow past the top edge.
    'html[data-platform="tv"] .nav-rail{padding-top:14px !important;padding-bottom:10px !important;}' +
    'html[data-platform="tv"] .nav-rail-center{gap:2px !important;justify-content:safe center !important;min-height:0;}' +
    'html[data-platform="tv"] .nav-rail-bottom{height:0 !important;}' +
    'html[data-platform="tv"] .nav-rail-link{height:40px !important;}' +
    // While focused the rail widens to 320px with a transparent gradient. That empty box
    // sits on top of page content, so the occlusion check saw every button beneath it as
    // "covered" and Right could never leave the rail. Make the rail's empty area
    // click-through (hit-testing) while its own icons stay interactive.
    '.nav-rail{pointer-events:none !important;}' +
    '.nav-rail a,.nav-rail button,.nav-rail-link,.nav-rail-logo{pointer-events:auto !important;}' +
    '.nav-rail:focus-within .nav-rail-center{width:200px;}' +
    '.nav-rail:focus-within .nav-rail-link{width:200px;min-width:0;overflow:visible;gap:12px;}' +
    '.nav-rail:focus-within .nav-rail-link-label{opacity:1;transform:translateY(-50%) translateX(0);}' +
    // Slider in "adjust" mode (OK pressed on it): Left/Right change the value. White ring = armed.
    '.flix-tv-focus.flix-tv-adjust{outline-color:#fff !important;' +
    'box-shadow:0 0 0 4px rgba(255,255,255,.35),0 0 22px rgba(139,92,247,.8) !important;}';
    // NOTE: never force cursor:none here (Android TV does, on <html>): the nav detects clickable
    // elements via computed cursor:pointer, and webOS would hide the Magic Remote pointer.
  (document.head || document.documentElement).appendChild(style);

  var current = null;
  var currentFp = null;           // fingerprint of `current`, to re-find it after a re-render
  var autoFocused = false;        // true while focus was assigned by us, not by a key press
  var lastContent = null;         // last focused element outside the sidebar rail
  var lastByRoute = Object.create(null); // route -> fingerprint of last focused element
  var settlingUntil = 0;          // ignore auto-focus while a route transition settles

  var FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]),' +
    'textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"]),' +
    '[role="button"],[onclick],[data-focusable]';

  function routeKey() { return (location.hash || '#/').split('?')[0]; }
  function inRail(el) { return !!(el && el.closest && el.closest('.nav-rail')); }
  function isTextField(el) { return !!el && /^(input|textarea)$/i.test(el.tagName || ''); }

  function isVisible(el) {
    if (!el || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.bottom < 0 || r.top > window.innerHeight) return false;
    if (r.right < 0 || r.left > window.innerWidth) return false;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return false;
    if (parseFloat(cs.opacity || '1') < 0.05) return false;
    // Occlusion: if a modal/overlay covers this element, it is not reachable.
    // Keeps D-pad focus (and scrolling) inside the topmost layer.
    // Test the middle of the part that is ON SCREEN. Clamping the element's own centre to the edge
    // probed the very rim of the screen for a card sticking out above/below it.
    var vl = Math.max(r.left, 0), vr = Math.min(r.right, window.innerWidth);
    var vt = Math.max(r.top, 0), vb = Math.min(r.bottom, window.innerHeight);
    var cx = Math.min(Math.max((vl + vr) / 2, 1), window.innerWidth - 1);
    var cy = Math.min(Math.max((vt + vb) / 2, 1), window.innerHeight - 1);
    var hit = document.elementFromPoint(cx, cy);
    if (!hit) return false;
    if (el === hit || el.contains(hit) || hit.contains(el)) return true;
    // The sidebar widens over the page only while it holds focus and collapses the moment focus
    // leaves it, so page content "under" it is still reachable (Right from the rail returns to
    // the card the user came from, even when the wide rail covers it).
    if (inRail(hit) && !inRail(el)) return true;
    return false;
  }

  // How far beyond the viewport an element may be and still count as a D-pad target when
  // `candidates(true)` is used (multiples of the viewport size).
  var EXT = 1.5;

  function inExtendedRange(r) {
    var w = window.innerWidth, h = window.innerHeight;
    return r.bottom > -h * EXT && r.top < h * (1 + EXT) && r.right > -w * EXT && r.left < w * (1 + EXT);
  }

  // True when an ancestor clips `el` away AND cannot be scrolled to bring it back (an
  // overflow:hidden carousel viewport, a collapsed panel...). Such an element is off-screen for
  // good: scrolling "to" it would not make it appear, so it must never receive focus.
  function clippedForGood(el, r) {
    // Once a scroller on an axis has been found that can bring the element into view, ancestors
    // OUTSIDE that scroller no longer matter for that axis: they clip the scroller itself (the app
    // shell is overflow:hidden and exactly viewport-sized), not where the element sits inside it.
    // Without this, every element scrolled out of the page's scroller counted as clipped for good,
    // so Up to a row above the screen found nothing and fell back to the slow native scroll.
    var xDone = false, yDone = false;
    var p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      var cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        var pr = p.getBoundingClientRect();
        var outX = r.right <= pr.left + 1 || r.left >= pr.right - 1;
        var outY = r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1;
        var scrollX = (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1;
        var scrollY = (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && p.scrollHeight > p.clientHeight + 1;
        if (!xDone && cs.overflowX !== 'visible' && outX) { if (scrollX) xDone = true; else return true; }
        if (!yDone && cs.overflowY !== 'visible' && outY) { if (scrollY) yDone = true; else return true; }
      }
      p = p.parentElement;
    }
    return false;
  }

  // An element that is rendered but currently scrolled out of the viewport and can be scrolled in.
  function isOffscreenReachable(el) {
    if (!el || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || !inExtendedRange(r)) return false;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return false;
    if (parseFloat(cs.opacity || '1') < 0.05) return false;
    return !clippedForGood(el, r);
  }

  // isVisible() without the occlusion hit-test: size, viewport and computed-style checks only.
  function cheapVisible(el) {
    if (!el || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return false;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return false;
    return parseFloat(cs.opacity || '1') >= 0.05;
  }
  function inViewport(r) {
    return r.bottom >= 0 && r.top <= window.innerHeight && r.right >= 0 && r.left <= window.innerWidth;
  }

  // Collect candidates: explicit focusables + anything the page styles as clickable.
  // extended=true also returns elements that are scrolled out of view (but scrollable into it),
  // so Up/Down/Left/Right can step straight to the next row / card instead of first scrolling a
  // chunk of the page and only then (after ~1s) moving focus. Never used behind a modal.
  function candidates(extended, lazy) {
    var set = [];
    var seen = new Set();
    var menu = openMenu();          // an open dropdown holds the D-pad until a choice or Back
    var ext = !!extended && (!!menu || !topOverlay());
    function add(el) {
      if (!el || seen.has(el) || (menu && !menu.contains(el))) return;
      // lazy: skip the per-element occlusion hit-test (elementFromPoint); pick() runs it only on
      // the few best-scoring targets instead of on every element of the page.
      if (!((lazy ? cheapVisible(el) : isVisible(el)) || (ext && isOffscreenReachable(el)))) return;
      seen.add(el);
      set.push(el);
    }
    document.querySelectorAll(FOCUSABLE_SEL).forEach(add);
    // cursor:pointer heuristic catches clickable tiles/cards that are plain divs
    var all = document.body ? document.body.querySelectorAll('div,span,img,li,label') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (seen.has(el)) continue;
      // Cheap rejections first: getComputedStyle on every node of a big page is what made each
      // key press feel slow on TV hardware.
      var rr = el.getBoundingClientRect();
      if (rr.width < 6 || rr.height < 6) continue;
      if (!(ext ? inExtendedRange(rr) : (rr.bottom >= 0 && rr.top <= window.innerHeight && rr.right >= 0 && rr.left <= window.innerWidth))) continue;
      if (isPointerEl(el) && el.offsetWidth < window.innerWidth * 0.9) {
        // cursor is inherited: keep only the outermost pointer element (the one
        // that owns the click handler), not every child inside it.
        var par = el.parentElement;
        if (par && isPointerEl(par)) continue;
        add(el);
      }
    }
    return set;
  }

  // getComputedStyle(el).cursor for hundreds of nodes on every key press was most of the scan cost.
  // A node's cursor does not change on a TV (no pointer), so remember it per element.
  var pointerCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
  function isPointerEl(el) {
    if (pointerCache) { var hit = pointerCache.get(el); if (hit !== undefined) return hit; }
    var v = getComputedStyle(el).cursor === 'pointer';
    if (pointerCache) pointerCache.set(el, v);
    return v;
  }

  function rectOf(el) { return el.getBoundingClientRect(); }
  function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

  var lastMoveAt = 0;             // last key-driven focus move (ms)

  // `current` stays valid for a moment after a move even while the page is still smooth-scrolling
  // it into view; otherwise a quick second key press saw it as "gone" and jumped to the centre.
  function currentUsable() {
    return !!current && document.contains(current) && (isVisible(current) || Date.now() - lastMoveAt < 700);
  }

  // Pick the best candidate in a direction from the current element. Visible targets first; if
  // there is none, the nearest one that is merely scrolled out of view (focus then scrolls it in).
  function pick(dir) {
    // ONE scan that includes targets scrolled just out of view, then prefer the on-screen ones. Going Up
    // toward the hero used to scan the whole page twice (the visible pass found nothing, so an extended
    // pass ran), which made Up feel slower than Down.
    var all = candidates(true, true);
    var onScreen = all.filter(function (el) { return inViewport(rectOf(el)); });
    var found = pickFrom(onScreen, dir);
    if (found || !currentUsable() || onScreen.length === all.length) return found;
    return pickFrom(all, dir);
  }

  function pickFrom(list, dir) {
    if (!list.length) return null;
    if (!currentUsable()) {
      var contentOnly = list.filter(function (el) { return !inRail(el); });
      return nearestToViewportCenter(contentOnly.length ? contentOnly : list);
    }

    // Right from the sidebar → jump back to where the user was in the content.
    if (dir === 'right' && inRail(current) && lastContent && lastContent !== current &&
        isVisible(lastContent) && !inRail(lastContent)) {
      return lastContent;
    }

    // Left inside the sidebar: the rail is the left edge, there is nothing further left. While it
    // has focus it widens over the page, and its empty area is click-through, so the cards under
    // it counted as "left of" the focused icon and Left jumped back into the content.
    if (dir === 'left' && inRail(current)) return null;

    var cr = rectOf(current), cc = center(cr);
    var scored = [];
    var sideways = (dir === 'left' || dir === 'right') && inCardRow(current);

    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === current) continue;
      var r = rectOf(el), c = center(r);
      var dx = c.x - cc.x, dy = c.y - cc.y;

      var inDir =
        (dir === 'left' && dx < -4) || (dir === 'right' && dx > 4) ||
        (dir === 'up' && dy < -4) || (dir === 'down' && dy > 4);
      if (!inDir) continue;

      // Up/Down never hop between the sidebar and the page: only Left (into the rail)
      // and Right (back out) cross that boundary. Without this, the nearest item
      // "above"/"below" the content was often a sidebar icon.
      if ((dir === 'up' || dir === 'down') && inRail(el) !== inRail(current)) continue;

      // Left/Right stay in the card row: at its end, Right used to drop into the row below.
      if (sideways && !inRail(el) && (r.top >= cr.bottom || r.bottom <= cr.top)) continue;

      // A card and its inner image/label are one target: nested elements at (almost) the
      // same spot made focus "move" without going anywhere.
      if ((el.contains(current) || current.contains(el)) && Math.hypot(dx, dy) < 40) continue;

      // Strictly beyond the current element along the travel axis (not merely offset):
      // a neighbour in the same row is Left/Right, never Up/Down, and vice versa.
      // (A wrapper and the button inside it overlap by nature; those may reach each other.)
      if (!el.contains(current) && !current.contains(el)) {
        if (dir === 'up'    && r.bottom > cr.top + 12) continue;
        if (dir === 'down'  && r.top    < cr.bottom - 12) continue;
        if (dir === 'left'  && r.right  > cr.left + 12) continue;
        if (dir === 'right' && r.left   < cr.right - 12) continue;
      }

      // Primary axis distance + heavy penalty for cross-axis drift.
      var primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      var cross = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      scored.push({ el: el, score: primary + cross * 2.5 });
    }

    // Best first; the occlusion hit-test runs only until one target passes (usually the first).
    scored.sort(function (a, b) { return a.score - b.score; });
    var best = null;
    for (var si = 0; si < scored.length && si < 12; si++) {
      var cand = scored[si].el;
      if (!inViewport(rectOf(cand)) || isVisible(cand)) { best = cand; break; }
    }

    // Left from content with nothing further left (or the best hit is a sidebar
    // item) → enter the sidebar on the ACTIVE route's icon, like a TV launcher.
    if (dir === 'left' && !inRail(current) && (!best || inRail(best))) {
      var active = null;
      for (var k = 0; k < list.length; k++) {
        if (inRail(list[k]) && list[k].classList.contains('active')) { active = list[k]; break; }
      }
      if (active && isVisible(active)) return active;
    }
    return best;
  }

  function inCardRow(el) {
    for (var p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
      var o = getComputedStyle(p).overflowX;
      if (o === 'auto' || o === 'scroll') return p.scrollHeight <= p.clientHeight + 24;
    }
    return false;
  }

  // Nearest to the screen centre that is really reachable. The lists handed in by pick() skip the
  // occlusion hit-test, so one covered by a modal must be rejected here, or focus would land behind it.
  function nearestToViewportCenter(list) {
    var vx = window.innerWidth / 2, vy = window.innerHeight / 2;
    var ranked = list.map(function (el) {
      var c = center(rectOf(el));
      return { el: el, d: Math.hypot(c.x - vx, c.y - vy) };
    }).sort(function (a, b) { return a.d - b.d; });
    for (var i = 0; i < ranked.length && i < 12; i++) {
      var r = rectOf(ranked[i].el);
      if (!inViewport(r) || isVisible(ranked[i].el)) return ranked[i].el;
    }
    return null;
  }

  // ── Focus bookkeeping (per-route memory) ────────────────────────────────────
  function fingerprint(el) {
    var img = el.querySelector && el.querySelector('img');
    var r = rectOf(el);
    return {
      tag: (el.tagName || '').toLowerCase(),
      text: ((el.innerText || '').replace(/\s+/g, ' ').trim()).slice(0, 80),
      img: img ? (img.getAttribute('src') || '') + '|' + (img.getAttribute('alt') || '') : '',
      label: (el.getAttribute('title') || '') + '|' + (el.getAttribute('aria-label') || ''),
      href: el.getAttribute('href') || '',
      x: r.left + r.width / 2,
      y: r.top + r.height / 2
    };
  }

  function matchFingerprint(list, fp) {
    var best = null, bestD = Infinity;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var f = fingerprint(el);
      if (f.tag !== fp.tag || f.text !== fp.text || f.img !== fp.img ||
          f.label !== fp.label || f.href !== fp.href) continue;
      var d = Math.hypot(f.x - fp.x, f.y - fp.y);
      if (d < bestD) { bestD = d; best = el; }
    }
    return best;
  }

  function remember(el) {
    if (Date.now() < settlingUntil) return;
    try { lastByRoute[routeKey()] = fingerprint(el); } catch (e) {}
  }

  function popEligible(el) {
    if (inRail(el) || isTextField(el) || /^select$/i.test(el.tagName || '')) return false;
    var r = rectOf(el);
    return r.width > 40 && r.width < window.innerWidth * 0.42 && r.height < window.innerHeight * 0.7;
  }

  // A list row that fills an overflow:hidden panel (Settings): a ring drawn outside it is cut off.
  function ringClipped(el) {
    if (inRail(el)) return false;
    var r = rectOf(el), p = el.parentElement;
    for (var i = 0; p && i < 4; i++, p = p.parentElement) {
      if (getComputedStyle(p).overflowX === 'visible') continue;
      var pr = rectOf(p);
      if (r.left - pr.left < 5 || pr.right - r.right < 5) return true;
    }
    return false;
  }

  function showIme() { try { if (window.FlixTV && window.FlixTV.showKeyboard) window.FlixTV.showKeyboard(); } catch (e) {} }
  function hideIme() { try { if (window.FlixTV && window.FlixTV.hideKeyboard) window.FlixTV.hideKeyboard(); } catch (e) {} }

  // ── On-screen keyboard policy ────────────────────────────────────────────────
  // Moving the D-pad focus over a text box must NOT pop the keyboard (it grabbed the D-pad
  // and sent focus to keys). Text boxes start as inputmode="none"; pressing OK opens the
  // keyboard; Enter/Done, Back, Escape or moving away close it and return D-pad control.
  var imeInput = null;
  var pendingOpen = null;            // text box waiting for the OK key to be released
  var imeOpenedAt = 0;               // one OK press yields keyCode 23 then 13: ignore the echo
  var NON_TEXT = /^(checkbox|radio|range|button|submit|reset|file|color|image|hidden)$/;

  function guardInputs() {
    var list = document.querySelectorAll('input,textarea');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.__flixGuard || el === imeInput) continue;
      var t = (el.getAttribute('type') || 'text').toLowerCase();
      if (NON_TEXT.test(t)) continue;
      el.__flixGuard = true;
      el.__flixMode = el.getAttribute('inputmode');
      el.setAttribute('inputmode', 'none');
    }
  }

  function openIme(el) {
    imeInput = el;
    imeOpenedAt = Date.now();
    // Always cycle focus so the WebView creates a fresh input connection for this box
    // (a box that is already focused would otherwise never ask for the keyboard).
    try { el.blur(); } catch (e) {}
    if (el.__flixGuard) {
      if (el.__flixMode) el.setAttribute('inputmode', el.__flixMode); else el.removeAttribute('inputmode');
    }
    el.focus();
    try { var n = el.value ? el.value.length : 0; el.setSelectionRange(n, n); } catch (e) {}
    // The engine raises the keyboard itself when a text box gets real focus (inputmode restored).
    // Only ask natively if, a moment later, it did not.
    setTimeout(function () { if (imeInput === el && document.activeElement === el && !window.__flixImeUp) showIme(); }, 450);
  }

  function closeIme() {
    var el = imeInput;
    imeInput = null;
    if (el) {
      if (el.__flixGuard) el.setAttribute('inputmode', 'none');
      try { if (document.activeElement === el) el.blur(); } catch (e) {}
    }
    hideIme();
  }
  // webOS opens its keyboard on focus at once, so blurring afterwards (focusin below) made it flash open and
  // shut. Script focus on a text box the viewer has not opened is ignored instead.
  [window.HTMLInputElement, window.HTMLTextAreaElement].forEach(function (C) {
    if (!C) return;
    var nativeFocus = HTMLElement.prototype.focus;
    C.prototype.focus = function (opts) {
      if (this !== imeInput && !NON_TEXT.test((this.getAttribute('type') || 'text').toLowerCase())) return;
      return nativeFocus.call(this, opts);
    };
  });
  // Pages auto-focus their text box on mount (search); that would pop the keyboard before
  // our guard runs. Catch every focus synchronously and suppress the keyboard unless the
  // user explicitly pressed OK on that box.
  document.addEventListener('focusin', function (e) {
    var t = e.target;
    if (!isTextField(t) || t === imeInput) return;
    guardInputs();
    try { t.blur(); } catch (er) {}        // auto-focused on mount: keep the ring, drop real focus
    hideIme();
  }, true);
  if (window.MutationObserver) {
    new MutationObserver(function () { guardInputs(); }).observe(document.documentElement, { childList: true, subtree: true });
  }
  window.addEventListener('keyup', function (e) {
    if ((e.keyCode === 13 || e.keyCode === 23) && pendingOpen) {
      var el = pendingOpen; pendingOpen = null;
      setTimeout(function () { openIme(el); }, 30);
    }
  }, true);
  // Called by the native host when the system keyboard is dismissed (e.g. Back key).
  window.__flixImeHidden = function () { window.__flixImeUp = false; if (imeInput) closeIme(); };
  window.__flixImeShown = function () { window.__flixImeUp = true; };
  document.addEventListener('focusout', function (e) {
    var t = e.target;
    if (t && t === imeInput) setTimeout(function () {
      // The whole page loses focus while the keyboard window is up: that is not "moved away".
      if (document.activeElement === t || !document.hasFocus()) return;
      closeIme();
    }, 0);
  }, true);

  // Sliders (volume, subtitle size...) used to eat Left/Right whenever they held focus, so the
  // ring could never leave a volume bar along the bottom row. Now a slider only takes
  // Left/Right after OK arms it ("adjust" mode); until then the arrows move focus as usual.
  // Up / Down / OK / Back / moving focus disarm it again.
  var adjusting = null;
  var moveSeq = 0;                // bumps on every focus change; lets late callbacks see they are stale
  function isSliderEl(el) {
    return !!el && ((el.getAttribute && el.getAttribute('role') === 'slider') ||
                    (el.tagName === 'INPUT' && el.type === 'range'));
  }
  function setAdjust(el) {
    if (adjusting && adjusting !== el) adjusting.classList.remove('flix-tv-adjust');
    adjusting = el || null;
    if (adjusting) adjusting.classList.add('flix-tv-adjust');
  }
  TV.adjusting = function () { return !!adjusting; };
  TV.endAdjust = function () { var was = !!adjusting; setAdjust(null); return was; };

  function clearFocus() {
    setAdjust(null);
    if (current) current.classList.remove('flix-tv-focus', 'flix-tv-pop', 'flix-tv-inset');
    current = null;
    moveSeq++;
  }

  // dir: 'left'|'right'|'up'|'down'|null — drives how the element is scrolled into view.
  // keyDriven: true when a key press caused this move (remembered + not "auto").
  // noScroll: the element is on screen already; leave the page where it is.
  function setFocus(el, dir, keyDriven, noScroll) {
    if (!el) return;
    lost = null;
    var prev = current;
    if (prev !== el) { setAdjust(null); moveSeq++; }
    if (prev && prev !== el) {
      prev.classList.remove('flix-tv-focus', 'flix-tv-pop', 'flix-tv-inset');
      if (isTextField(prev) && prev !== el) closeIme();
    }
    current = el;
    try {
      currentFp = fingerprint(el);
      currentFp.parent = el.parentElement;      // only on this live copy, never in the per-route memory
      currentFp.rail = inRail(el);
      currentFp.scroller = scrollerFor(el, 'y');
      currentFp.scrollTop = currentFp.scroller.scrollTop;
    } catch (e) { currentFp = null; }
    el.classList.add('flix-tv-focus');
    if (popEligible(el)) el.classList.add('flix-tv-pop');
    else if (ringClipped(el)) el.classList.add('flix-tv-inset');
    if (!inRail(el)) lastContent = el;
    if (keyDriven) { autoFocused = false; remember(el); lastMoveAt = Date.now(); }
    // Text boxes get the ring only; real DOM focus (and the keyboard) arrives when OK is pressed.
    // A really-focused box makes the WebView swallow the OK key before the page ever sees it.
    if (isTextField(el) && el !== imeInput) {
      try { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); } catch (e) {}
    } else {
      try { el.focus({ preventScroll: true }); } catch (e) {}
    }
    if (!noScroll) scrollToEl(el, dir);
  }

  // ── Focus scrolling ─────────────────────────────────────────────────────────
  // One critically damped spring per scroller and axis. A new target keeps the current position AND
  // speed, so holding Down glides through the rows instead of stopping and restarting at each one,
  // and it never overshoots. Vertical moves never shift the page sideways (or the reverse).
  var SPRING = 20;                // stiffness (1/s): ~90% of the way in 0.2s
  var glides = [];                // running: { sc, y, pos, vel, to }
  var glideRaf = 0, glideLast = 0;

  function readScroll(g) { return g.y ? g.sc.scrollTop : g.sc.scrollLeft; }
  function writeScroll(g, v) {
    g.sc.scrollTo(g.y ? { top: v, behavior: 'instant' } : { left: v, behavior: 'instant' });
    g.seen = readScroll(g);       // the browser rounds / clamps what it was given
  }

  function glideTo(sc, y, to) {
    var g = null;
    for (var i = 0; i < glides.length; i++) if (glides[i].sc === sc && glides[i].y === y) g = glides[i];
    if (!g) {
      g = { sc: sc, y: y, pos: 0, vel: 0, to: to, seen: 0 };
      g.pos = g.seen = readScroll(g);
      if (Math.abs(to - g.pos) < 1) return;
      glides.push(g);
    }
    g.to = to;
    if (!glideRaf) { glideLast = 0; glideRaf = requestAnimationFrame(glideFrame); }
  }

  function stopGlides() {
    glides = [];
    if (glideRaf) cancelAnimationFrame(glideRaf);
    glideRaf = 0;
  }

  // Time comes only from the frame timestamps. The previous version measured from performance.now(),
  // which is later than the first frame's timestamp, so every scroll began with a jerk backwards.
  function glideFrame(now) {
    var dt = glideLast ? Math.min(0.05, Math.max(0, (now - glideLast) / 1000)) : 1 / 60;
    glideLast = now;
    var decay = Math.exp(-SPRING * dt);
    glides = glides.filter(function (g) {
      if (!g.sc.isConnected) return false;
      var real = readScroll(g);
      if (Math.abs(real - g.seen) > 2) { g.pos = real; g.vel = 0; }     // something else moved it
      var max = g.y ? g.sc.scrollHeight - g.sc.clientHeight : g.sc.scrollWidth - g.sc.clientWidth;
      var to = Math.max(0, Math.min(max, g.to));
      var off = g.pos - to, c = g.vel + SPRING * off;
      g.pos = to + (off + c * dt) * decay;
      g.vel = (g.vel - SPRING * c * dt) * decay;
      var done = Math.abs(g.pos - to) < 0.5 && Math.abs(g.vel) < 20;
      if (done) g.pos = to;
      writeScroll(g, g.pos);
      return !done;
    });
    glideRaf = glides.length ? requestAnimationFrame(glideFrame) : 0;
  }

  function scrollerFor(el, axis) {
    var node = el.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      var cs = getComputedStyle(node);
      var o = axis === 'y' ? cs.overflowY : cs.overflowX;
      if ((o === 'auto' || o === 'scroll') &&
          (axis === 'y' ? node.scrollHeight > node.clientHeight + 24 : node.scrollWidth > node.clientWidth + 24)) return node;
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function isRoot(sc) { return sc === document.scrollingElement || sc === document.documentElement || sc === document.body; }

  // shift: how far another scroller is about to move the element; scroller: use this one.
  function scrollJob(el, axis, centered, shift, scroller) {
    var sc = scroller || scrollerFor(el, axis);
    var root = isRoot(sc);
    var vr = root ? { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight } : sc.getBoundingClientRect();
    var r = el.getBoundingClientRect();
    var y = axis === 'y';
    var from = y ? sc.scrollTop : sc.scrollLeft;
    var max = y ? sc.scrollHeight - sc.clientHeight : sc.scrollWidth - sc.clientWidth;
    var start = (y ? r.top : r.left) + (shift || 0), size = y ? r.height : r.width;
    var vStart = y ? vr.top : vr.left, vSize = y ? vr.height : vr.width;
    var margin = 24, delta = 0;
    if (y && centered && start - vStart + from + size <= vSize - margin) delta = -from;   // fits on the first screen: show the page from its top
    else if (centered) delta = (start + size / 2) - (vStart + vSize / 2);
    else if (start < vStart + margin) delta = start - vStart - margin;
    else if (start + size > vStart + vSize - margin) delta = start + size - (vStart + vSize) + margin;
    return { sc: sc, y: y, to: Math.max(0, Math.min(max, from + delta)) };
  }

  function scrollToEl(el, dir) {
    var horizontal = (dir === 'left' || dir === 'right');
    var vertical = (dir === 'up' || dir === 'down');
    try {
      var jy = scrollJob(el, 'y', !horizontal), jx = scrollJob(el, 'x', !vertical);
      // A dropdown scrolls inside the page: once it has moved, the page may still have to follow.
      var outer = isRoot(jy.sc) ? null : scrollerFor(jy.sc, 'y');
      var jo = outer && !isRoot(outer) ? scrollJob(el, 'y', false, jy.sc.scrollTop - jy.to, outer) : null;
      [jy, jx, jo].forEach(function (j) { if (j) glideTo(j.sc, j.y, j.to); });
    } catch (e) { /* element went away mid-measure */ }
  }

  function activate(el) {
    if (!el) return;
    // Text inputs: let the system keyboard take over instead of "clicking".
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      // Open on key RELEASE: opening during keydown let the native OK-up event steal focus
      // straight back out of the box.
      pendingOpen = el;
      setTimeout(function () { if (pendingOpen === el) { pendingOpen = null; openIme(el); } }, 350);  // safety net
      return;
    }
    el.click();
  }

  // Expose a tiny API for tv-media-keys.js and debugging.
  TV.candidates = candidates;
  TV.setFocus = function (el, dir) { setFocus(el, dir || null, true); };
  TV.clearFocus = clearFocus;
  // Debug/QA: which visible clickable elements can NOT be reached by D-pad from the start focus?
  TV.audit = function () {
    var list = candidates();
    if (!list.length) return { total: 0, unreachable: [] };
    var start = current && isVisible(current) ? current : initialFocus();
    var saved = current, seen = new Set([start]), queue = [start];
    while (queue.length) {
      var node = queue.shift();
      current = node;
      ['up', 'down', 'left', 'right'].forEach(function (d) {
        var n = pick(d);
        if (n && !seen.has(n)) { seen.add(n); queue.push(n); }
      });
    }
    current = saved;
    var lost = list.filter(function (el) { return !seen.has(el); }).map(function (el) {
      var r = rectOf(el);
      return ((el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.tagName) + '').replace(/\s+/g, ' ').trim().slice(0, 28) + ' @' + Math.round(r.left) + ',' + Math.round(r.top);
    });
    return { total: list.length, reachable: seen.size, unreachable: lost };
  };
  TV.current = function () { return current; };
  TV.pick = function (dir) { return pick(dir); };   // debug/QA
  TV.refocus = function () { scheduleFocus(); };   // re-evaluate focus now (e.g. video appeared/died)

  // Nearest ancestor that can really scroll in `dir` (has overflow AND room left to move).
  // Horizontal card rows also report overflow-y:auto with a few px of slack; skipping those
  // lets Up/Down reach the page scroller instead of stalling on the row.
  function scrollableAncestor(el, dir) {
    var vertical = (dir === 'up' || dir === 'down');
    var node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      var cs = getComputedStyle(node);
      if (vertical) {
        var oy = cs.overflowY;
        if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 24) {
          var maxY = node.scrollHeight - node.clientHeight;
          if (dir === 'down' ? node.scrollTop < maxY - 2 : node.scrollTop > 2) return node;
        }
      } else {
        var ox = cs.overflowX;
        if ((ox === 'auto' || ox === 'scroll') && node.scrollWidth > node.clientWidth + 24) {
          var maxX = node.scrollWidth - node.clientWidth;
          if (dir === 'right' ? node.scrollLeft < maxX - 2 : node.scrollLeft > 2) return node;
        }
      }
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Scroll the right container a chunk in `dir`; returns that container if it can move, else null.
  function scrollChunk(dir) {
    var base = (current && isVisible(current))
      ? current
      : document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    var sc = scrollableAncestor(base, dir);
    if (!sc) return null;
    if (layer && !layer.node.contains(sc)) return null;     // never scroll the page behind a pop-up or dropdown
    if (dir === 'up' || dir === 'down') {
      var maxY = sc.scrollHeight - sc.clientHeight;
      if (dir === 'down' ? sc.scrollTop >= maxY - 2 : sc.scrollTop <= 2) return null;
      glideTo(sc, true, Math.max(0, Math.min(maxY, sc.scrollTop + (dir === 'down' ? 1 : -1) * window.innerHeight * 0.6)));
    } else {
      var maxX = sc.scrollWidth - sc.clientWidth;
      if (dir === 'right' ? sc.scrollLeft >= maxX - 2 : sc.scrollLeft <= 2) return null;
      glideTo(sc, false, Math.max(0, Math.min(maxX, sc.scrollLeft + (dir === 'right' ? 1 : -1) * window.innerWidth * 0.6)));
    }
    return sc;
  }

  // Run cb once the scroll of `sc` has come to rest.
  function afterScroll(sc, cb) {
    var last = null, still = 0, t0 = Date.now();
    (function tick() {
      var cur = sc.scrollTop + ':' + sc.scrollLeft;
      still = (cur === last) ? still + 1 : 0;
      last = cur;
      if (still >= 3 || Date.now() - t0 > 1000) cb(); else requestAnimationFrame(tick);
    })();
  }

  // ── Key handling ────────────────────────────────────────────────────────────
  var DIR = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  window.addEventListener('keydown', function (e) {
    if (e.__flixSynth) return;              // keys we generated ourselves (tv-media-keys.js)

    // Player page, playback mode: the player owns the D-pad (seek/volume/OK).
    var inPlayer = !!(TV.inPlayer && TV.inPlayer());
    if (inPlayer && !TV.playerNav) return;

    // Escape: collapse the keyboard.
    if (e.keyCode === 27 && imeInput) { e.preventDefault(); closeIme(); return; }

    var dir = DIR[e.keyCode];
    if (dir) {
      reacquire(true);
      if (!inPlayer && syncLayer()) { e.preventDefault(); return; }   // a pop-up opened a moment ago: step into it
      // If focus is inside a text field, let Left/Right move the caret.
      var ae = document.activeElement;
      var inText = ae && isTextField(ae) && (dir === 'left' || dir === 'right');
      if (inText) return;

      // ARIA slider (the player's volume bar is a <div role="slider">): Left/Right adjust it.
      // The player's volume keys are Up/Down, so translate; other sliders get the arrow itself.
      var aria = (current && adjusting === current && current.getAttribute && current.getAttribute('role') === 'slider') ? current : null;
      if (aria && (dir === 'left' || dir === 'right')) {
        e.preventDefault();
        e.stopPropagation();
        var isVolume = /volume/i.test(aria.getAttribute('aria-label') || '');
        if (isVolume && inPlayer && TV.sendKey) {
          TV.sendKey(dir === 'right' ? 'ArrowUp' : 'ArrowDown', dir === 'right' ? 38 : 40);
        } else {
          var k = dir === 'right' ? 'ArrowRight' : 'ArrowLeft';
          var ev = new KeyboardEvent('keydown', { key: k, code: k, keyCode: dir === 'right' ? 39 : 37, bubbles: true, cancelable: true });
          ev.__flixSynth = true;
          aria.dispatchEvent(ev);
        }
        if (TV.revealControls && inPlayer) TV.revealControls();
        return;
      }

      // Slider (volume, subtitle size...): Left/Right change the value in steps instead of
      // moving focus away or being swallowed; Up/Down still move focus off it.
      var slider = (current && adjusting === current && current.tagName === 'INPUT' && current.type === 'range') ? current : null;
      if (slider && (dir === 'left' || dir === 'right')) {
        e.preventDefault();
        e.stopPropagation();                      // never also seek the video
        var min = parseFloat(slider.min || '0'), max = parseFloat(slider.max || '100');
        var stepAttr = parseFloat(slider.step) || ((max - min) / 100);
        var jump = Math.max(stepAttr, (max - min) / 20);        // 5% per press
        var val = parseFloat(slider.value) + (dir === 'right' ? jump : -jump);
        val = Math.min(max, Math.max(min, val));
        var setV = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setV.call(slider, String(val));
        slider.dispatchEvent(new Event('input', { bubbles: true }));   // React onChange
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        if (TV.revealControls && TV.inPlayer && TV.inPlayer()) TV.revealControls();
        return;
      }
      if (adjusting && (dir === 'up' || dir === 'down')) setAdjust(null);   // leave the slider, then move on

      // Holding a direction fires key repeats faster than a TV can re-scan the page; each one
      // queued a full scan + smooth scroll and the ring lagged seconds behind the remote.
      // Drop repeats that arrive before the previous move had a chance to land.
      if (e.repeat && Date.now() - lastMoveAt < 120) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();
        return;
      }
      var next = pick(dir);
      if (next) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();   // controls mode: never also seek/volume
        setFocus(next, dir, true);
        return;
      }
      // No focusable neighbour in view → scroll to reveal off-screen content,
      // then re-pick once the new region is on screen.
      var scrolled = scrollChunk(dir);
      if (scrolled) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();
        var seqAtScroll = moveSeq;
        afterScroll(scrolled, function () {
          if (moveSeq !== seqAtScroll) return;      // focus already moved on (another key press)
          // Pick again from the (unchanged) current element now that new content is on screen.
          // Never jump to "whatever is nearest the centre": if nothing is there, stay put.
          var after = pick(dir);
          if (after) setFocus(after, dir, true);
        });
        return;
      }
      // Nowhere to go: stay put. Still consume the key, or the WebView's own built-in spatial
      // navigation (on by default on TV) moves DOM focus somewhere the ring is not.
      e.preventDefault();
      if (inPlayer) e.stopPropagation();
      return;
    }
    if (e.keyCode === 13 || e.keyCode === 23) { // Enter / DPAD_CENTER
      // Enter/Done while typing: let the page act on it (e.g. run the search), then close
      // the keyboard. Never re-activate the box here, which would reopen the keyboard.
      if (Date.now() - imeOpenedAt < 700) { e.preventDefault(); return; }   // echo of the OK that opened it
      if (imeInput && isTextField(document.activeElement)) { setTimeout(closeIme, 0); return; }
      if (current) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();
        if (isSliderEl(current)) {          // OK arms / disarms the slider instead of clicking its middle
          setAdjust(adjusting === current ? null : current);
          if (TV.revealControls && inPlayer) TV.revealControls();
          return;
        }
        remember(current);                  // so Back restores the card that was opened
        if (currentFp) { trail.push(currentFp); if (trail.length > 5) trail.shift(); }
        activate(current);
      }
    }
  }, true);

  // ── Magic Remote pointer (webOS) ─────────────────────────────────────────────
  // Pointing at a target moves the ring onto it without scrolling, so OK / the arrows carry on from
  // there once the pointer hides. Clicks are ordinary mouse clicks and reach the page by themselves.
  function pointerTarget(node) {
    var menu = openMenu();
    if (menu && !menu.contains(node)) return null;
    for (var el = node; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.matches(FOCUSABLE_SEL)) return el;
      if (isPointerEl(el) && !(el.parentElement && isPointerEl(el.parentElement))) {
        return el.offsetWidth < window.innerWidth * 0.9 ? el : null;
      }
    }
    return null;
  }
  var pointerX = -1, pointerY = -1, pointerNode = null;
  window.addEventListener('mousemove', function (e) {
    if (!e.isTrusted) return;                                  // tv-media-keys.js reveal()
    // The browser repeats mousemove when the page scrolls under a pointer that is not moving; that
    // must not pull the ring away from the remote's arrows.
    if (e.screenX === pointerX && e.screenY === pointerY) return;
    pointerX = e.screenX; pointerY = e.screenY;
    if (e.target === pointerNode && current && document.contains(current)) return;
    pointerNode = e.target;
    if (imeInput || adjusting) return;                         // typing / adjusting a slider: leave it alone
    if (TV.inPlayer && TV.inPlayer() && !TV.playerNav) return; // playback: no ring, the player shows its controls
    var el = e.target && e.target.matches ? pointerTarget(e.target) : null;
    if (el && el !== current) setFocus(el, null, true, true);
  }, true);
  // Clicking a text box is as deliberate as pressing OK on it: let it take focus (the guard above
  // would drop it) so the system keyboard opens. mousedown comes before the browser moves focus.
  window.addEventListener('mousedown', function (e) {
    var t = e.target;
    if (!e.isTrusted || !isTextField(t) || t === imeInput) return;
    if (NON_TEXT.test((t.getAttribute('type') || 'text').toLowerCase())) return;
    if (current !== t) setFocus(t, null, true, true);
    imeInput = t;
    if (t.__flixGuard) {
      if (t.__flixMode) t.setAttribute('inputmode', t.__flixMode); else t.removeAttribute('inputmode');
    }
  }, true);
  window.addEventListener('click', function (e) {
    if (!e.isTrusted || !current || !current.contains(e.target)) return;
    remember(current);                                         // so Back restores the card that was opened
    if (currentFp) { trail.push(currentFp); if (trail.length > 5) trail.shift(); }
  }, true);

  // ── Initial focus / restore ──────────────────────────────────────────────────
  function readingOrderFirst(list) {
    var sorted = list.slice().sort(function (a, b) {
      var ra = rectOf(a), rb = rectOf(b);
      var ba = Math.round(ra.top / 60), bb = Math.round(rb.top / 60);
      return ba !== bb ? ba - bb : ra.left - rb.left;
    });
    return sorted[0] || null;
  }

  function findByText(list, re) {
    for (var i = 0; i < list.length; i++) {
      var t = ((list[i].innerText || '').replace(/\s+/g, ' ').trim());
      if (re.test(t)) return list[i];
    }
    return null;
  }

  function initialFocus() {
    var route = routeKey();
    var goingBack = navKind === 'pop' && Date.now() < routeFocusUntil;
    var list = candidates(goingBack);
    if (!list.length) return null;

    // 1) Restore what the user had focused last time on this route (Back).
    var saved = lastByRoute[route];
    if (saved) {
      var m = matchFingerprint(list, saved);
      if (m) return m;
      // Coming back: the card may still be fading in. Taking the page's first target would scroll away from it.
      if (goingBack && Date.now() < routeFocusUntil - 1500) { setTimeout(scheduleFocus, 200); return null; }
    }
    if (goingBack) list = list.filter(function (el) { return inViewport(rectOf(el)); });

    var content = list.filter(function (el) { return !inRail(el); });
    var pool = content.length ? content : list;

    // 2) Page-specific primary action.
    if (/^#\/(movie|media)\//.test(route)) {
      var play = findByText(pool, /^(play|watch again|resume|continue)/i);
      if (play) return play;
      // The page is still loading (the previous title's content can stay on screen for seconds).
      // Focusing one of ITS cards dragged the scroll back down to "More Like This", so the new
      // page looked unchanged. Wait for the real primary button instead.
      if (Date.now() < routeWaitUntil) return null;
    }
    if (/^#\/play\//.test(route)) {
      // Player route without a playing video (no server found / searching): land on the way out
      // (retry / pick another server) rather than the top-left Back button.
      var recover = findByText(pool, /^(check all servers|retry|try again|try another)/i);
      if (recover) return recover;
    }
    if (route === '#/' || route === '#' || route === '') {
      var hero = findByText(pool, /^watch now/i);
      if (hero) return hero;
      for (var i = 0; i < pool.length; i++) {
        if (pool[i].querySelector && pool[i].querySelector('img')) return pool[i];   // first poster
      }
    }

    // 3) Default: first thing in reading order (sidebar only when nothing else).
    var safe = pool.filter(function (el) { return !/^(clear all|remove|delete)/i.test((el.innerText || '').trim()); });
    return readingOrderFirst(safe.length ? safe : pool);
  }

  // React re-renders (hero carousel, row refresh, a button that disappears while it works) remove the
  // focused element. Find its equivalent, or wait for it, without ever scrolling the page away.
  // Returns true while waiting: the caller must then leave focus alone.
  var LOST_WAIT_MS = 20000;
  var lost = null;                // { fp, at } of a focused element that vanished
  var trail = [];                 // what was pressed on this page, to return to it (Settings category -> list)
  function reacquire(byKey) {
    if (current && !document.contains(current)) {
      var gone = currentFp;
      clearFocus();
      lost = gone ? { fp: gone, at: Date.now() } : null;
      if (lost) setTimeout(scheduleFocus, LOST_WAIT_MS + 50);
    }
    if (current) lost = null;
    if (!lost) return false;

    var fp = lost.fp;
    // Where the element would be now: the page may have scrolled since the position was recorded.
    var at = { x: fp.x, y: fp.y };
    if (fp.scroller && fp.scroller.isConnected) at.y += fp.scrollTop - fp.scroller.scrollTop;
    var list = candidates().filter(function (el) { return !inRail(el) || fp.rail; });
    var m = matchFingerprint(list, fp);
    for (var i = trail.length - 1; !m && i >= 0; i--) m = matchFingerprint(list, trail[i]);
    if (m) { lost = null; setFocus(m, null, false); autoFocused = false; return false; }

    // Its container is still there: take what replaced it. Nothing yet ("Check for updates" is removed
    // while the check runs): wait, instead of jumping to some other control at the top of the page.
    var home = fp.parent && fp.parent.isConnected && fp.parent.getClientRects().length ? fp.parent : null;
    if (home) {
      m = nearestTo(list.filter(function (el) { return home.contains(el); }), at);
      if (!m && !byKey && Date.now() - lost.at < LOST_WAIT_MS) return true;
    }
    if (!m) {
      m = nearestTo(list, at);
      if (m && Math.hypot(center(rectOf(m)).x - at.x, center(rectOf(m)).y - at.y) > Math.max(window.innerWidth, window.innerHeight) * 0.6) m = null;
    }
    lost = null;
    // Everything in `list` is already on screen, so no scrolling.
    if (m) { setFocus(m, null, false, true); autoFocused = false; }
    return false;
  }

  function nearestTo(list, at) {
    var best = null, bestD = Infinity;
    list.forEach(function (el) {
      var c = center(rectOf(el)), d = Math.hypot(c.x - at.x, c.y - at.y);
      if (d < bestD) { bestD = d; best = el; }
    });
    return best;
  }

  // A page's layout is still moving for a moment after its first target is focused (images and
  // text arrive and push things around), so the first scroll-into-view can end up short or past.
  // While the viewer has not touched the remote, settle on the target again once it has calmed down.
  function settleOn(el) {
    [450, 1300].forEach(function (ms) {
      setTimeout(function () {
        if (current !== el || !autoFocused || !document.contains(el)) return;
        scrollToEl(el, null);
      }, ms);
    });
  }

  // ── Pop-ups and dropdowns ────────────────────────────────────────────────────
  // While one is open, focus lives inside it; when it closes, focus returns to what opened it.
  var layer = null;               // { node, opener, tries }
  function isPlayRoute() { return /^#\/play\//.test(routeKey()); }
  function openMenu() {
    var list = document.querySelectorAll('[data-tv-menu]');
    return list.length ? list[list.length - 1] : null;
  }

  // Returns true when it moved focus.
  function syncLayer() {
    var node = isPlayRoute() ? null : (openMenu() || topOverlay());
    if (!node) {
      if (!layer) return false;
      var opener = layer.opener;
      layer = null;
      if (!opener || !document.contains(opener) || !isVisible(opener)) return false;
      setFocus(opener, null, false, true);
      autoFocused = false;
      return true;
    }
    // A dropdown inside a pop-up keeps the pop-up's own opener out of the way.
    if (!layer || layer.node !== node) layer = { node: node, opener: current, tries: 0 };
    if (current && node.contains(current)) return false;
    var list = candidates().filter(function (el) { return node.contains(el); });
    if (!list.length) {                       // still fading in
      if (layer.tries++ < 10) setTimeout(scheduleFocus, 200);
      return false;
    }
    var first = null;
    if (node.hasAttribute('data-tv-menu')) {
      for (var i = 0; i < list.length && !first; i++) if (parseInt(getComputedStyle(list[i]).fontWeight, 10) >= 600) first = list[i];   // the selected entry
    }
    if (!first) {
      var useful = list.filter(function (el) { return !/close|dismiss/i.test(el.getAttribute('aria-label') || ''); });
      first = readingOrderFirst(useful.length ? useful : list);
    }
    setFocus(first, null, false);
    autoFocused = false;
    return true;
  }

  function ensureFocus() {
    guardInputs();
    var waiting = reacquire(false);
    // Player playback mode: no ring at all.
    if (TV.inPlayer && TV.inPlayer() && !TV.playerNav) { if (current) clearFocus(); return; }
    if (Date.now() < settlingUntil) { scheduleFocus(); return; }
    if (syncLayer()) return;
    if (waiting) return;

    if (current && document.contains(current)) {
      current.classList.add('flix-tv-focus');   // React rewrites className (sidebar links) and drops the ring
      var visibleNow = isVisible(current);
      // We parked focus on the sidebar before the page content rendered: upgrade
      // to real content once it exists (unless the user already moved).
      // Bounded: every pass re-scans the page, so it only runs while a new page is still filling in.
      if (visibleNow && autoFocused && (inRail(current) || Date.now() < (isDetailRoute() ? routeWaitUntil : routeFocusUntil))) {
        var better = initialFocus();
        if (better && better !== current && !inRail(better)) { setFocus(better, null, false); autoFocused = true; settleOn(better); }
      }
      // A focus the viewer moved there stays, even while it is scrolled out of view (mid-scroll, or a
      // row re-rendering). Replacing it with the page's first target jumped the page back to the hero.
      if (visibleNow || !autoFocused || Date.now() - lastMoveAt < 1500) return;
    }
    var el = initialFocus();
    if (el) { setFocus(el, null, false); autoFocused = true; settleOn(el); }
  }

  // Debounced (let a render settle) but with a ceiling: a page that mutates every <300ms
  // (carousel, spinner, live counters) used to reset the timer forever and never got focus.
  var reeval = 0, reevalSince = 0;
  function scheduleFocus() {
    var now = Date.now();
    if (!reeval) reevalSince = now;
    clearTimeout(reeval);
    reeval = setTimeout(function () { reeval = 0; ensureFocus(); }, now - reevalSince > 1000 ? 0 : 300);
  }
  // A new page (e.g. a title picked from "More Like This") reuses the SAME scroll container, so it
  // opened still scrolled to the bottom: the new page looked identical and the viewer had to
  // scroll up by hand. Every scroller that is not at the top goes back to the top.
  // Eased glide, not a snap: a jump to the top showed the OLD page for a frame, then flipped to the
  // new one. The glide runs while the new page loads, so the change reads as one smooth motion.
  function resetScroll() {
    try {
      var se = document.scrollingElement || document.documentElement;
      if (se && se.scrollTop > 0) glideTo(se, true, 0);
      var els = document.body ? document.body.querySelectorAll('div,main,section') : [];
      for (var i = 0; i < els.length; i++) {
        if (els[i].scrollTop > 0) glideTo(els[i], true, 0);
      }
    } catch (e) {}
  }

  // After a route change the new page renders asynchronously (data loads), so the first target we
  // pick may belong to the old content or to a half-built page. Until the viewer presses a key,
  // keep re-picking the page's primary target for this long as it fills in.
  var routeFocusUntil = 0;
  var routeWaitUntil = 0;         // a detail page may wait this long for its Play button before falling back
  function isDetailRoute() { return /^#\/(movie|media)\//.test(routeKey()); }

  // The page scroller is shared by all pages. A title opened from a scrolled Home showed the bottom of
  // its page, and Back returned to the wrong place. The old page fades out first, so the position is
  // set at the moment the new page is put in: 0, or on Back where the viewer had left it.
  var navKind = 'push';
  var scrollByRoute = Object.create(null);
  function mainScroller() { return document.querySelector('.app-main'); }
  function watchPageSwap() {
    var main = mainScroller();
    if (!main || main.__flixSwap) return;
    main.__flixSwap = true;
    new MutationObserver(function (records) {
      if (!records.some(function (r) { return r.addedNodes.length; })) return;
      stopGlides();
      main.scrollTo({ top: navKind === 'pop' ? (scrollByRoute[routeKey()] || 0) : 0, behavior: 'instant' });
    }).observe(main, { childList: true });
  }

  var prevRoute = routeKey();
  function onRouteChange() {
    var main = mainScroller();
    if (main) scrollByRoute[prevRoute] = main.scrollTop;
    watchPageSwap();
    layer = null;
    trail = [];
    var cameFromDetail = /^#\/(movie|media)\//.test(prevRoute);
    prevRoute = routeKey();
    clearFocus();
    lost = null;
    stopGlides();                              // a glide aimed at the old page must not scroll the new one
    lastContent = null;
    settlingUntil = Date.now() + 400;
    routeFocusUntil = Date.now() + 3500;
    routeWaitUntil = Date.now() + 8000;
    setTimeout(scheduleFocus, 8100);          // wake up once the wait is over even if nothing changes
    // Only a title opened FROM another title (More Like This) reuses the scrolled page. Every other
    // navigation (Play, Home, Search...) must leave the scroll alone: it used to glide up on Play.
    if (cameFromDetail && isDetailRoute()) resetScroll();
    scheduleFocus();
  }
  // In-app navigation never fires 'hashchange': react-router's HashRouter moves with
  // history.pushState/replaceState, which fire neither hashchange nor popstate. Without this the
  // route logic above (drop focus, pick the new page's first target, per-page focus memory) only
  // ran on Back, and after choosing a page in the sidebar the focus stayed on the sidebar.
  // Emit 'flix:route' whenever the route (hash path, query ignored) actually changes.
  var lastRoute = routeKey();
  function checkRoute(e) {
    var r = routeKey();
    if (r === lastRoute) return;
    lastRoute = r;
    navKind = e && e.type === 'popstate' ? 'pop' : 'push';
    try { window.dispatchEvent(new Event('flix:route')); } catch (e) {}
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    if (typeof orig !== 'function') return;
    history[name] = function () {
      var ret = orig.apply(this, arguments);
      checkRoute();
      return ret;
    };
  });
  window.addEventListener('hashchange', checkRoute);
  window.addEventListener('popstate', checkRoute);
  window.addEventListener('flix:route', onRouteChange);

  if (document.body) startObserver(); else
    window.addEventListener('DOMContentLoaded', startObserver);
  function startObserver() {
    new MutationObserver(scheduleFocus).observe(document.body, { childList: true, subtree: true });
    scheduleFocus();
  }

  // ── BACK ─────────────────────────────────────────────────────────────────────
  // Order: (1) topmost modal/overlay → close it, (2) player menus / controls mode,
  // (3) otherwise return false so the native host navigates history / exits.
  var NON_DISMISSABLE = /Acknowledge & Continue|Request Access|Pending Approval|Starting up/i;
  var lastDismiss = { node: null, t: 0, n: 0 };

  function topOverlay() {
    var node = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    while (node && node !== document.body && node !== document.documentElement) {
      var cs = getComputedStyle(node);
      if (cs.position === 'fixed') {
        var r = node.getBoundingClientRect();
        var full = r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9;
        if (full && !node.querySelector('video') && !node.classList.contains('nav-rail')) return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function dismissOverlay() {
    var ov = topOverlay();
    if (!ov) return false;
    if (NON_DISMISSABLE.test(ov.innerText || '')) return false;   // gate screens: let Back exit

    // Trap guard: if we already tried this same overlay moments ago and it is
    // still here, stop consuming Back so the user can never get stuck.
    var now = Date.now();
    if (lastDismiss.node === ov && now - lastDismiss.t < 2500) {
      lastDismiss.n++;
      if (lastDismiss.n >= 2) { lastDismiss = { node: null, t: 0, n: 0 }; return false; }
    } else {
      lastDismiss = { node: ov, t: now, n: 1 };
    }
    lastDismiss.t = now;

    // a) explicit close button (modals here all expose aria-label="Close")
    var btn = ov.querySelector('[aria-label="Close" i],[aria-label*="close" i],[aria-label="Dismiss" i],[title^="Close" i]');
    if (btn) { btn.click(); return true; }

    // b) Escape (modals/menus listen for it and preventDefault when they close)
    var ev = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
    ev.__flixSynth = true;
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) return true;

    // c) backdrop click (handlers check e.target === e.currentTarget)
    ov.click();
    return true;
  }

  window.__flixHandleBack = function () {
    try {
      if (adjusting) { setAdjust(null); return true; }
      if (dismissOverlay()) return true;
      if (TV.playerBack && TV.playerBack()) return true;
      if (!isPlayRoute()) {               // an open dropdown closes on Escape and says so with preventDefault
        var esc = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true });
        esc.__flixSynth = true;
        window.dispatchEvent(esc);
        if (esc.defaultPrevented) return true;
      }
    } catch (e) { /* fall through to native */ }
    return false;
  };

  // ── Voice / assistant search ─────────────────────────────────────────────────
  // Navigate to the search page and inject the query the way a real keystroke
  // would, so React's state updates and the search runs. Polls for up to ~15s so
  // it survives a cold start (device check / disclaimer / data load).
  window.__flixVoiceSearch = function (query) {
    if (!query) return;
    if (location.hash.indexOf('/search') === -1) location.hash = '#/search';
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var input = document.querySelector('input[type="search"],input[type="text"],input:not([type])');
      if (input && isVisible(input)) {
        clearInterval(timer);
        var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, query);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
        var form = input.closest('form');
        if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        input.blur();
        hideIme();
      } else if (tries > 60) {
        clearInterval(timer);
      } else if (tries % 8 === 0 && location.hash.indexOf('/search') === -1) {
        location.hash = '#/search';          // route may have been reset by gate screens
      }
    }, 250);
  };
})();
