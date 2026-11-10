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
 *   - exposes __flixHandleBack() and __flixVoiceSearch() for the native host.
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
    // NOTE: do NOT force cursor:none on children — the nav detects clickable
    // elements via computed cursor:pointer. TVs show no cursor anyway.
    'html[data-platform="tv"]{cursor:none;}';
  (document.head || document.documentElement).appendChild(style);

  var current = null;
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
    var cx = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
    var cy = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
    var hit = document.elementFromPoint(cx, cy);
    if (!hit || !(el === hit || el.contains(hit) || hit.contains(el))) return false;
    return true;
  }

  // Collect candidates: explicit focusables + anything the page styles as clickable.
  function candidates() {
    var set = [];
    var seen = new Set();
    function add(el) {
      if (!el || seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      set.push(el);
    }
    document.querySelectorAll(FOCUSABLE_SEL).forEach(add);
    // cursor:pointer heuristic catches clickable tiles/cards that are plain divs
    var all = document.body ? document.body.querySelectorAll('div,span,img,li,label') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (seen.has(el)) continue;
      if (getComputedStyle(el).cursor === 'pointer' && el.offsetWidth < window.innerWidth * 0.9) {
        // cursor is inherited: keep only the outermost pointer element (the one
        // that owns the click handler), not every child inside it.
        var par = el.parentElement;
        if (par && getComputedStyle(par).cursor === 'pointer') continue;
        add(el);
      }
    }
    return set;
  }

  function rectOf(el) { return el.getBoundingClientRect(); }
  function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

  // Pick the best candidate in a direction from the current element.
  function pick(dir) {
    var list = candidates();
    if (!list.length) return null;
    if (!current || !isVisible(current)) return nearestToViewportCenter(list);

    // Right from the sidebar → jump back to where the user was in the content.
    if (dir === 'right' && inRail(current) && lastContent && lastContent !== current &&
        isVisible(lastContent) && !inRail(lastContent)) {
      return lastContent;
    }

    var cr = rectOf(current), cc = center(cr);
    var best = null, bestScore = Infinity;

    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === current) continue;
      var r = rectOf(el), c = center(r);
      var dx = c.x - cc.x, dy = c.y - cc.y;

      var inDir =
        (dir === 'left' && dx < -4) || (dir === 'right' && dx > 4) ||
        (dir === 'up' && dy < -4) || (dir === 'down' && dy > 4);
      if (!inDir) continue;

      // Primary axis distance + heavy penalty for cross-axis drift.
      var primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      var cross = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      var score = primary + cross * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }

    // Left from content with nothing further left (or the best hit is a sidebar
    // item) → enter the sidebar on the ACTIVE route's icon, like a TV launcher.
    if (dir === 'left' && !inRail(current) && (!best || inRail(best))) {
      var active = null;
      for (var k = 0; k < list.length; k++) {
        if (inRail(list[k]) && list[k].classList.contains('active')) { active = list[k]; break; }
      }
      if (active) return active;
    }
    return best;
  }

  function nearestToViewportCenter(list) {
    var vx = window.innerWidth / 2, vy = window.innerHeight / 2;
    var best = null, bestD = Infinity;
    for (var i = 0; i < list.length; i++) {
      var c = center(rectOf(list[i]));
      var d = Math.hypot(c.x - vx, c.y - vy);
      if (d < bestD) { bestD = d; best = list[i]; }
    }
    return best;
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

  function showIme() { try { if (window.FlixTV && window.FlixTV.showKeyboard) window.FlixTV.showKeyboard(); } catch (e) {} }
  function hideIme() { try { if (window.FlixTV && window.FlixTV.hideKeyboard) window.FlixTV.hideKeyboard(); } catch (e) {} }

  function clearFocus() {
    if (current) current.classList.remove('flix-tv-focus', 'flix-tv-pop');
    current = null;
  }

  // dir: 'left'|'right'|'up'|'down'|null — drives how the element is scrolled into view.
  // keyDriven: true when a key press caused this move (remembered + not "auto").
  function setFocus(el, dir, keyDriven) {
    if (!el) return;
    var prev = current;
    if (prev && prev !== el) {
      prev.classList.remove('flix-tv-focus', 'flix-tv-pop');
      if (isTextField(prev) && !isTextField(el)) hideIme();
    }
    current = el;
    el.classList.add('flix-tv-focus');
    if (popEligible(el)) el.classList.add('flix-tv-pop');
    if (!inRail(el)) lastContent = el;
    if (keyDriven) { autoFocused = false; remember(el); }
    try { el.focus({ preventScroll: true }); } catch (e) {}
    // Horizontal moves must not jolt the page vertically (and vice versa).
    var horizontal = (dir === 'left' || dir === 'right');
    var vertical = (dir === 'up' || dir === 'down');
    try {
      el.scrollIntoView({
        block: horizontal ? 'nearest' : 'center',
        inline: vertical ? 'nearest' : 'center',
        behavior: 'smooth'
      });
    } catch (e) {}
  }

  function activate(el) {
    if (!el) return;
    // Text inputs: let the system keyboard take over instead of "clicking".
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') { el.focus(); showIme(); return; }
    el.click();
  }

  // Expose a tiny API for tv-media-keys.js and debugging.
  TV.candidates = candidates;
  TV.setFocus = function (el, dir) { setFocus(el, dir || null, true); };
  TV.clearFocus = clearFocus;
  TV.current = function () { return current; };

  // Nearest scrollable ancestor (for revealing off-screen content on TV).
  function scrollableAncestor(el, dir) {
    var vertical = (dir === 'up' || dir === 'down');
    var node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      var cs = getComputedStyle(node);
      var oy = cs.overflowY, ox = cs.overflowX;
      if (vertical && (oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 4) return node;
      if (!vertical && (ox === 'auto' || ox === 'scroll') && node.scrollWidth > node.clientWidth + 4) return node;
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Scroll a container a chunk in `dir`; returns true if it actually moved.
  function scrollChunk(dir) {
    var base = (current && isVisible(current))
      ? current
      : document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    var sc = scrollableAncestor(base, dir);
    if (!sc) return false;
    var before, after;
    if (dir === 'up' || dir === 'down') {
      before = sc.scrollTop;
      sc.scrollBy({ top: (dir === 'down' ? 1 : -1) * window.innerHeight * 0.6, behavior: 'smooth' });
      after = sc.scrollTop;
      // scrollBy with smooth updates async; detect room instead
      var room = dir === 'down'
        ? sc.scrollTop < sc.scrollHeight - sc.clientHeight - 2
        : sc.scrollTop > 2;
      return room || after !== before;
    } else {
      before = sc.scrollLeft;
      sc.scrollBy({ left: (dir === 'right' ? 1 : -1) * window.innerWidth * 0.6, behavior: 'smooth' });
      var roomX = dir === 'right'
        ? sc.scrollLeft < sc.scrollWidth - sc.clientWidth - 2
        : sc.scrollLeft > 2;
      return roomX || sc.scrollLeft !== before;
    }
  }

  // ── Key handling ────────────────────────────────────────────────────────────
  var DIR = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  window.addEventListener('keydown', function (e) {
    if (e.__flixSynth) return;              // keys we generated ourselves (tv-media-keys.js)

    // Player page, playback mode: the player owns the D-pad (seek/volume/OK).
    var inPlayer = !!(TV.inPlayer && TV.inPlayer());
    if (inPlayer && !TV.playerNav) return;

    var dir = DIR[e.keyCode];
    if (dir) {
      // If focus is inside a text field, let Left/Right move the caret.
      var ae = document.activeElement;
      var inText = ae && isTextField(ae) && (dir === 'left' || dir === 'right');
      if (inText) return;
      var next = pick(dir);
      if (next) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();   // controls mode: never also seek/volume
        setFocus(next, dir, true);
        return;
      }
      // No focusable neighbour in view → scroll to reveal off-screen content,
      // then re-pick once the new region is on screen.
      if (scrollChunk(dir)) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();
        setTimeout(function () {
          var after = pick(dir) || nearestToViewportCenter(candidates());
          if (after) setFocus(after, dir, true);
        }, 260);
        return;
      }
      if (inPlayer) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (e.keyCode === 13 || e.keyCode === 23) { // Enter / DPAD_CENTER
      if (current) {
        e.preventDefault();
        if (inPlayer) e.stopPropagation();
        remember(current);                  // so Back restores the card that was opened
        activate(current);
      }
    }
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
    var list = candidates();
    if (!list.length) return null;
    var route = routeKey();

    // 1) Restore what the user had focused last time on this route (Back).
    var saved = lastByRoute[route];
    if (saved) {
      var m = matchFingerprint(list, saved);
      if (m) return m;
    }

    var content = list.filter(function (el) { return !inRail(el); });
    var pool = content.length ? content : list;

    // 2) Page-specific primary action.
    if (/^#\/(movie|media)\//.test(route)) {
      var play = findByText(pool, /^(play|watch again|resume|continue)/i);
      if (play) return play;
    }
    if (route === '#/' || route === '#' || route === '') {
      var hero = findByText(pool, /^watch now/i);
      if (hero) return hero;
      for (var i = 0; i < pool.length; i++) {
        if (pool[i].querySelector && pool[i].querySelector('img')) return pool[i];   // first poster
      }
    }

    // 3) Default: first thing in reading order (sidebar only when nothing else).
    return readingOrderFirst(pool);
  }

  function ensureFocus() {
    // Player playback mode: no ring at all.
    if (TV.inPlayer && TV.inPlayer() && !TV.playerNav) { if (current) clearFocus(); return; }
    if (Date.now() < settlingUntil) { scheduleFocus(); return; }

    if (current && isVisible(current)) {
      // We parked focus on the sidebar before the page content rendered: upgrade
      // to real content once it exists (unless the user already moved).
      if (autoFocused && inRail(current)) {
        var better = initialFocus();
        if (better && !inRail(better)) { setFocus(better, null, false); autoFocused = true; }
      }
      return;
    }
    var el = initialFocus();
    if (el) { setFocus(el, null, false); autoFocused = true; }
  }

  var reeval;
  function scheduleFocus() {
    clearTimeout(reeval);
    reeval = setTimeout(ensureFocus, 300);
  }
  function onRouteChange() {
    clearFocus();
    lastContent = null;
    settlingUntil = Date.now() + 400;
    scheduleFocus();
  }
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('popstate', onRouteChange);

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
      if (dismissOverlay()) return true;
      if (TV.playerBack && TV.playerBack()) return true;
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
