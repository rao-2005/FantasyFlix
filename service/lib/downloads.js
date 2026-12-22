'use strict';
/* Port of Android DownloadBridge: direct files + HLS (segments saved locally with a rewritten VOD playlist). */
var fs = require('fs');
var path = require('path');
var urlmod = require('url');
var http = require('./http');
var policy = require('./policy');

var HLS_PARALLEL = 6, RETRIES = 3, MIN_FREE = 200 * 1024 * 1024;
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
var DEFAULT_REFERER = 'https://nextgencloudfabric.com/';

var rootDir = null;
var emit = function () {};
var jobs = {};

// fs.mkdirSync(..., {recursive}) needs Node 10.12.
function mkdirp(d) {
  if (fs.existsSync(d)) return;
  mkdirp(path.dirname(d));
  try { fs.mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}
function pickDir(candidates) {
  for (var i = 0; i < candidates.length; i++) {
    try { mkdirp(candidates[i]); fs.accessSync(candidates[i], fs.constants.W_OK); return candidates[i]; } catch (e) {}
  }
  return null;
}
function init(candidates, emitFn) {
  emit = emitFn;
  rootDir = pickDir(candidates);
  if (!rootDir) throw new Error('No writable downloads directory');
  return rootDir;
}
function getDir() { return rootDir; }

function sanitize(name) {
  var s = String(name).replace(/[\/\\?%*:|"><]/g, '-').replace(/\s+/g, '_').slice(0, 120).replace(/^\.+/, '').replace(/^[_\- ]+|[_\- ]+$/g, '');
  return s || 'download';
}

function resolveInside(p) {
  if (!p || !rootDir) return null;
  try {
    var root = fs.realpathSync(rootDir);
    var f = path.resolve(String(p).replace(/^file:\/\//, ''));
    var real = fs.existsSync(f) ? fs.realpathSync(f) : f;
    return real.indexOf(root + path.sep) === 0 ? real : null;
  } catch (e) { return null; }
}
function rmrf(p) { try { fs.rmSync ? fs.rmSync(p, { recursive: true, force: true }) : rmOld(p); } catch (e) {} }
function rmOld(p) {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isDirectory()) { fs.readdirSync(p).forEach(function (f) { rmOld(path.join(p, f)); }); fs.rmdirSync(p); } else fs.unlinkSync(p);
}

function checkExists(p) { var f = resolveInside(p); return !!f && fs.existsSync(f); }
function deleteFile(p) {
  var f = resolveInside(p);
  if (!f) return { success: false, error: 'Path outside downloads' };
  try {
    var root = fs.realpathSync(rootDir);
    var target = (path.basename(f) === 'index.m3u8' && path.dirname(f) !== root) ? path.dirname(f) : f;
    rmrf(target);
    var base = path.basename(target).replace(/\.[^.]*$/, '');
    ['vtt', 'srt'].forEach(function (ext) { try { fs.unlinkSync(path.join(path.dirname(target), base + '.' + ext)); } catch (e) {} });
    return { success: true };
  } catch (e) { return { success: false, error: e.message || 'Delete failed' }; }
}

// ── helpers ──
function Smoother() {
  var samples = [], last = 0;
  return { update: function (bytes) {
    var now = Date.now(); samples.push([now, bytes]);
    while (samples.length > 2 && now - samples[0][0] > 6000) samples.shift();
    var dt = (now - samples[0][0]) / 1000, delta = bytes - samples[0][1];
    if (dt >= 0.5 && delta > 0) last = delta / dt;
    return last;
  } };
}
function Cancelled() { var e = new Error('Download cancelled'); e.cancelled = true; return e; }

function forget(list, x) { var i = list.indexOf(x); if (i >= 0) list.splice(i, 1); }
function abortAll(job) {
  job.reqs.slice().forEach(function (r) { r.destroy(); });
  job.outs.slice().forEach(function (o) { try { o.destroy(); } catch (e) {} });
}

function newReq(job, url, referer, cb, extraHeaders, hops) {
  var headers = { 'User-Agent': UA, Referer: referer, 'Accept-Encoding': 'identity' };
  Object.keys(extraHeaders || {}).forEach(function (k) { headers[k] = extraHeaders[k]; });
  var r = http.raw(url, { headers: headers, timeout: 60000 }, function (err, res) {
    if (err) { forget(job.reqs, r); return cb(err); }
    var next = http.redirectOf(res, url);
    if (next) {
      res.resume(); forget(job.reqs, r);
      if ((hops || 0) >= http.MAX_REDIRECTS) return cb(new Error('too many redirects'));
      return newReq(job, next, referer, cb, extraHeaders, (hops || 0) + 1);
    }
    res.on('close', function () { forget(job.reqs, r); });
    cb(null, res);
  });
  job.reqs.push(r);
  if (job.cancelled) r.destroy();
  return r;
}
function fetchText(job, url, referer, cb) {
  newReq(job, url, referer, function (err, res) {
    if (err) return cb(err);
    if (res.statusCode < 200 || res.statusCode > 299) { res.resume(); return cb(new Error('HTTP ' + res.statusCode + ' loading playlist')); }
    var c = [], broken = false;
    http.onBroken(res, function (e) { broken = true; cb(e); });
    res.on('data', function (d) { c.push(d); });
    res.on('end', function () { if (!broken) cb(null, Buffer.concat(c).toString('utf8')); });
  });
}
function download(job, url, referer, file, onBytes, cb) {
  var tmp = file + '.part', got = 0, tries = 0;
  (function attempt() {
    if (job.cancelled || job.failed) return cb(Cancelled());
    got = 0;
    var over = false;   // this attempt has ended: a broken transfer reports itself more than once
    newReq(job, url, referer, function (err, res) {
      function retry(e) {
        if (over) return;
        over = true;
        onBytes(-got);
        if (job.cancelled || job.failed) return cb(Cancelled());
        if (++tries >= RETRIES) return cb(e);
        setTimeout(attempt, 400 * tries);
      }
      if (err) return retry(err);
      if (res.statusCode < 200 || res.statusCode > 299) { res.resume(); return retry(new Error('HTTP ' + res.statusCode + ' for ' + path.basename(file))); }
      var out = fs.createWriteStream(tmp);
      job.outs.push(out);
      http.onBroken(res, function (e) { out.destroy(); retry(e); });
      res.on('data', function (d) { if (!over) { got += d.length; onBytes(d.length); } });
      res.pipe(out);
      out.on('error', function (e) { res.destroy(); retry(e); });
      out.on('close', function () { forget(job.outs, out); });
      out.on('finish', function () {
        if (over) return;
        try { fs.renameSync(tmp, file); } catch (e) { return retry(e); }
        over = true;
        cb(null);
      });
    });
  })();
}

var ATTR_RE = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
function parseAttrs(s) { var m, o = {}; ATTR_RE.lastIndex = 0; while ((m = ATTR_RE.exec(s))) o[m[1]] = m[2]; return o; }
function unq(v) { return v == null ? null : String(v).trim().replace(/^"|"$/g, ''); }
function extOf(u, d) { var e = (urlmod.parse(u).pathname || '').split('.').pop().toLowerCase(); return /^[a-z0-9]{1,5}$/.test(e) ? e : d; }

function pickVariant(master) {
  var lines = master.split(/\r?\n/), best = null, bestBw = -1;
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i].trim();
    if (l.indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
    var a = parseAttrs(l.slice(l.indexOf(':') + 1)), j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j][0] === '#')) j++;
    if (j >= lines.length) continue;
    var bw = Number(a['AVERAGE-BANDWIDTH'] || a['BANDWIDTH']) || 0;
    if (bw > bestBw) { bestBw = bw; best = { attrs: a, uri: lines[j].trim() }; }
    i = j;
  }
  return best;
}
function pickAudio(master, group) {
  var c = master.split(/\r?\n/).map(function (l) { return l.trim(); })
    .filter(function (l) { return l.indexOf('#EXT-X-MEDIA:') === 0; })
    .map(function (l) { return parseAttrs(l.slice(l.indexOf(':') + 1)); })
    .filter(function (a) { return unq(a.TYPE) === 'AUDIO' && unq(a['GROUP-ID']) === group && a.URI; });
  for (var i = 0; i < c.length; i++) if (unq(c[i].DEFAULT) === 'YES') return c[i];
  return c[0] || null;
}
function rewrite(text, base, prefix, dir) {
  var out = [], fetches = [], shared = {}, seg = 0, key = 0, map = 0, sawEnd = false;
  function uriAttr(line, kind, ext, counter) {
    return line.replace(/URI="([^"]*)"/, function (m, raw) {
      if (/^data:/.test(raw) || (raw.indexOf('://') !== -1 && !/^http/.test(raw))) return m;
      var abs = urlmod.resolve(base, raw);
      if (!shared[abs]) { var name = prefix + kind + counter() + '.' + ext; fetches.push({ url: abs, file: path.join(dir, name) }); shared[abs] = name; }
      return 'URI="' + shared[abs] + '"';
    });
  }
  text.split(/\r?\n/).forEach(function (raw) {
    var line = raw.trim();
    if (!line) return;
    if (line.indexOf('#EXT-X-BYTERANGE') === 0) throw new Error('Unsupported HLS (byte-range segments)');
    if (line.indexOf('#EXT-X-PLAYLIST-TYPE') === 0) return;
    if (line.indexOf('#EXT-X-KEY') === 0) return out.push(uriAttr(line, 'key', 'bin', function () { return key++; }));
    if (line.indexOf('#EXT-X-MAP') === 0) {
      if (line.indexOf('BYTERANGE') !== -1) throw new Error('Unsupported HLS (byte-range init)');
      return out.push(uriAttr(line, 'init', 'mp4', function () { return map++; }));
    }
    if (line.indexOf('#EXT-X-ENDLIST') === 0) { sawEnd = true; return out.push(line); }
    if (line[0] === '#') return out.push(line);
    var abs = urlmod.resolve(base, line), idx = String(seg++); while (idx.length < 6) idx = '0' + idx;
    var name = prefix + idx + '.' + extOf(abs, 'ts');
    fetches.push({ url: abs, file: path.join(dir, name) });
    out.push(name);
  });
  var body = out.join('\n') + '\n';
  body = body.indexOf('#EXTM3U') === 0 ? '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n' + body.replace(/^#EXTM3U\n?/, '') : '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n' + body;
  if (!sawEnd) body += '#EXT-X-ENDLIST\n';
  return { text: body, fetches: fetches };
}
function localMaster(inf, audio) {
  var name = (audio && unq(audio.NAME) || 'Audio').replace(/"/g, ''), lang = audio && unq(audio.LANGUAGE);
  var s = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="' + name + '",DEFAULT=YES,AUTOSELECT=YES' + (lang ? ',LANGUAGE="' + lang + '"' : '') + ',URI="audio.m3u8"\n';
  var attrs = {};
  Object.keys(inf || {}).forEach(function (k) { if (k !== 'AUDIO' && k !== 'SUBTITLES' && k !== 'CLOSED-CAPTIONS') attrs[k] = inf[k]; });
  if (!attrs.BANDWIDTH) attrs.BANDWIDTH = '2000000';
  attrs.AUDIO = '"aud"';
  return s + '#EXT-X-STREAM-INF:' + Object.keys(attrs).map(function (k) { return k + '=' + attrs[k]; }).join(',') + '\nvideo.m3u8\n';
}

function progress(key, o) { o.key = key; emit('download:progress', o); }
function result(key, success, localPath, error) {
  var o = { key: key, success: success }; if (localPath) o.localPath = localPath; if (error) o.error = error;
  emit('download:result', o);
}

function freeBytes(dir) {
  try { var s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch (e) { return Infinity; }
}

function runPool(items, n, worker, cb) {
  var i = 0, active = 0, failed = false, finished = 0;
  function next() {
    if (failed) return;
    if (finished === items.length) return cb(null);
    while (active < n && i < items.length) {
      active++;
      (function (item) {
        worker(item, function (err) {
          active--; finished++;
          if (err && !failed) { failed = true; return cb(err); }
          next();
        });
      })(items[i++]);
    }
  }
  if (!items.length) return cb(null);
  next();
}

function downloadHls(job, p, folder, cb) {
  fetchText(job, p.streamUrl, p.referer, function (err, rootText) {
    if (err) return cb(err);
    function proceed(videoUrl, videoText, audioUrl, inf, audioMedia) {
      var vrw, arw;
      try { vrw = rewrite(videoText, videoUrl, 'v_', folder); } catch (e) { return cb(e); }
      function go() {
        var all = vrw.fetches.concat(arw ? arw.fetches : []);
        if (!all.length) return cb(new Error('HLS playlist contains no segments'));
        var bytes = 0, done = 0, lastEmit = 0, smooth = Smoother(), locked = 0;
        function report(force) {
          var now = Date.now(); if (!force && now - lastEmit < 500) return; lastEmit = now;
          var pr = Math.min(done * 100 / all.length, 99);
          if (pr > 5 && bytes > 0 && !locked) locked = Math.floor(bytes / (pr / 100));
          progress(p.key, { status: 'downloading', progress: pr, downloadedBytes: bytes, totalBytes: locked, speed: smooth.update(bytes), providerName: p.providerName });
        }
        runPool(all, HLS_PARALLEL, function (item, d) {
          download(job, item.url, p.referer, item.file, function (n) { bytes += n; }, function (e) { if (!e) { done++; report(false); } d(e); });
        }, function (e) {
          if (e) { job.failed = true; abortAll(job); return cb(e); }   // one segment failed for good: stop the others
          try {
            if (arw) {
              fs.writeFileSync(path.join(folder, 'video.m3u8'), vrw.text);
              fs.writeFileSync(path.join(folder, 'audio.m3u8'), arw.text);
              fs.writeFileSync(path.join(folder, 'index.m3u8'), localMaster(inf, audioMedia));
            } else fs.writeFileSync(path.join(folder, 'index.m3u8'), vrw.text);
          } catch (we) { return cb(we); }
          cb(null);
        });
      }
      if (!audioUrl) return go();
      fetchText(job, audioUrl, p.referer, function (e, at) {
        if (e) return cb(e);
        try { arw = rewrite(at, audioUrl, 'a_', folder); } catch (re) { return cb(re); }
        go();
      });
    }
    if (rootText.indexOf('#EXT-X-STREAM-INF') !== -1) {
      var v = pickVariant(rootText);
      if (!v) return cb(new Error('HLS master playlist has no variants'));
      var videoUrl = urlmod.resolve(p.streamUrl, v.uri);
      return fetchText(job, videoUrl, p.referer, function (e, vt) {
        if (e) return cb(e);
        var group = unq(v.attrs.AUDIO), audioUrl = null, media = null;
        if (group) { media = pickAudio(rootText, group); if (media && unq(media.URI)) audioUrl = urlmod.resolve(p.streamUrl, unq(media.URI)); }
        proceed(videoUrl, vt, audioUrl, v.attrs, media);
      });
    }
    proceed(p.streamUrl, rootText, null, null, null);
  });
}

function downloadDirect(job, p, out, cb) {
  var smooth = Smoother(), lastEmit = 0, got = 0;
  newReq(job, p.streamUrl, p.referer, function (err, res) {
    if (err) return cb(err);
    if (res.statusCode < 200 || res.statusCode > 299) { res.resume(); return cb(new Error('HTTP ' + res.statusCode)); }
    var total = Number(res.headers['content-length']) || 0;
    if (total && total + MIN_FREE > freeBytes(path.dirname(out))) { res.destroy(); return cb(new Error('Not enough storage space on this device')); }
    var ws = fs.createWriteStream(out), over = false; job.outs.push(ws);
    function end(e) { if (over) return; over = true; cb(e); }
    http.onBroken(res, function (e) { ws.destroy(); end(e); });
    res.on('data', function (d) {
      got += d.length;
      var now = Date.now();
      if (!over && now - lastEmit >= 500) {
        lastEmit = now;
        progress(p.key, { status: 'downloading', progress: Math.min(total ? got * 100 / total : 0, 99), downloadedBytes: got, totalBytes: total, speed: smooth.update(got), providerName: p.providerName });
      }
    });
    res.pipe(ws);
    ws.on('error', function (e) { res.destroy(); end(e); });
    ws.on('finish', function () { end(job.cancelled ? Cancelled() : total && got !== total ? new Error('Download incomplete') : null); });
  });
}

function downloadSubtitle(url, dir, base, cb) {
  var ext = /\.srt(\?|$)/.test(url) ? 'srt' : 'vtt';
  http.fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 15000 }, function (err, r) {
    if (err || r.status < 200 || r.status > 299) return cb(null);
    var f = path.join(dir, base + '.' + ext);
    try { fs.writeFileSync(f, r.body); cb(f); } catch (e) { cb(null); }
  });
}

