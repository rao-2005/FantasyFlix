'use strict';
/*
 * Regression tests for the webOS service. Run: node --test service/test/
 * Everything stays on 127.0.0.1: a fake upstream plays CDN, GitHub and Firestore. Not shipped in the .ipk.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flix-svc-'));
process.env.FLIX_DOWNLOADS_DIR = path.join(tmp, 'downloads');
delete process.env.FLIX_PORT; delete process.env.FLIX_TOKEN;

const lib = (n) => require('../lib/' + n);
const server = lib('server'), policy = lib('policy'), killswitch = lib('killswitch'), sniff = lib('sniff'), extract = lib('extract'), continuity = lib('continuity');

let up, U, svc, busy, taken;                 // upstream server, its base URL, service info, port blocker
const seen = { closed: 0, loops: 0, release: 0, ipk: 0, last: null };
const flags = { kill: null, tag: 'v9.0.0', ipkCut: false, installReply: null };
const VIDEO = crypto.randomBytes(200000);

function upstream(req, res) {
  const p = req.url.split('?')[0];
  seen.last = req;
  if (p === '/echo') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ method: req.method, headers: req.headers })); }
  if (p === '/video.mp4') {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (!m) { res.writeHead(200, { 'Content-Length': VIDEO.length }); return res.end(VIDEO); }
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : VIDEO.length - 1;
    res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${VIDEO.length}`, 'Content-Length': b - a + 1 });
    return res.end(VIDEO.slice(a, b + 1));
  }
  if (p === '/loop') { seen.loops++; res.writeHead(302, { Location: '/loop' }); return res.end(); }
  if (p === '/moved') { res.writeHead(302, { Location: '/deep/list.m3u8' }); return res.end(); }
  if (p === '/moved-echo') { res.writeHead(302, { Location: '/echo' }); return res.end(); }
  if (p === '/deep/list.m3u8') { res.setHeader('Content-Type', 'application/x-mpegURL'); return res.end('#EXTM3U\n#EXTINF:4,\nseg0.ts\n#EXTINF:4,\nseg1.ts\n'); }
  if (p === '/master.m3u8') return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\ndeep/list.m3u8\n');
  if (p === '/bad.m3u8') return res.end('#EXTM3U\n#EXTINF:4,\n/gone.ts\n');
  if (/^\/deep\/seg\d\.ts$/.test(p)) return res.end('segment' + p);
  if (p === '/endless') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    const t = setInterval(() => res.write(Buffer.alloc(16384)), 5);
    return res.on('close', () => { clearInterval(t); seen.closed++; });
  }
  if (p === '/cut.mp4') { res.writeHead(200, { 'Content-Length': 5000 }); res.write(Buffer.alloc(1000)); return setTimeout(() => res.destroy(), 30); }
  if (p === '/slow') return setTimeout(() => res.end('late'), 400);
  if (p === '/hls/fake.jpg') { res.setHeader('Content-Type', 'image/jpeg'); return res.end('ts'); }
  if (p === '/release') {
    seen.release++;
    return res.end(JSON.stringify({ tag_name: flags.tag, body: 'notes', html_url: 'x', assets: [{ name: 'a.ipk', browser_download_url: U + '/a.ipk' }] }));
  }
  if (p === '/a.ipk') {
    seen.ipk++;
    res.writeHead(200, { 'Content-Length': 4000 });
    if (flags.ipkCut) { res.write(Buffer.alloc(100)); return setTimeout(() => res.destroy(), 30); }
    return setTimeout(() => res.end(Buffer.alloc(4000)), 150);
  }
  if (p === '/kill') { if (!flags.kill) { res.statusCode = 404; return res.end('{}'); } return res.end(flags.kill); }
  if (p === '/embed') {
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    return res.end('<html><head><meta http-equiv="Content-Security-Policy" content="x"><script src="//www.googletagmanager.com/gtm.js"></script></head><body><iframe src="/inner?a=1&amp;b=2"></iframe></body></html>');
  }
  res.statusCode = 404; res.end('nope');
}

function call(url, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    const r = http.request(url, { method: o.method || 'GET', headers: o.headers || {}, agent: false }, (res) => {
      const c = [];
      res.on('data', (d) => c.push(d)); res.on('error', reject);
      res.on('end', () => (res.complete ? resolve : reject)({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c), text: Buffer.concat(c).toString() }));
    });
    r.on('error', reject); r.end(o.body);
  });
}
const px = (u, more) => svc.base + '/px?t=' + svc.token + (more || '') + '&u=' + encodeURIComponent(u);
const rpc = (name, ...args) => call(svc.base + '/rpc/' + name + '?t=' + svc.token, { method: 'POST', body: JSON.stringify(args) }).then((r) => JSON.parse(r.text).r);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { for (const end = Date.now() + (ms || 4000); Date.now() < end; await wait(20)) { const v = await fn(); if (v) return v; } throw new Error('condition not met'); }
function events(last) {
  const list = [];
  const r = http.get(svc.base + '/events?t=' + svc.token + (last ? '&last=' + last : ''), { agent: false }, (res) => {
    let buf = '';
    res.on('error', () => {});
    res.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const b = buf.slice(0, i); buf = buf.slice(i + 2); const m = /^data: (.*)$/m.exec(b), id = /^id: (.*)$/m.exec(b); if (m) list.push(Object.assign(JSON.parse(m[1]), { id: id && id[1] })); } });
  });
  r.on('error', () => {});
  list.close = () => r.destroy();
  return list;
}
const start = (o) => new Promise((resolve, reject) => server.start(o, (e, i) => (e ? reject(e) : resolve(i))));

test.before(async () => {
  up = http.createServer(upstream);
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  U = 'http://127.0.0.1:' + up.address().port;
  busy = http.createServer(); await new Promise((r) => busy.listen(0, '127.0.0.1', r));
  taken = busy.address().port;
  // The wished port is taken: the service must move to a free one and keep the page's token.
  svc = await start({
    version: '1.0.0', port: taken, token: 'a'.repeat(32), hardwareId: 'TV-1', deviceName: 'LG Test', releasesUrl: U + '/release', killUrl: U + '/kill',
    lunaWatch: (uri, params, cb) => setTimeout(() => cb(flags.installReply), 10)
  });
});
test.after(() => { svc.close(); up.close(); up.closeAllConnections(); busy.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('port fallback, ping, auth and host guard', async () => {
  assert.notStrictEqual(svc.port, taken);
  assert.strictEqual(svc.token, 'a'.repeat(32));
  const ping = JSON.parse((await call(svc.base + '/ping')).text);
  assert.strictEqual(ping.ok, true); assert.strictEqual(ping.instance, svc.instance); assert.strictEqual(ping.ports.length, 5);
  assert.strictEqual((await call('http://127.0.0.1:' + ping.ports[4] + '/ping')).status, 200);
  for (const p of ['/rpc/deviceName', '/px?u=' + U, '/events', '/sniffpage', '/d/bad/x']) assert.strictEqual((await call(svc.base + p)).status, 401, p);
  assert.strictEqual((await call(svc.base + '/ping', { headers: { Host: 'evil.example' } })).status, 403);
});

test('rpc: values, unknown names, prototype names, device id', async () => {
  assert.strictEqual(await rpc('deviceName'), 'LG Test');
  const info = await rpc('bootInfo');
  assert.match(info.machineId, /^[0-9a-f]{64}$/); assert.strictEqual(await rpc('machineId'), info.machineId);
  fs.unlinkSync(path.join(tmp, 'device-id'));                       // app removed and installed again
  assert.strictEqual(await rpc('machineId'), info.machineId);
  for (const n of ['nope', 'constructor', 'toString']) assert.strictEqual((await call(svc.base + '/rpc/' + n + '?t=' + svc.token, { method: 'POST', body: '[]' })).status, 404);
  assert.strictEqual((await call(svc.base + '/rpc/log?t=' + svc.token, { method: 'POST', body: '{' })).status, 400);
});

test('host policy', () => {
  assert.strictEqual(policy.policyFor('https://x.vidfast.pro/a').referer, 'https://vidfast.pro/');
  assert.strictEqual(policy.policyFor('https://goldenkite.top/a.ts').origin, 'https://vidfast.pro');
  assert.strictEqual(policy.policyFor('https://cdn.hls.lol/content/a').referer, 'https://vidora.ac/');
  assert.strictEqual(policy.policyFor('https://bcdn.hakunaymatata.com/a.mp4').stripReferer, true);
  assert.strictEqual(policy.policyFor('https://example.com/a'), null);
  assert.ok(policy.isBlocked('https://a.doubleclick.net/x')); assert.ok(!policy.isBlocked('https://notdoubleclick.net/x')); assert.ok(!policy.isBlocked('https://www.youtube.com/x'));
});

test('proxy: headers', async () => {
  const r = await call(px(U + '/echo', '&rf=' + encodeURIComponent('https://vidfast.pro/') + '&og=' + encodeURIComponent('https://vidfast.pro')),
    { headers: { Origin: 'null', Cookie: 'a=1', 'Sec-Fetch-Mode': 'cors', 'User-Agent': 'LG', 'X-Keep': '1' } });
  const h = JSON.parse(r.text).headers;
  assert.strictEqual(h.referer, 'https://vidfast.pro/'); assert.strictEqual(h.origin, 'https://vidfast.pro');
  assert.match(h['user-agent'], /Chrome\/124/); assert.strictEqual(h.cookie, undefined); assert.strictEqual(h['sec-fetch-mode'], undefined); assert.strictEqual(h['x-keep'], '1');
  assert.strictEqual(r.headers['access-control-allow-origin'], '*');
  const none = JSON.parse((await call(px(U + '/echo', '&rf=&og='))).text).headers;
  assert.strictEqual(none.referer, undefined); assert.strictEqual(none.origin, undefined);
  assert.strictEqual((await call(px(U + '/hls/fake.jpg'))).headers['content-type'], 'video/mp2t');
});

test('proxy: range, HEAD, redirect', async () => {
  const r = await call(px(U + '/video.mp4'), { headers: { Range: 'bytes=100-199' } });
  assert.strictEqual(r.status, 206); assert.deepStrictEqual(r.body, VIDEO.slice(100, 200)); assert.strictEqual(r.headers['content-range'], 'bytes 100-199/200000');
  const h = await call(px(U + '/video.mp4'), { method: 'HEAD' });
  assert.strictEqual(h.status, 200); assert.strictEqual(h.headers['content-length'], '200000');
  const m = await call(px(U + '/moved'));
  assert.match(m.text, /^#EXTM3U/); assert.strictEqual(m.headers['x-flix-url'], U + '/deep/list.m3u8');
  const e = JSON.parse((await call(px(U + '/moved-echo', '&rf=https%3A%2F%2Fa.b%2F&og='))).text);
  assert.strictEqual(e.headers.referer, 'https://a.b/');              // kept across the redirect
});

test('proxy: redirect loop ends, own ports refused, bad URL answered', async () => {
  const r = await call(px(U + '/loop'));
  assert.strictEqual(r.status, 502); assert.match(r.text, /redirect/); assert.ok(seen.loops <= 21, String(seen.loops));
  assert.strictEqual((await call(px(svc.base + '/ping'))).status, 403);
  assert.strictEqual((await call(px('http://127.0.0.1:1/x'))).status, 502);
  assert.strictEqual((await call(px(U + '/a\u0100b'))).status < 600, true);
});

test('proxy: player leaving stops upstream; a cut upstream is not a clean end', async () => {
  const before = seen.closed;
  await new Promise((resolve) => { const r = http.get(px(U + '/endless'), { agent: false }, (res) => res.once('data', () => { r.destroy(); resolve(); })); r.on('error', () => {}); });
  await until(() => seen.closed === before + 1);
  await assert.rejects(call(px(U + '/cut.mp4')));
});

test('httpFetch: POST, redirect loop, timeout, cancel', async () => {
  const r = await rpc('httpFetch', { url: U + '/echo', method: 'POST', body: '{"a":1}', headers: { Referer: 'https://r/' } });
  const j = JSON.parse(r.body); assert.strictEqual(j.method, 'POST'); assert.strictEqual(j.headers.referer, 'https://r/'); assert.strictEqual(j.headers['content-type'], 'application/json');
  assert.match((await rpc('httpFetch', { url: U + '/loop' })).error, /redirect/);
  assert.strictEqual((await rpc('httpFetch', { url: U + '/slow', timeoutMs: 100 })).error, 'timeout');
  const p = rpc('httpFetch', { url: U + '/slow', runId: 'r1' }); await wait(60); await rpc('cancelRun', 'r1');
  assert.strictEqual((await p).error, 'cancelled');
  assert.strictEqual((await rpc('httpFetch', {})).ok, false);
});

test('altcha', async () => {
  const challenge = crypto.createHash('sha256').update('salt4321').digest('hex');
  assert.strictEqual((await rpc('solveAltcha', { salt: 'salt', challenge, maxnumber: 5000 })).number, 4321);
  assert.strictEqual((await rpc('solveAltcha', { salt: 'salt', challenge, maxnumber: 100 })).number, -1);
  assert.strictEqual((await rpc('solveAltcha', { salt: 'salt', challenge, maxnumber: 'x' })).number, -1);
});

test('probeStream', async () => {
  const probe = (...u) => rpc('probeStream', { urls: u.map((x) => ({ url: U + x })), timeoutMs: 2000 });
  assert.strictEqual((await probe('/master.m3u8')).ok, true);
  assert.strictEqual((await probe('/moved')).ok, true);
  assert.strictEqual((await probe('/video.mp4')).ok, true);
  assert.deepStrictEqual((({ ok, index }) => ({ ok, index }))(await probe('/bad.m3u8', '/master.m3u8')), { ok: true, index: 1 });
  assert.strictEqual((await probe('/bad.m3u8')).reason, 'segment http 404');
  assert.match((await probe('/loop')).reason, /redirect/);
  assert.strictEqual((await rpc('probeStream', { urls: [{}] })).ok, false);
  await new Promise((r) => extract.probeStream({ urls: [] }, (o) => { assert.strictEqual(o.reason, 'no stream urls'); r(); }));
});

test('sniffer page: hook, nested frames, trackers, CSP, scoped token, dead embed', async () => {
  const page = (u, t) => call(svc.base + '/sniffpage?id=s1&t=' + (t || svc.token) + '&u=' + encodeURIComponent(u));
  const h = (await page(U + '/embed')).text;
  assert.ok(!h.includes(svc.token), 'the RPC token must not reach an embed');
  assert.ok(!/http-equiv/i.test(h.split('</script>').pop())); assert.ok(!/<script src="\/\/www.googletag/.test(h));
  assert.ok(h.includes('u=' + encodeURIComponent(U + '/inner?a=1&b=2')));
  const t = /"token":"([0-9a-f]+)"/.exec(h)[1];
  assert.strictEqual((await call(svc.base + '/rpc/machineId?t=' + t, { method: 'POST', body: '[]' })).status, 401);
  assert.strictEqual((await call(svc.base + '/px?t=' + t + '&u=' + encodeURIComponent(U + '/echo'))).status, 403);   // LAN / loopback
  assert.strictEqual((await call(svc.base + '/px?t=' + t + '&u=' + encodeURIComponent('https://popads.net/x'))).text, '');
  assert.match((await page(U + '/missing')).text, /"kind":"fail"/);
  assert.match((await page('http://127.0.0.1:1/')).text, /"kind":"fail"/);
  assert.ok(sniff.rewrite('<header>x</header>', 'https://a.b/', { id: '1', base: 'x', token: 't' }).startsWith('<base'));
});

test('events: hello, delivery, replay after a reconnect', async () => {
  const a = events(); await until(() => a.length);
  assert.strictEqual(a[0].c, 'svc:hello'); assert.strictEqual(a[0].p.instance, svc.instance);
  await rpc('updateSetAutoCheck', false); await until(() => a.length === 2);
  a.close(); await wait(50);
  await rpc('updateSetAutoCheck', true);
  const b = events(a[1].id); await until(() => b.length === 2);
  assert.strictEqual(b[1].p.autoCheck, true); b.close();
});

test('updater: check and download are idempotent, cut download fails, install answers', async () => {
  const st = async () => JSON.parse(await rpc('updateGetState'));
  assert.strictEqual(JSON.parse(await rpc('updateInstall')).ok, false);
  await Promise.all([rpc('updateCheck'), rpc('updateCheck')]);
  await until(async () => (await st()).status === 'available'); assert.strictEqual(seen.release, 1);
  flags.ipkCut = true; await rpc('updateDownload');
  await until(async () => (await st()).status === 'error');
  flags.ipkCut = false; seen.ipk = 0;
  await rpc('updateDownload'); await rpc('updateDownload');
  assert.strictEqual(JSON.parse(await rpc('updateCheck')).status, 'downloading');
  const s = await until(async () => { const x = await st(); return x.status === 'ready' && x; });
  assert.strictEqual(s.latestVersion, '9.0.0'); assert.strictEqual(seen.ipk, 1);
  assert.strictEqual(JSON.parse(await rpc('updateCheck')).status, 'ready');
  assert.strictEqual(JSON.parse(await rpc('updateDownload')).status, 'ready'); assert.strictEqual(seen.ipk, 1); assert.strictEqual(seen.release, 1);
  flags.installReply = { returnValue: false, errorText: 'denied' };
  assert.deepStrictEqual(JSON.parse(await rpc('updateInstall')), { ok: false, error: 'denied' });
  flags.installReply = { returnValue: true };
  assert.deepStrictEqual(JSON.parse(await rpc('updateInstall')), { ok: true }); assert.strictEqual((await st()).status, 'ready');
});

test('downloads: direct, HLS, cancel, serving with Range', async () => {
  const ev = events(); await until(() => ev.length);
  const result = (k) => until(() => ev.find((e) => e.c === 'download:result' && e.p.key === k)).then((e) => e.p);
  const start2 = (key, u) => rpc('downloadStart', JSON.stringify({ key, title: key, streamUrl: U + u }));
  await start2('d1', '/video.mp4'); const d = await result('d1');
  assert.ok(d.success); assert.deepStrictEqual(fs.readFileSync(d.localPath), VIDEO);
  await start2('h1', '/master.m3u8'); const h = await result('h1');
  assert.ok(h.success); assert.match(fs.readFileSync(h.localPath, 'utf8'), /PLAYLIST-TYPE:VOD[\s\S]*v_000001\.ts\n#EXT-X-ENDLIST/);
  assert.strictEqual(fs.readFileSync(path.join(path.dirname(h.localPath), 'v_000001.ts'), 'utf8'), 'segment/deep/seg1.ts');
  await start2('c1', '/endless'); await wait(100); await rpc('downloadCancel', 'c1');
  assert.strictEqual((await result('c1')).error, 'Download cancelled');
  await start2('x1', '/cut.mp4'); assert.strictEqual((await result('x1')).success, false);
  assert.strictEqual(svc.busy(), false);
  const g = await call(svc.base + '/d/' + svc.token + '/d1.mp4', { headers: { Range: 'bytes=-10' } });
  assert.strictEqual(g.status, 206); assert.deepStrictEqual(g.body, VIDEO.slice(-10));
  fs.writeFileSync(path.join(process.env.FLIX_DOWNLOADS_DIR, 'empty.mp4'), '');
  assert.strictEqual((await call(svc.base + '/d/' + svc.token + '/empty.mp4')).status, 200);
  assert.strictEqual((await call(svc.base + '/d/' + svc.token + '/..%2Fdevice-id')).status, 404);
  assert.strictEqual(await rpc('downloadCheckExists', d.localPath), true);
  assert.strictEqual(JSON.parse(await rpc('downloadDeleteFile', d.localPath)).success, true); assert.ok(!fs.existsSync(d.localPath));
  assert.strictEqual(JSON.parse(await rpc('downloadDeleteFile', '/etc/hosts')).success, false);
  ev.close();
});

test('continuity: state, transfer names, stop', async (t) => {
  const L = 'http://127.0.0.1:' + continuity.PORT + '/continuity/';
  if (await call(L + 'ping').then(() => true, () => false)) return t.skip('port 47847 is in use on this machine');
  const ev = events(); await until(() => ev.length);
  await rpc('continuitySetActive', JSON.stringify({ active: true, deviceId: 'd', deviceName: 'n' }));
  await rpc('continuityUpdateState', JSON.stringify({ isPlaying: true, activeDeviceName: null }));
  assert.deepStrictEqual(JSON.parse((await call(L + 'ping')).text), { ok: true, deviceId: 'd', deviceName: 'n' });
  assert.strictEqual(JSON.parse((await call(L + 'status')).text).isPlaying, true);
  const names = ['{"byName":"tom"}', '{"byName":null}', '{"byName":""}', '', 'null', '{'];
  for (const b of names) assert.strictEqual((await call(L + 'transfer', { method: 'POST', body: b })).text, '{"ok":true}');
  await until(() => ev.length === 1 + names.length);
  assert.deepStrictEqual(ev.slice(1).map((e) => e.p), [{ byName: 'tom' }, {}, {}, {}, {}, {}]);
  assert.strictEqual((await call(L + 'transfer')).status, 404);
  await rpc('continuitySetActive', JSON.stringify({ active: false })); await assert.rejects(call(L + 'ping'));
  await rpc('continuitySetActive', JSON.stringify({ active: true })); assert.strictEqual((await call(L + 'ping')).status, 200);
  await rpc('continuitySetActive', JSON.stringify({ active: false })); ev.close();
});

test('kill switch: only a strict true counts, everything else fails open', async () => {
  const doc = (enabled, mode) => JSON.stringify({ fields: { enabled, mode: mode && { stringValue: mode } } });
  assert.strictEqual(await rpc('killCheck'), null);                                        // 404
  flags.kill = doc({ booleanValue: false }, 'delete'); assert.strictEqual(await rpc('killCheck'), null);
  flags.kill = doc({ booleanValue: true }, 'delete'); assert.strictEqual(await rpc('killCheck'), 'delete');
  flags.kill = doc({ booleanValue: true }, 'other'); assert.strictEqual(await rpc('killCheck'), 'corrupt');
  for (const bad of [doc({ stringValue: 'true' }), doc({ booleanValue: 'true' }), '{}', '', '<html>']) assert.strictEqual(killswitch.parse(bad), null);
  await new Promise((r) => killswitch.check((m) => { assert.strictEqual(m, null); r(); }, 'http://127.0.0.1:1/'));
});

test('stand-alone runner: env settings, a taken fixed port is an error', async () => {
  const free = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const run = (port) => spawn(process.execPath, [path.join(__dirname, '../lib/main.js')], { env: Object.assign({}, process.env, { FLIX_PORT: String(port), FLIX_TOKEN: 'tok', FLIX_DOWNLOADS_DIR: path.join(tmp, 'x', 'downloads') }) });
  const ok = run(free);
  try {
    await until(() => call('http://127.0.0.1:' + free + '/ping').then((r) => r.status === 200, () => false));
    assert.strictEqual((await call('http://127.0.0.1:' + free + '/rpc/deviceName?t=tok', { method: 'POST', body: '[]' })).status, 200);
  } finally { ok.kill(); }
  assert.strictEqual(await new Promise((r) => run(taken).on('exit', r)), 1);
});
