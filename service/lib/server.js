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
var killswitch = require('./killswitch');

var DEFAULT_PORT = 38417;
// A browser opens at most 6 connections per port. The event stream holds one for good, and a server
// search runs far more requests than that at once (Android had no limit), so the page spreads them:
// ports[0] short blocking calls, ports[1] sniffer pages, the rest long calls; the main port plays video.
var EXTRA_PORTS = 5;
var MAX_BACKLOG = 200;   // events kept for a page whose event stream drops for a moment

/** Loopback / LAN address or a name without a dot: nothing an embed page has any business with. */
function isPrivate(target) {
  var h = String(urlmod.parse(target).hostname || '').toLowerCase();
  return !h || h.indexOf(':') !== -1 || h.indexOf('.') === -1 || /\.(local|localhost|lan|home|internal)$/.test(h) ||
    /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

/**
 * opts = {version, appId, deviceName, hardwareId, lunaWatch, port?, token?}
 * port/token: values of an earlier instance the page is still using (service restart); the port is a
 * wish, a taken one is replaced by a free one. FLIX_PORT (development) is strict.
 */

function start(opts, cb) {
  opts = opts || {};
  var envPort = Number(process.env.FLIX_PORT) || 0;
  var port = envPort || opts.port || DEFAULT_PORT;
  var token = opts.token || process.env.FLIX_TOKEN || crypto.randomBytes(16).toString('hex');
  // Embed pages run in our origin and can read their own config, so they get a token of their own
  // that opens the proxy and the sniffer but no RPC, downloads or events.
  var sniffToken = crypto.randomBytes(16).toString('hex');
  var instance = crypto.randomBytes(8).toString('hex');
  var version = opts.version || '0.0.0';
  var deviceName = opts.deviceName || os.hostname() || 'LG webOS TV';
  var sseClients = [];
  var base = 'http://127.0.0.1:' + port;

  var seq = 0, backlog = [];
  function emit(channel, payload) {
    var line = 'id: ' + instance + '-' + (++seq) + '\ndata: ' + JSON.stringify({ c: channel, p: payload }) + '\n\n';
    backlog.push({ n: seq, line: line });
    if (backlog.length > MAX_BACKLOG) backlog.shift();
    sseClients.forEach(function (r) { try { r.write(line); } catch (e) {} });
  }

  // Persistent storage: downloads dir + machine id.
  var dlCandidates = [process.env.FLIX_DOWNLOADS_DIR, '/media/internal/FantasyFlix/downloads', '/media/developer/FantasyFlix/downloads',
    path.join(os.homedir() || os.tmpdir(), 'FantasyFlix', 'downloads'), path.join(os.tmpdir(), 'FantasyFlix-downloads')].filter(Boolean);
  var dlDir = downloads.init(dlCandidates, emit);
  var dataDir = path.dirname(dlDir), idFile = path.join(dataDir, 'device-id'), updDir = path.join(dataDir, 'updates');
  try { downloads.mkdirp(updDir); } catch (e) { updDir = os.tmpdir(); }
  // Hardware id (LGUDID) when the TV gives one, so reinstalling the app cannot shed a device block,
  // as with ANDROID_ID. Only its hash is stored. A file from an earlier run always wins: the id must not change.
  function machineId() {
    var raw = '';
    try { raw = fs.readFileSync(idFile, 'utf8').trim(); } catch (e) {}
    if (!raw) {
      raw = opts.hardwareId ? crypto.createHash('sha256').update('flix-hw:' + String(opts.hardwareId).trim().toLowerCase()).digest('hex')
        : crypto.randomBytes(16).toString('hex');
      try { fs.writeFileSync(idFile, raw); } catch (e) {}
    }
    return crypto.createHash('sha256').update('fantasyflix:' + raw).digest('hex');
  }

  updater.init({ emit: emit, lunaWatch: opts.lunaWatch, version: version, appId: opts.appId, dir: updDir, releasesUrl: opts.releasesUrl });
  continuity.setOnTransfer(function (by) { emit('continuity:transfer-requested', by ? { byName: by } : {}); });

  // sync RPC table (return value goes back as {r: value})
  var sync = {
    updateGetState: function () { return updater.stateJson(); },
    updateCheck: function () { return updater.check(); },
    updateDownload: function () { return updater.download(); },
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
    // Everything the page would otherwise ask for one blocking request at a time while it starts.
    bootInfo: function () { return { machineId: machineId(), deviceName: deviceName, downloadDir: dlDir, updateState: updater.stateJson(), version: version }; },
    log: function (m) { console.log('[page] ' + m); return null; }
  };
  var async = {
    httpFetch: extract.httpFetch,
    solveAltcha: extract.solveAltcha,
    probeStream: extract.probeStream,
    updateInstall: function (_, done) { updater.install(done); },
    killCheck: function (_, done) { killswitch.check(done, opts.killUrl); }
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

  var extra = [], servers = [], sockets = [];
  function isOwn(p) { return p === port || extra.indexOf(p) >= 0; }
  function onRequest(req, res) {
    var u = urlmod.parse(req.url, true), p = u.pathname;

    // DNS-rebinding guard: only loopback host names.
    var host = String(req.headers.host || '');
    var hm = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(host);
    if (!hm || !isOwn(Number(hm[2]))) { res.writeHead(403); return res.end(); }
    if (req.method === 'OPTIONS') { res.writeHead(204, proxy.CORS); return res.end(); }
    if (p === '/ping') return json(res, 200, { ok: true, app: 'fantasyflix-webos', version: version, instance: instance, ports: extra });

    // Downloaded files: token lives in the PATH (/d/<token>/<rel>) so hls.js relative URLs keep it.
    if (p.indexOf('/d/') === 0) {
      var rest = p.slice(3), slash = rest.indexOf('/');
      if (slash < 0 || rest.slice(0, slash) !== token) { res.writeHead(401, proxy.CORS); return res.end(); }
      return downloads.serve(req, res, rest.slice(slash + 1), proxy.CORS);
    }

    var t = u.query.t || req.headers['x-flix-token'];
    var fromEmbed = t === sniffToken && (p === '/px' || p === '/sniffpage');
    if (t !== token && !fromEmbed) { res.writeHead(401, proxy.CORS); return res.end(); }

    if (p === '/events') {
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }, proxy.CORS));
      // `hello` lets the page notice a restarted service; then whatever a reconnecting page missed.
      res.write('data: ' + JSON.stringify({ c: 'svc:hello', p: { instance: instance } }) + '\n\n');
      var seen = String(req.headers['last-event-id'] || u.query.last || '').split('-');
      if (seen[0] === instance) backlog.forEach(function (e) { if (e.n > Number(seen[1])) res.write(e.line); });
      sseClients.push(res);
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
          if (sync.hasOwnProperty(name)) return json(res, 200, { r: sync[name].apply(null, args) });
          if (async.hasOwnProperty(name)) {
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
      if (fromEmbed && isPrivate(target)) { res.writeHead(403, proxy.CORS); return res.end(); }
      if (fromEmbed && sniff.isTracker(target)) { res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain' }, proxy.CORS)); return res.end(); }
      if (/^https?:\/\/(127\.0\.0\.1|localhost):/i.test(target) && isOwn(Number(urlmod.parse(target).port))) { res.writeHead(403, proxy.CORS); return res.end(); }
      // rf / og: Referer and Origin the page chose (empty = send none), see proxy.handle.
      var fixed = u.query.rf !== undefined ? { referer: String(u.query.rf) || null, origin: String(u.query.og || '') || null } : null;
      var pin = null;
      if (u.query.r) {
        var m = /^(https?:\/\/[^\/]+)/i.exec(u.query.r);
        if (m) pin = { Referer: u.query.r, Origin: m[1] };
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        return readBody(req, 2 * 1024 * 1024, function (err, body) { if (err) { res.writeHead(413, proxy.CORS); return res.end(); } proxy.handle(req, res, target, pin, body, fixed); });
      }
      return proxy.handle(req, res, target, pin, null, fixed);
    }

    if (p === '/sniffpage') {
      var embed = u.query.u;
      if (!embed || !/^https?:\/\//i.test(embed)) { res.writeHead(400, proxy.CORS); return res.end(); }
      if (fromEmbed && isPrivate(embed)) { res.writeHead(403, proxy.CORS); return res.end(); }
      return sniff.page(embed, { id: u.query.id || '', base: 'http://' + host, token: sniffToken, nested: !!u.query.n }, function (err, html) {
        if (err) { res.writeHead(502, Object.assign({ 'Content-Type': 'text/plain' }, proxy.CORS)); return res.end(String(err.message)); }
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, proxy.CORS));
        res.end(html);
      });
    }

    res.writeHead(404, proxy.CORS); res.end();
  }

  function serve() {
    var s = http.createServer(onRequest);
    s.setTimeout(0);   // Node < 13 closes connections idle for 2 minutes, which is a paused movie
    s.on('connection', function (c) {
      sockets.push(c);
      c.on('close', function () { sockets.splice(sockets.indexOf(c), 1); });
    });
    servers.push(s);
    return s;
  }
  var server = serve();
  function close() {
    continuity.stop();
    servers.forEach(function (s) { try { s.close(); } catch (e) {} });
    sockets.slice().forEach(function (c) { c.destroy(); });
  }

  /** Listen on EXTRA_PORTS more ports; one that cannot be opened is simply not offered to the page. */
  function openExtra(n, done) {
    if (!n) return done();
    var x = serve();
    x.on('error', function (e) { console.error('extra port: ' + e.message); if (done) { var f = done; done = null; openExtra(n - 1, f); } });
    x.listen(0, '127.0.0.1', function () { extra.push(x.address().port); var f = done; done = null; openExtra(n - 1, f); });
  }

  server.on('error', function (e) {
    if (!cb) return console.error('server error: ' + e.message);
    // Port taken (an older instance that has not exited yet, another app): any free one will do,
    // because the page learns the port from the Luna reply.
    if (e.code === 'EADDRINUSE' && port !== 0 && !envPort) { port = 0; return server.listen(0, '127.0.0.1'); }
    var f = cb; cb = null; f(e);
  });
  server.on('listening', function () {
    port = server.address().port; base = 'http://127.0.0.1:' + port;
    if (!cb) return;
    var f = cb; cb = null;
    openExtra(EXTRA_PORTS, function () {
      f(null, {
        port: port, token: token, base: base, downloadsDir: dlDir, instance: instance, close: close,
        busy: function () { return downloads.busy() || updater.busy(); }
      });
    });
  });
  server.listen(port, '127.0.0.1');
}

module.exports = { start: start, DEFAULT_PORT: DEFAULT_PORT };
