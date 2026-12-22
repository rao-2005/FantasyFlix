'use strict';
/* service.js against a stand-in for LG's `webos-service` module: start, restart hints, concurrent starts. */
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

test('luna start: one instance, hints honoured after a stop', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flix-luna-'));
  process.env.FLIX_DOWNLOADS_DIR = path.join(tmp, 'downloads'); delete process.env.FLIX_PORT; delete process.env.FLIX_TOKEN;
  const methods = {}, cancels = {};
  class Service {
    constructor() { this.activityManager = { create: (n, cb) => cb({}), complete: (a, cb) => cb() }; }
    register(n, f, c) { methods[n] = f; cancels[n] = c; }
    call(uri, p, cb) {
      if (/getSystemInfo/.test(uri)) setTimeout(() => cb({ payload: { returnValue: true, modelName: 'OLED55' } }), 20);
      else if (/getSystemSettings/.test(uri)) setTimeout(() => cb({ payload: { returnValue: false } }), 5);
      else throw new Error('denied');
    }
  }
  const load = Module._load;
  Module._load = function (n) { return n === 'webos-service' ? Service : load.apply(this, arguments); };
  try { require('../service.js'); } finally { Module._load = load; }
  const start = (payload) => new Promise((respond) => methods.start({ payload, isSubscription: true, respond }));
  try {
    const [a, b] = await Promise.all([start({}), start({})]);
    assert.ok(a.returnValue && a.port); assert.strictEqual(a.port, b.port); assert.strictEqual(a.token, b.token);
    const name = await new Promise((r) => { const q = http.request(`http://127.0.0.1:${a.port}/rpc/deviceName?t=${a.token}`, { method: 'POST', agent: false }, (s) => { let t = ''; s.on('data', (d) => { t += d; }); s.on('end', () => r(JSON.parse(t).r)); }); q.end('[]'); });
    assert.strictEqual(name, 'LG OLED55');
    await new Promise((respond) => methods.stop({ respond }));
    const c = await start({ port: a.port, token: a.token });
    assert.strictEqual(c.port, a.port); assert.strictEqual(c.token, a.token);
    await new Promise((respond) => methods.stop({ respond }));
    const d = await start({ port: 'x', token: '../etc' });
    assert.ok(/^[0-9a-f]{32}$/.test(d.token));
  } finally {
    await new Promise((respond) => methods.stop({ respond }));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
