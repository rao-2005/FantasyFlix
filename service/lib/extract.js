'use strict';
/* Port of Android ExtractBridge: httpFetch, solveAltcha, probeStream, run cancellation. */
var crypto = require('crypto');
var urlmod = require('url');
var http = require('./http');
var policy = require('./policy');

var runs = {};            // runId -> Set of {abort}
var cancelled = {};       // runId -> true (bounded)
var cancelledOrder = [];

function isCancelled(runId) { return !!runId && !!cancelled[runId]; }
function track(runId, h) {
  if (!runId) return;
  (runs[runId] = runs[runId] || []).push(h);
  if (isCancelled(runId)) h.abort();
}
function untrack(runId, h) {
  var l = runs[runId]; if (!l) return;
  var i = l.indexOf(h); if (i >= 0) l.splice(i, 1);
  if (!l.length) delete runs[runId];
}
function cancelRun(runId) {
  if (!runId) return;
  if (!cancelled[runId]) {
    cancelled[runId] = true; cancelledOrder.push(runId);
    if (cancelledOrder.length > 256) delete cancelled[cancelledOrder.shift()];
  }
  var l = runs[runId]; delete runs[runId];
  (l || []).forEach(function (h) { try { h.abort(); } catch (e) {} });
}

/** req = {url, method?, headers?, body?, timeoutMs?, binary?, runId?} -> {ok,status,headers,body|bodyB64,error?} */
function httpFetch(req, cb) {
  var runId = req.runId || '';
  if (isCancelled(runId)) return cb({ ok: false, status: 0, error: 'cancelled' });
  var headers = {};
  Object.keys(req.headers || {}).forEach(function (k) { headers[k] = req.headers[k]; });
  var hasUa = Object.keys(headers).some(function (k) { return k.toLowerCase() === 'user-agent'; });
  if (!hasUa) headers['User-Agent'] = policy.CHROME_UA;
  var method = String(req.method || 'GET').toUpperCase();
  var body = req.body != null ? String(req.body) : null;
  if (body != null && method !== 'GET' && method !== 'HEAD') {
    var hasCT = Object.keys(headers).some(function (k) { return k.toLowerCase() === 'content-type'; });
    if (!hasCT) headers['Content-Type'] = 'application/json';
  } else if (method !== 'GET' && method !== 'HEAD') body = '';
  else body = null;
  var h = http.fetch(req.url, { method: method, headers: headers, body: body, timeout: req.timeoutMs || 15000 }, function (err, r) {
    untrack(runId, h);
    if (err) return cb({ ok: false, status: 0, error: err.message || 'network error' });
    var hdrs = {};
    Object.keys(r.headers).forEach(function (k) { hdrs[k.toLowerCase()] = Array.isArray(r.headers[k]) ? r.headers[k].join(', ') : r.headers[k]; });
    var out = { ok: r.status >= 200 && r.status < 300, status: r.status, headers: hdrs };
    if (req.binary) out.bodyB64 = r.body.toString('base64'); else out.body = r.body.toString('utf8');
    cb(out);
  });
  track(runId, h);
}

/** ch = {salt, challenge, algorithm?, maxnumber?, runId?} -> {number} (async chunks: never block the loop) */
function solveAltcha(ch, cb) {
  var runId = ch.runId || '';
  var max = ch.maxnumber != null ? Number(ch.maxnumber) : 1000000;
  var algo = { 'SHA-384': 'sha384', 'SHA-512': 'sha512' }[ch.algorithm] || 'sha256';
  var target = String(ch.challenge || '').toLowerCase();
  var salt = String(ch.salt || '');
  var n = 0;
  function step() {
    if (isCancelled(runId)) return cb({ number: -1, error: 'cancelled' });
    var end = Math.min(n + 20000, max);
    for (; n <= end; n++) {
      if (crypto.createHash(algo).update(salt + n).digest('hex') === target) return cb({ number: n });
    }
    if (n > max) return cb({ number: -1 });
    setImmediate(step);
  }
  step();
}

// ── probeStream ────────────────────────────────────────────────────────────
function getText(buf) { return buf.toString('utf8').replace(/^[﻿\s]+/, ''); }
function firstUriLine(t) {
  var ls = t.split(/\r?\n/);
  for (var i = 0; i < ls.length; i++) { var l = ls[i].trim(); if (l && l[0] !== '#') return l; }
  return null;
}
function firstUriAfter(t, tag) {
  var seen = false, ls = t.split(/\r?\n/);
  for (var i = 0; i < ls.length; i++) {
    var l = ls[i].trim();
    if (l.indexOf(tag) === 0) { seen = true; continue; }
    if (seen && l && l[0] !== '#') return l;
  }
  return null;
}
function resolveUrl(base, ref) { try { return urlmod.resolve(base, ref); } catch (e) { return null; } }

