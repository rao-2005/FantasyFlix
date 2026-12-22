'use strict';
/*
 * webOS JS service entry. Luna methods:
 *   start  {subscribe?, port?, token?}  -> {returnValue, port, token, version}   (idempotent; subscribing keeps the
 *          service alive; port/token = what the page used before the service was restarted, reused when possible)
 *   stop                 -> {returnValue}
 * Everything else goes over loopback HTTP (lib/server.js) so the page can use sync XHR / fetch / <video>.
 * Node on TVs can be old: ES2018 syntax only, no npm deps.
 */
var pkg = require('./package.json');
var Service = require('webos-service');
var server = require('./lib/server');

var service = new Service(pkg.name);
var info = null, starting = null, keepAlive = null, subs = 0, idleTimer = null;
var IDLE_CHECK_MS = 30000;

function lunaCall(uri, params, cb) {
  try { service.call(uri, params, function (m) { cb(m.payload); }); } catch (e) { cb({ returnValue: false, errorText: e.message }); }
}
/** Subscribed call: cb runs for every reply (call() only delivers the first one). */
function lunaWatch(uri, params, cb) {
  try {
    var s = service.subscribe(uri, params);
    s.on('response', function (m) { cb(m.payload); });
    s.on('cancel', function (m) { if (m && m.payload) cb(m.payload); });
  } catch (e) { cb({ returnValue: false, errorText: e.message }); }
}

/** Friendly device name for LAN "continue on this TV" and a hardware id, both optional: 1.5 s at most. */
function identify(cb) {
  var out = { deviceName: null, hardwareId: null }, left = 3, own = null, model = null;
  var timer = setTimeout(done, 1500);
  function done() {
    if (!cb) return;
    var f = cb; cb = null; clearTimeout(timer);
    out.deviceName = own || model;
    f(out);
  }
  function part() { if (--left === 0) done(); }
  lunaCall('luna://com.webos.settingsservice/getSystemSettings', { category: 'network', keys: ['deviceName'] }, function (p) {
    if (p && p.settings && p.settings.deviceName) own = String(p.settings.deviceName);
    part();
  });
  lunaCall('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName'] }, function (p) {
    if (p && p.modelName) model = 'LG ' + p.modelName;
    part();
  });
  lunaCall('luna://com.webos.service.sm/deviceid/getIDs', { idType: ['LGUDID'] }, function (p) {
    var id = p && p.idList && p.idList[0] && p.idList[0].idValue;
    if (id) out.hardwareId = String(id);
    part();
  });
}

function ensure(wish, cb) {
  if (info) return cb(null, info);
  if (starting) return starting.push(cb);
  starting = [cb];
  function finish(err, i) {
    var q = starting; starting = null;
    if (!err) info = i;
    q.forEach(function (f) { f(err, i); });
  }
  identify(function (me) {
    try {
      server.start({
        version: pkg.version, appId: 'app.fantasyflix.webos', lunaWatch: lunaWatch, deviceName: me.deviceName, hardwareId: me.hardwareId,
        port: wish.port, token: wish.token
      }, finish);
    } catch (e) { finish(e); }   // e.g. no writable directory: answer, or every later start would wait forever
  });
}

function stayAlive() {
  if (keepAlive) return;
  try { service.activityManager.create('fantasyflix-keepalive', function (a) { keepAlive = a; }); } catch (e) {}
}
/** No page is subscribed any more: once downloads are done, let webOS end the service. */
function idle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(function () {
    if (subs > 0) return;
    if (info && info.busy()) return idle();
    if (info) { try { info.close(); } catch (e) {} info = null; }
    if (keepAlive) { try { service.activityManager.complete(keepAlive, function () {}); } catch (e) {} keepAlive = null; }
  }, IDLE_CHECK_MS);
}

service.register('start', function (message) {
  var p = message.payload || {}, wish = {};
  if (p.port > 1023 && p.port < 65536) wish.port = Number(p.port);
  if (/^[0-9a-f]{32}$/.test(p.token || '')) wish.token = p.token;
  if (message.isSubscription) { subs++; clearTimeout(idleTimer); }
  ensure(wish, function (err, i) {
    if (err) return message.respond({ returnValue: false, errorText: String(err.message || err) });
    stayAlive();
    message.respond({ returnValue: true, port: i.port, token: i.token, version: pkg.version, subscribed: !!(message.isSubscription) });
  });
}, function () {
  subs = Math.max(0, subs - 1);
  if (!subs) idle();
});

service.register('stop', function (message) {
  if (info) { try { info.close(); } catch (e) {} info = null; }
  message.respond({ returnValue: true });
});

process.on('uncaughtException', function (e) { console.error('uncaught', e && e.stack || e); });
