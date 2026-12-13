'use strict';
/* LAN "continue watching here" server (port 47847), port of Android ContinuityServer. */
var http = require('http');
var os = require('os');

var PORT = 47847;
var server = null, deviceId = null, deviceName = null, onTransfer = null;
var state = { isPlaying: false, activeDeviceId: null, activeDeviceName: null, updatedAt: 0 };
var CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true',
  'Content-Type': 'application/json', 'Cache-Control': 'no-cache, no-store, must-revalidate'
};
function send(res, code, obj) { res.writeHead(code, CORS); res.end(code === 204 ? undefined : JSON.stringify(obj)); }

function updateState(patch) { if (patch && typeof patch === 'object') Object.keys(patch).forEach(function (k) { state[k] = patch[k]; }); }
function setActive(a) {
  if (a && a.active) { deviceId = a.deviceId || null; deviceName = a.deviceName || null; start(); } else stop();
}
function start() {
  if (server) return;
  server = http.createServer(function (req, res) {
    var p = req.url.split('?')[0];
    if (req.method === 'OPTIONS') return send(res, 204);
    if (p === '/continuity/ping') return send(res, 200, { ok: true, deviceId: deviceId, deviceName: deviceName });
    if (p === '/continuity/status') return send(res, 200, state);
    if (p === '/continuity/transfer' && req.method === 'POST') {
      var body = '';
      req.on('data', function (c) { if (body.length < 8192) body += c; });
      req.on('end', function () {
        var by = null; try { by = JSON.parse(body || '{}').byName || null; } catch (e) {}
        try { if (onTransfer) onTransfer(by); } catch (e) {}
        send(res, 200, { ok: true });
      });
      return;
    }
    send(res, 404, { error: 'not found' });
  });
  server.on('error', function () { server = null; });   // EADDRINUSE: run without the LAN fast-path
  server.listen(PORT, '0.0.0.0');
}
function stop() { if (server) { try { server.close(); } catch (e) {} server = null; } }

function localIpv4() {
  var ifs = os.networkInterfaces(), best = '';
  Object.keys(ifs).forEach(function (n) {
    (ifs[n] || []).forEach(function (a) {
      if (a.family === 'IPv4' && !a.internal && !best) best = a.address;
    });
  });
  return best;
}
module.exports = { updateState: updateState, setActive: setActive, localIpv4: localIpv4, setOnTransfer: function (f) { onTransfer = f; } };
