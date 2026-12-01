/*
 * FantasyFlix TV — stream extractors (Stage 2).
 *
 * Port of Flix_Win/electron/ipc/{streamExtractor,vidukiExtractor,filmuExtractor}.ts
 * to run inside the Android WebView. Exposes the SAME surface the renderer
 * already calls on desktop:
 *
 *   window.electronAPI.stream.extractStream(params)  -> ExtractedStreamResult
 *   window.electronAPI.stream.fetchSubtitle(url)      -> {success, data|error}
 *   window.electronAPI.vaplayer.extractStream / fetchSubtitle   (legacy aliases)
 *
 * Electron's main-process capabilities are replaced by native helpers on
 * `window.FlixExtract` (see ExtractBridge.kt):
 *   - HTTP with forbidden headers (Referer/Origin/UA) and no CORS  -> httpFetch
 *   - Altcha proof-of-work                                         -> solveAltcha
 *   - activeStreamHosts / hostReferers registry for the stream proxy -> registerStreamHost
 *   - off-screen BrowserWindow network sniffer                     -> sniffEmbed
 * AES-GCM (VidRock) uses WebCrypto; Viduki's WASM runs in the WebView.
 */
(function () {
  'use strict';

  var FE = window.FlixExtract;
  if (!FE) return; // not running inside the TV shell

  var CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  var TMDB_API_KEY = '3bd196029e8addf396cb35cbe1692c7c';
  var VIDROCK_KEY_HEX = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';
  /** Longest a sniff may take to answer: the native queue wait (25s) plus its own 12s run, rounded
   *  up. Deliberately shorter than the renderer's own search deadline, so a lost sniff shows up as
   *  that server failing rather than as the whole search timing out. */
  var SNIFF_CALL_TIMEOUT_MS = 40000;

  var log = {
    info: function () { try { console.log.apply(console, ['[TVExtract]'].concat([].slice.call(arguments))); } catch (e) {} },
    warn: function () { try { console.warn.apply(console, ['[TVExtract]'].concat([].slice.call(arguments))); } catch (e) {} }
  };

  // ── Native callback plumbing: window.__flixEmit('x:<id>', payload) ──────────
  var seq = 0;
  var pending = Object.create(null);
  var prevEmit = window.__flixEmit;
  window.__flixEmit = function (channel, payload) {
    if (typeof channel === 'string' && channel.indexOf('x:') === 0) {
      var id = channel.slice(2);
      var cb = pending[id];
      if (cb) { delete pending[id]; cb(payload); }
      return;
    }
    if (prevEmit) return prevEmit.apply(this, arguments);
  };

  function b64ToBuf(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Persistent across runs (cheap to keep, expensive to rebuild).
  var wasm = null; // {exp, fns}
  var vidoraShared = { wasm: null, session: null, sessionPromise: null };   // Vidora PoW WASM + signed session
  var imdbCache = Object.create(null);     // 'type:tmdbId' -> imdb id ('' = none), shared by every run
  var imdbInFlight = Object.create(null);

  // ── Runs: one "run" = one parallel server race ───────────────────────────────
  var runs = Object.create(null);          // runId -> [ctx]
  var cancelledRuns = Object.create(null); // runId -> true (refuse late work); bounded below
  var cancelledOrder = [];

  function makeCtx(runId) {
    return { runId: runId || null, priority: -1, cancelled: false, cancel: Object.create(null), onCancel: null };
  }

  /** All extractors/helpers below are created per run so every native call and timer they
   *  start belongs to `ctx` and can be aborted by cancelRun(runId). */
  function createEngine(ctx) {
    /** nativeFetch(url, {method, headers, body, timeout, binary}) -> response-like.
     *  Bound to this run's ctx: rejects with Error('cancelled') once the run is cancelled. */
    function nativeFetch(url, opts) {
      opts = opts || {};
      if (ctx.cancelled) return Promise.reject(new Error('cancelled'));
      return new Promise(function (resolve, reject) {
        var id = 'h' + (++seq);
        var timeout = opts.timeout || 15000;
        function cleanup() { delete pending[id]; delete ctx.cancel[id]; clearTimeout(timer); }
        var timer = setTimeout(function () {
          if (pending[id]) { cleanup(); reject(new Error('timeout of ' + timeout + 'ms exceeded')); }
        }, timeout + 4000);
        ctx.cancel[id] = function () { if (pending[id]) { cleanup(); reject(new Error('cancelled')); } };
        pending[id] = function (r) {
          delete ctx.cancel[id];
          clearTimeout(timer);
          if (!r || (r.error && !r.status)) { reject(new Error((r && r.error) || 'Network Error')); return; }
          resolve({
            ok: !!r.ok,
            status: r.status,
            headers: r.headers || {},
            text: function () { return r.body != null ? r.body : ''; },
            json: function () { return JSON.parse(r.body); },
            bytes: function () { return b64ToBuf(r.bodyB64 || ''); },
            arrayBuffer: function () { return b64ToBuf(r.bodyB64 || '').buffer; }
          });
        };
        FE.httpFetch(JSON.stringify({
          url: url,
          method: opts.method || 'GET',
          headers: opts.headers || {},
          body: opts.body == null ? null : opts.body,
          timeoutMs: timeout,
          binary: !!opts.binary,
          runId: ctx.runId || undefined
        }), id);
      });
    }

    /** axios.get-like: throws on non-2xx, auto-parses JSON. */
    function httpGet(url, opts) {
      return nativeFetch(url, opts).then(function (res) {
        if (!res.ok) { var e = new Error('Request failed with status code ' + res.status); e.status = res.status; throw e; }
        var text = res.text();
        var data = text;
        if (!(opts && opts.binary)) {
          try { data = JSON.parse(text); } catch (e) { data = text; }
        }
        return { status: res.status, data: data, res: res };
      });
    }

    function nativeCall(fnName, arg) {
      if (ctx.cancelled) return Promise.resolve(null);
      return new Promise(function (resolve) {
        var id = 'n' + (++seq);
        var timer = null;
        function done(r) {
          if (timer) { clearTimeout(timer); timer = null; }
          delete pending[id];
          delete ctx.cancel[id];
          resolve(r);
        }
        pending[id] = done;
        ctx.cancel[id] = function () { if (pending[id]) done(null); };
        try {
          if (fnName === 'sniffEmbed' && ctx.runId) {
            if (typeof FE.sniffEmbedPrio === 'function') FE.sniffEmbedPrio(arg, id, ctx.runId, ctx.priority);
            else FE.sniffEmbedRun(arg, id, ctx.runId);
          } else if (fnName === 'solveAltcha' && ctx.runId) {
            var o = JSON.parse(arg); o.runId = ctx.runId;
            FE.solveAltcha(JSON.stringify(o), id);
          } else {
            FE[fnName](arg, id);
          }
        } catch (e) { done(null); return; }
        // Last line of defence. The native side answers every sniff now, but this promise is what
        // a whole server's extraction awaits: if a result is ever lost, the server never resolves,
        // the parallel race never finishes, and the viewer watches the search spinner forever.
        if (fnName === 'sniffEmbed') {
          timer = setTimeout(function () {
            if (!pending[id]) return;
            log.warn('Sniff did not answer in ' + SNIFF_CALL_TIMEOUT_MS + 'ms, giving up on it');
            try { FE.cancelSniff && FE.cancelSniff(id); } catch (e) {}
            done(null);
          }, SNIFF_CALL_TIMEOUT_MS);
        }
      });
    }

    function regHost(host, referer) { try { FE.registerStreamHost(host, referer || ''); } catch (e) {} }
    function regUrlHost(u, referer) { try { regHost(new URL(u).host, referer); } catch (e) {} }

    // ── Helpers ─────────────────────────────────────────────────────────────────
    function hexToBytes(hex) {
      var out = new Uint8Array(hex.length / 2);
      for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
      return out;
    }
    function randomHex(len) {
      var a = new Uint8Array(len); crypto.getRandomValues(a);
      var s = ''; for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
      return s;
    }
    function withTimeout(p, ms, fallback) {
      return new Promise(function (resolve) {
        var done = false;
        var t = setTimeout(function () { if (!done) { done = true; resolve(fallback()); } }, ms);
        p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
               function () { if (!done) { done = true; clearTimeout(t); resolve(fallback()); } });
      });
    }

    // ── IMDb id ─────────────────────────────────────────────────────────────────
    // Cached across runs: a parallel race asks for the same id once per server.
    function getImdbId(tmdbId, type) {
      if (!tmdbId || Number(tmdbId) <= 0) return Promise.resolve(undefined);
      var key = type + ':' + tmdbId;
      if (key in imdbCache) return Promise.resolve(imdbCache[key] || undefined);
      if (!imdbInFlight[key]) {
        imdbInFlight[key] = fetchImdbId(tmdbId, type).then(function (id) {
          delete imdbInFlight[key];
          imdbCache[key] = id || '';      // '' caches "no IMDb id" so it is not re-fetched every race
          return id || undefined;
        }, function () { delete imdbInFlight[key]; return undefined; });
      }
      return imdbInFlight[key];
    }
    function fetchImdbId(tmdbId, type) {
      var q = 'api_key=' + TMDB_API_KEY;
      return httpGet('https://tmdb-proxy.rakshakraoemail.workers.dev/3/' + type + '/' + tmdbId + '/external_ids?' + q, { timeout: 3500 })
        .then(function (r) { if (r.data && r.data.imdb_id) return r.data.imdb_id; throw new Error('none'); })
        .catch(function () {
          return httpGet('https://api.themoviedb.org/3/' + type + '/' + tmdbId + '/external_ids?' + q, { timeout: 3500 })
            .then(function (r) { return (r.data && r.data.imdb_id) || undefined; })
            .catch(function () { return undefined; });
        });
    }

    // ── Subtitles ───────────────────────────────────────────────────────────────
    var SUB_LANG = {
      pob: 'Portuguese (BR)', por: 'Portuguese', zho: 'Chinese (Simplified)', zht: 'Chinese (Traditional)',
      fre: 'French', fra: 'French', ger: 'German', deu: 'German', gre: 'Greek', ell: 'Greek', cze: 'Czech', ces: 'Czech',
      baq: 'Basque', eus: 'Basque', per: 'Persian', fas: 'Persian', may: 'Malay', msa: 'Malay', rum: 'Romanian',
      ron: 'Romanian', chi: 'Chinese', ice: 'Icelandic', isl: 'Icelandic', arm: 'Armenian', hye: 'Armenian',
      geo: 'Georgian', kat: 'Georgian', dut: 'Dutch', nld: 'Dutch', slo: 'Slovak', slk: 'Slovak', alb: 'Albanian',
      sqi: 'Albanian', mac: 'Macedonian', mkd: 'Macedonian', bos: 'Bosnian', glg: 'Galician', tgl: 'Tagalog',
      fil: 'Filipino', mal: 'Malayalam', tam: 'Tamil', tel: 'Telugu', kan: 'Kannada', hin: 'Hindi', ben: 'Bengali'
    };
    var displayNames = null;
    try { displayNames = new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) {}

    function resolveSubLang(code) {
      if (!code) return 'Unknown';
      var c = String(code).toLowerCase().trim();
      if (SUB_LANG[c]) return SUB_LANG[c];
      if (displayNames) {
        try { var n = displayNames.of(c); if (n && n.toLowerCase() !== c) return n; } catch (e) {}
      }
      return String(code).toUpperCase();
    }

    function fetchSubtitlesForTitle(p) {
      var result = [];
      var seen = {};
      function push(label, lang, url) {
        var key = label + '-' + url;
        if (seen[key]) return;
        seen[key] = 1;
        result.push({ label: label, lang: lang, url: url });
      }

      if (Array.isArray(p.defaultSubs)) {
        p.defaultSubs.forEach(function (s) {
          var url = s.url || s.file;
          if (!url) return;
          push(s.lang || s.label || 'Subtitles', s.code || s.lang || 'en', url);
        });
      }

      var chain = Promise.resolve();

      if (p.providerId === 'toustream' || (p.embedUrl && p.embedUrl.indexOf('toustream.xyz') !== -1)) {
        chain = chain.then(function () {
          var subApi = p.type === 'tv'
            ? 'https://streams.toustream.xyz/tou/subtitles?id=' + p.tmdbId + '&season=' + (p.season || 1) + '&episode=' + (p.episode || 1)
            : 'https://streams.toustream.xyz/tou/subtitles?id=' + p.tmdbId;
          return httpGet(subApi, { headers: { 'User-Agent': CHROME_UA, Referer: 'https://toustream.xyz/' }, timeout: 4500 })
            .then(function (r) {
              if (Array.isArray(r.data)) r.data.forEach(function (s) {
                var url = s.file || s.url; if (!url) return;
                var label = s.label || 'Subtitles';
                push(label, label.toLowerCase().slice(0, 2), url);
              });
            }).catch(function (e) { log.warn('TouStream subtitles error', e.message); });
        });
      }

      chain = chain.then(function () {
        return p.imdbId || (p.tmdbId ? getImdbId(p.tmdbId, p.type) : undefined);
      }).then(function (imdbId) {
        if (!imdbId) return;
        var fullImdb = String(imdbId).indexOf('tt') === 0 ? imdbId : 'tt' + imdbId;
        var cleanImdb = fullImdb.replace(/^tt/, '');
        var stremioType = p.type === 'tv' ? 'series' : 'movie';
        var stremioId = p.type === 'tv' ? fullImdb + ':' + (p.season || 1) + ':' + (p.episode || 1) : fullImdb;

        return httpGet('https://opensubtitles-v3.strem.io/subtitles/' + stremioType + '/' + stremioId + '.json',
          { headers: { 'User-Agent': CHROME_UA, Accept: 'application/json' }, timeout: 6000 })
          .then(function (r) {
            var list = r.data && r.data.subtitles;
            if (Array.isArray(list)) list.forEach(function (item) {
              if (!item.url) return;
              var langCode = item.lang || 'en';
              var langName = resolveSubLang(langCode);
              var fileName = item.subtitleFileName || item.movieReleaseName || '';
              var isCC = /[-._( ](HI|SDH|CC)[-._) ]/i.test(fileName) || Boolean(item.hi);
              var label = langName + (isCC ? ' (CC)' : '');
              var key = label + '-' + langCode;
              if (seen[key]) return;
              seen[key] = 1;
              result.push({ label: label, lang: langCode, url: item.url });
            });
          }).catch(function (e) { log.warn('OpenSubtitles Stremio error', e.message); })
          .then(function () {
            if (result.length > 0) return;
            var osUrl = p.type === 'tv'
              ? 'https://rest.opensubtitles.org/search/episode-' + (p.episode || 1) + '/imdbid-' + cleanImdb + '/season-' + (p.season || 1)
              : 'https://rest.opensubtitles.org/search/imdbid-' + cleanImdb;
            return httpGet(osUrl, { headers: { 'X-User-Agent': 'trailers.to-UA', Accept: 'application/json' }, timeout: 5000 })
              .then(function (r) {
                if (!Array.isArray(r.data)) return;
                r.data.forEach(function (item) {
                  var link = item.SubDownloadLink; if (!link) return;
                  var m = link.match(/\/vrf-([a-f0-9]+)\/(?:filead|file)\/(\d+)/i); if (!m) return;
                  var langName = item.LanguageName || item.SubLanguageID || 'Unknown';
                  var isCC = item.SubHearingImpaired === '1' || item.SubHearingImpaired === 1;
                  var label = langName + (isCC ? ' (CC)' : '');
                  var key = label + '-' + item.SubLanguageID;
                  if (seen[key]) return;
                  seen[key] = 1;
                  result.push({
                    label: label, lang: item.ISO639 || item.SubLanguageID || 'en',
                    url: 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/' + m[2]
                  });
                });
              }).catch(function (e) { log.warn('Legacy OpenSubtitles error', e.message); });
          });
      });

      return chain.then(function () {
        result.sort(function (a, b) {
          var ae = a.label.indexOf('English') === 0, be = b.label.indexOf('English') === 0;
          if (ae && !be) return -1;
          if (!ae && be) return 1;
          return a.label.localeCompare(b.label);
        });
        return result;
      });
    }

    function mapDefaultSubs(defaultSubs) {
      return (defaultSubs || []).map(function (s) {
        return { label: s.lang || s.label || 'Subtitles', lang: s.code || s.lang || 'en', url: s.url || s.file || '' };
      }).filter(function (s) { return Boolean(s.url); });
    }

    // ── VidRock AES-256-GCM (WebCrypto) ─────────────────────────────────────────
    var vidrockKeyPromise = null;
    function vidrockKey() {
      if (!vidrockKeyPromise) {
        vidrockKeyPromise = crypto.subtle.importKey('raw', hexToBytes(VIDROCK_KEY_HEX), { name: 'AES-GCM' }, false, ['decrypt']);
      }
      return vidrockKeyPromise;
    }
    function decryptVidRock(ciphertext) {
      var b64 = ciphertext.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var buf = b64ToBuf(b64);
      if (buf.length < 28) return Promise.reject(new Error('Ciphertext too short'));
      var iv = buf.subarray(0, 12);
      var ctAndTag = buf.subarray(12); // encrypted || 16-byte tag, as WebCrypto expects
      return vidrockKey().then(function (key) {
        return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ctAndTag);
      }).then(function (plain) { return new TextDecoder().decode(plain); });
    }

    // ── Viduki (WASM + Altcha) ──────────────────────────────────────────────────
    var VID_MAIN = 'https://viduki.net';
    var VID_API = 'https://multilang-api.viduki.net';
    // (wasm cache lives at module level so a race does not re-download it per run)

    function getWasm() {
      if (wasm) return Promise.resolve(wasm);
      if (typeof WebAssembly === 'undefined') return Promise.reject(new Error('WebAssembly not supported'));
      return nativeFetch(VID_MAIN + '/makima-manifest.json', { headers: { 'User-Agent': CHROME_UA, Referer: VID_MAIN + '/' } })
        .then(function (r) {
          if (!r.ok) throw new Error('Failed to load manifest: ' + r.status);
          var manifest = r.json();
          var wasmUrl = manifest.url.indexOf('http') === 0 ? manifest.url : VID_MAIN + manifest.url;
          return nativeFetch(wasmUrl, { headers: { 'User-Agent': CHROME_UA, Referer: VID_MAIN + '/' }, binary: true, timeout: 30000 })
            .then(function (w) {
              if (!w.ok) throw new Error('Failed to load wasm: ' + w.status);
              return WebAssembly.instantiate(w.arrayBuffer(), { env: { abort: function () { throw new Error('wasm abort'); } } });
            }).then(function (res) {
              wasm = { exp: res.instance.exports, fns: manifest.exports };
              return wasm;
            });
        });
    }
    function writeBytes(exp, fns, bytes) {
      var ptr = exp[fns.alloc](bytes.length);
      for (var i = 0; i < bytes.length; i++) exp[fns.writeByte](ptr, i, bytes[i]);
      return ptr;
    }
    function readBytes(exp, fns, ptr, len) {
      var out = new Uint8Array(len);
      for (var i = 0; i < len; i++) out[i] = exp[fns.readByte](ptr, i);
      return out;
    }
    function vidHeaders(extra) {
      var h = { Accept: 'application/json', Referer: VID_MAIN + '/', Origin: VID_MAIN, 'User-Agent': CHROME_UA };
      for (var k in extra) h[k] = extra[k];
      return h;
    }
    function getAltcha() {
      return nativeFetch(VID_API + '/altcha-challenge', { headers: vidHeaders({}) }).then(function (r) {
        if (!r.ok) throw new Error('Altcha challenge error: ' + r.status);
        var ch = r.json();
        return nativeCall('solveAltcha', JSON.stringify(ch)).then(function (sol) {
          if (!sol || sol.number == null || sol.number < 0) throw new Error('Could not solve Altcha challenge');
          var payload = {
            algorithm: ch.algorithm || 'SHA-256', challenge: ch.challenge, number: sol.number,
            salt: ch.salt, signature: ch.signature, took: 10
          };
          return btoa(JSON.stringify(payload));
        });
      });
    }

    function extractViduki(p) {
      var tmdbId = p.tmdbId, imdbId = p.imdbId, type = p.type, season = p.season || 1, episode = p.episode || 1;
      var wasmCtx, nonce;
      return getWasm().then(function (w) {
        wasmCtx = w;
        return getAltcha();
      }).then(function (altcha) {
        return nativeFetch(VID_API + '/bootstrap', { headers: vidHeaders({ 'X-Altcha': altcha }) });
      }).then(function (boot) {
        if (!boot.ok) throw new Error('Bootstrap failed: ' + boot.status);
        nonce = boot.json().n;
        if (!nonce) throw new Error('No nonce from bootstrap');
        return getAltcha();
      }).then(function (pepperAltcha) {
        return nativeFetch(VID_API + '/pepper-key', { headers: vidHeaders({ 'X-Nonce': nonce, 'X-Altcha': pepperAltcha }) });
      }).then(function (pepperRes) {
        if (!pepperRes.ok) throw new Error('Pepper-key failed: ' + pepperRes.status);
        var pepper = pepperRes.json();
        var exp = wasmCtx.exp, fns = wasmCtx.fns;
        if (fns.reset && exp[fns.reset]) exp[fns.reset]();
        var noncePtr = writeBytes(exp, fns, hexToBytes(nonce));
        var bucketArr = new Uint8Array(8);
        new DataView(bucketArr.buffer).setBigInt64(0, BigInt(pepper.bucket), false);
        var bucketPtr = writeBytes(exp, fns, bucketArr);
        var ivPtr = writeBytes(exp, fns, hexToBytes(pepper.iv));
        var ctBytes = hexToBytes(pepper.ct);
        var ctPtr = writeBytes(exp, fns, ctBytes);
        var tagPtr = writeBytes(exp, fns, hexToBytes(pepper.tag));
        var ok = exp[fns.decryptPepper](noncePtr, nonce.length / 2, bucketPtr, 8, ivPtr, 12, ctPtr, ctBytes.length, tagPtr, 16);
        if (ok <= 0) throw new Error('Failed to decrypt pepper key');

        var endpoint = type === 'tv'
          ? '/tv/' + encodeURIComponent(tmdbId) + '/' + encodeURIComponent(season) + '/' + encodeURIComponent(episode)
          : '/movie/' + encodeURIComponent(tmdbId);
        var clientNonce = randomHex(16), requestId = randomHex(16);
        log.info('Viduki fetching', VID_API + endpoint);
        return nativeFetch(VID_API + endpoint, {
          headers: vidHeaders({ 'X-Nonce': nonce, 'X-Client-Nonce': clientNonce, 'X-Request-Id': requestId })
        }).then(function (streamRes) {
          if (streamRes.ok || !imdbId) return { res: streamRes, cn: clientNonce, rid: requestId };
          var imdbEndpoint = type === 'tv'
            ? '/tv/' + encodeURIComponent(imdbId) + '/' + encodeURIComponent(season) + '/' + encodeURIComponent(episode)
            : '/movie/' + encodeURIComponent(imdbId);
          var cn2 = randomHex(16), rid2 = randomHex(16);
          return nativeFetch(VID_API + imdbEndpoint, {
            headers: vidHeaders({ 'X-Nonce': nonce, 'X-Client-Nonce': cn2, 'X-Request-Id': rid2 })
          }).then(function (retry) {
            return retry.ok ? { res: retry, cn: cn2, rid: rid2 } : { res: streamRes, cn: clientNonce, rid: requestId };
          });
        });
      }).then(function (o) {
        if (!o.res.ok) throw new Error('Stream API failed: ' + o.res.status);
        var env = o.res.json();
        if (!env || env.v !== 1) throw new Error('Invalid envelope format');
        var exp = wasmCtx.exp, fns = wasmCtx.fns;
        var cn = hexToBytes(o.cn), sn = hexToBytes(env.sn);
        var tb = new Uint8Array(8); new DataView(tb.buffer).setBigInt64(0, BigInt(env.tb), false);
        var req = hexToBytes(o.rid), iv2 = hexToBytes(env.iv2), wk = hexToBytes(env.wk), tag2 = hexToBytes(env.tag2);
        var iv1 = hexToBytes(env.iv1), ct = hexToBytes(env.ct), tag1 = hexToBytes(env.tag1);
        var cnP = writeBytes(exp, fns, cn), snP = writeBytes(exp, fns, sn), tbP = writeBytes(exp, fns, tb),
            reqP = writeBytes(exp, fns, req), iv2P = writeBytes(exp, fns, iv2), wkP = writeBytes(exp, fns, wk),
            tag2P = writeBytes(exp, fns, tag2), iv1P = writeBytes(exp, fns, iv1), ctP = writeBytes(exp, fns, ct),
            tag1P = writeBytes(exp, fns, tag1);
        var outP = exp[fns.alloc](ct.length);
        var len = exp[fns.decryptEnvelope](
          cnP, cn.length, snP, sn.length, tbP, 8, reqP, req.length, iv2P, iv2.length, wkP, wk.length,
          tag2P, tag2.length, iv1P, iv1.length, ctP, ct.length, tag1P, tag1.length, outP);
        if (len <= 0) throw new Error('Envelope decryption failed');
        var result = JSON.parse(new TextDecoder().decode(readBytes(exp, fns, outP, len)));
        var streams = result.streams || [];
        if (!Array.isArray(streams) || streams.length === 0) {
          return { success: false, providerId: 'viduki', error: 'No multi-language streams returned by Viduki.' };
        }
        var eng = streams.filter(function (s) { return s.language && s.language.toLowerCase() === 'english'; })[0];
        var defaultLang = (eng && eng.language) || streams[0].language;
        var active = streams.filter(function (s) { return s.language === defaultLang; })[0] || streams[0];
        var urls = [active.url].concat(streams.filter(function (s) { return s.url !== active.url; }).map(function (s) { return s.url; }));
        return {
          success: true, providerId: 'viduki', title: type === 'tv' ? 'Episode ' + episode : undefined,
          streamUrls: urls, languages: streams, selectedLanguage: defaultLang
        };
      }).catch(function (err) {
        log.warn('Viduki direct extraction error:', err.message);
        wasm = null; // drop cached WASM so the next attempt starts clean
        return { success: false, providerId: 'viduki', error: err.message || 'Failed to extract stream from Viduki' };
      });
    }

    // ── FilmU ───────────────────────────────────────────────────────────────────
    var FILMU = 'https://embed.filmu.in';
    function filmuHeaders() {
      return { Accept: 'application/json', Referer: FILMU + '/', Origin: FILMU, 'User-Agent': CHROME_UA };
    }
    function filmuLangName(s, mirrorCounter) {
      var lower = ((s.name || '') + ' ' + (s.lang || '') + ' ' + (s.title || '')).trim().toLowerCase();
      var map = [
        ['hindi', 'hin', 'hi', 'Hindi'], ['tamil', 'tam', 'ta', 'Tamil'], ['telugu', 'tel', 'te', 'Telugu'],
        ['kannada', 'kan', 'kn', 'Kannada'], ['malayalam', 'mal', 'ml', 'Malayalam'], ['bengali', 'ben', 'bn', 'Bengali']
      ];
      for (var i = 0; i < map.length; i++) {
        if (lower.indexOf(map[i][0]) !== -1 || lower.indexOf(map[i][1]) !== -1 || lower === map[i][2]) return map[i][3];
      }
      if (lower.indexOf('spanish') !== -1 || lower.indexOf('latino') !== -1 || lower === 'es') return 'Spanish';
      if (lower.indexOf('portuguese') !== -1 || lower.indexOf('brasil') !== -1 || lower === 'pt') return 'Portuguese';
      if (lower.indexOf('french') !== -1 || lower === 'fr') return 'French';
      if (lower.indexOf('german') !== -1 || lower === 'de') return 'German';
      if (lower.indexOf('italian') !== -1 || lower === 'it') return 'Italian';
      if (lower.indexOf('japanese') !== -1 || lower === 'ja') return 'Japanese';
      if (lower.indexOf('korean') !== -1 || lower === 'ko') return 'Korean';
      if (lower.indexOf('russian') !== -1 || lower === 'ru') return 'Russian';
      return 'English (Mirror ' + (mirrorCounter.n++) + ')';
    }

    function extractFilmu(p) {
      var tmdbId = p.tmdbId, type = p.type, season = p.season || 1, episode = p.episode || 1;
      var languages = [], streamUrls = [], subtitles = [];

      var primary = (function () {
        var ep = type === 'tv'
          ? FILMU + '/api/singularity-tv?tmdb=' + encodeURIComponent(tmdbId) + '&s=' + encodeURIComponent(season) + '&e=' + encodeURIComponent(episode)
          : FILMU + '/api/singularity-movie?id=' + encodeURIComponent(tmdbId);
        return nativeFetch(ep, { headers: filmuHeaders() }).then(function (res) {
          if (!res.ok) return;
          var sources = (res.json() || {}).sources || [];
          return sources.reduce(function (chain, s) {
            return chain.then(function () {
              if (!s.url) return;
              streamUrls.push(s.url);
              return nativeFetch(s.url, { headers: { Referer: FILMU + '/', Origin: FILMU, 'User-Agent': CHROME_UA } })
                .then(function (mr) {
                  var tracks = [];
                  if (mr.ok) {
                    var text = mr.text(), m;
                    var audioRe = /#EXT-X-MEDIA:TYPE=AUDIO,[^\r\n]*NAME="([^"]+)"[^\r\n]*/gi;
                    while ((m = audioRe.exec(text)) !== null) if (m[1] && tracks.indexOf(m[1]) === -1) tracks.push(m[1]);
                    var subRe = /#EXT-X-MEDIA:TYPE=SUBTITLES,[^\r\n]*NAME="([^"]+)"[^\r\n]*URI="([^"]+)"/gi, sm;
                    while ((sm = subRe.exec(text)) !== null) {
                      var resolved = new URL(sm[2], s.url).href;
                      subtitles.push({ label: sm[1], lang: sm[1].slice(0, 2).toLowerCase(), url: resolved.replace(/\.m3u8$/, '/00000.vtt') });
                    }
                  }
                  return tracks;
                }).catch(function (e) { log.warn('FilmU manifest parse error', e.message); return []; })
                .then(function (tracks) {
                  if (tracks.length > 0) {
                    tracks.forEach(function (t) {
                      languages.push({ language: t, url: s.url, headers: { Referer: FILMU + '/' }, type: s.type || 'm3u8' });
                    });
                  } else {
                    languages.push({ language: 'English', url: s.url, headers: { Referer: FILMU + '/' }, type: s.type || 'm3u8' });
                  }
                });
            });
          }, Promise.resolve());
        });
      })().catch(function (e) { log.warn('FilmU singularity error', e.message); });

      return primary.then(function () {
        var vrPath = '/scrape/VidRock/' + type + '/' + tmdbId + '?tmdbId=' + tmdbId +
          (type === 'tv' ? '&season=' + season + '&episode=' + episode : '');
        return nativeFetch(FILMU + '/api/proxy?path=' + encodeURIComponent(vrPath), { headers: filmuHeaders() }).then(function (pr) {
          if (!pr.ok) return;
          var sources = (pr.json() || {}).sources || [];
          var counter = { n: 2 };
          sources.forEach(function (s) {
            if (s.url && streamUrls.indexOf(s.url) === -1) {
              streamUrls.push(s.url);
              languages.push({ language: filmuLangName(s, counter), url: s.url, headers: { Referer: FILMU + '/' }, type: s.type || 'm3u8' });
            }
          });
        }).catch(function (e) { log.warn('FilmU proxy error', e.message); });
      }).then(function () {
        if (streamUrls.length === 0) return { success: false, providerId: 'filmu', error: 'No direct streams found for FilmU' };
        var seenL = {}, uniq = [];
        languages.forEach(function (l) { if (!seenL[l.language]) { seenL[l.language] = 1; uniq.push(l); } });
        var eng = uniq.filter(function (l) { return l.language.toLowerCase() === 'english'; })[0];
        return {
          success: true, providerId: 'filmu', title: type === 'tv' ? 'Episode ' + episode : undefined,
          streamUrls: streamUrls, languages: uniq,
          selectedLanguage: (eng && eng.language) || (uniq[0] && uniq[0].language) || 'English',
          subtitles: subtitles
        };
      }).catch(function (err) {
        return { success: false, providerId: 'filmu', error: err.message || 'Failed to extract stream from FilmU' };
      });
    }

    // ── Vidora (multi-language) — port of desktop electron/ipc/vidoraExtractor.ts ─
    // Five backends queried in parallel; node crypto replaced by WebCrypto, Electron net.fetch by
    // nativeFetch (Referer/Origin are forbidden headers in a page). The athenaxo PoW WASM and the
    // signed session live in `vidoraShared` so later runs reuse them.
    var VIDORA_ORIGIN = 'https://vidora.ac';
    var VIDORA_REFERER = 'https://vidora.ac/';
    var VIDORA_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
    var APHRODITE_V2_KEY_HEX = '20c6fd5ae414cb0c22c010749ed5ae50262b4d23608b119f7fbf2fe00295f71e';
    var VIDORA_LANG = {
      en: 'English', eng: 'English', english: 'English', hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi',
      ta: 'Tamil', tam: 'Tamil', tamil: 'Tamil', te: 'Telugu', tel: 'Telugu', telugu: 'Telugu',
      ml: 'Malayalam', mal: 'Malayalam', malayalam: 'Malayalam', kn: 'Kannada', kan: 'Kannada', kannada: 'Kannada',
      mr: 'Marathi', mar: 'Marathi', marathi: 'Marathi', bn: 'Bengali', ben: 'Bengali', bengali: 'Bengali',
      pa: 'Punjabi', pan: 'Punjabi', punjabi: 'Punjabi', ur: 'Urdu', urd: 'Urdu', urdu: 'Urdu',
      es: 'Spanish', spa: 'Spanish', spanish: 'Spanish', fr: 'French', fra: 'French', fre: 'French', french: 'French',
      de: 'German', deu: 'German', ger: 'German', german: 'German', it: 'Italian', ita: 'Italian', italian: 'Italian',
      ja: 'Japanese', jpn: 'Japanese', japanese: 'Japanese', ko: 'Korean', kor: 'Korean', korean: 'Korean',
      pt: 'Portuguese', por: 'Portuguese', portuguese: 'Portuguese', ru: 'Russian', rus: 'Russian', russian: 'Russian',
      ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic', zh: 'Chinese', zho: 'Chinese', chi: 'Chinese', chinese: 'Chinese',
      tr: 'Turkish', tur: 'Turkish', turkish: 'Turkish', id: 'Indonesian', ind: 'Indonesian', indonesian: 'Indonesian',
      th: 'Thai', tha: 'Thai', thai: 'Thai', vi: 'Vietnamese', vie: 'Vietnamese', vietnamese: 'Vietnamese'
    };

    function vidoraHeaders(extra) {
      return Object.assign({
        Accept: 'application/json, text/plain, */*', Origin: VIDORA_ORIGIN, Referer: VIDORA_REFERER, 'User-Agent': VIDORA_UA
      }, extra || {});
    }
    function vfetch(url, opts, timeoutMs) {
      return nativeFetch(url, Object.assign({}, opts || {}, { timeout: timeoutMs }));
    }
    function bytesToHex(buf) {
      var a = new Uint8Array(buf), s = '';
      for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
      return s;
    }
    async function hmacSha256(keyBytes, text) {
      var key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
    }

    function vidoraLangName(rawName, rawCode) {
      function tryMatch(val) {
        if (!val) return '';
        var cleaned = String(val).trim().toLowerCase()
          .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
          .replace(/\b(5\.1|7\.1|2\.0|stereo|surround|audio|aac|ac3|eac3|dts|dub|dubbed|original)\b/g, ' ')
          .replace(/\s+/g, ' ').trim();
        if (VIDORA_LANG[cleaned]) return VIDORA_LANG[cleaned];
        var toks = cleaned.split(/[\s_/|,;-]+/);
        for (var i = 0; i < toks.length; i++) if (VIDORA_LANG[toks[i]]) return VIDORA_LANG[toks[i]];
        return '';
      }
      var r = tryMatch(rawCode) || tryMatch(rawName);
      if (r) return r;
      var fb = String(rawName || rawCode || '').trim();
      return fb ? fb.charAt(0).toUpperCase() + fb.slice(1) : 'English';
    }
    function sumPlaylistDuration(text) {
      var total = 0, re = /#EXTINF:([\d.]+)/g, m;
      while ((m = re.exec(text)) !== null) { var d = parseFloat(m[1]); if (isFinite(d)) total += d; }
      return total;
    }

    /** Fetch a manifest, measure its length (rejects the 64 s "error code 7" decoy), read tracks. */
    async function vidoraInspect(url) {
      var none = { valid: false, languages: [], subtitles: [], durationSec: 0 };
      var M3U = { Accept: 'application/vnd.apple.mpegurl, text/plain, */*' };
      try {
        var res = await vfetch(url, { headers: vidoraHeaders(M3U) }, 6500);
        if (!res.ok) return none;
        var text = res.text();
        if (text.replace(/^\s+/, '').indexOf('#EXTM3U') !== 0) return none;
        var languages = [], subtitles = [];
        var lines = text.split(/\r?\n/);
        lines.forEach(function (line) {
          if (line.indexOf('#EXT-X-MEDIA:') !== 0) return;
          var name = (line.match(/NAME="([^"]+)"/i) || [])[1];
          var lang = (line.match(/LANGUAGE="([^"]+)"/i) || [])[1];
          if (/TYPE=AUDIO/i.test(line)) {
            var resolved = vidoraLangName(name, lang);
            if (resolved && !languages.some(function (l) { return l.toLowerCase() === resolved.toLowerCase(); })) languages.push(resolved);
          } else if (/TYPE=SUBTITLES/i.test(line)) {
            var uri = (line.match(/URI="([^"]+)"/i) || [])[1];
            if (!uri) return;
            try {
              var subUrl = new URL(uri, url).href;
              if (/\.(vtt|srt)(\?|$)/i.test(subUrl)) {
                subtitles.push({ label: name || vidoraLangName(undefined, lang), lang: (lang || 'en').slice(0, 2).toLowerCase(), url: subUrl });
              }
            } catch (e) {}
          }
        });
        var durationSec = sumPlaylistDuration(text);
        if (durationSec === 0 && /#EXT-X-STREAM-INF/i.test(text)) {
          var idx = -1;
          for (var i = 0; i < lines.length; i++) if (lines[i].indexOf('#EXT-X-STREAM-INF') === 0) { idx = i; break; }
          var variant = lines.slice(idx + 1).filter(function (l) { return l.trim() && l.charAt(0) !== '#'; })[0];
          if (variant) {
            try {
              var vUrl = new URL(variant.trim(), url).href;
              var vRes = await vfetch(vUrl, { headers: vidoraHeaders(M3U) }, 6000);
              if (vRes.ok) {
                var vText = vRes.text();
                if (vText.replace(/^\s+/, '').indexOf('#EXTM3U') === 0) durationSec = sumPlaylistDuration(vText);
              }
            } catch (e) {}
          }
        }
        if (url.indexOf('/cdn/hls/') !== -1 && durationSec > 0 && durationSec <= 90) {
          log.warn('Vidora: rejecting decoy stream (' + Math.round(durationSec) + 's)');
          return { valid: false, languages: [], subtitles: [], durationSec: durationSec };
        }
        return { valid: true, languages: languages, subtitles: subtitles, durationSec: durationSec };
      } catch (e) { return none; }
    }

    async function vidoraWasm() {
      if (vidoraShared.wasm) return vidoraShared.wasm;
      var H = { headers: { 'User-Agent': VIDORA_UA, Referer: VIDORA_REFERER } };
      var wasmUrl = VIDORA_ORIGIN + '/player/assets/rt9f2-DVYXAtYK.wasm';
      try {
        // Discover the current asset: page -> chunk -> worker -> .wasm (static fallback above).
        var html = await vfetch(VIDORA_ORIGIN + '/movie/550', H, 6000);
        var chunk = html.ok && (html.text().match(/href="(\/player\/assets\/chunk-[^"]+\.js)"/i) || [])[1];
        if (chunk) {
          var cj = await vfetch(VIDORA_ORIGIN + chunk, H, 6000);
          var worker = cj.ok && (cj.text().match(/athenaxoWorker-[a-zA-Z0-9_-]+\.js/) || [])[0];
          if (worker) {
            var wj = await vfetch(VIDORA_ORIGIN + '/player/assets/' + worker, H, 6000);
            var w = wj.ok && (wj.text().match(/\/player\/assets\/[a-zA-Z0-9_-]+\.wasm/) || [])[0];
            if (w) wasmUrl = VIDORA_ORIGIN + w;
          }
        }
      } catch (e) { if (ctx.cancelled) throw e; }
      var res = await vfetch(wasmUrl, Object.assign({ binary: true }, H), 8000);
      if (!res.ok) throw new Error('athenaxo WASM ' + res.status);
      vidoraShared.wasm = res.arrayBuffer();
      return vidoraShared.wasm;
    }

    async function vidoraPow(seedHex, diff, mode) {
      var bytes = await vidoraWasm();
      var inst = (await WebAssembly.instantiate(bytes, { env: { h0: function () { return Date.now(); } } })).instance;
      var ex = inst.exports;
      var ptr = ex.a2();
      new Uint8Array(ex.memory.buffer).set(hexToBytes(seedHex), ptr);
      var t0 = Date.now();
      ex.a0(diff, mode);
      while (ex.a1(60) === 0) {
        if (ctx.cancelled) throw new Error('cancelled');
        if (Date.now() - t0 > 8000) throw new Error('athenaxo PoW timeout');
        await new Promise(function (r) { setTimeout(r, 0); });
      }
      var dv = new DataView(ex.memory.buffer);
      var nonce;
      if (typeof dv.getBigUint64 === 'function') nonce = String(dv.getBigUint64(ptr, true));
      else nonce = String(dv.getUint32(ptr + 4, true) * 4294967296 + dv.getUint32(ptr, true));  // exact below 2^53
      return { nonce: nonce, ms: Date.now() - t0 };
    }

    async function vidoraCreateSession() {
      try {
        var chRes = await vfetch('https://cdn.hls.lol/content/athenaxo/challenge', {
          method: 'POST', headers: vidoraHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ c: 'a' })
        }, 6000);
        if (!chRes.ok) return null;
        var ch = chRes.json();
        if (!ch || !ch.seed || !ch.tok) return null;
        var pow = await vidoraPow(ch.seed, ch.diff, ch.mode);
        var ts = Math.floor(Date.now() / 1000);
        var n = randomHex(8);
        var v2 = hexToBytes(APHRODITE_V2_KEY_HEX);
        var s = bytesToHex(await hmacSha256(v2, 'v2:a:' + ts + ':' + n));
        var t = JSON.stringify({ seed: ch.seed, diff: ch.diff, mode: ch.mode, exp: ch.exp, tok: ch.tok, nonce: pow.nonce, ms: pow.ms });
        var idxRes = await vfetch('https://cdn.hls.lol/content/index', {
          method: 'POST', headers: vidoraHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ c: 'a', ts: ts, n: n, s: s, t: t, e: '' })
        }, 7000);
        if (!idxRes.ok) return null;
        var d = (idxRes.json() || {}).d;
        if (!d) return null;
        var raw = hexToBytes(d);
        if (raw.length < 28) return null;
        var sealKey = await crypto.subtle.importKey('raw', await hmacSha256(v2, 'aphrodite-seal-v2|' + ts + '|' + n),
          { name: 'AES-GCM' }, false, ['decrypt']);
        // WebCrypto takes ciphertext||tag, which is exactly raw[12:].
        var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, sealKey, raw.slice(12));
        var parsed = JSON.parse(new TextDecoder().decode(plain));
        if (!parsed || !parsed.sid || !parsed.skey) return null;
        var localNow = Math.floor(Date.now() / 1000);
        return { sid: parsed.sid, skey: hexToBytes(parsed.skey), exp: parsed.exp,
          clockOffset: typeof parsed.now === 'number' ? parsed.now - localNow : 0 };
      } catch (e) {
        log.warn('Vidora athenaxo session error:', e && e.message || e);
        return null;
      }
    }

    async function vidoraSession() {
      var now = Math.floor(Date.now() / 1000);
      var c = vidoraShared.session;
      if (c && c.exp - 60 > now + c.clockOffset) return c;
      if (!vidoraShared.sessionPromise) {
        vidoraShared.sessionPromise = vidoraCreateSession().then(function (sess) {
          vidoraShared.sessionPromise = null;
          if (sess) vidoraShared.session = sess;
          return sess;
        }, function () { vidoraShared.sessionPromise = null; return null; });
      }
      return vidoraShared.sessionPromise;
    }

    async function vidoraSign(sess, apiPath) {
      var ts = Math.floor(Date.now() / 1000) + sess.clockOffset;
      var nonce = randomHex(8);
      var tag = bytesToHex(await hmacSha256(sess.skey, sess.sid + ':' + apiPath + ':' + ts + ':' + nonce));
      return { 'X-Az-Id': sess.sid, 'X-Az-Ts': String(ts), 'X-Az-Nonce': nonce, 'X-Az-Tag': tag };
    }

    function qs(obj) {
      return Object.keys(obj).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]); }).join('&');
    }
    function isHttp(u) { return typeof u === 'string' && /^https?:\/\//i.test(u); }
    function serverResult(server, priority, urls, langs, subs, inspected) {
      return { server: server, priority: priority, urls: urls,
        languages: langs.length ? langs : ['English'], subtitles: subs,
        verified: inspected.valid, durationSec: inspected.durationSec };
    }

    async function vidoraHarmonia(id, type, season, episode) {
      try {
        var q = { tmdbId: id, type: type };
        if (type === 'tv') { q.season = season; q.episode = episode; }
        var res = await vfetch('https://stream.hls.lol/play4u?' + qs(q), { headers: vidoraHeaders() }, 8000);
        if (!res.ok) return null;
        var data = res.json();
        if (!data || !isHttp(data.url)) return null;
        var ins = await vidoraInspect(data.url);
        var merged = [];
        (Array.isArray(data.languages) ? data.languages : []).concat(ins.languages).forEach(function (raw) {
          var nm = vidoraLangName(raw);
          if (nm && !merged.some(function (l) { return l.toLowerCase() === nm.toLowerCase(); })) merged.push(nm);
        });
        return serverResult('Harmonia', 0, [data.url], merged, ins.subtitles, ins);
      } catch (e) { return null; }
    }

    async function vidoraAphrodite(id, type, season, episode) {
      var apiPath = type === 'tv'
        ? '/content/tv/' + encodeURIComponent(id) + '/' + encodeURIComponent(season) + '/' + encodeURIComponent(episode)
        : '/content/movie/' + encodeURIComponent(id);
      for (var attempt = 0; attempt < 2; attempt++) {
        try {
          var sess = await vidoraSession();
          if (!sess) return null;
          var res = await vfetch('https://cdn.hls.lol' + apiPath, { headers: vidoraHeaders(await vidoraSign(sess, apiPath)) }, 8000);
          if (res.status === 401 || res.status === 403) { vidoraShared.session = null; continue; }
          if (!res.ok) return null;
          var data = res.json();
          if (data && data.renew) { vidoraShared.session = null; continue; }
          if (!data || !data.found || !isHttp(data.url)) return null;
          var ins = await vidoraInspect(data.url);
          if (!ins.valid && ins.durationSec > 0 && ins.durationSec <= 90) return null;
          return serverResult('Aphrodite', 1, [data.url], ins.languages, ins.subtitles, ins);
        } catch (e) { return null; }
      }
      return null;
    }

    async function vidoraArtemis(id, type, season, episode) {
      try {
        var ep = type === 'tv'
          ? 'https://shegu.hls.lol/resolve/tv/' + encodeURIComponent(id) + '/' + encodeURIComponent(season) + '/' + encodeURIComponent(episode)
          : 'https://shegu.hls.lol/resolve/movie/' + encodeURIComponent(id);
        var res = await vfetch(ep, { headers: vidoraHeaders() }, 8000);
        if (!res.ok) return null;
        var data = res.json();
        if (!data || !isHttp(data.url)) return null;
        var ins = await vidoraInspect(data.url);
        return serverResult('Artemis', 2, [data.url], ins.languages, ins.subtitles, ins);
      } catch (e) { return null; }
    }

    async function vidoraSelene(id, type, season, episode) {
      try {
        var q = { type: type, tmdb: id };
        if (type === 'tv') { q.season = season; q.episode = episode; }
        var res = await vfetch('https://pal.hls.lol/bandit/streams?' + qs(q), { headers: vidoraHeaders() }, 8000);
        if (!res.ok) return null;
        var data = res.json();
        if (!data || !data.found || !Array.isArray(data.servers)) return null;
        var urls = [], subs = [];
        data.servers.forEach(function (srv) {
          (srv && srv.streams || []).forEach(function (st) {
            if (st && isHttp(st.url) && urls.indexOf(st.url) === -1) urls.push(st.url);
            (st && st.subtitles || []).forEach(function (sub) {
              if (sub && isHttp(sub.url)) subs.push({ label: sub.label || sub.lang || 'Subtitles', lang: (sub.lang || 'en').slice(0, 2).toLowerCase(), url: sub.url });
            });
          });
        });
        if (!urls.length) return null;
        var ins = await vidoraInspect(urls[0]);
        return serverResult('Selene', 3, urls, ins.languages, subs.concat(ins.subtitles), ins);
      } catch (e) { return null; }
    }

    async function vidoraSilvia(id, type, season, episode) {
      try {
        var q = { tmdbId: id, type: type };
        if (type === 'tv') { q.season = season; q.episode = episode; }
        var res = await vfetch('https://it.hls.lol/resolve?' + qs(q), { headers: vidoraHeaders() }, 8000);
        if (!res.ok) return null;
        var data = res.json();
        if (!data || !data.found || !data.sources) return null;
        var urls = [];
        Object.keys(data.sources).forEach(function (k) {
          var src = data.sources[k];
          if (src && isHttp(src.url) && urls.indexOf(src.url) === -1) urls.push(src.url);
        });
        if (!urls.length) return null;
        var ins = await vidoraInspect(urls[0]);
        return serverResult('Silvia', 4, urls, ins.languages, ins.subtitles, ins);
      } catch (e) { return null; }
    }

    async function extractVidora(p) {
      var id = String(p.tmdbId || '').trim();
      if (!/^\d+$/.test(id)) return { success: false, providerId: 'vidora', error: 'Vidora requires a numeric TMDB ID' };
      var type = p.type, season = p.season || 1, episode = p.episode || 1;
      try {
        var all = await Promise.all([
          vidoraHarmonia(id, type, season, episode), vidoraAphrodite(id, type, season, episode),
          vidoraArtemis(id, type, season, episode), vidoraSelene(id, type, season, episode),
          vidoraSilvia(id, type, season, episode)
        ]);
        var results = all.filter(function (r) { return r && r.urls.length; });
        // Drop short placeholder/error streams whenever a full-length one exists.
        if (results.some(function (r) { return r.durationSec >= 180; })) {
          results = results.filter(function (r) { return !(r.durationSec > 0 && r.durationSec <= 90); });
        }
        if (!results.length) return { success: false, providerId: 'vidora', error: 'No direct streams found for Vidora' };
        results.sort(function (a, b) { return a.verified !== b.verified ? (a.verified ? -1 : 1) : a.priority - b.priority; });

        var streamUrls = [], languages = [], seenLang = {}, subtitles = [], seenSub = {};
        results.forEach(function (r) {
          r.urls.forEach(function (u) { if (streamUrls.indexOf(u) === -1) streamUrls.push(u); });
          r.languages.forEach(function (lang) {
            var key = lang.toLowerCase();
            if (seenLang[key]) return;
            seenLang[key] = 1;
            languages.push({ language: lang, url: r.urls[0], headers: { Referer: VIDORA_REFERER, Origin: VIDORA_ORIGIN }, type: 'hls' });
          });
          r.subtitles.forEach(function (s) { if (s.url && !seenSub[s.url]) { seenSub[s.url] = 1; subtitles.push(s); } });
        });
        var eng = languages.filter(function (l) { return l.language.toLowerCase() === 'english'; })[0];
        log.info('Vidora: ' + streamUrls.length + ' stream(s) from [' + results.map(function (r) {
          return r.server + (r.verified ? '' : '(unverified)');
        }).join(', ') + '] languages: ' + languages.map(function (l) { return l.language; }).join(', '));
        return {
          success: true, providerId: 'vidora', title: type === 'tv' ? 'Episode ' + episode : undefined,
          streamUrls: streamUrls, languages: languages,
          selectedLanguage: (eng || languages[0] || { language: 'English' }).language, subtitles: subtitles
        };
      } catch (e) {
        return { success: false, providerId: 'vidora', error: (e && e.message) || 'Failed to extract stream from Vidora' };
      }
    }

    // ── Measured picture quality — port of desktop measureStreamQuality ──────────
    /** What the server REALLY delivers: segment byte sizes over their durations, at the best
     *  variant's resolution. null when it cannot be established ("no opinion"). */
    async function measureQuality(url, extra) {
      function hdrs(more) { return Object.assign({ 'User-Agent': CHROME_UA, Accept: '*/*' }, extra || {}, more || {}); }
      async function sizeOf(u) {
        try {
          var r = await nativeFetch(u, { headers: hdrs({ Range: 'bytes=0-0' }), timeout: 4000, binary: true });
          if (r.status >= 400) return null;
          var m = /\/(\d+)\s*$/.exec(String(r.headers['content-range'] || ''));
          if (m) return Number(m[1]);
          if (r.status === 200 && r.headers['content-length']) return Number(r.headers['content-length']);
          return null;
        } catch (e) { return null; }
      }
      try {
        var first = await nativeFetch(url, { headers: hdrs(), timeout: 5000 });
        if (first.status >= 400) return null;
        var text = first.text().replace(/^\s+/, '');
        if (text.indexOf('#EXTM3U') !== 0) return null;
        var width = 0, height = 0, fps = 24, mediaUrl = url;
        if (/#EXT-X-STREAM-INF/.test(text)) {
          var lines = text.split(/\r?\n/), best = -1;
          for (var i = 0; i < lines.length; i++) {
            if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
            var uri = lines.slice(i + 1).filter(function (l) { return l.trim() && l.charAt(0) !== '#'; })[0];
            if (!uri) continue;
            var res = /RESOLUTION=(\d+)x(\d+)/.exec(lines[i]);
            var px = res ? Number(res[1]) * Number(res[2]) : 0;
            if (px >= best) {
              best = px;
              if (res) { width = Number(res[1]); height = Number(res[2]); }
              var f = /FRAME-RATE=([\d.]+)/.exec(lines[i]);
              if (f) fps = Number(f[1]) || 24;
              mediaUrl = new URL(uri.trim(), url).href;
            }
          }
          var v = await nativeFetch(mediaUrl, { headers: hdrs(), timeout: 5000 });
          if (v.status >= 400) return null;
          text = v.text().replace(/^\s+/, '');
        }
        var ls = text.split(/\r?\n/), segs = [];
        for (var j = 0; j < ls.length; j++) {
          var d = /^#EXTINF:([\d.]+)/.exec(ls[j]), next = ls[j + 1];
          if (d && next && next.trim() && next.charAt(0) !== '#') {
            try { segs.push({ d: Number(d[1]), u: new URL(next.trim(), mediaUrl).href }); } catch (e) {}
          }
        }
        if (!segs.length) return null;
        var picks = [0.15, 0.5, 0.8].map(function (fr) { return segs[Math.min(segs.length - 1, Math.floor(segs.length * fr))]; });
        var bytes = 0, secs = 0;
        for (var k = 0; k < picks.length; k++) {
          var n = await sizeOf(picks[k].u);
          if (n == null) continue;
          bytes += n; secs += picks[k].d;
        }
        if (bytes <= 0 || secs <= 0) return null;
        var bitrate = (bytes * 8) / secs;
        var bpp = width && height ? bitrate / (width * height * fps) : 0;
        return { bitrate: bitrate, width: width, height: height, bpp: bpp, plausible: bpp === 0 ? true : bpp >= 0.04 };
      } catch (e) { return null; }
    }

    // ── Main extraction (port of handleStreamExtraction) ────────────────────────
    function handleStreamExtraction(params) {
      var providerId = params.providerId || 'vaplayer';
      var tmdbId = params.tmdbId, type = params.type;
      var season = params.season || 1, episode = params.episode || 1;
      var embedUrl = params.embedUrl, imdbId = params.imdbId;
      log.info('Extracting', providerId, type, 'tmdb=' + tmdbId, 'imdb=' + (imdbId || 'none'), 's=' + season, 'e=' + episode);

      var strategies = Promise.resolve(null);

      // A: VaPlayer direct REST API
      if (providerId === 'vaplayer') {
        return extractVaplayer();
      }

      // A2: Viduki
      if (providerId === 'viduki') {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          return (imdbId ? Promise.resolve(imdbId) : getImdbId(tmdbId, type).catch(function () { return undefined; }))
            .then(function (resolvedImdb) { return extractViduki({ tmdbId: tmdbId, imdbId: resolvedImdb, type: type, season: season, episode: episode }); })
            .then(function (res) {
              if (!(res.success && res.streamUrls && res.streamUrls.length)) { log.warn('Viduki direct returned no streams, sniffer next'); return null; }
              res.streamUrls.forEach(function (u) { regUrlHost(u, 'https://slast430did.com'); });
              (res.languages || []).forEach(function (it) {
                if (it.url) regUrlHost(it.url, (it.headers && (it.headers.Referer || it.headers.referer)) || 'https://slast430did.com');
              });
              return fetchSubtitlesForTitle({ tmdbId: tmdbId, imdbId: imdbId, type: type, season: season, episode: episode })
                .catch(function () { return []; }).then(function (subs) {
                  return { success: true, providerId: 'viduki', title: res.title, streamUrls: res.streamUrls,
                    languages: res.languages, selectedLanguage: res.selectedLanguage, subtitles: subs };
                });
            });
        });
      }

      // A3: FilmU
      if (providerId === 'filmu') {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          return (imdbId ? Promise.resolve(imdbId) : getImdbId(tmdbId, type).catch(function () { return undefined; }))
            .then(function (resolvedImdb) { return extractFilmu({ tmdbId: tmdbId, imdbId: resolvedImdb, type: type, season: season, episode: episode }); })
            .then(function (res) {
              if (!(res.success && res.streamUrls && res.streamUrls.length)) { log.warn('FilmU direct returned no streams, sniffer next'); return null; }
              res.streamUrls.forEach(function (u) { regUrlHost(u, 'https://embed.filmu.in/'); });
              (res.languages || []).forEach(function (it) {
                if (it.url) regUrlHost(it.url, (it.headers && (it.headers.Referer || it.headers.referer)) || 'https://embed.filmu.in/');
              });
              return fetchSubtitlesForTitle({ tmdbId: tmdbId, imdbId: imdbId, type: type, season: season, episode: episode })
                .catch(function () { return []; }).then(function (extra) {
                  return { success: true, providerId: 'filmu', title: res.title, streamUrls: res.streamUrls,
                    languages: res.languages, selectedLanguage: res.selectedLanguage,
                    subtitles: (res.subtitles || []).concat(extra) };
                });
            });
        });
      }

      // A4: Vidora (multi-language) direct API
      if (providerId === 'vidora') {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          return extractVidora({ tmdbId: tmdbId, type: type, season: season, episode: episode }).then(function (res) {
            if (!(res.success && res.streamUrls && res.streamUrls.length)) {
              log.warn('Vidora direct returned no streams, sniffer next', res.error || ''); return null;
            }
            res.streamUrls.forEach(function (u) { regUrlHost(u, 'https://vidora.ac/'); });
            (res.languages || []).forEach(function (it) {
              if (it.url) regUrlHost(it.url, (it.headers && (it.headers.Referer || it.headers.referer)) || 'https://vidora.ac/');
            });
            return fetchSubtitlesForTitle({ tmdbId: tmdbId, imdbId: imdbId, type: type, season: season, episode: episode })
              .catch(function () { return []; }).then(function (extra) {
                return { success: true, providerId: 'vidora', title: res.title, streamUrls: res.streamUrls,
                  languages: res.languages, selectedLanguage: res.selectedLanguage,
                  subtitles: (res.subtitles || []).concat(extra) };
              });
          }).catch(function (err) { log.warn('Vidora direct failed:', err && err.message); return null; });
        });
      }

      // B: VidLink via enc-dec.app
      if (providerId === 'vidlink') {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          return httpGet('https://enc-dec.app/api/enc-vidlink?text=' + tmdbId, { timeout: 4000 }).then(function (enc) {
            var encId = enc.data && enc.data.result;
            if (!encId) return null;
            var vlUrl = type === 'tv'
              ? 'https://vidlink.pro/api/b/tv/' + encId + '/' + season + '/' + episode
              : 'https://vidlink.pro/api/b/movie/' + encId;
            return httpGet(vlUrl, { headers: { Origin: 'https://vidlink.pro', Referer: 'https://vidlink.pro/', 'User-Agent': CHROME_UA }, timeout: 8000 })
              .then(function (vl) {
                var stream = vl.data && vl.data.stream;
                var urls = [];
                if (stream && stream.playlist) urls.push(stream.playlist);
                if (stream && stream.qualities) {
                  // Best first, skipping what the WebView cannot play: HEVC (no reliable software
                  // decode) and renditions VidLink only serves through its own proxy.
                  var ladder = ['1080', '720', '480', '360'];
                  var extras = Object.keys(stream.qualities).filter(function (k) { return ladder.indexOf(k) === -1; })
                    .sort(function (a, b) { return Number(a) - Number(b); });
                  ladder.concat(extras).forEach(function (q) {
                    var qo = stream.qualities[q];
                    if (qo && qo.url && qo.codecName !== 'hevc' && qo.codecName !== 'h265' && qo.requiresProxy !== true &&
                        urls.indexOf(qo.url) === -1) urls.push(qo.url);
                  });
                }
                if (urls.length === 0) return null;
                urls.forEach(function (u) { regUrlHost(u, 'https://vidlink.pro/'); });
                var subs = [];
                if (stream && Array.isArray(stream.captions)) stream.captions.forEach(function (c) {
                  if (c.url) subs.push({ label: c.language || 'Subtitles', lang: c.language || 'en', url: c.url });
                });
                return fetchSubtitlesForTitle({ tmdbId: tmdbId, type: type, season: season, episode: episode, defaultSubs: subs })
                  .then(function (fallbackSubs) {
                    return { success: true, providerId: 'vidlink', title: vl.data && vl.data.title, streamUrls: urls, subtitles: fallbackSubs };
                  });
              });
          }).catch(function (err) { log.warn('VidLink direct failed:', err.message); return null; });
        });
      }

      // VidRock direct API + AES-GCM
      if (providerId === 'vidrock') {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          return extractVidrock(tmdbId, type, season, episode).catch(function (err) {
            log.warn('VidRock direct failed:', err.message); return null;
          });
        });
      }

      // C: sniffer fallback (TouStream, VidEasy, CineSrc, … and failed direct paths)
      return strategies.then(function (direct) {
        if (direct) return direct;
        return sniffStrategy();
      });

      function sniffStrategy() {
        var targetEmbed = embedUrl;
        if (!targetEmbed) {
          var T = {
            vidrock: ['https://vidrock.net/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vidrock.net/movie/' + tmdbId],
            toustream: ['https://toustream.xyz/tou/tv/' + tmdbId + '/' + season + '/' + episode, 'https://toustream.xyz/tou/movies/' + tmdbId],
            videasy: ['https://player.videasy.to/tv/' + tmdbId + '/' + season + '/' + episode, 'https://player.videasy.to/movie/' + tmdbId],
            viduki: ['https://viduki.net/2/tv/' + tmdbId + '/' + season + '/' + episode, 'https://viduki.net/2/movie/' + tmdbId],
            filmu: ['https://embed.filmu.in/tv/' + tmdbId + '/' + season + '/' + episode, 'https://embed.filmu.in/movie/' + tmdbId],
            vidlink: ['https://vidlink.pro/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vidlink.pro/movie/' + tmdbId],
            cinesrc: ['https://cinesrc.st/embed/tv/' + tmdbId + '/' + season + '/' + episode, 'https://cinesrc.st/embed/movie/' + tmdbId],
            vidora: ['https://vidora.ac/tv/' + tmdbId + '/' + season + '/' + episode + '?autoplay=true', 'https://vidora.ac/movie/' + tmdbId + '?autoplay=true']
          };
          var pair = T[providerId] || ['https://vaplayer.ru/embed/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vaplayer.ru/embed/movie/' + tmdbId];
          targetEmbed = type === 'tv' ? pair[0] : pair[1];
        }
        if (providerId === 'toustream' || targetEmbed.indexOf('toustream.xyz') !== -1) {
          try { FE.setTouReferer(targetEmbed); } catch (e) {}
        }

        return nativeCall('sniffEmbed', targetEmbed).then(function (sniffed) {
          if (sniffed && sniffed.streamUrls && sniffed.streamUrls.length > 0) {
            log.info('Sniffer captured', sniffed.streamUrls.length, 'stream(s) for', providerId);
            sniffed.streamUrls.forEach(function (u) {
              try {
                var h = new URL(u).host, origin = new URL(targetEmbed).origin;
                regHost(h, (h.indexOf('toustream.xyz') !== -1 || targetEmbed.indexOf('toustream.xyz') !== -1) ? targetEmbed : origin);
              } catch (e) {}
            });
            return fetchSubtitlesForTitle({
              tmdbId: tmdbId, type: type, season: season, episode: episode,
              providerId: providerId, embedUrl: targetEmbed, defaultSubs: sniffed.subtitles
            }).catch(function () { return sniffed.subtitles || []; }).then(function (subs) {
              // Viduki / FilmU: try a direct pass just to recover the language list.
              var langPass = Promise.resolve(null);
              if (providerId === 'viduki' || providerId === 'filmu') {
                langPass = (imdbId ? Promise.resolve(imdbId) : getImdbId(tmdbId, type).catch(function () { return undefined; }))
                  .then(function (ri) {
                    var args = { tmdbId: tmdbId, imdbId: ri, type: type, season: season, episode: episode };
                    return providerId === 'viduki' ? extractViduki(args) : extractFilmu(args);
                  }).then(function (fresh) {
                    return (fresh.success && fresh.languages && fresh.languages.length) ? fresh : null;
                  }).catch(function () { return null; });
              }
              return langPass.then(function (fresh) {
                return {
                  success: true, providerId: providerId,
                  streamUrls: fresh ? fresh.languages.map(function (l) { return l.url; }) : sniffed.streamUrls,
                  title: undefined, subtitles: subs,
                  languages: fresh ? fresh.languages : undefined,
                  selectedLanguage: fresh ? fresh.selectedLanguage : undefined
                };
              });
            });
          }
          return null;
        }).catch(function (err) { log.warn('Sniffer failed for', providerId, err.message); return null; })
          .then(function (res) {
            if (res) return res;
            // In a parallel race (runId / noFallback) a server whose OWN extraction failed must say so:
          // substituting VaPlayer's streams under this server's name gave dead servers a green tick
          // and let VaPlayer win under many names. Manual single-server picks keep the fallback.
          if (!params.noFallback && !params.runId &&
              ['vidrush', 'vidrock', 'videasy', 'vidlink', 'filmu', 'vidora'].indexOf(providerId) !== -1) {
              log.info('Provider', providerId, 'gave no direct streams, falling back to VaPlayer');
              return handleStreamExtraction(Object.assign({}, params, { providerId: 'vaplayer' }));
            }
            return { success: false, providerId: providerId, error: 'Could not extract direct stream from ' + providerId + '.' };
          });
      }

      function extractVaplayer() {
        var idQuery = tmdbId && !isNaN(Number(tmdbId)) && Number(tmdbId) > 0 ? 'tmdb=' + tmdbId : 'imdb=' + imdbId;
        var apiUrl = 'https://streamdata.vaplayer.ru/api.php?' + idQuery + '&type=' + type +
          (type === 'tv' ? '&season=' + season + '&episode=' + episode : '');
        return httpGet(apiUrl, {
          headers: {
            Referer: 'https://nextgencloudfabric.com/', Origin: 'https://nextgencloudfabric.com',
            'User-Agent': CHROME_UA, Accept: 'application/json, text/plain, */*'
          }, timeout: 8500
        }).then(function (res) {
          var d = res.data && res.data.data;
          var streamUrls = d && d.stream_urls;
          if (Array.isArray(streamUrls) && streamUrls.length > 0) {
            streamUrls.forEach(function (u) { regUrlHost(u, 'https://nextgencloudfabric.com/'); });
            var resolvedImdb = (d && d.imdb_id) || imdbId;
            var defaultSubs = d.default_subs || [];
            // Bounded subtitle fetch (2.5s) so subtitle latency never stalls video start
            return withTimeout(
              fetchSubtitlesForTitle({ tmdbId: tmdbId, imdbId: resolvedImdb, type: type, season: season, episode: episode, defaultSubs: defaultSubs }),
              2500, function () { return mapDefaultSubs(defaultSubs); }
            ).then(function (subs) {
              return {
                success: true, providerId: 'vaplayer', title: d.title, streamUrls: streamUrls,
                thumbnailsUrl: d.thumbnails_url, subtitles: subs, fileName: d.file_name
              };
            });
          }
          return { success: false, providerId: 'vaplayer', error: 'No stream mirrors returned by VaPlayer.' };
        }).catch(function (err) {
          log.warn('VaPlayer direct API error:', err.message);
          return { success: false, providerId: 'vaplayer', error: err.message || 'Failed to connect to VaPlayer stream API.' };
        });
      }
    }

    // VidRock extraction with the same accessibility probing as desktop.
    function extractVidrock(tmdbId, type, season, episode) {
      var api = type === 'tv'
        ? 'https://vidrock.net/api/tv/' + tmdbId + '/' + season + '/' + episode
        : 'https://vidrock.net/api/movie/' + tmdbId;
      var ref = 'https://vidrock.net/' + (type === 'tv' ? 'tv/' + tmdbId + '/' + season + '/' + episode : 'movie/' + tmdbId);
      return httpGet(api, { headers: { 'User-Agent': CHROME_UA, Referer: ref }, timeout: 6000 }).then(function (vr) {
        if (!vr.data || typeof vr.data !== 'object') return null;
        var names = Object.keys(vr.data);
        return Promise.all(names.map(function (n) {
          var obj = vr.data[n];
          if (!obj || typeof obj !== 'object' || !obj.url) return null;
          return decryptVidRock(obj.url).then(function (u) { return u && u.indexOf('http') === 0 ? u : null; })
            .catch(function (e) { log.warn('VidRock decrypt failed [' + n + ']', e.message); return null; });
        })).then(function (all) {
          var urls = all.filter(Boolean);
          if (urls.length === 0) return null;
          urls.sort(function (a, b) {
            var an = a.indexOf('cdn.ngcorp.dad') !== -1, bn = b.indexOf('cdn.ngcorp.dad') !== -1;
            return an && !bn ? -1 : (!an && bn ? 1 : 0);
          });
          var H = { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/' };
          function probe(u) {
            return nativeFetch(u, { headers: H, timeout: 2500 }).then(function (c) {
              if (!c.ok) return false;
              var lines = c.text().split('\n').filter(function (l) { return l.trim() && l.charAt(0) !== '#'; });
              if (lines.length === 0) return true;
              var first = new URL(lines[0], u).href;
              var segHeaders = { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/', Range: 'bytes=0-1023' };
              if (first.indexOf('.m3u8') !== -1) {
                return nativeFetch(first, { headers: H, timeout: 2500 }).then(function (sub) {
                  var seg = sub.text().split('\n').filter(function (l) { return l.trim() && l.charAt(0) !== '#'; });
                  if (seg.length === 0) return true;
                  return nativeFetch(new URL(seg[0], first).href, { headers: segHeaders, timeout: 2500, binary: true })
                    .then(function (s) { return s.ok; });
                });
              }
              return nativeFetch(first, { headers: segHeaders, timeout: 2500, binary: true }).then(function (s) { return s.ok; });
            }).catch(function () { return false; });
          }
          return Promise.all(urls.map(function (u) { return probe(u).then(function (ok) { return ok ? u : null; }); }))
            .then(function (res) {
              var working = res.filter(Boolean);
              if (working.length === 0) { log.info('VidRock mirrors had inaccessible segments, sniffer next'); return null; }
              working.forEach(function (u) { regUrlHost(u, 'https://vidrock.net/'); });
              ['p16-sg.tiktokcdn.com', 'tiktokcdn.com', 'p16-ttam-va.ibyteimg.com', 'ibyteimg.com'].forEach(function (h) { regHost(h, 'https://vidrock.net/'); });
              return fetchSubtitlesForTitle({ tmdbId: tmdbId, type: type, season: season, episode: episode })
                .catch(function () { return []; }).then(function (subs) {
                  return { success: true, providerId: 'vidrock', title: type === 'tv' ? 'Episode ' + episode : undefined, streamUrls: working, subtitles: subs };
                });
            });
        });
      });
    }

    // ── Subtitle download (port of handleFetchSubtitle) ─────────────────────────
    function handleFetchSubtitle(url) {
      if (/^file:\/\//.test(url) || url.charAt(0) === '/' || /^[A-Za-z]:\\/.test(url)) {
        // Offline-download subtitles are handled by the downloads layer when present.
        if (typeof window.__flixReadLocalText === 'function') {
          return Promise.resolve(window.__flixReadLocalText(url)).then(
            function (d) { return { success: true, data: d }; },
            function (e) { return { success: false, error: String(e && e.message || e) }; });
        }
        return Promise.resolve({ success: false, error: 'Local subtitle files are not available' });
      }
      var target = url;
      var wy = url.match(/sub\.wyzie\.io\/c\/[^/]+\/id\/(\d+)/i);
      if (wy) target = 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/' + wy[1];
      var os = url.match(/dl\.opensubtitles\.org\/[^/]+\/download\/[^/]+\/filead\/(\d+)/i);
      if (os) target = 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/' + os[1];

      var headers = { 'User-Agent': CHROME_UA, Accept: 'text/vtt, text/plain, */*' };
      if (target.indexOf('toustream.xyz') !== -1) { headers.Referer = 'https://toustream.xyz/'; headers.Origin = 'https://toustream.xyz'; }
      return nativeFetch(target, { headers: headers, timeout: 10000 }).then(function (r) {
        if (!r.ok) throw new Error('Request failed with status code ' + r.status);
        return { success: true, data: r.text() };
      }).catch(function (err) {
        log.warn('Subtitle fetch failed:', err.message);
        return { success: false, error: err.message };
      });
    }

    return {
      handleStreamExtraction: handleStreamExtraction, handleFetchSubtitle: handleFetchSubtitle, nativeFetch: nativeFetch,
      fetchSubtitlesForTitle: fetchSubtitlesForTitle, measureQuality: measureQuality
    };
  }

  // ── Expose the same API surface as electron/preload.ts ──────────────────────
  var shared = createEngine(makeCtx(null)); // run-less engine for subtitles / other shims

  function unregister(ctx) {
    var list = ctx.runId && runs[ctx.runId];
    if (!list) return;
    var i = list.indexOf(ctx);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) delete runs[ctx.runId];
  }

  function extractStream(params) {
    params = params || {};
    var runId = params.runId ? String(params.runId) : null;
    if (runId && cancelledRuns[runId]) {
      return Promise.resolve({ success: false, providerId: params.providerId || '', error: 'cancelled' });
    }
    var ctx = makeCtx(runId);
    ctx.priority = (typeof params.priority === 'number' && isFinite(params.priority)) ? params.priority : -1;   // lower = served first by the sniffer queue
    if (runId) (runs[runId] = runs[runId] || []).push(ctx);
    var cancelled = new Promise(function (resolve) {
      ctx.onCancel = function () { resolve({ success: false, providerId: params.providerId || '', error: 'cancelled' }); };
    });
    var work;
    try { work = createEngine(ctx).handleStreamExtraction(params); }
    catch (e) { work = Promise.resolve({ success: false, providerId: params.providerId || '', error: String(e && e.message || e) }); }
    return Promise.race([work, cancelled]).then(
      function (r) { unregister(ctx); return r; },
      function (e) { unregister(ctx); throw e; }
    );
  }

  /** Abort everything registered under runId (idempotent; unknown ids are fine). The id stays
   *  cancelled: later extractStream/probe calls with it resolve immediately as 'cancelled'. */
  function cancelRun(runId) {
    if (!runId) return;
    runId = String(runId);
    if (!cancelledRuns[runId]) {
      cancelledRuns[runId] = true;
      cancelledOrder.push(runId);
      if (cancelledOrder.length > 256) delete cancelledRuns[cancelledOrder.shift()];
    }
    var list = runs[runId];
    delete runs[runId];
    (list || []).forEach(function (ctx) {
      ctx.cancelled = true;
      Object.keys(ctx.cancel).forEach(function (k) { try { ctx.cancel[k](); } catch (e) {} });
      if (ctx.onCancel) { try { ctx.onCancel(); } catch (e) {} }
    });
    try { FE.cancelRun(runId); } catch (e) {}
    log.info('Run cancelled', runId);
  }

  /** Verify an extraction result is actually playable (playlist + first segment) natively,
   *  with the same Referer/Origin/UA the playback proxy uses. Probes up to 3 mirrors in
   *  parallel and succeeds if any one plays. -> {ok, reason?, ms, index?} */
  function probe(res, timeoutMs, runId) {
    timeoutMs = timeoutMs > 0 ? timeoutMs : 6000;
    var t0 = Date.now();
    function done(o) { o.ms = o.ms != null ? o.ms : (Date.now() - t0); return o; }
    if (!res) return Promise.resolve(done({ ok: false, reason: 'no result' }));
    if (runId && cancelledRuns[String(runId)]) return Promise.resolve(done({ ok: false, reason: 'cancelled' }));

    var langHeaders = {};
    (res.languages || []).forEach(function (l) { if (l && l.url) langHeaders[l.url] = l.headers; });
    var urls = [];
    (res.streamUrls || []).slice(0, 3).forEach(function (u) {
      if (u) urls.push({ url: u, headers: langHeaders[u] });
    });
    if (!urls.length) {
      (res.languages || []).slice(0, 3).forEach(function (l) {
        if (l && l.url) urls.push({ url: l.url, headers: l.headers });
      });
    }
    if (!urls.length) return Promise.resolve(done({ ok: false, reason: 'no stream urls' }));

    return new Promise(function (resolve) {
      var id = 'p' + (++seq);
      var timer = setTimeout(function () {
        if (pending[id]) { delete pending[id]; resolve(done({ ok: false, reason: 'timeout' })); }
      }, timeoutMs + 3000);
      pending[id] = function (r) {
        clearTimeout(timer);
        resolve(done(r && typeof r === 'object'
          ? { ok: !!r.ok, reason: r.reason, index: r.index, ms: r.ms }
          : { ok: false, reason: 'probe error' }));
      };
      try {
        FE.probeStream(JSON.stringify({ urls: urls, timeoutMs: timeoutMs, runId: runId || undefined }), id);
      } catch (e) {
        delete pending[id]; clearTimeout(timer);
        resolve(done({ ok: false, reason: 'probe unavailable' }));
      }
    });
  }

  /** Measured picture quality of an extracted stream (desktop stream:quality). null = no opinion. */
  function quality(res, timeoutMs) {
    var url = res && ((res.streamUrls && res.streamUrls[0]) || (res.languages && res.languages[0] && res.languages[0].url));
    if (!url) return Promise.resolve(null);
    var extra = (res.languages && res.languages[0] && res.languages[0].headers) || {};
    // The headers playback will use (Referer/Origin per host policy), so we measure what hls.js gets.
    try { if (typeof FE.streamHeaders === 'function') extra = Object.assign(JSON.parse(FE.streamHeaders(url)) || {}, extra); } catch (e) {}
    var ctx = makeCtx(null);
    var timer;
    var limit = new Promise(function (resolve) {
      timer = setTimeout(function () {
        ctx.cancelled = true;
        Object.keys(ctx.cancel).forEach(function (k) { try { ctx.cancel[k](); } catch (e) {} });
        resolve(null);
      }, Math.max(1000, timeoutMs || 5000));
    });
    return Promise.race([createEngine(ctx).measureQuality(url, extra), limit])
      .then(function (q) { clearTimeout(timer); return q || null; }, function () { clearTimeout(timer); return null; });
  }

  /** Subtitles for a title, independent of the server that produced the stream (desktop stream:subtitles). */
  function subtitles(p) {
    p = p || {};
    return shared.fetchSubtitlesForTitle({
      tmdbId: p.tmdbId, imdbId: p.imdbId, type: p.type, season: p.season, episode: p.episode
    }).catch(function () { return []; });
  }

  var api = window.electronAPI = window.electronAPI || {};
  api.stream = {
    extractStream: extractStream,
    fetchSubtitle: shared.handleFetchSubtitle,
    cancelRun: cancelRun,
    probe: probe,
    quality: quality,
    subtitles: subtitles
  };
  api.vaplayer = {
    extractStream: function (p) { return extractStream(Object.assign({}, p, { providerId: 'vaplayer' })); },
    fetchSubtitle: shared.handleFetchSubtitle
  };
  // Helper for other TV shims (downloads etc.) that need header-controlled HTTP.
  window.__flixNativeFetch = shared.nativeFetch;
})();
