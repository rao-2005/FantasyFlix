'use strict';
/* Playback proxy: GET /px?u=<url> -> upstream with the host policy's Referer/Origin/UA, CORS opened. */
var http = require('./http');
var policy = require('./policy');

var CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, X-Flix-Url',
  'Access-Control-Allow-Private-Network': 'true'
};
// sec-* describe the real (LG) browser and contradict the User-Agent we send.
var DROP_REQ = /^(host|referer|origin|user-agent|accept-encoding|cookie|connection|keep-alive|upgrade|te|transfer-encoding|content-length|x-flix-token|sec-.*|access-control-request-.*)$/i;
var DROP_RES = /^(access-control-.*|x-frame-options|content-security-policy|content-disposition|content-encoding|transfer-encoding|content-type|x-content-type-options|set-cookie|connection|keep-alive|content-length)$/i;
var STALL_MS = 30000;   // no headers, or no data while the player is waiting for some

function guessMime(url) {
  var p = String(url).split('?')[0].toLowerCase();
  if (/\.m3u8$/.test(p)) return 'application/vnd.apple.mpegurl';
  if (/\.ts$/.test(p)) return 'video/mp2t';
  if (/\.mp4$/.test(p)) return 'video/mp4';
  if (/\.m4s$/.test(p)) return 'video/iso.segment';
  if (/\.vtt$/.test(p)) return 'text/vtt';
  return 'application/octet-stream';
}

/**
 * `fixed` = {referer, origin} chosen by the page. It knows a host the moment an extractor registers it;
 * our own copy of the registry may be a request behind. Without it the policy here decides.
 */
function handle(req, res, target, extra, body, fixed) {
  var method = req.method.toUpperCase();
  if (method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST' && method !== 'PUT') { res.writeHead(405, CORS); return res.end(); }
  var pol = fixed || policy.policyFor(target) || {};
  var headers = {};
  Object.keys(req.headers).forEach(function (k) { if (!DROP_REQ.test(k)) headers[k] = req.headers[k]; });
  headers['User-Agent'] = policy.CHROME_UA;
  if (!pol.stripReferer) {
    if (pol.referer) headers.Referer = pol.referer;
    if (pol.origin) headers.Origin = pol.origin;
  }
  // `extra` lets the sniffer pin the embed page as Referer/Origin for hosts without a policy.
  if (extra) Object.keys(extra).forEach(function (k) { if (!headers[k]) headers[k] = extra[k]; });
  headers['Accept-Encoding'] = 'identity';

  var up = null, closed = false, ended = false, watch = null;
  function fail(e) {
    if (closed) return;
    if (res.headersSent) return res.destroy();   // tell the player the body is cut, not finished
    res.writeHead(502, Object.assign({ 'Content-Type': 'text/plain' }, CORS));
    res.end(String((e && e.message) || 'proxy error'));
  }
  // The player went away (seek, server switch): stop the upstream transfer.
  res.on('close', function () {
    closed = true; clearInterval(watch);
    if (up && !ended) up.destroy();
  });

  // Follow redirects server-side so the player never leaves the proxy (and keeps its headers).
  (function go(url, hops, m, b) {
    http.setHeader(headers, 'Content-Length', b && b.length ? b.length : null);
    up = http.raw(url, { method: m, headers: headers, body: b && b.length ? b : null, headerTimeout: STALL_MS }, function (err, r) {
      if (closed) { if (r) r.destroy(); return; }
      if (err) return fail(err);
      var next = http.redirectOf(r, url);
      if (next) {
        r.resume();
        if (hops >= http.MAX_REDIRECTS) return fail(new Error('too many redirects'));
        var keep = r.statusCode === 307 || r.statusCode === 308 || m === 'GET' || m === 'HEAD';
        if (!keep) http.setHeader(headers, 'Content-Type', null);
        return go(next, hops + 1, keep ? m : 'GET', keep ? b : null);
      }
      var ct = String(r.headers['content-type'] || '');
      var mime = ct.split(';')[0].trim() || guessMime(url);
      var charset = /charset=([^;]+)/i.exec(ct);
      if (policy.forceTsMime(target, ct) || policy.forceTsMime(url, ct)) mime = 'video/mp2t';
      else if (charset) mime += '; charset=' + charset[1].trim();
      var out = {};
      Object.keys(r.headers).forEach(function (k) { if (!DROP_RES.test(k)) out[k] = r.headers[k]; });
      Object.keys(CORS).forEach(function (k) { out[k] = CORS[k]; });
      out['Content-Type'] = mime;
      // Where the body really came from: the page resolves relative playlist lines against it.
      out['X-Flix-Url'] = url.replace(/[^\x21-\x7e]/g, encodeURIComponent);
      if (r.headers['content-length'] && !r.headers['content-encoding']) out['Content-Length'] = r.headers['content-length'];
      var code = r.statusCode;
      if (code >= 300 && code < 400 && code !== 304) code = 200;
      try { res.writeHead(code, out); } catch (e) { r.destroy(); return fail(e); }
      if (m === 'HEAD') { ended = true; r.resume(); return res.end(); }

      var last = Date.now();
      http.onBroken(r, fail);
      r.on('data', function () { last = Date.now(); });
      r.on('end', function () { ended = true; clearInterval(watch); });
      r.pipe(res);
      // A full player buffer stops the transfer on purpose; only a silent upstream is a stall.
      watch = setInterval(function () {
        if (res.writableLength > 0 || (r._readableState && r._readableState.flowing === false)) last = Date.now();
        else if (Date.now() - last > STALL_MS) { clearInterval(watch); up.destroy(); fail(new Error('timeout')); }
      }, 5000);
    });
  })(target, 0, method, body);
}

module.exports = { handle: handle, CORS: CORS };
