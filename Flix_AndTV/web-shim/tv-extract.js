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
        pending[id] = function (r) { delete ctx.cancel[id]; resolve(r); };
        ctx.cancel[id] = function () { if (pending[id]) { delete pending[id]; resolve(null); } };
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
        } catch (e) { delete pending[id]; delete ctx.cancel[id]; resolve(null); }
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
    function getImdbId(tmdbId, type) {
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
                  // H.264 first: WebView/Chromium can't reliably software-decode HEVC.
                  ['720', '480', '360'].forEach(function (q) {
                    var qo = stream.qualities[q];
                    if (qo && qo.url && qo.codecName !== 'hevc' && qo.codecName !== 'h265' && urls.indexOf(qo.url) === -1) urls.push(qo.url);
                  });
                  if (urls.length === 0 && stream.qualities['1080'] && stream.qualities['1080'].url) urls.push(stream.qualities['1080'].url);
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
            cinesrc: ['https://cinesrc.st/embed/tv/' + tmdbId + '/' + season + '/' + episode, 'https://cinesrc.st/embed/movie/' + tmdbId]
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
              ['vidrush', 'vidrock', 'videasy', 'vidlink', 'filmu'].indexOf(providerId) !== -1) {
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

    return { handleStreamExtraction: handleStreamExtraction, handleFetchSubtitle: handleFetchSubtitle, nativeFetch: nativeFetch };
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

  var api = window.electronAPI = window.electronAPI || {};
  api.stream = {
    extractStream: extractStream,
    fetchSubtitle: shared.handleFetchSubtitle,
    cancelRun: cancelRun,
    probe: probe
  };
  api.vaplayer = {
    extractStream: function (p) { return extractStream(Object.assign({}, p, { providerId: 'vaplayer' })); },
    fetchSubtitle: shared.handleFetchSubtitle
  };
  // Helper for other TV shims (downloads etc.) that need header-controlled HTTP.
  window.__flixNativeFetch = shared.nativeFetch;
})();
