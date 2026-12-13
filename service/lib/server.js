'use strict';
/* Local control server: RPC (replaces the Android JavascriptInterfaces), stream proxy, sniffer pages, downloads, SSE events. */
var http = require('http');
var os = require('os');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var urlmod = require('url');

var policy = require('./policy');
var extract = require('./extract');
var proxy = require('./proxy');
var downloads = require('./downloads');
var continuity = require('./continuity');
var updater = require('./updater');
var sniff = require('./sniff');

var DEFAULT_PORT = 38417;

function start(opts, cb) {
  opts = opts || {};
  var port = opts.port || Number(process.env.FLIX_PORT) || DEFAULT_PORT;
  var token = opts.token || process.env.FLIX_TOKEN || crypto.randomBytes(16).toString('hex');
  var version = opts.version || '0.0.0';
  var deviceName = opts.deviceName || os.hostname() || 'LG webOS TV';
  var sseClients = [];
  var base = 'http://127.0.0.1:' + port;

  function emit(channel, payload) {
    var line = 'data: ' + JSON.stringify({ c: channel, p: payload }) + '\n\n';
    sseClients.forEach(function (r) { try { r.write(line); } catch (e) {} });
  }

  // Persistent storage: downloads dir + machine id.
  var dlCandidates = [process.env.FLIX_DOWNLOADS_DIR, '/media/internal/FantasyFlix/downloads', '/media/developer/FantasyFlix/downloads',
    path.join(os.homedir() || os.tmpdir(), 'FantasyFlix', 'downloads'), path.join(os.tmpdir(), 'FantasyFlix-downloads')].filter(Boolean);
  var dlDir = downloads.init(dlCandidates, emit);
  var idFile = path.join(path.dirname(dlDir), 'device-id');
  function machineId() {
    var raw = '';
    try { raw = fs.readFileSync(idFile, 'utf8').trim(); } catch (e) {}
    if (!raw) { raw = crypto.randomBytes(16).toString('hex'); try { fs.writeFileSync(idFile, raw); } catch (e) {} }
    return crypto.createHash('sha256').update('fantasyflix:' + raw).digest('hex');
  }

  updater.init({ emit: emit, lunaCall: opts.lunaCall, version: version, appId: opts.appId });
  continuity.setOnTransfer(function (by) { emit('continuity:transfer-requested', by ? { byName: by } : {}); });

  // sync RPC table (return value goes back as {r: value})
  var sync = {
    updateGetState: function () { return updater.stateJson(); },
    updateCheck: function () { return updater.check(); },
    updateDownload: function () { return updater.download(); },
    updateInstall: function () { return updater.install(); },
    updatePostpone: function () { return updater.postpone(); },
    updateSetAutoCheck: function (b) { return updater.setAutoCheck(b); },
    downloadStart: function (j) { return JSON.stringify(downloads.start(typeof j === 'string' ? JSON.parse(j) : j)); },
    downloadCancel: function (k) { return JSON.stringify(downloads.cancel(String(k))); },
    downloadGetDir: function () { return dlDir; },
    downloadCheckExists: function (p) { return downloads.checkExists(p); },
    downloadDeleteFile: function (p) { return JSON.stringify(downloads.deleteFile(p)); },
    continuityUpdateState: function (j) { continuity.updateState(typeof j === 'string' ? JSON.parse(j) : j); return null; },
    continuitySetActive: function (j) { continuity.setActive(typeof j === 'string' ? JSON.parse(j) : j); return null; },
    continuityLocalIp: function () { return continuity.localIpv4(); },
    deviceName: function () { return deviceName; },
    machineId: machineId,
    registerStreamHost: function (h, r) { policy.register(h, r); return null; },
    setTouReferer: function (u) { policy.setTouReferer(u); return null; },
    streamHeaders: function (u) { return JSON.stringify(policy.probeHeaders(u)); },
    cancelRun: function (id) { extract.cancelRun(id); return null; },
    log: function (m) { console.log('[page] ' + m); return null; }
  };
  var async = {
    httpFetch: extract.httpFetch,
    solveAltcha: extract.solveAltcha,
    probeStream: extract.probeStream
  };

  function json(res, code, obj) {
    res.writeHead(code, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, proxy.CORS));
    res.end(JSON.stringify(obj));
  }
  function readBody(req, limit, cb) {
    var chunks = [], size = 0, over = false;
    req.on('data', function (c) { size += c.length; if (size > limit) { over = true; return; } chunks.push(c); });
    req.on('end', function () { cb(over ? new Error('body too large') : null, Buffer.concat(chunks)); });
    req.on('error', function (e) { cb(e); });
  }

  var server = http.createServer(function (req, res) {
    var u = urlmod.parse(req.url, true), p = u.pathname;

    // DNS-rebinding guard: only loopback host names.
    var host = String(req.headers.host || '');
    if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) { res.writeHead(403); return res.end(); }
    if (req.method === 'OPTIONS') { res.writeHead(204, proxy.CORS); return res.end(); }
    if (p === '/ping') return json(res, 200, { ok: true, app: 'fantasyflix-webos', version: version });

    // Downloaded files: token lives in the PATH (/d/<token>/<rel>) so hls.js relative URLs keep it.
    if (p.indexOf('/d/') === 0) {
      var rest = p.slice(3), slash = rest.indexOf('/');
      if (slash < 0 || rest.slice(0, slash) !== token) { res.writeHead(401, proxy.CORS); return res.end(); }
      return downloads.serve(req, res, rest.slice(slash + 1), proxy.CORS);
    }

    var t = u.query.t || req.headers['x-flix-token'];
    if (t !== token) { res.writeHead(401, proxy.CORS); return res.end(); }

    if (p === '/events') {
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }, proxy.CORS));
      res.write(': hi\n\n'); sseClients.push(res);
      var ka = setInterval(function () { try { res.write(': ka\n\n'); } catch (e) {} }, 15000);
      req.on('close', function () { clearInterval(ka); var i = sseClients.indexOf(res); if (i >= 0) sseClients.splice(i, 1); });
      return;
    }

    if (p.indexOf('/rpc/') === 0) {
      var name = p.slice(5);
      return readBody(req, 4 * 1024 * 1024, function (err, buf) {
        if (err) return json(res, 413, { error: 'body too large' });
        var args; try { args = JSON.parse(buf.toString('utf8') || '[]'); } catch (e) { return json(res, 400, { error: 'bad json' }); }
        if (!Array.isArray(args)) args = [args];
        try {
          if (sync[name]) return json(res, 200, { r: sync[name].apply(null, args) });
          if (async[name]) {
            var done = false;
            return async[name](args[0] || {}, function (out) { if (!done) { done = true; json(res, 200, { r: out }); } });
          }
        } catch (e) { return json(res, 500, { error: e.message || 'rpc failed' }); }
        json(res, 404, { error: 'unknown method' });
      });
    }

    if (p === '/px') {
      var target = u.query.u;
      if (!target || !/^https?:\/\//i.test(target)) { res.writeHead(400, proxy.CORS); return res.end(); }
      if (sniff.isTracker(target)) { res.writeHead(204, proxy.CORS); return res.end(); }
      var extra = null;
      if (u.query.r) {
        var m = /^(https?:\/\/[^\/]+)/i.exec(u.query.r);
        if (m) extra = { Referer: u.query.r, Origin: m[1] };
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        return readBody(req, 2 * 1024 * 1024, function (err, body) { if (err) { res.writeHead(413, proxy.CORS); return res.end(); } proxy.handle(req, res, target, extra, body); });
      }
      return proxy.handle(req, res, target, extra, null);
    }

    if (p === '/sniffpage') {
      var embed = u.query.u;
      if (!embed || !/^https?:\/\//i.test(embed)) { res.writeHead(400, proxy.CORS); return res.end(); }
      return sniff.page(embed, { id: u.query.id || '', base: base, token: token }, function (err, html) {
        if (err) { res.writeHead(502, Object.assign({ 'Content-Type': 'text/plain' }, proxy.CORS)); return res.end(String(err.message)); }
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, proxy.CORS));
        res.end(html);
      });
    }

    res.writeHead(404, proxy.CORS); res.end();
  });

  server.on('error', function (e) { cb && cb(e); cb = null; });
  server.listen(port, '127.0.0.1', function () {
    cb && cb(null, { port: port, token: token, base: base, downloadsDir: dlDir, close: function () { server.close(); } });
    cb = null;
  });
}

module.exports = { start: start, DEFAULT_PORT: DEFAULT_PORT };
