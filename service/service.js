'use strict';
/*
 * webOS JS service entry. Luna methods:
 *   start  {subscribe?}  -> {returnValue, port, token, version}   (idempotent; subscribing keeps the service alive)
 *   stop                 -> {returnValue}
 * Everything else goes over loopback HTTP (lib/server.js) so the page can use sync XHR / fetch / <video>.
 * Node on TVs can be old: ES2018 syntax only, no npm deps.
 */
var pkg = require('./package.json');
var Service = require('webos-service');
var server = require('./lib/server');

var service = new Service(pkg.name);
var info = null, starting = null, keepAlive = null, subs = 0;
var deviceName = null;

function lunaCall(uri, params, cb) {
  try { service.call(uri, params, function (m) { cb(m.payload); }); } catch (e) { cb({ returnValue: false, errorText: e.message }); }
}

// Friendly device name (LG model) for LAN "continue on this TV".
try {
  lunaCall('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName'] }, function (p) {
    if (p && p.modelName) deviceName = 'LG ' + p.modelName;
  });
} catch (e) {}

function ensure(cb) {
  if (info) return cb(null, info);
  if (starting) return starting.push(cb);
  starting = [cb];
  server.start({ version: pkg.version, appId: 'app.fantasyflix.webos', lunaCall: lunaCall, deviceName: deviceName }, function (err, i) {
    var q = starting; starting = null;
    if (!err) info = i;
    q.forEach(function (f) { f(err, i); });
  });
}

service.register('start', function (message) {
  ensure(function (err, i) {
    if (err) return message.respond({ returnValue: false, errorText: String(err.message || err) });
    if (!keepAlive) {
      try { service.activityManager.create('fantasyflix-keepalive', function (a) { keepAlive = a; }); } catch (e) {}
    }
    message.respond({ returnValue: true, port: i.port, token: i.token, version: pkg.version, subscribed: !!(message.isSubscription) });
  });
  if (message.isSubscription) subs++;
});

service.register('stop', function (message) {
  if (info) { try { info.close(); } catch (e) {} info = null; }
  message.respond({ returnValue: true });
});

process.on('uncaughtException', function (e) { console.error('uncaught', e && e.stack || e); });
