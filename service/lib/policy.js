/*
 * Stream host header policy (port of Android TV StreamProxy.policyFor, which itself ports the
 * Electron onBeforeSendHeaders hook). UMD: required by the Node service AND loaded as a classic
 * script in the page (window.FlixPolicy) so the page knows which URLs need the local proxy.
 * ES2018 syntax only (old Node on TVs).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlixPolicy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  var DEFAULT_REFERER = 'https://nextgencloudfabric.com/';
  var VIDORA_REFERER = 'https://vidora.ac/';

  var activeStreamHosts = {};
  var hostReferers = {};
  var lastTouStreamReferer = 'https://toustream.xyz/tou/movies/550';

  [
    'vaplayer.ru', 'streamdata.vaplayer.ru', 'nextgencloudfabric.com',
    'vidrock.net', 'streamembed.cc', 'cinesrc.st', 'vidsync.xyz',
    'vidlink.pro', 'bcdn.hakunaymatata.com', 'cacdn.hakunaymatata.com',
    'cdn.ngcorp.dad', 'cdn1.ngcorp.dad', 'celestialdreamer.lol',
    'polaroidfever.live', 'crmseraph.site', 'lucidmechanism.site',
    'p16-sg.tiktokcdn.com', 'tiktokcdn.com', 'p16-ttam-va.ibyteimg.com',
    'ibyteimg.com', 'toustream.xyz', 'streams.toustream.xyz',
    'videasy.to', 'player.videasy.to', 'api.speedracelight.com',
    'viduki.net', 'multilang-api.viduki.net', 'luxki440das.com',
    'slast430did.com', 'embed.filmu.in', 'filmu.in', 'img.rousav.tech',
    'img.animecurx.tech', 'box.filmu.in', 'wormhole.filmu.in', 'api.movy.lol',
    'vidora.ac', 'cdn.hls.lol', 'stream.hls.lol', 'shegu.hls.lol', 'pal.hls.lol',
    'it.hls.lol', 'totallyacdn.cc', 'api.obj3.top', 'suzzy.obj1.top',
    'route.transcode.cfd', 'prx-1566-ant-r.vmpx.online'
  ].forEach(function (h) { activeStreamHosts[h] = 1; });

  var NGC = 'https://nextgencloudfabric.com/';
  var VR = 'https://vidrock.net/';
  var FM = 'https://embed.filmu.in/';
  var seed = {
    'vaplayer.ru': NGC, 'streamdata.vaplayer.ru': NGC, 'nextgencloudfabric.com': NGC,
    'viduki.net': 'https://slast430did.com', 'multilang-api.viduki.net': 'https://viduki.net/',
    'luxki440das.com': 'https://slast430did.com', 'slast430did.com': 'https://slast430did.com',
    'embed.filmu.in': FM, 'filmu.in': FM, 'img.rousav.tech': FM, 'img.animecurx.tech': FM,
    'box.filmu.in': FM, 'wormhole.filmu.in': FM,
    'vidrock.net': VR, 'streamembed.cc': VR, 'cdn.ngcorp.dad': VR, 'cdn1.ngcorp.dad': VR,
    'celestialdreamer.lol': VR, 'polaroidfever.live': VR, 'crmseraph.site': VR,
    'lucidmechanism.site': VR, 'p16-sg.tiktokcdn.com': VR, 'tiktokcdn.com': VR,
    'p16-ttam-va.ibyteimg.com': VR, 'ibyteimg.com': VR,
    'cinesrc.st': 'https://cinesrc.st/', 'vidsync.xyz': 'https://vidsync.xyz/',
    'vidlink.pro': 'https://vidlink.pro/', 'bcdn.hakunaymatata.com': 'https://vidlink.pro/',
    'cacdn.hakunaymatata.com': 'https://vidlink.pro/',
    'toustream.xyz': 'https://toustream.xyz/tou/movies/550',
    'streams.toustream.xyz': 'https://toustream.xyz/tou/movies/550',
    'videasy.to': 'https://player.videasy.to/', 'player.videasy.to': 'https://player.videasy.to/',
    'api.speedracelight.com': 'https://player.videasy.to/',
    'vidora.ac': VIDORA_REFERER, 'cdn.hls.lol': VIDORA_REFERER, 'stream.hls.lol': VIDORA_REFERER,
    'shegu.hls.lol': VIDORA_REFERER, 'pal.hls.lol': VIDORA_REFERER, 'it.hls.lol': VIDORA_REFERER,
    'totallyacdn.cc': VIDORA_REFERER, 'api.obj3.top': VIDORA_REFERER, 'suzzy.obj1.top': VIDORA_REFERER,
    'route.transcode.cfd': VIDORA_REFERER, 'prx-1566-ant-r.vmpx.online': VIDORA_REFERER
  };
  Object.keys(seed).forEach(function (k) { hostReferers[k] = seed[k]; });

  // ── Ad / tracker hosts (port of Android AdBlocker) ──────────────────────────
  // Never block these: playback depends on them.
  var ALLOWED = ['youtube.com', 'youtube-nocookie.com', 'ytimg.com', 'googlevideo.com', 'googleusercontent.com', 'gstatic.com', 'ggpht.com'];
  var BLOCKED = [
    'doubleclick.net', 'googlesyndication.com', 'google-analytics.com', 'googletagmanager.com',
    'googletagservices.com', 'adservice.google.com', 'adnxs.com', 'scorecardresearch.com', 'moatads.com',
    'pubmatic.com', 'rubiconproject.com', 'openx.net', 'criteo.com', 'taboola.com', 'outbrain.com',
    'popads.net', 'popcash.net', 'propellerads.com', 'onclickads.net', 'adsterra.com', 'exoclick.com',
    'juicyads.com', 'hilltopads.net', 'mgid.com', 'revcontent.com', 'amazon-adsystem.com', 'facebook.net',
    'connect.facebook.net'
  ];
  function onList(host, list) {
    return list.some(function (s) { return host === s || host.slice(-s.length - 1) === '.' + s; });
  }
  function isBlocked(url) {
    var u = parseUrl(url);
    return !!u && !onList(u.host, ALLOWED) && onList(u.host, BLOCKED);
  }

  function has(h, s) { return h.indexOf(s) !== -1; }

  function isVidoraHost(h) {
    return has(h, 'vidora.ac') || has(h, 'hls.lol') || has(h, 'totallyacdn.cc') || has(h, 'obj3.top') ||
      has(h, 'obj1.top') || has(h, 'transcode.cfd') || has(h, 'vmpx.online');
  }
  function isVidoraSegmentHost(h) {
    return has(h, 'totallyacdn.cc') || has(h, 'transcode.cfd') || has(h, 'obj3.top') || has(h, 'obj1.top');
  }

  function register(host, referer) {
    if (!host) return;
    activeStreamHosts[host] = 1;
    if (referer) hostReferers[host] = referer;
  }
  function setTouReferer(url) {
    lastTouStreamReferer = url;
    register('streams.toustream.xyz', url);
    register('toustream.xyz', url);
  }
  function getTouReferer() { return lastTouStreamReferer; }

  function parseUrl(url) {
    var m = /^(https?):\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::\d+)?([^?#]*)/i.exec(String(url || ''));
    return m ? { scheme: m[1].toLowerCase(), host: m[2].toLowerCase(), path: m[3] || '' } : null;
  }

  function originOf(ref) {
    var m = /^(https?:\/\/[^\/]+)/i.exec(ref || '');
    return m ? m[1] : 'https://nextgencloudfabric.com';
  }

  /** {referer, origin, stripReferer} or null when no rewrite applies. */
  function policyFor(url) {
    var u = parseUrl(url);
    if (!u) return null;
    var host = u.host, path = u.path;

    if (isVidoraHost(host)) return { referer: VIDORA_REFERER, origin: 'https://vidora.ac' };

    if (has(host, 'vaplayer.ru') || has(host, 'nextgencloudfabric.com') || has(host, 'hiddenmountaintravelstories') ||
      has(path, '/pl/') || has(path, '/content/')) {
      return { referer: 'https://nextgencloudfabric.com/', origin: 'https://nextgencloudfabric.com' };
    }

    if (has(host, 'tiktokcdn.com') || has(host, 'ibyteimg.com') || has(host, 'ngcorp.dad') ||
      has(host, 'celestialdreamer') || has(host, 'polaroidfever') || has(host, 'crmseraph') ||
      has(host, 'lucidmechanism') || has(host, 'streamembed.cc') || has(host, 'vidrock.net')) {
      return { referer: 'https://vidrock.net/', origin: 'https://vidrock.net' };
    }

    if (has(host, 'videasy.to') || has(host, 'speedracelight.com')) {
      return { referer: 'https://player.videasy.to/', origin: 'https://player.videasy.to' };
    }

    if (has(host, 'multilang-api.viduki.net')) return { referer: 'https://viduki.net/', origin: 'https://viduki.net' };
    if (has(host, 'viduki.net') || has(host, 'luxki440das') || has(host, 'slast430did')) {
      return { referer: 'https://slast430did.com', origin: 'https://viduki.net' };
    }

    if (has(host, 'filmu.in') || has(host, 'rousav.tech') || has(host, 'animecurx.tech')) {
      return { referer: 'https://embed.filmu.in/', origin: 'https://embed.filmu.in' };
    }

    if (has(host, 'vidfast.') || has(host, 'goldenkite.top')) {
      return { referer: 'https://vidfast.pro/', origin: 'https://vidfast.pro' };
    }

    if (has(host, 'hakunaymatata.com')) return { referer: null, origin: null, stripReferer: true };
    if (has(host, 'vidlink.pro')) return { referer: 'https://vidlink.pro/', origin: 'https://vidlink.pro' };

    if (has(host, 'cinesrc.st') || has(host, 'bright67.online')) {
      return { referer: 'https://cinesrc.st/', origin: 'https://cinesrc.st' };
    }

    if (has(host, 'toustream.xyz')) {
      var ref = lastTouStreamReferer || hostReferers[host] || 'https://toustream.xyz/tou/movies/550';
      if (!has(ref, '/tou/') && !has(ref, '/watch/')) ref = lastTouStreamReferer || 'https://toustream.xyz/tou/movies/550';
      return { referer: ref, origin: 'https://toustream.xyz' };
    }

    if (activeStreamHosts[host] || has(path, '/playlist/') || has(path, '/hls/') || /\.m3u8$/.test(path)) {
      var r = hostReferers[host] || DEFAULT_REFERER;
      return { referer: /\/$/.test(r) ? r : r + '/', origin: originOf(r) };
    }
    return null;
  }

  function shouldProxy(url) { return !!policyFor(url); }

  /** UA + Referer/Origin the playback path would send for url. */
  function probeHeaders(url) {
    var out = { 'User-Agent': CHROME_UA };
    var p = policyFor(url);
    if (p && !p.stripReferer) {
      if (p.referer) out.Referer = p.referer;
      if (p.origin) out.Origin = p.origin;
    }
    return out;
  }

  /** True when the response should be labelled video/mp2t (disguised segments). */
  function forceTsMime(url, contentType) {
    var u = parseUrl(url);
    if (!u) return false;
    var host = u.host, path = u.path;
    var disguised = isVidoraSegmentHost(host) && /^(text\/html|text\/javascript|application\/javascript)/i.test(contentType || '');
    return disguised || has(host, 'tiktokcdn.com') || has(host, 'ibyteimg.com') ||
      (has(path, '/content/') && /\.html$/.test(path)) ||
      (has(path, '/hls/') && /\.(jpg|png|jpeg)$/.test(path)) || has(path, '/obj/tos-');
  }

  return {
    CHROME_UA: CHROME_UA, DEFAULT_REFERER: DEFAULT_REFERER,
    register: register, setTouReferer: setTouReferer, getTouReferer: getTouReferer,
    BLOCKED: BLOCKED, isBlocked: isBlocked,
    policyFor: policyFor, shouldProxy: shouldProxy, probeHeaders: probeHeaders, forceTsMime: forceTsMime
  };
});