function probeOne(item, deadline, runId, handles, done) {
  var fin = false;
  function end(ok, reason) { if (fin) return; fin = true; done(ok, reason); }
  function get(url, range, limit, cb) {
    var remaining = deadline - Date.now();
    if (remaining <= 50) return cb(new Error('timeout'));
    var headers = policy.probeHeaders(url);
    Object.keys(item.headers || {}).forEach(function (k) { headers[k] = item.headers[k]; });
    if (range) headers.Range = 'bytes=0-2047';
    headers.Accept = '*/*';
    var got = false, chunks = [], size = 0, req;
    var timer = setTimeout(function () { if (!got) { got = true; try { req.destroy(); } catch (e) {} cb(new Error('timeout')); } }, remaining);
    req = http.raw(url, { headers: headers }, function (err, res) {
      if (got) { if (res) res.destroy(); return; }
      if (err) { got = true; clearTimeout(timer); return cb(err); }
      var loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume(); got = true; clearTimeout(timer);
        return get(resolveUrl(url, loc), range, limit, cb);
      }
      var enc = String(res.headers['content-encoding'] || '');
      var finish = function () {
        if (got) return; got = true; clearTimeout(timer);
        cb(null, { code: res.statusCode, bytes: Buffer.concat(chunks).slice(0, limit) });
      };
      res.on('data', function (c) { chunks.push(c); size += c.length; if (size >= limit && !enc) { finish(); res.destroy(); } });
      res.on('end', finish);
      res.on('error', function (e) { if (!got) { got = true; clearTimeout(timer); cb(e); } });
    });
    var h = { abort: function () { try { req.destroy(); } catch (e) {} } };
    handles.push(h); track(runId, h);
  }
  function fail(r) { end(false, r); }
  function err(e) {
    var m = (e && e.message) || '';
    fail(/timeout/i.test(m) || Date.now() >= deadline ? 'timeout' : /cancel|socket hang up|destroy/i.test(m) ? 'cancelled' : m.slice(0, 40) || 'network error');
  }
  var path = item.url.toLowerCase().split('?')[0];
  if (/\.(mp4|webm|mkv|m4v)$/.test(path)) {
    return get(item.url, true, 2048, function (e, r) {
      if (e) return err(e);
      if (r.code !== 200 && r.code !== 206) return fail('http ' + r.code);
      r.bytes.length ? end(true) : fail('empty body');
    });
  }
  get(item.url, false, 512 * 1024, function (e, first) {
    if (e) return err(e);
    if (first.code < 200 || first.code > 299) return fail('http ' + first.code);
    var text = getText(first.bytes);
    if (text.indexOf('#EXTM3U') !== 0) {
      return first.bytes.length && text[0] !== '<' ? end(true) : fail('not a playlist');
    }
    function seg(base, t) {
      var segRef = firstUriLine(t);
      var m = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/.exec(t);
      var target = segRef || (m && m[1]);
      if (!target) return fail('no segments');
      var segUrl = resolveUrl(base, target);
      if (!segUrl) return fail('bad segment url');
      get(segUrl, true, 2048, function (e2, s) {
        if (e2) return err(e2);
        if (s.code !== 200 && s.code !== 206) return fail('segment http ' + s.code);
        s.bytes.length ? end(true) : fail('empty segment');
      });
    }
    if (text.indexOf('#EXT-X-STREAM-INF') !== -1) {
      var variant = firstUriAfter(text, '#EXT-X-STREAM-INF');
      if (!variant) return fail('empty master');
      var vUrl = resolveUrl(item.url, variant);
      if (!vUrl) return fail('bad variant url');
      return get(vUrl, false, 512 * 1024, function (e2, v) {
        if (e2) return err(e2);
        if (v.code < 200 || v.code > 299) return fail('variant http ' + v.code);
        var vt = getText(v.bytes);
        if (vt.indexOf('#EXTM3U') !== 0) return fail('variant not a playlist');
        seg(vUrl, vt);
      });
    }
    seg(item.url, text);
  });
}

/** req = {urls:[{url,headers?}], timeoutMs?, runId?} -> {ok,index?,reason?,ms} (first playable of up to 3) */
function probeStream(req, cb) {
  var t0 = Date.now();
  var runId = req.runId || '';
  var timeoutMs = Math.max(500, Math.min(20000, Number(req.timeoutMs) || 6000));
  var urls = (req.urls || []).slice(0, 3);
  if (!urls.length) return cb({ ok: false, reason: 'no stream urls', ms: 0 });
  if (isCancelled(runId)) return cb({ ok: false, reason: 'cancelled', ms: 0 });
  var deadline = t0 + timeoutMs, handles = [], failed = 0, firstReason = null, settled = false;
  function settle(out) {
    if (settled) return; settled = true; clearTimeout(timer);
    handles.forEach(function (h) { untrack(runId, h); try { h.abort(); } catch (e) {} });
    out.ms = Date.now() - t0; cb(out);
  }
  var timer = setTimeout(function () { settle({ ok: false, reason: isCancelled(runId) ? 'cancelled' : 'timeout' }); }, timeoutMs);
  urls.forEach(function (item, i) {
    probeOne(item, deadline, runId, handles, function (ok, reason) {
      if (settled) return;
      if (ok) return settle({ ok: true, index: i });
      failed++; if (!firstReason) firstReason = reason;
      if (failed >= urls.length) settle({ ok: false, reason: isCancelled(runId) ? 'cancelled' : firstReason || 'failed' });
    });
  });
}

module.exports = { httpFetch: httpFetch, solveAltcha: solveAltcha, probeStream: probeStream, cancelRun: cancelRun, isCancelled: isCancelled, track: track, untrack: untrack };