function sniffHls(job, p, cb) {
  if (/\.(mp4|mkv|webm)(\?|$)/.test(p.streamUrl)) return cb(false);
  newReq(job, p.streamUrl, p.referer, function (err, res) {
    if (err) return cb(false);
    var ct = String(res.headers['content-type'] || '').toLowerCase();
    res.destroy(); cb(ct.indexOf('mpegurl') !== -1);
  });
}
function looksLikeHls(u) { return u.indexOf('.m3u8') !== -1 || u.indexOf('/playlist/') !== -1 || u.indexOf('/hls/') !== -1; }

function start(params) {
  params = params || {};
  function str(k) { var v = params[k]; return v == null || String(v).trim() === '' ? null : String(v).trim(); }
  var key = str('key'), url = str('streamUrl');
  if (!key) return { success: false, error: 'Missing download key' };
  if (!url) return { success: false, error: 'Missing stream URL' };
  var p = { key: key, title: str('title') || 'download', streamUrl: url, subtitleUrl: str('subtitleUrl'), referer: str('referer') || DEFAULT_REFERER, filename: str('filename'), providerName: str('providerName') || 'Unknown' };
  if (jobs[key]) cancelJob(jobs[key]);
  var job = { key: key, cancelled: false, failed: false, reqs: [], outs: [], partial: null };
  jobs[key] = job;
  setImmediate(function () { run(job, p); });
  return { accepted: true };
}
function cancelJob(job) {
  job.cancelled = true;
  abortAll(job);
}
function cancel(key) {
  var job = jobs[key];
  if (!job) return { success: false, error: 'No active download found' };
  delete jobs[key]; cancelJob(job); return { success: true };
}
function run(job, p) {
  progress(p.key, { status: 'downloading', progress: 0, providerName: p.providerName });
  var safe = sanitize(p.filename || p.title);
  var over = false;
  function fail(e) {
    if (over) return;
    over = true;
    if (jobs[p.key] && jobs[p.key] !== job) return; // superseded
    if (job.partial) rmrf(job.partial);
    delete jobs[p.key];
    var cancelled = job.cancelled || (e && e.cancelled);
    if (cancelled) { progress(p.key, { status: 'cancelled', progress: 0 }); return result(p.key, false, null, 'Download cancelled'); }
    var msg = (e && e.message) || 'Download failed';
    progress(p.key, { status: 'error', error: msg }); result(p.key, false, null, msg);
  }
  function ok(localPath, sub) {
    if (job.cancelled) return fail(Cancelled());
    over = true;
    delete jobs[p.key];
    progress(p.key, { status: 'completed', progress: 100, localPath: localPath, subtitlePath: sub || null, providerName: p.providerName });
    result(p.key, true, localPath);
  }
  var proceed = function (isHls) {
    if (isHls) {
      var folder = path.join(rootDir, safe);
      rmrf(folder);
      try { mkdirp(folder); } catch (e) { return fail(new Error('Cannot create download folder')); }
      job.partial = folder;
      downloadHls(job, p, folder, function (e) {
        if (e) return fail(e);
        var local = path.join(folder, 'index.m3u8');
        if (!p.subtitleUrl) return ok(local, null);
        downloadSubtitle(p.subtitleUrl, folder, 'subtitle', function (sf) { ok(local, sf); });
      });
    } else {
      var m = /\.(mp4|mkv|webm)/.exec(p.streamUrl), outFile = path.join(rootDir, safe + '.' + (m ? m[1] : 'mp4'));
      job.partial = outFile;
      downloadDirect(job, p, outFile, function (e) {
        if (e) return fail(e);
        if (!p.subtitleUrl) return ok(outFile, null);
        downloadSubtitle(p.subtitleUrl, rootDir, safe, function (sf) { ok(outFile, sf); });
      });
    }
  };
  if (looksLikeHls(p.streamUrl)) proceed(true);
  else sniffHls(job, p, proceed);
}

