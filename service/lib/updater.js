'use strict';
/* In-app updates: GitHub Releases check, .ipk download, install through the TV's dev-mode installer. */
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var hc = require('./http');

var OWNER = 'rao-2005', REPO = 'FantasyFlix-webOS-Releases';
var state = {
  status: 'idle', currentVersion: '0.0.0', latestVersion: null, releaseNotes: null, releaseUrl: null,
  progress: null, error: null, lastCheckedAt: null, autoCheck: true, installMode: 'auto', manualReason: null,
  platform: 'webos', isDev: false
};
var emit = function () {}, lunaCall = null, appId = 'app.fantasyflix.webos', pendingUrl = null, ipkFile = null;

function init(o) {
  emit = o.emit; lunaCall = o.lunaCall || null; state.currentVersion = o.version; appId = o.appId || appId;
  if (!lunaCall) { state.installMode = 'manual'; state.manualReason = 'Install is only available on the TV (Developer Mode).'; }
}
function patch(p) { Object.keys(p).forEach(function (k) { state[k] = p[k]; }); emit('update:state', state); }
function json() { return JSON.stringify(state); }

function isNewer(remote, local) {
  var r = String(remote).split(/[.-]/).map(Number).filter(isFinite), l = String(local).split(/[.-]/).map(Number).filter(isFinite);
  for (var i = 0; i < Math.max(r.length, l.length); i++) { var a = r[i] || 0, b = l[i] || 0; if (a !== b) return a > b; }
  return false;
}

function check() {
  patch({ status: 'checking', error: null });
  hc.fetch('https://api.github.com/repos/' + OWNER + '/' + REPO + '/releases/latest', {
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
  if (!pendingUrl) { patch({ status: 'error', error: 'No update to download' }); return json(); }
  patch({ status: 'downloading' });
  var file = path.join(os.tmpdir(), 'FantasyFlixWebOS-update.ipk');
  try { fs.unlinkSync(file); } catch (e) {}
  (function get(url, hops) {
    hc.raw(url, { headers: { 'User-Agent': 'FantasyFlixWebOS', 'Accept-Encoding': 'identity' }, timeout: 60000 }, function (err, res) {
      if (err) return patch({ status: 'error', error: err.message, progress: null });
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 6) { res.resume(); return get(require('url').resolve(url, res.headers.location), hops + 1); }
      if (res.statusCode !== 200) { res.resume(); return patch({ status: 'error', error: 'HTTP ' + res.statusCode, progress: null }); }
      var total = Number(res.headers['content-length']) || 0, got = 0, t0 = Date.now(), last = 0, out = fs.createWriteStream(file);
      res.on('data', function (d) {
        got += d.length; var now = Date.now();
        if (now - last > 300) { last = now; patch({ progress: { percent: total ? got * 100 / total : 0, transferred: got, total: total, bytesPerSecond: got / Math.max(0.001, (now - t0) / 1000) } }); }
      });
      res.pipe(out);
      out.on('finish', function () { ipkFile = file; patch({ status: 'ready', progress: null }); });
      out.on('error', function (e) { patch({ status: 'error', error: e.message, progress: null }); });
    });
  })(pendingUrl, 0);
  return json();
}

function install() {
  if (!ipkFile) return JSON.stringify({ ok: false, error: 'No update downloaded' });
  if (!lunaCall) return JSON.stringify({ ok: false, error: 'Install is only available on the TV' });
  patch({ status: 'installing' });
  lunaCall('luna://com.webos.appInstallService/dev/install', { id: appId, ipkUrl: ipkFile, subscribe: true }, function (resp) {
    var d = String((resp && resp.details && resp.details.state) || (resp && resp.statusValue) || '');
    if (resp && resp.returnValue === false) return patch({ status: 'error', error: resp.errorText || 'Install failed (is Developer Mode on?)' });
    if (/installed|success/i.test(d) || (resp && resp.details && resp.details.progress === 100)) patch({ status: 'ready', error: null });
  });
  return JSON.stringify({ ok: true });
}
function postpone() { return json(); }
function setAutoCheck(b) { patch({ autoCheck: !!b }); return json(); }

module.exports = { init: init, stateJson: json, check: check, download: download, install: install, postpone: postpone, setAutoCheck: setAutoCheck };
