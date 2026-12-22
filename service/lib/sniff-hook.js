/*
 * Injected into every proxied embed page (see sniff.js). Runs inside the hidden sniffer iframe.
 * Reports stream/subtitle URLs to the app (top: this frame may be nested) via postMessage, routes cross-origin fetch/XHR through
 * the local proxy (CORS + Referer/Origin), re-routes nested iframes through the sniffer, and
 * auto-clicks play. Config comes from window.__FLIX_SNIFF = {id, embed, px, sniff, token, blocked}.
 */
(function () {
  var C = window.__FLIX_SNIFF;
  if (!C || window.__flixHooked) return;
  window.__flixHooked = 1;
  var seen = {};

  function abs(u) { try { return new URL(u, C.embed).href; } catch (e) { return null; } }
  function isLocal(u) { return u.indexOf(C.px.split('/px')[0]) === 0; }

  function post(m) { m.__flixSniff = 1; m.id = C.id; try { top.postMessage(m, '*'); } catch (e) {} }
  function blocked(u) {
    var m = /^https?:\/\/([^\/?#:]+)/i.exec(u || '');
    var h = m && m[1].toLowerCase();
    return !!h && (C.blocked || []).some(function (s) { return h === s || h.slice(-s.length - 1) === '.' + s; });
  }

  // The injected <base> makes history URLs resolve to the embed's own origin. Normally that throws; a webOS
  // app page runs with web security off, so it goes through and the browser kills the whole app's renderer
  // ("bad IPC message, reason 114"). Keep the state, drop a URL that is not on this frame's origin.
  ['pushState', 'replaceState'].forEach(function (name) {
    try {
      var orig = History.prototype[name];
      History.prototype[name] = function (state, title, url) {
        var own = false;
        try { own = url == null || new URL(url, document.baseURI).origin === location.origin; } catch (e) {}
        return own && url != null ? orig.call(this, state, title, url) : orig.call(this, state, title);
      };
    } catch (e) {}
  });

  function classify(u) {
    var isSub = (/\.(vtt|srt)$/.test(u) || u.indexOf('format=vtt') !== -1) && u.indexOf('wyzie.io') === -1;
    if (isSub) return 'sub';
    var m3u8 = (u.indexOf('.m3u8') !== -1 || u.indexOf('/playlist/') !== -1) &&
      !/\.(ts|m4s|html|js|css|jpg|png|jpeg)$/.test(u) && u.indexOf('demo') === -1;
    var mp4 = u.indexOf('.mp4') !== -1 && u.indexOf('init.mp4') === -1 && u.indexOf('demo') === -1 &&
      u.indexOf('/hls/') === -1 && u.indexOf('/segment') === -1 && !/\.ts$/.test(u);
    var tou = (u.indexOf('streams.toustream.xyz') !== -1 || u.indexOf('/tou/bp/') !== -1) &&
      !/\.(jpg|png|webp)/.test(u) && u.indexOf('/subtitles') === -1 && u.indexOf('/intro') === -1;
    var vid = (u.indexOf('videasy.to') !== -1 || u.indexOf('speedracelight.com') !== -1) &&
      (u.indexOf('.m3u8') !== -1 || u.indexOf('.mp4') !== -1 || u.indexOf('/stream/') !== -1);
    return (m3u8 || mp4 || tou || vid) ? 'stream' : null;
  }
  function report(u) {
    if (!u || seen[u] || isLocal(u) || blocked(u)) return;
    var kind = classify(u);
    if (!kind) return;
    seen[u] = 1;
    post({ kind: kind, url: u });
  }
  function viaProxy(u) {
    return C.px + '?t=' + C.token + '&r=' + encodeURIComponent(C.embed) + '&u=' + encodeURIComponent(u);
  }
  function viaSniff(u) { return C.sniff + '?n=1&t=' + C.token + '&id=' + encodeURIComponent(C.id) + '&u=' + encodeURIComponent(u); }
  function routeUrl(raw) {
    if (typeof raw !== 'string') raw = raw && raw.href ? raw.href : null;
    if (!raw || /^(data|blob|javascript|about):/i.test(raw)) return raw;
    var u = abs(raw);
    if (!u || !/^https?:/i.test(u)) return raw;
    report(u);
    return isLocal(u) ? u : viaProxy(u);
  }

  try {
    var of = window.fetch;
    window.fetch = function (input, init) {
      try {
        if (typeof input === 'string' || (input && input.href)) input = routeUrl(input);
        else if (input && input.url) { var r = routeUrl(input.url); if (r !== input.url) input = new Request(r, input); }
      } catch (e) {}
      return of.call(this, input, init);
    };
    var ox = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      var a = Array.prototype.slice.call(arguments);
      try { a[1] = routeUrl(u); } catch (e) {}
      return ox.apply(this, a);
    };
    // Players resolve relative playlist lines against responseURL: give them the real address.
    var ru = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseURL');
    if (ru && ru.get) Object.defineProperty(XMLHttpRequest.prototype, 'responseURL', { configurable: true, enumerable: true, get: function () {
      var v = ru.get.call(this);
      if (!v || v.indexOf(C.px + '?') !== 0) return v;
      return this.getResponseHeader('X-Flix-Url') || new URL(v).searchParams.get('u') || v;
    } });
    function hookSrc(Ctor, route) {
      var d = Object.getOwnPropertyDescriptor(Ctor.prototype, 'src');
      if (!d || !d.set) return;
      Object.defineProperty(Ctor.prototype, 'src', { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, route(v)); } });
    }
    function mediaRoute(v) { var u = abs(v); if (u && /^https?:/i.test(u)) report(u); return v; }
    function scriptRoute(v) { return blocked(abs(v)) ? 'data:text/javascript,' : v; }
    function frameRoute(v) {
      var u = abs(v);
      if (u && /^https?:/i.test(u) && !isLocal(u)) return viaSniff(u);
      return v;
    }
    if (window.HTMLMediaElement) hookSrc(HTMLMediaElement, mediaRoute);
    if (window.HTMLSourceElement) hookSrc(HTMLSourceElement, mediaRoute);
    if (window.HTMLTrackElement) hookSrc(HTMLTrackElement, mediaRoute);
    if (window.HTMLIFrameElement) hookSrc(HTMLIFrameElement, frameRoute);
    if (window.HTMLScriptElement) hookSrc(HTMLScriptElement, scriptRoute);
    var sa = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (n, v) {
      var ln = String(n).toLowerCase();
      if (ln === 'src') {
        if (this.tagName === 'IFRAME') v = frameRoute(v);
        else if (this.tagName === 'SCRIPT') v = scriptRoute(v);
        else if (this.tagName === 'VIDEO' || this.tagName === 'SOURCE' || this.tagName === 'TRACK' || this.tagName === 'AUDIO') mediaRoute(v);
      }
      return sa.call(this, n, v);
    };
    // Windows opened by embeds are ads: never allow them.
    window.open = function () { return null; };
    window.alert = function () {}; window.confirm = function () { return true; }; window.prompt = function () { return null; };
  } catch (e) {}

  // Visibility spoof (embeds pause/skip work while "hidden") + Turnstile container.
  try {
    Object.defineProperty(document, 'hidden', { get: function () { return false; }, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: function () { return 'visible'; }, configurable: true });
    window.addEventListener('load', function () {
      try { window.dispatchEvent(new Event('visibilitychange')); } catch (e) {}
      var cf = document.getElementById('cf-turnstile');
      if (cf) { cf.style.display = 'block'; cf.style.visibility = 'visible'; cf.style.width = '300px'; cf.style.height = '65px'; }
    });
  } catch (e) {}

  var SKIP = { 'download-btn': 1, 'loading-skip-btn': 1, 'skip-intro-btn': 1, 'airplay-btn': 1, 'cast-btn': 1 };
  function tick() {
    try {
      if (window.currentStreams && typeof window.currentStreams === 'object') {
        var urls = Object.keys(window.currentStreams).filter(function (k) {
          var v = window.currentStreams[k];
          return k !== 'source' && k !== 'isHls' && typeof v === 'string' && v.indexOf('http') === 0;
        }).map(function (k) { return window.currentStreams[k]; });
        if (urls.length) return post({ kind: 'streams', urls: urls });
      }
      var vid = document.getElementById('vid') || document.querySelector('video');
      if (vid && vid.src && vid.src.indexOf('http') === 0 && vid.src.indexOf('blob:') !== 0) return post({ kind: 'streams', urls: [vid.src] });
      var vb = document.querySelector('button.rounded-full') || document.querySelector('div.fixed.cursor-pointer');
      if (vb) { try { vb.click(); } catch (e) {} }
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { vs[i].muted = true; try { var p = vs[i].play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
      var btns = document.querySelectorAll('.play-btn,#play-btn,.ctrl-btn,.vjs-big-play-button,.jw-display-icon-container,[aria-label*="Play" i],button[title*="Play" i]');
      for (var j = 0; j < btns.length; j++) { if (!SKIP[btns[j].id]) { try { btns[j].click(); } catch (e) {} } }
    } catch (e) {}
  }
  setInterval(tick, 500);
})();
