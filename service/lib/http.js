'use strict';
/* Tiny HTTP client on node core (no fetch/AbortController: old Node on TVs). */
var http = require('http');
var https = require('https');
var zlib = require('zlib');
var urlmod = require('url');

var agentS = new https.Agent({ keepAlive: true, maxSockets: 32 });
var agentP = new http.Agent({ keepAlive: true, maxSockets: 32 });

/**
 * Low-level request. Returns the ClientRequest (call .destroy() to abort).
 * cb(err, res) fires with the raw IncomingMessage (redirects NOT followed here).
 */
function raw(url, opts, cb) {
  opts = opts || {};
  var u;
  try { u = urlmod.parse(url); } catch (e) { setImmediate(function () { cb(e); }); return { destroy: function () {} }; }
  var lib = u.protocol === 'https:' ? https : http;
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    setImmediate(function () { cb(new Error('Unsupported protocol')); });
    return { destroy: function () {} };
  }
  var req = lib.request({
    protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.path,
    method: opts.method || 'GET', headers: opts.headers || {},
    agent: u.protocol === 'https:' ? agentS : agentP
  }, function (res) { cb(null, res); });
  req.on('error', function (e) { cb(e); });
  if (opts.timeout) req.setTimeout(opts.timeout, function () { req.destroy(new Error('timeout')); });
  if (opts.body != null) req.write(opts.body);
  req.end();
  return req;
}

function decode(res, buf, cb) {
  var enc = String(res.headers['content-encoding'] || '').toLowerCase();
  if (enc === 'gzip') return zlib.gunzip(buf, cb);
  if (enc === 'deflate') return zlib.inflate(buf, function (e, b) { e ? zlib.inflateRaw(buf, cb) : cb(null, b); });
  if (enc === 'br' && zlib.brotliDecompress) return zlib.brotliDecompress(buf, cb);
  cb(null, buf);
}

/**
 * Buffered request with redirect following, timeout and gzip/br decoding.
 * cb(err, {status, headers, body:Buffer, url})
 * Returns {abort()}.
 */
function fetch(url, opts, cb) {
  opts = opts || {};
  var done = false, cur = null, redirects = 0, timer = null;
  var maxBytes = opts.maxBytes || 64 * 1024 * 1024;
  function finish(err, r) {
    if (done) return;
    done = true; clearTimeout(timer);
    cb(err, r);
  }
  if (opts.timeout) timer = setTimeout(function () { abort(new Error('timeout')); }, opts.timeout);
  function abort(err) {
    try { if (cur) cur.destroy(); } catch (e) {}
    finish(err || new Error('cancelled'));
  }
  function go(target, method, body) {
    var headers = {};
    Object.keys(opts.headers || {}).forEach(function (k) { headers[k] = opts.headers[k]; });
    var hasAE = Object.keys(headers).some(function (k) { return k.toLowerCase() === 'accept-encoding'; });
    if (!hasAE) headers['Accept-Encoding'] = 'gzip, deflate';
    if (body != null && !Object.keys(headers).some(function (k) { return k.toLowerCase() === 'content-length'; })) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    cur = raw(target, { method: method, headers: headers, body: body }, function (err, res) {
      if (done) { if (res) res.destroy(); return; }
      if (err) return finish(err);
      var loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc && opts.follow !== false) {
        res.resume();
        if (++redirects > 8) return finish(new Error('too many redirects'));
        var next = urlmod.resolve(target, loc);
        var keep = res.statusCode === 307 || res.statusCode === 308;
        return go(next, keep ? method : 'GET', keep ? body : null);
      }
      var chunks = [], size = 0;
      res.on('data', function (c) {
        size += c.length;
        if (size > maxBytes) { res.destroy(); return finish(new Error('response too large')); }
        chunks.push(c);
      });
      res.on('error', function (e) { finish(e); });
      res.on('end', function () {
        decode(res, Buffer.concat(chunks), function (e, b) {
          if (e) return finish(e);
          finish(null, { status: res.statusCode, headers: res.headers, body: b, url: target });
        });
      });
    });
  }
  go(url, opts.method || 'GET', opts.body != null ? opts.body : null);
  return { abort: function () { abort(new Error('cancelled')); } };
}

module.exports = { raw: raw, fetch: fetch };
