'use strict';
/*
 * Embed sniffer (replacement for the Android hidden-WebView StreamSniffer). The page loads the embed
 * in a hidden iframe THROUGH this endpoint: we fetch the HTML, drop frame/CSP headers, pin <base> to
 * the embed URL, and inject sniff-hook.js, which reports stream URLs back via postMessage.
 */
var fs = require('fs');
var path = require('path');
var http = require('./http');
var policy = require('./policy');

var HOOK = fs.readFileSync(path.join(__dirname, 'sniff-hook.js'), 'utf8');
var TRACKERS = ['google-analytics.com', 'googlesyndication.com', 'doubleclick.net', 'clarity.ms', 'popads'];

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }

/** cfg = {id, base: 'http://127.0.0.1:PORT', token} */
function page(embedUrl, cfg, cb) {
  if (/^https?:\/\/[^/]*toustream\.xyz/i.test(embedUrl)) policy.setTouReferer(embedUrl);
  http.fetch(embedUrl, {
    headers: { 'User-Agent': policy.CHROME_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 12000, maxBytes: 4 * 1024 * 1024
  }, function (err, r) {
    if (err) return cb(err);
    var html = r.body.toString('utf8');
    var final = r.url || embedUrl;
    var conf = { id: cfg.id, embed: final, px: cfg.base + '/px', sniff: cfg.base + '/sniffpage', token: cfg.token };
    var inject = '<base href="' + esc(final) + '"><meta name="referrer" content="no-referrer">' +
      '<script>window.__FLIX_SNIFF=' + JSON.stringify(conf).replace(/</g, '\\u003c') + ';</script><script>' + HOOK + '</script>';
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, function (m) { return m + inject; });
    else html = inject + html;
    // Static nested iframes: route through the sniffer too.
    html = html.replace(/(<iframe\b[^>]*?\bsrc\s*=\s*)(["'])(https?:\/\/[^"']+)\2/gi, function (m, pre, q, u) {
      return pre + q + cfg.base + '/sniffpage?t=' + cfg.token + '&id=' + encodeURIComponent(cfg.id) + '&u=' + encodeURIComponent(u) + q;
    });
    html = html.replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']*(google-analytics|googlesyndication|doubleclick|clarity\.ms|popads)[^"']*["'][^>]*>\s*<\/script>/gi, '');
    cb(null, html);
  });
}
function isTracker(u) { return TRACKERS.some(function (t) { return u.indexOf(t) !== -1; }); }

module.exports = { page: page, isTracker: isTracker };