// ── serving /downloads/<rel> with Range ──
var MIME = { m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', mp4: 'video/mp4', m4s: 'video/mp4', m4v: 'video/mp4', m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', webm: 'video/webm', mkv: 'video/x-matroska', vtt: 'text/vtt', srt: 'application/x-subrip' };
function serve(req, res, rel, cors) {
  var h = Object.assign({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }, cors);
  var file;
  try { file = path.resolve(rootDir, decodeURIComponent(rel)); } catch (e) { res.writeHead(404, h); return res.end(); }
  var root = path.resolve(rootDir);
  if (file.indexOf(root + path.sep) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, h); return res.end(); }
  var len = fs.statSync(file).size, mime = MIME[(file.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
  h['Content-Type'] = mime;
  var range = req.headers.range, start = 0, end = len - 1, code = 200;
  if (range && /^bytes=/.test(range)) {
    var spec = range.slice(6).split(',')[0].trim(), a = spec.split('-')[0].trim(), b = (spec.split('-')[1] || '').trim();
    if (!a) { var n = Number(b); if (!(n > 0)) { h['Content-Range'] = 'bytes */' + len; res.writeHead(416, h); return res.end(); } start = Math.max(0, len - n); }
    else { start = Number(a); if (!isFinite(start)) { h['Content-Range'] = 'bytes */' + len; res.writeHead(416, h); return res.end(); } if (b && isFinite(Number(b))) end = Math.min(Number(b), len - 1); }
    if (start >= len || start > end) { h['Content-Range'] = 'bytes */' + len; res.writeHead(416, h); return res.end(); }
    h['Content-Range'] = 'bytes ' + start + '-' + end + '/' + len; code = 206;
  }
  h['Content-Length'] = end - start + 1;
  res.writeHead(code, h);
  if (req.method === 'HEAD' || !len) return res.end();
  var rs = fs.createReadStream(file, { start: start, end: end });
  rs.on('error', function () { res.destroy(); });
  rs.pipe(res); res.on('close', function () { rs.destroy(); });
}

function busy() { return Object.keys(jobs).length > 0; }

module.exports = { init: init, busy: busy, mkdirp: mkdirp, getDir: getDir, start: start, cancel: cancel, checkExists: checkExists, deleteFile: deleteFile, serve: serve };
