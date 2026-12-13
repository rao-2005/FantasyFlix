'use strict';
/* Playback proxy: GET /px?u=<url> -> upstream with the host policy's Referer/Origin/UA, CORS opened. */
var http = require('./http');
var policy = require('./policy');

var CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  'Access-Control-Allow-Private-Network': 'true'
};
var DROP_REQ = /^(host|referer|origin|user-agent|accept-encoding|cookie|connection|content-length|x-flix-token)$/i;
var DROP_RES = /^(access-control-.*|x-frame-options|content-security-policy|content-disposition|content-encoding|transfer-encoding|content-type|x-content-type-options|set-cookie|connection|keep-alive|content-length)$/i;

function guessMime(url) {
  var p = String(url).split('?')[0].toLowerCase();
  if (/\.m3u8$/.test(p)) return 'application/vnd.apple.mpegurl';
  if (/\.ts$/.test(p)) return 'video/mp2t';
  if (/\.mp4$/.test(p)) return 'video/mp4';
  if (/\.m4s$/.test(p)) return 'video/iso.segment';
  if (/\.vtt$/.test(p)) return 'text/vtt';
  return 'application/octet-stream';
}

function handle(req, res, target, extra, body) {
  var method = req.method.toUpperCase();
  if (method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST' && method !== 'PUT') { res.writeHead(405, CORS); return res.end(); }
  var pol = policy.policyFor(target) || {};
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
  if (body && body.length) { headers['Content-Length'] = body.length; if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type']; }
  var up = http.raw(target, { method: method, headers: headers, body: body && body.length ? body : null }, function (err, r) {
    if (err) {
      res.writeHead(502, Object.assign({ 'Content-Type': 'text/plain' }, CORS));
      return res.end(String(err.message || 'proxy error'));
    }
    var ct = r.headers['content-type'] || '';
    var mime = String(ct).split(';')[0].trim() || guessMime(target);
    if (policy.forceTsMime(target, ct)) mime = 'video/mp2t';
    var out = {};
    Object.keys(r.headers).forEach(function (k) { if (!DROP_RES.test(k)) out[k] = r.headers[k]; });
    Object.keys(CORS).forEach(function (k) { out[k] = CORS[k]; });
    out['Content-Type'] = mime;
    if (r.headers['content-length'] && !r.headers['content-encoding']) out['Content-Length'] = r.headers['content-length'];
    var code = r.statusCode;
    if (code >= 300 && code < 400 && r.headers.location) {
      // Follow redirects server-side so the player never leaves the proxy (and keeps its headers).
      r.resume();
      var next = require('url').resolve(target, r.headers.location);
      return handle(req, res, next, extra, body);
    }
    res.writeHead(code, out);
    if (method === 'HEAD') return res.end();
    r.pipe(res);
    r.on('error', function () { res.destroy(); });
  });
  res.on('close', function () { try { up.destroy(); } catch (e) {} });
}

module.exports = { handle: handle, CORS: CORS };
