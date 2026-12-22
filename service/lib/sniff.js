'use strict';
/*
 * Embed sniffer (replacement for the Android hidden-WebView StreamSniffer). The page loads the embed
 * in a hidden iframe THROUGH this endpoint: we fetch the HTML, drop frame/CSP headers, pin <base> to
 * the embed URL, and inject sniff-hook.js, which reports stream URLs back via postMessage.
 */
var fs = require('fs');
var path = require('path');
var urlmod = require('url');
var http = require('./http');
var policy = require('./policy');

var HOOK = fs.readFileSync(path.join(__dirname, 'sniff-hook.js'), 'utf8');
var TRACKERS = ['google-analytics.com', 'googlesyndication.com', 'doubleclick.net', 'clarity.ms', 'popads'];

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }
function unesc(s) { return s.replace(/&amp;/g, '&'); }
function js(o) { return JSON.stringify(o).replace(/</g, '\\u003c'); }

/** Same document, made to run inside the hidden iframe. `final` = URL it came from after redirects. */
function rewrite(html, final, cfg) {
  var conf = { id: cfg.id, embed: final, px: cfg.base + '/px', sniff: cfg.base + '/sniffpage', token: cfg.token, blocked: policy.BLOCKED };
  var inject = '<base href="' + esc(final) + '"><meta name="referrer" content="no-referrer">' +
    '<script>window.__FLIX_SNIFF=' + js(conf) + ';</script><script>' + HOOK + '</script>';
  // A CSP in the page would block our proxy like the header we already dropped.
  html = html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '');
  // Static nested iframes: route through the sniffer too.
  html = html.replace(/(<iframe\b[^>]*?\ssrc\s*=\s*)(["'])([^"']+)\2/gi, function (m, pre, q, u) {
    var abs = urlmod.resolve(final, unesc(u.trim()));
    if (!/^https?:/i.test(abs)) return m;
    return pre + q + cfg.base + '/sniffpage?n=1&amp;t=' + cfg.token + '&amp;id=' + encodeURIComponent(cfg.id) + '&amp;u=' + encodeURIComponent(abs) + q;
  });
  html = html.replace(/<script\b[^>]*\bsrc\s*=\s*["']([^"']*)["'][^>]*>\s*<\/script>/gi, function (m, u) {
    return isTracker(urlmod.resolve(final, unesc(u))) ? '' : m;
  });
  if (/<head(\s[^>]*)?>/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, function (m) { return m + inject; });
  return inject + html;
}

/** Page that only tells the app "this embed is gone", so it does not wait the whole 12 s. */
function gone(cfg) {
  return '<script>try{top.postMessage(' + js({ __flixSniff: 1, id: cfg.id, kind: 'fail' }) + ',"*")}catch(e){}</script>';
}

/** cfg = {id, base: 'http://127.0.0.1:PORT', token, nested} */
function page(embedUrl, cfg, cb) {
  if (/^https?:\/\/[^/]*toustream\.xyz/i.test(embedUrl)) policy.setTouReferer(embedUrl);
  http.fetch(embedUrl, {
    headers: { 'User-Agent': policy.CHROME_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 12000, maxBytes: 4 * 1024 * 1024
  }, function (err, r) {
    // Only unambiguous cases. 403/503 are deliberately NOT here: challenge pages use them.
    var dead = err ? /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/.test(err.code || '') : r.status === 404 || r.status === 410;
    if (dead && !cfg.nested) return cb(null, gone(cfg));
    if (err) return cb(err);
    cb(null, rewrite(r.body.toString('utf8'), r.url || embedUrl, cfg));
  });
}
function isTracker(u) { return policy.isBlocked(u) || TRACKERS.some(function (t) { return u.indexOf(t) !== -1; }); }

module.exports = { page: page, rewrite: rewrite, isTracker: isTracker };
