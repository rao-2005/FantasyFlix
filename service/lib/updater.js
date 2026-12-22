'use strict';
/* In-app updates: GitHub Releases check, .ipk download, install through the TV's dev-mode installer. */
var fs = require('fs');
var os = require('os');
var path = require('path');
var hc = require('./http');

var OWNER = 'rao-2005', REPO = 'FantasyFlix-webOS-Releases';
var state = {
  status: 'idle', currentVersion: '0.0.0', latestVersion: null, releaseNotes: null, releaseUrl: null,
  progress: null, error: null, lastCheckedAt: null, autoCheck: true, installMode: 'auto', manualReason: null,
  platform: 'webos', isDev: false
};
var emit = function () {}, lunaWatch = null, appId = 'app.fantasyflix.webos', pendingUrl = null, ipkFile = null, dir = os.tmpdir();
var releasesUrl = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/releases/latest';

function init(o) {
  emit = o.emit; lunaWatch = o.lunaWatch || null; state.currentVersion = o.version; appId = o.appId || appId;
  dir = o.dir || dir; releasesUrl = o.releasesUrl || releasesUrl;
  if (!lunaWatch) { state.installMode = 'manual'; state.manualReason = 'Install is only available on the TV (Developer Mode).'; }
}
function patch(p) { Object.keys(p).forEach(function (k) { state[k] = p[k]; }); emit('update:state', state); }
function is() { return Array.prototype.indexOf.call(arguments, state.status) >= 0; }
function json() { return JSON.stringify(state); }

function isNewer(remote, local) {
  var r = String(remote).split(/[.-]/).map(Number).filter(isFinite), l = String(local).split(/[.-]/).map(Number).filter(isFinite);
  for (var i = 0; i < Math.max(r.length, l.length); i++) { var a = r[i] || 0, b = l[i] || 0; if (a !== b) return a > b; }
  return false;
}

function check() {
  // A check must not throw away a running or finished download (it reset the state to "available").
  if (is('checking', 'downloading', 'ready')) return json();
  patch({ status: 'checking', error: null });
  hc.fetch(releasesUrl, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'FantasyFlixWebOS' }, timeout: 15000
  }, function (err, r) {
    var now = Date.now();
    if (err) return patch({ status: 'error', error: err.message || 'Update check failed', lastCheckedAt: now });
    if (r.status === 404) return patch({ status: 'up-to-date', lastCheckedAt: now });
    if (r.status < 200 || r.status > 299) return patch({ status: 'error', error: 'GitHub check failed (' + r.status + ')', lastCheckedAt: now });
    var j; try { j = JSON.parse(r.body.toString('utf8')); } catch (e) { return patch({ status: 'error', error: 'Bad release data', lastCheckedAt: now }); }
    var tag = String(j.tag_name || '').replace(/^v/, ''), ipk = null;
    (j.assets || []).forEach(function (a) { if (!ipk && /\.ipk$/i.test(a.name || '') && a.browser_download_url) ipk = a.browser_download_url; });
    var newer = tag && isNewer(tag, state.currentVersion);
    pendingUrl = ipk;
    patch({ lastCheckedAt: now, latestVersion: tag || null, releaseNotes: j.body || null, releaseUrl: j.html_url || null, status: newer && ipk ? 'available' : 'up-to-date' });
  });
  return json();
}

function download() {
  if (is('downloading', 'ready')) return json();
  if (!pendingUrl) { patch({ status: 'error', error: 'No update to download' }); return json(); }
  patch({ status: 'downloading', error: null, progress: null });
  // Not the OS temp dir: the service runs in a jail and the TV's installer cannot see its /tmp.
  var file = path.join(dir, 'FantasyFlixWebOS-update.ipk'), over = false;
  function fail(e) { if (over) return; over = true; try { fs.unlinkSync(file); } catch (x) {} patch({ status: 'error', error: e.message || 'Download failed', progress: null }); }
  try { fs.unlinkSync(file); } catch (e) {}
  (function get(url, hops) {
    hc.raw(url, { headers: { 'User-Agent': 'FantasyFlixWebOS', 'Accept-Encoding': 'identity' }, timeout: 60000 }, function (err, res) {
      if (err) return fail(err);
      var next = hc.redirectOf(res, url);
      if (next) { res.resume(); return hops < hc.MAX_REDIRECTS ? get(next, hops + 1) : fail(new Error('too many redirects')); }
      if (res.statusCode !== 200) { res.resume(); return fail(new Error('HTTP ' + res.statusCode)); }
      var total = Number(res.headers['content-length']) || 0, got = 0, t0 = Date.now(), last = 0, out = fs.createWriteStream(file);
      hc.onBroken(res, function (e) { out.destroy(); fail(e); });
      res.on('data', function (d) {
        got += d.length; var now = Date.now();
        if (!over && now - last > 300) { last = now; patch({ progress: { percent: total ? got * 100 / total : 0, transferred: got, total: total, bytesPerSecond: got / Math.max(0.001, (now - t0) / 1000) } }); }
      });
      res.pipe(out);
      out.on('finish', function () {
        if (over) return;
        if (total && got !== total) return fail(new Error('Download incomplete'));
        over = true; ipkFile = file; patch({ status: 'ready', progress: null });
      });
      out.on('error', function (e) { res.destroy(); fail(e); });
    });
  })(pendingUrl, 0);
  return json();
}

/**
 * Hand the .ipk to the TV's installer. cb(json) with its first answer, because that is where a TV
 * without Developer Mode refuses; it never waits longer than 1.5 s (the page is blocked meanwhile).
 * The state stays 'ready', as on Android, so the user can press Install again.
 */
function install(cb) {
  if (!ipkFile || !fs.existsSync(ipkFile)) {
    if (is('ready')) { ipkFile = null; patch({ status: pendingUrl ? 'available' : 'idle' }); }
    return cb(JSON.stringify({ ok: false, error: 'No update downloaded' }));
  }
  if (!lunaWatch) return cb(JSON.stringify({ ok: false, error: 'Install is only available on the TV' }));
  var answered = false;
  function answer(o) { if (answered) return; answered = true; clearTimeout(t); cb(JSON.stringify(o)); }
  var t = setTimeout(function () { answer({ ok: true }); }, 1500);
  patch({ error: null });
  lunaWatch('luna://com.webos.appInstallService/dev/install', { id: appId, ipkUrl: ipkFile, subscribe: true }, function (resp) {
    var d = (resp && resp.details) || {};
    var failed = !resp || resp.returnValue === false || /fail|error/i.test(String(d.state || ''));
    if (!failed) return answer({ ok: true });
    var why = (resp && resp.errorText) || d.reason || 'Install failed (is Developer Mode on?)';
    if (answered) patch({ error: why });
    answer({ ok: false, error: why });
  });
}
function busy() { return is('downloading'); }
function postpone() { return json(); }
function setAutoCheck(b) { patch({ autoCheck: !!b }); return json(); }

module.exports = { init: init, stateJson: json, check: check, download: download, install: install, postpone: postpone, setAutoCheck: setAutoCheck, busy: busy };
