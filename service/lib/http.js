'use strict';
/* Tiny HTTP client on node core (no fetch/AbortController: old Node on TVs). */
var http = require('http');
var https = require('https');
var zlib = require('zlib');
var urlmod = require('url');

var agentS = new https.Agent({ keepAlive: true, maxSockets: 32 });
var agentP = new http.Agent({ keepAlive: true, maxSockets: 32 });

var MAX_REDIRECTS = 20;   // same limit as OkHttp on Android

/** Set a header the way OkHttp's header() does: replaces any spelling of the same name. */
function setHeader(headers, name, value) {
  var ln = name.toLowerCase();
  Object.keys(headers).forEach(function (k) { if (k.toLowerCase() === ln) delete headers[k]; });
  if (value != null) headers[name] = value;
}
function hasHeader(headers, name) {
  var ln = name.toLowerCase();
  return Object.keys(headers).some(function (k) { return k.toLowerCase() === ln; });
}

/** Absolute URL of the redirect in `res`, or null when it is not one. */
function redirectOf(res, url) {
  var c = res.statusCode, loc = res.headers.location;
  if (!loc || !(c === 300 || c === 301 || c === 302 || c === 303 || c === 307 || c === 308)) return null;
  return urlmod.resolve(url, loc);
}

/**
 * fn(err) once if the response body breaks before its end. Old Node ends a cut-off body like a
 * complete one, so `complete` has to be checked too. Register this BEFORE your own 'end' handler.
 */
function onBroken(res, fn) {
  var done = false;
  function f(e) { if (done) return; done = true; fn(e instanceof Error ? e : new Error('connection closed early')); }
  res.on('aborted', f);
  res.on('error', f);
  res.on('end', function () { if (res.complete === false) f(); });
}

/**
 * Low-level request. Returns a handle (call .destroy() to abort).
 * cb(err, res) fires exactly once, with the raw IncomingMessage (redirects NOT followed here).
 * opts.timeout = socket idle limit; opts.headerTimeout = time allowed until the response headers.
 */
function raw(url, opts, cb) {
  opts = opts || {};
  var settled = false, dead = false, req = null, headTimer = null;
  function once(err, res) {
    if (settled) return;
    settled = true; clearTimeout(headTimer);
    cb(err, res);
  }
  function later(e) { setImmediate(function () { once(e); }); }
  var handle = { destroy: function (e) { dead = true; clearTimeout(headTimer); try { if (req) req.destroy(e); } catch (x) {} } };
  var u;
  try { u = urlmod.parse(url); } catch (e) { later(e); return handle; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') { later(new Error('Unsupported protocol')); return handle; }
  var lib = u.protocol === 'https:' ? https : http;
  var method = opts.method || 'GET';

  function send(retried) {
    var got = false;
    try {
      req = lib.request({
        protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.path,
        method: method, headers: opts.headers || {},
        agent: retried ? false : (u.protocol === 'https:' ? agentS : agentP)
      }, function (res) { got = true; once(null, res); });
    } catch (e) { return later(e); }   // bad characters in the path or a header throw here
    var me = req;
    req.on('error', function (e) {
      if (me !== req) return;
      // The server closed a pooled connection just as we reused it: try once more on a fresh one.
      if (!got && !dead && !retried && me.reusedSocket !== false && opts.body == null &&
        (method === 'GET' || method === 'HEAD') && (e.code === 'ECONNRESET' || e.code === 'EPIPE')) return send(true);
      once(e);
    });
    if (opts.timeout) req.setTimeout(opts.timeout, function () { me.destroy(new Error('timeout')); });
    if (opts.body != null) req.write(opts.body);
    req.end();
  }
  if (opts.headerTimeout) headTimer = setTimeout(function () { handle.destroy(new Error('timeout')); once(new Error('timeout')); }, opts.headerTimeout);
  send(false);
  return handle;
}

function decode(res, buf, cb) {
  var enc = String(res.headers['content-encoding'] || '').toLowerCase();
  if (!buf.length) return cb(null, buf);   // HEAD / 204 / 304 may name an encoding without a body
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
  var headers = {};
  Object.keys(opts.headers || {}).forEach(function (k) { headers[k] = opts.headers[k]; });
  if (!hasHeader(headers, 'accept-encoding')) headers['Accept-Encoding'] = 'gzip, deflate';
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
    setHeader(headers, 'Content-Length', body != null ? Buffer.byteLength(body) : null);
    cur = raw(target, { method: method, headers: headers, body: body }, function (err, res) {
      if (done) { if (res) res.destroy(); return; }
      if (err) return finish(err);
      var next = opts.follow !== false && redirectOf(res, target);
      if (next) {
        res.resume();
        if (++redirects > MAX_REDIRECTS) return finish(new Error('too many redirects'));
        if (urlmod.parse(next).host !== urlmod.parse(target).host) setHeader(headers, 'Authorization', null);
        var keep = res.statusCode === 307 || res.statusCode === 308 || method === 'GET' || method === 'HEAD';
        if (!keep) setHeader(headers, 'Content-Type', null);
        return go(next, keep ? method : 'GET', keep ? body : null);
      }
      var chunks = [], size = 0;
      onBroken(res, finish);
      res.on('data', function (c) {
        size += c.length;
        if (size > maxBytes) { finish(new Error('response too large')); return res.destroy(); }
        chunks.push(c);
      });
      res.on('end', function () {
        if (done) return;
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

module.exports = { raw: raw, fetch: fetch, onBroken: onBroken, redirectOf: redirectOf, setHeader: setHeader, hasHeader: hasHeader, MAX_REDIRECTS: MAX_REDIRECTS };
