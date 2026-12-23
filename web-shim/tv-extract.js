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
  /** Longest a sniff may take to answer: the native queue wait (25s) plus its own run (20s at most).
   *  Only a safety net for a lost callback; the native side always answers earlier than this. */
  var SNIFF_CALL_TIMEOUT_MS = 47000;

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
  var viduki = { exp: null, session: null };   // Viduki WASM functions + handshake
  var vidoraShared = { wasm: null, session: null, sessionPromise: null };   // Vidora PoW WASM + signed session
  var imdbCache = Object.create(null);     // 'type:tmdbId' -> imdb id ('' = none), shared by every run
  var imdbInFlight = Object.create(null);
  var tmdbCache = Object.create(null);     // 'type:imdbId' -> tmdb id (0 = TMDB answered: unknown title)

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

    /** TMDB id of a title opened by IMDb id only: servers are addressed by TMDB id and answer tmdb=0 with
     *  nothing. 0 is cached only when TMDB really answered, never after a network failure. */
    async function getTmdbId(imdbId, type) {
      var key = type + ':' + imdbId;
      if (key in tmdbCache) return tmdbCache[key];
      var bases = ['https://tmdb-proxy.rakshakraoemail.workers.dev/3/find/', 'https://api.themoviedb.org/3/find/'];
      var answered = false;
      for (var i = 0; i < bases.length; i++) {
        try {
          var d = (await httpGet(bases[i] + imdbId + '?api_key=' + TMDB_API_KEY + '&external_source=imdb_id', { timeout: 4000 })).data || {};
          answered = true;
          var first = function (l) { return Number(l && l[0] && l[0].id) || 0; };
          var id = first(type === 'tv' ? d.tv_results : d.movie_results) || first(d.tv_results) || first(d.movie_results);
          if (id > 0) return (tmdbCache[key] = id);
        } catch (e) {}
      }
      if (answered) tmdbCache[key] = 0;
      return 0;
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
            // Tracks are timed for ONE release; streams are nearly always WEB-DL / BluRay at 23.976 fps.
            // Closest match first (lower = better), as on desktop, so each language keeps its best track.
            function rank(it) {
              var fps = Number(it.fpsMilli) || 0;
              var rel = ((it.movieReleaseName || '') + ' ' + (it.subtitleFileName || '') + ' ' + (it.releaseFormat || '')).toLowerCase();
              var score = fps >= 23900 && fps <= 24100 ? 0 : fps === 0 ? 2 : fps >= 24900 && fps <= 25100 ? 5 : 8;
              if (/web[-. ]?dl|webrip|\bweb\b|amzn|nf\b|dsnp|hmax|atvp|blu-?ray|bdrip|brrip|remux/.test(rel)) score -= 3;
              else if (/hdtv|pdtv|tvrip|dsr/.test(rel)) score += 2;
              else if (/dvd|xvid|divx/.test(rel)) score += 3;
              return score * 1000 - (Number(it.g) || 0);
            }
            if (Array.isArray(list)) list.slice().sort(function (a, b) { return rank(a) - rank(b); }).forEach(function (item) {
              if (!item.url) return;
              var langCode = item.lang || 'en';
              var langName = resolveSubLang(langCode);
              var fileName = item.subtitleFileName || item.movieReleaseName || '';
              var isCC = /[-._( ](HI|SDH|CC)[-._) ]/i.test(fileName) || Boolean(item.hi);
              var label = langName + (isCC ? ' (CC)' : '');
              var key = label + '-' + langCode;
              if (seen[key]) return;
              seen[key] = 1;
              result.push({
                label: label, lang: langCode, url: item.url,
                fps: Number(item.fpsMilli) ? Number(item.fpsMilli) / 1000 : undefined,
                release: item.movieReleaseName || item.subtitleFileName || undefined
              });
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

    // ── Viduki (WASM + Altcha) — port of desktop electron/ipc/vidukiExtractor.ts ─
    // The site changed its format (2026-12-13): the manifest is {u: wasm url, e: [8 export names]},
    // the names are mangled per build so they are addressed BY POSITION, and /pepper-key and the
    // stream endpoints answer with one opaque JSON string (custom 64-char alphabet: a 4-byte header
    // followed by the ciphertext) instead of a field-per-value object.
    var VID_MAIN = 'https://viduki.net';
    var VID_API = 'https://multilang-api.viduki.net';
    var FN = { alloc: 0, reset: 1, writeByte: 2, readByte: 3, verifyPepper: 4, decrypt: 6, clear: 7 };
    var WIRE_ALPHABET = 'KXpN7W3G9CojEd825gusxeFMOJfYiVhcytIRmDnkTw4rS60HzAlQqZU1bLBaPv-_';
    var PEPPER_TTL_MS = 4 * 60 * 1000;     // their own player keeps the pepper key this long
    // (the wasm + session cache lives at module level so a race does not redo the handshake)

    function splitWire(text) {
      if (typeof text !== 'string') throw new Error('Bad Viduki envelope (expected a string)');
      var out = new Uint8Array(Math.floor(text.length * 6 / 8)), acc = 0, bits = 0, len = 0;
      for (var i = 0; i < text.length; i++) {
        var v = WIRE_ALPHABET.indexOf(text.charAt(i));
        if (v < 0) throw new Error('bad frame character in Viduki wire data');
        acc = (acc << 6) | v;
        bits += 6;
        if (bits >= 8) { bits -= 8; out[len++] = (acc >> bits) & 255; }
        acc &= (1 << bits) - 1;
      }
      if (len < 4) throw new Error('Viduki wire data too short');
      return { header: out.subarray(0, 4), body: out.subarray(4, len) };
    }

    async function getWasm() {
      if (viduki.exp) return viduki;
      if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly not supported');
      var H = { 'User-Agent': CHROME_UA, Referer: VID_MAIN + '/' };
      var r = await nativeFetch(VID_MAIN + '/makima-manifest.json', { headers: H });
      if (!r.ok) throw new Error('Failed to load manifest: ' + r.status);
      var manifest = r.json();
      var names = manifest.e || manifest.exports, url = manifest.u || manifest.url;
      if (typeof url !== 'string' || !url) throw new Error('Manifest has no wasm url');
      if (!Array.isArray(names) || names.length < 8) throw new Error('Manifest exports unusable');
      var w = await nativeFetch(url.indexOf('http') === 0 ? url : VID_MAIN + url, { headers: H, binary: true, timeout: 30000 });
      if (!w.ok) throw new Error('Failed to load wasm: ' + w.status);
      var inst = (await WebAssembly.instantiate(w.arrayBuffer(), { env: { abort: function () { throw new Error('wasm abort'); } } })).instance;
      var fn = {};
      Object.keys(FN).forEach(function (k) { fn[k] = inst.exports[names[FN[k]]]; });
      ['alloc', 'reset', 'writeByte', 'readByte', 'verifyPepper', 'decrypt'].forEach(function (k) {
        if (typeof fn[k] !== 'function') throw new Error('Viduki WASM is missing export ' + k);
      });
      viduki.exp = fn;
      viduki.session = null;               // the pepper key lives inside the instance
      return viduki;
    }
    function writeBytes(fn, bytes) {
      var ptr = fn.alloc(bytes.length);
      for (var i = 0; i < bytes.length; i++) fn.writeByte(ptr, i, bytes[i]);
      return ptr;
    }
    function readBytes(fn, ptr, len) {
      var out = new Uint8Array(len);
      for (var i = 0; i < len; i++) out[i] = fn.readByte(ptr, i);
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

    async function vidukiSession(fn) {
      if (viduki.session && Date.now() - viduki.session.at < PEPPER_TTL_MS) return viduki.session;
      var boot = await nativeFetch(VID_API + '/bootstrap', { headers: vidHeaders({ 'X-Altcha': await getAltcha() }) });
      if (!boot.ok) throw new Error('Bootstrap failed: ' + boot.status);
      var nonce = (boot.json() || {}).n;
      if (typeof nonce !== 'string' || !/^[0-9a-f]{32}$/i.test(nonce)) throw new Error('Bad bootstrap nonce');
      var pep = await nativeFetch(VID_API + '/pepper-key', { headers: vidHeaders({ 'X-Nonce': nonce, 'X-Altcha': await getAltcha() }) });
      if (!pep.ok) throw new Error('Pepper-key failed: ' + pep.status);
      var w = splitWire(pep.json()), nb = hexToBytes(nonce);
      fn.reset();
      var hp = writeBytes(fn, w.header), bp = writeBytes(fn, w.body), np = writeBytes(fn, nb);
      if (!(fn.verifyPepper(hp, w.header.length, bp, w.body.length, np, nb.length) > 0)) throw new Error('Failed to load pepper key');
      viduki.session = { nonce: nonce, at: Date.now() };
      return viduki.session;
    }
    function clearVidukiSession(fn) {
      viduki.session = null;
      try { if (typeof fn.clear === 'function') fn.clear(); } catch (e) {}
    }

    async function extractViduki(p) {
      var type = p.type, season = p.season || 1, episode = p.episode || 1;
      try {
        var fn = (await getWasm()).exp;
        // The reply only decrypts with the client nonce and request id that asked for it.
        var ask = async function (id) {
          var sess = await vidukiSession(fn);
          var cn = randomHex(16), rid = randomHex(16);
          var path = type === 'tv'
            ? '/tv/' + encodeURIComponent(id) + '/' + encodeURIComponent(season) + '/' + encodeURIComponent(episode)
            : '/movie/' + encodeURIComponent(id);
          log.info('Viduki fetching', VID_API + path);
          var res = await nativeFetch(VID_API + path, {
            headers: vidHeaders({ 'X-Nonce': sess.nonce, 'X-Client-Nonce': cn, 'X-Request-Id': rid })
          });
          return { res: res, cn: cn, rid: rid };
        };
        var decrypt = function (o) {
          var w = splitWire(o.res.json()), cn = hexToBytes(o.cn), rid = hexToBytes(o.rid);
          fn.reset();
          var hp = writeBytes(fn, w.header), bp = writeBytes(fn, w.body), cp = writeBytes(fn, cn), rp = writeBytes(fn, rid);
          var out = fn.alloc(w.body.length);
          var len = fn.decrypt(hp, w.header.length, bp, w.body.length, cp, cn.length, rp, rid.length, out);
          if (!(len > 0)) throw new Error('Stream payload decryption failed');
          return JSON.parse(new TextDecoder().decode(readBytes(fn, out, len)));
        };

        var o = await ask(p.tmdbId);
        if (o.res.status === 401 || o.res.status === 403) {        // stale nonce / pepper: one new handshake
          clearVidukiSession(fn);
          o = await ask(p.tmdbId);
        }
        if (!o.res.ok && p.imdbId) {
          var alt = await ask(p.imdbId);
          if (alt.res.ok) o = alt;
        }
        if (!o.res.ok) throw new Error('Stream API failed: ' + o.res.status);
        var result;
        try { result = decrypt(o); }
        catch (decErr) {                                           // the other sign of a stale pepper
          clearVidukiSession(fn);
          o = await ask(p.tmdbId);
          if (!o.res.ok) throw new Error('Stream API failed on retry: ' + o.res.status);
          result = decrypt(o);
        }

        var streams = Array.isArray(result.streams) ? result.streams : [];
        if (!streams.length) return { success: false, providerId: 'viduki', error: 'No multi-language streams returned by Viduki.' };
        var active = streams.filter(function (s) { return s.language && s.language.toLowerCase() === 'english'; })[0] || streams[0];
        log.info('Viduki: ' + streams.length + ' language stream(s)');
        return {
          success: true, providerId: 'viduki', title: type === 'tv' ? 'Episode ' + episode : undefined,
          streamUrls: [active.url].concat(streams.filter(function (s) { return s.url !== active.url; }).map(function (s) { return s.url; })),
          languages: streams, selectedLanguage: active.language
        };
      } catch (err) {
        log.warn('Viduki direct extraction error:', err.message);
        if (!ctx.cancelled) { viduki.exp = null; viduki.session = null; }   // start clean next time
        return { success: false, providerId: 'viduki', error: err.message || 'Failed to extract stream from Viduki' };
      }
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
    async function handleStreamExtraction(params) {
      if (!(Number(params.tmdbId) > 0) && params.imdbId) {
        var found = await getTmdbId(params.imdbId, params.type);
        if (found > 0) params = Object.assign({}, params, { tmdbId: found });
      }
      var providerId = params.providerId || 'vidfast';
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

      // A4: Vidora (multi-language) direct API
      if (providerId === 'vidora' || providerId === 'atlantic') {   // atlantic.st is a front-end for the same backends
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
                return { success: true, providerId: providerId, title: res.title, streamUrls: res.streamUrls,
                  languages: res.languages, selectedLanguage: res.selectedLanguage,
                  subtitles: (res.subtitles || []).concat(extra) };
              });
          }).catch(function (err) { log.warn('Vidora direct failed:', err && err.message); return null; });
        });
      }

      // A5: VidZee, one full stream per language (shim/vidzee.js, compiled from the desktop extractor)
      if (providerId === 'vidzee' && window.FlixVidzee) {
        strategies = strategies.then(function (prev) {
          if (prev) return prev;
          var fetchImpl = function (url, init) {
            var h = (init && init.headers) || {};
            return nativeFetch(String(url), { headers: h, timeout: 12000, binary: !!h.Range });
          };
          return window.FlixVidzee.extractVidzeeStream({
            tmdbId: tmdbId, type: type, season: season, episode: episode, fetchImpl: fetchImpl, timeoutMs: 12000,
            log: function (m) { log.info(m); }
          }).then(function (res) {
            if (!(res.success && res.languages && res.languages.length)) {
              return { success: false, providerId: providerId, streamUrls: [], error: res.error || 'No working VidZee stream found' };
            }
            var langs = res.languages.slice().sort(function (a, b) {
              return Number(b.language === res.selectedLanguage) - Number(a.language === res.selectedLanguage);
            });
            langs.forEach(function (it) { regUrlHost(it.url, (it.headers && it.headers.Referer) || 'https://player.vidzee.wtf/'); });
            return fetchSubtitlesForTitle({ tmdbId: tmdbId, imdbId: imdbId, type: type, season: season, episode: episode })
              .catch(function () { return []; }).then(function (extra) {
                return { success: true, providerId: providerId, title: res.title,
                  streamUrls: langs.map(function (l) { return l.url; }), languages: langs,
                  selectedLanguage: res.selectedLanguage, subtitles: (extra || []).concat(res.subtitles || []) };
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

      // C: sniffer fallback (CineSrc, FilmU, … and failed direct paths)
      return strategies.then(function (direct) {
        if (direct) return direct;
        return sniffStrategy();
      });

      function sniffStrategy() {
        var targetEmbed = embedUrl;
        if (!targetEmbed) {
          var T = {
            vidfast: ['https://vidfast.pro/tv/' + tmdbId + '/' + season + '/' + episode + '?autoplay=true', 'https://vidfast.pro/movie/' + tmdbId + '?autoplay=true'],
            vidrock: ['https://vidrock.net/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vidrock.net/movie/' + tmdbId],
            viduki: ['https://viduki.net/2/tv/' + tmdbId + '/' + season + '/' + episode, 'https://viduki.net/2/movie/' + tmdbId],
            filmu: ['https://vidly.pro/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vidly.pro/movie/' + tmdbId],
            cineflix: ['https://cineflix.click/embed/tv/' + tmdbId + '/' + season + '/' + episode + '?autoplay=1&muted=1', 'https://cineflix.click/embed/movie/' + tmdbId + '?autoplay=1&muted=1'],
            vidlink: ['https://vidlink.pro/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vidlink.pro/movie/' + tmdbId],
            cinesrc: ['https://cinesrc.st/embed/tv/' + tmdbId + '/' + season + '/' + episode, 'https://cinesrc.st/embed/movie/' + tmdbId],
            vidora: ['https://vidora.ac/tv/' + tmdbId + '/' + season + '/' + episode + '?autoplay=true', 'https://vidora.ac/movie/' + tmdbId + '?autoplay=true']
          };
          var pair = T[providerId] || ['https://vaplayer.ru/embed/tv/' + tmdbId + '/' + season + '/' + episode, 'https://vaplayer.ru/embed/movie/' + tmdbId];
          targetEmbed = type === 'tv' ? pair[0] : pair[1];
        }
        return nativeCall('sniffEmbed', targetEmbed).then(function (sniffed) {
          if (sniffed && sniffed.streamUrls && sniffed.streamUrls.length > 0) {
            log.info('Sniffer captured', sniffed.streamUrls.length, 'stream(s) for', providerId);
            sniffed.streamUrls.forEach(function (u) {
              try {
                var h = new URL(u).host, origin = new URL(targetEmbed).origin;
                regHost(h, origin);
              } catch (e) {}
            });
            return fetchSubtitlesForTitle({
              tmdbId: tmdbId, type: type, season: season, episode: episode,
              providerId: providerId, embedUrl: targetEmbed, defaultSubs: sniffed.subtitles
            }).catch(function () { return sniffed.subtitles || []; }).then(function (subs) {
              // Viduki: try a direct pass just to recover the language list.
              var langPass = Promise.resolve(null);
              if (providerId === 'viduki') {
                langPass = (imdbId ? Promise.resolve(imdbId) : getImdbId(tmdbId, type).catch(function () { return undefined; }))
                  .then(function (ri) {
                    var args = { tmdbId: tmdbId, imdbId: ri, type: type, season: season, episode: episode };
                    return extractViduki(args);
                  }).then(function (fresh) {
                    return (fresh.success && fresh.languages && fresh.languages.length) ? fresh : null;
                  }).catch(function () { return null; });
              }
              // New servers may carry several audio renditions inside one HLS master.
              if (['filmu', 'cineflix', 'vidrift', 'vidnest', 'vidstuck', 'vidy'].indexOf(providerId) !== -1) langPass = masterLanguages(sniffed.streamUrls, targetEmbed);
              return langPass.then(function (fresh) {
                return {
                  success: true, providerId: providerId,
                  streamUrls: fresh ? (fresh.mirrors || fresh.languages.map(function (l) { return l.url; })) : sniffed.streamUrls,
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
          // substituting another server's streams under this server's name gave dead servers a green tick
          // and let that server win under many names. Manual single-server picks keep the fallback.
          if (!params.noFallback && !params.runId &&
              ['vidrock', 'vidlink', 'filmu', 'vidora'].indexOf(providerId) !== -1) {
              log.info('Provider', providerId, 'gave no direct streams, falling back to VidFast');
              return handleStreamExtraction(Object.assign({}, params, { providerId: 'vidfast', embedUrl: undefined }));
            }
            return { success: false, providerId: providerId, error: 'Could not extract direct stream from ' + providerId + '.' };
          });
      }

      /** One language per audio track named in the HLS master; the player switches hls.js audio tracks. */
      function masterLanguages(urls, page) {
        var m = urls.filter(function (u) { return /\.m3u8|\/playlist\//i.test(u); })[0];
        if (!m) return Promise.resolve(null);
        var origin = new URL(page).origin;
        return nativeFetch(m, { headers: { 'User-Agent': CHROME_UA, Referer: origin + '/', Origin: origin }, timeout: 6000 }).then(function (r) {
          var names = [], text = r.text(), dflt;
          text.split('\n').forEach(function (line) {
            if (!/^#EXT-X-MEDIA:.*TYPE=AUDIO/i.test(line)) return;
            var rawName = (line.match(/NAME="([^"]+)"/i) || [])[1];
            var lang = (line.match(/LANGUAGE="([^"]+)"/i) || [])[1];
            // Same function as the player (desktop src/utils/audioTrackLabel.ts): "Russian (SET Russia)".
            var n = window.FlixAudioLabel ? window.FlixAudioLabel.audioTrackLabel(rawName, lang) : rawName;
            if (n && names.indexOf(n) === -1) names.push(n);
            if (n && /DEFAULT=YES/i.test(line)) dflt = n;
          });
          if (names.length < 2) return null;
          // The master's own video-only variants were captured too; alone they have no sound.
          var mirrors = urls.filter(function (u) {
            var parts = new URL(u).pathname.split('/');
            return u === m || (text.indexOf(parts.slice(-2).join('/')) === -1 && text.indexOf('\n' + parts[parts.length - 1]) === -1);
          });
          // English first, else the track the master marks DEFAULT=YES (the first listed may be German).
          var english = names.filter(function (n) { return /^english\b/i.test(n); })[0];
          return { mirrors: mirrors, selectedLanguage: english || dflt || names[0], languages: names.map(function (n) { return { language: n, url: m }; }) };
        }).catch(function (e) { log.warn('Master audio list failed:', e.message); return null; });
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
          // Dead TikTok mirrors answer 200 with a 70-byte PNG; a real segment fills the 1 KB asked for.
          function realSegment(s) { return s.ok && s.bytes().length >= 512; }
          function probeSegment(seg, headers) {
            return nativeFetch(seg, { headers: headers, timeout: 4000, binary: true }).then(function (s) {
              var ok = realSegment(s);
              if (ok) regUrlHost(seg, 'https://vidrock.net/'); // segments live on another host that wants the same Referer
              return ok;
            });
          }
          function probe(u) {
            return nativeFetch(u, { headers: H, timeout: 4000 }).then(function (c) {
              if (!c.ok) return false;
              var lines = c.text().split('\n').filter(function (l) { return l.trim() && l.charAt(0) !== '#'; });
              if (lines.length === 0) return true;
              var first = new URL(lines[0], u).href;
              var segHeaders = { 'User-Agent': CHROME_UA, Referer: 'https://vidrock.net/', Range: 'bytes=0-1023' };
              if (first.indexOf('.m3u8') !== -1) {
                return nativeFetch(first, { headers: H, timeout: 4000 }).then(function (sub) {
                  var seg = sub.text().split('\n').filter(function (l) { return l.trim() && l.charAt(0) !== '#'; });
                  if (seg.length === 0) return true;
                  return probeSegment(new URL(seg[0], first).href, segHeaders);
                });
              }
              return probeSegment(first, segHeaders);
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
      fetchSubtitlesForTitle: fetchSubtitlesForTitle, getTmdbId: getTmdbId, measureQuality: measureQuality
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
      .then(function (q) {
        clearTimeout(timer);
        // No picture size means the number came from something that is not video (a dead mirror's
        // 70-byte placeholder segments measured "0.85 Mbps at 0x0" and won the race). No opinion instead.
        return q && q.width > 0 && q.height > 0 ? q : null;
      }, function () { clearTimeout(timer); return null; });
  }

  /** Subtitles for a title, independent of the server that produced the stream (desktop stream:subtitles). */
  function subtitles(p) {
    p = p || {};
    var id = Number(p.tmdbId) > 0 || !p.imdbId ? Promise.resolve(p.tmdbId) : shared.getTmdbId(p.imdbId, p.type);
    return id.then(function (tmdbId) {
      return shared.fetchSubtitlesForTitle({
        tmdbId: tmdbId, imdbId: p.imdbId, type: p.type, season: p.season, episode: p.episode
      });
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
