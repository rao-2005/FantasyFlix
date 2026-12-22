'use strict';
/* LAN "continue watching here" server (port 47847), port of Android ContinuityServer. */
var http = require('http');
var os = require('os');

var PORT = 47847, SOCKET_TIMEOUT_MS = 3000, MAX_BODY = 8 * 1024;
var server = null, deviceId = null, deviceName = null, onTransfer = null;
var state = { isPlaying: false, activeDeviceId: null, activeDeviceName: null, updatedAt: 0 };
var CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true',
  'Content-Type': 'application/json', 'Cache-Control': 'no-cache, no-store, must-revalidate',
  Pragma: 'no-cache', Expires: '0', Connection: 'close'   // one request per connection, so stop() leaves none open
};
function send(res, code, obj) { res.writeHead(code, CORS); res.end(code === 204 ? undefined : JSON.stringify(obj)); }

/** Name of the device asking for the transfer, or null (absent, empty, JSON null, bad body). */
function byNameOf(body) {
  try { var n = JSON.parse(body || '{}').byName; return n == null || n === '' ? null : String(n); } catch (e) { return null; }
}

function updateState(patch) { if (patch && typeof patch === 'object') Object.keys(patch).forEach(function (k) { state[k] = patch[k]; }); }
function setActive(a) {
  if (a && a.active) { deviceId = a.deviceId || null; deviceName = a.deviceName || null; start(); } else stop();
}
function start() {
  if (server) return;
  var s = server = http.createServer(function (req, res) {
    var p = req.url.split('?')[0];
    if (req.method === 'OPTIONS') return send(res, 204);
    if (p === '/continuity/ping') return send(res, 200, { ok: true, deviceId: deviceId, deviceName: deviceName });
    if (p === '/continuity/status') return send(res, 200, state);
    if (p === '/continuity/transfer' && req.method === 'POST') {
      var chunks = [], size = 0;
      req.on('data', function (c) { if (size < MAX_BODY) chunks.push(c); size += c.length; });
      req.on('end', function () {
        try { if (onTransfer) onTransfer(byNameOf(Buffer.concat(chunks).slice(0, MAX_BODY).toString('utf8'))); } catch (e) {}
        send(res, 200, { ok: true });
      });
      return;
    }
    send(res, 404, { error: 'not found' });
  });
  s.setTimeout(SOCKET_TIMEOUT_MS);
  s.on('error', function (e) {                         // EADDRINUSE: run without the LAN fast-path
    console.log('[continuity] LAN server disabled: ' + e.message);
    if (server === s) server = null;                   // not a newer server started meanwhile
  });
  s.listen(PORT, '0.0.0.0');
}
function stop() { if (server) { try { server.close(); } catch (e) {} server = null; } }

function isLan(ip) { return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip); }
/** First LAN IPv4 (Wi-Fi / Ethernet interfaces first), "" when offline. */
function localIpv4() {
  var ifs = os.networkInterfaces();
  var names = Object.keys(ifs), main = /^(wlan|eth|en)/;
  names = names.filter(function (n) { return main.test(n); }).concat(names.filter(function (n) { return !main.test(n); }));
  for (var i = 0; i < names.length; i++) {
    var list = ifs[names[i]] || [];
    for (var j = 0; j < list.length; j++) {
      var a = list[j];
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && isLan(a.address)) return a.address;
    }
  }
  return '';
}
module.exports = { PORT: PORT, updateState: updateState, setActive: setActive, stop: stop, localIpv4: localIpv4, setOnTransfer: function (f) { onTransfer = f; } };
