package app.fantasyflix.tv.bridge

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * `window.FlixExtract` — native helpers for the in-WebView stream extractors
 * (web-shim/tv-extract.js), replacing what Electron's main process offered:
 *
 *  - httpFetch   : HTTP with forbidden headers (Referer/Origin/UA), no CORS
 *                  (Electron's net.fetch / axios in the main process)
 *  - solveAltcha : fast SHA-256 proof-of-work (Node crypto in vidukiExtractor)
 *  - registerStreamHost : the activeStreamHosts / hostReferers
 *                  registry consumed by [StreamProxy]
 *  - sniffEmbed  : hidden-WebView network sniffer ([StreamSniffer]) replacing
 *                  the off-screen BrowserWindow sniffer
 *  - cancelRun   : abort every in-flight call / sniffer / altcha loop of one extraction
 *                  "run" (a parallel server race) so losers stop eating CPU and bandwidth
 *  - probeStream : verify an extraction result is actually playable (playlist + first
 *                  segment) using the same headers the playback proxy sends
 *
 * All calls are async: JS passes a callback id and receives the result through
 * `window.__flixEmit('x:<id>', payload)` (handled by tv-extract.js).
 */
class ExtractBridge(
    private val activity: Activity,
    private val webView: WebView
) {
    private val io = Executors.newCachedThreadPool()
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .build() // default TLS validation — never weakened

    // ── Run tracking (parallel server race) ──────────────────────────────────
    /** In-flight OkHttp calls per runId, so cancelRun can abort them. */
    private val runCalls = ConcurrentHashMap<String, MutableSet<Call>>()

    /** Runs that were cancelled; late work for them is refused. Bounded. */
    private val cancelledRuns: MutableSet<String> = Collections.synchronizedSet(
        Collections.newSetFromMap(object : LinkedHashMap<String, Boolean>() {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?): Boolean = size > 256
        })
    )

    private fun isCancelled(runId: String?) = !runId.isNullOrEmpty() && cancelledRuns.contains(runId)

    private fun track(runId: String?, call: Call) {
        if (runId.isNullOrEmpty()) return
        runCalls.getOrPut(runId) { Collections.synchronizedSet(HashSet()) }.add(call)
        if (isCancelled(runId)) call.cancel()          // cancelRun raced with us
    }

    private fun untrack(runId: String?, call: Call) {
        if (runId.isNullOrEmpty()) return
        val set = runCalls[runId] ?: return
        set.remove(call)
        if (set.isEmpty()) runCalls.remove(runId, set) // don't accumulate empty sets
    }

    /** Set by [shutdown]: the activity is going away, so nothing may touch its WebView any more. */
    @Volatile private var closed = false

    private fun emit(cb: String, payload: JSONObject?) {
        if (closed) return
        val literal = payload?.toString() ?: "null"
        webView.post {
            if (closed) return@post
            runCatching {
                webView.evaluateJavascript(
                    "window.__flixEmit && window.__flixEmit('x:$cb', $literal)", null
                )
            }
        }
    }

    /**
     * Release everything this bridge holds. Call from Activity.onDestroy (UI thread). Without it the
     * hidden sniffer WebViews stayed attached to a dead window, their timers kept firing, the OkHttp
     * calls kept running and the worker pool was never stopped.
     */
    fun shutdown() {
        closed = true
        ui.removeCallbacksAndMessages(null)
        sniffQueue.clear()
        activeSniffers.toList().forEach { runCatching { it.cancel() } }   // copy: cancel() edits the list
        activeSniffers.clear()
        runCalls.values.toList().forEach { calls -> calls.toList().forEach { runCatching { it.cancel() } } }
        runCalls.clear()
        io.shutdownNow()
    }

    /**
     * req = {url, method?, headers?{}, body?, timeoutMs?, binary?}
     * result = {ok, status, headers{}, body (text) | bodyB64 (binary), error?}
     */
    @JavascriptInterface
    fun httpFetch(reqJson: String, cb: String) {
        io.execute {
            val out = JSONObject()
            try {
                val req = JSONObject(reqJson)
                val runId = req.optString("runId").takeIf { it.isNotEmpty() }
                if (isCancelled(runId)) throw java.io.IOException("cancelled")
                val url = req.getString("url")
                val method = req.optString("method", "GET").uppercase()
                val timeoutMs = req.optLong("timeoutMs", 15000L)
                val binary = req.optBoolean("binary", false)

                val client = http.newBuilder()
                    .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                    .build()

                val b = Request.Builder().url(url)
                val hdrs = req.optJSONObject("headers")
                var hasUa = false
                if (hdrs != null) {
                    for (k in hdrs.keys()) {
                        if (k.equals("user-agent", true)) hasUa = true
                        b.header(k, hdrs.getString(k))
                    }
                }
                if (!hasUa) b.header("User-Agent", StreamProxy.CHROME_UA)

                val bodyStr = if (req.has("body") && !req.isNull("body")) req.getString("body") else null
                val body = bodyStr?.toRequestBody(
                    (hdrs?.optString("Content-Type")?.takeIf { it.isNotEmpty() } ?: "application/json")
                        .toMediaTypeOrNull()
                )
                b.method(method, if (method == "GET" || method == "HEAD") null else (body ?: "".toRequestBody(null)))

                val call = client.newCall(b.build())
                track(runId, call)
                try {
                    call.execute().use { resp ->
                        out.put("ok", resp.isSuccessful)
                        out.put("status", resp.code)
                        val h = JSONObject()
                        for (n in resp.headers.names()) h.put(n.lowercase(), resp.header(n))
                        out.put("headers", h)
                        val bytes = resp.body?.bytes() ?: ByteArray(0)
                        if (binary) out.put("bodyB64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        else out.put("body", String(bytes, Charsets.UTF_8))
                    }
                } finally {
                    untrack(runId, call)
                }
            } catch (e: Exception) {
                out.put("ok", false)
                out.put("status", 0)
                out.put("error", e.message ?: e.javaClass.simpleName)
            }
            emit(cb, out)
        }
    }

    /**
     * Altcha proof-of-work: find n in [0,max] where SHA(salt + n) == challenge.
     * ch = {salt, challenge, algorithm?, maxnumber?}  → {number} or {number:-1}
     */
    @JavascriptInterface
    fun solveAltcha(chJson: String, cb: String) {
        io.execute {
            val out = JSONObject()
            try {
                val ch = JSONObject(chJson)
                val runId = ch.optString("runId").takeIf { it.isNotEmpty() }
                val max = ch.optLong("maxnumber", 1_000_000L)
                val salt = ch.getString("salt").toByteArray(Charsets.UTF_8)
                val target = ch.getString("challenge").lowercase()
                val algo = when (ch.optString("algorithm", "SHA-256")) {
                    "SHA-384" -> "SHA-384"; "SHA-512" -> "SHA-512"; else -> "SHA-256"
                }
                val md = MessageDigest.getInstance(algo)
                var found = -1L
                var n = 0L
                while (n <= max) {
                    // ~1M hashes of pure CPU: bail out quickly if the race was cancelled.
                    if ((n and 0x1FFFL) == 0L && isCancelled(runId)) break
                    md.reset()
                    md.update(salt)
                    md.update(n.toString().toByteArray(Charsets.US_ASCII))
                    if (hex(md.digest()) == target) { found = n; break }
                    n++
                }
                out.put("number", found)
            } catch (e: Exception) {
                out.put("number", -1)
                out.put("error", e.message ?: "altcha failed")
            }
            emit(cb, out)
        }
    }

    private fun hex(b: ByteArray): String {
        val sb = StringBuilder(b.size * 2)
        for (x in b) sb.append(String.format("%02x", x))
        return sb.toString()
    }

    // ── Stream host registry (activeStreamHosts / hostReferers) ───────────────
    @JavascriptInterface
    fun registerStreamHost(host: String, referer: String) = StreamProxy.register(host, referer)

    /** UA + Referer/Origin the playback proxy would send for [url], as a JSON object. */
    @JavascriptInterface
    fun streamHeaders(url: String): String =
        org.json.JSONObject(StreamProxy.probeHeaders(url) as Map<*, *>).toString()

    // ── Sniffer ───────────────────────────────────────────────────────────────
    // Each sniffer is a hidden 1280x720 WebView loading a full provider embed page: heavy.
    // Cap how many run at once (extra ones queue); the rest of a parallel race waits its turn
    // instead of starving the video decoder and the UI thread.
    private class QueuedSniff(val embedUrl: String, val cb: String, val runId: String?, val priority: Int)
    private val activeSniffers = ArrayList<StreamSniffer>()      // UI thread only
    private val sniffQueue = ArrayDeque<QueuedSniff>()           // UI thread only
    private val ui = Handler(Looper.getMainLooper())

    /** Fewer at once on small boxes: every sniffer is a full web player, and they slow each other down. */
    private val maxSniffers: Int by lazy {
        val mem = android.app.ActivityManager.MemoryInfo()
        (activity.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager).getMemoryInfo(mem)
        if (mem.totalMem < 2_600_000_000L) MAX_SNIFFERS_LOW_RAM else MAX_CONCURRENT_SNIFFERS
    }

    /**
     * Drop queued sniffs and ANSWER them. Every sniff the JS side starts waits on a callback that
     * only native can deliver; a queued sniff that was silently removed left that promise pending
     * forever, which stalled the server race it belonged to and parked the viewer on the search
     * spinner. Dropping one always emits a null result.
     */
    private fun dropQueued(match: (QueuedSniff) -> Boolean) {    // UI thread
        val dropped = ArrayList<QueuedSniff>()
        val it = sniffQueue.iterator()
        while (it.hasNext()) { val q = it.next(); if (match(q)) { it.remove(); dropped.add(q) } }
        for (q in dropped) emit(q.cb, null)
    }

    private fun pumpSniffQueue() {                               // UI thread
        while (activeSniffers.size < maxSniffers && sniffQueue.isNotEmpty()) {
            val q = takeNextSniff() ?: break
            if (isCancelled(q.runId)) { emit(q.cb, null); continue }   // settle it; never leave JS waiting
            val holder = arrayOfNulls<StreamSniffer>(1)
            val sn = StreamSniffer(
                activity, q.embedUrl, q.runId, q.cb,
                onClosed = {
                    holder[0]?.let { activeSniffers.remove(it) }
                    pumpSniffQueue()
                },
                acceptCandidate = if (q.embedUrl.startsWith("https://cineflix.click/")) { u -> acceptCineflix(u, q.runId) } else null
            ) { res -> emit(q.cb, res) }
            holder[0] = sn
            activeSniffers.add(sn)
            android.util.Log.d("ExtractBridge", "sniffers active=${activeSniffers.size} queued=${sniffQueue.size}")
            // A sniffer that cannot even build its WebView must not keep its slot: with only
            // MAX_CONCURRENT_SNIFFERS of them, a leaked slot stops every later sniff in the session.
            val startError = runCatching { sn.start() }.exceptionOrNull()
            if (startError != null) {
                android.util.Log.w("ExtractBridge", "sniffer failed to start: ${startError.message}")
                activeSniffers.remove(sn)
                emit(q.cb, null)
            }
        }
    }

    /** Lowest `priority` first; ties (and missing priority = MAX) keep arrival order. */
    private fun takeNextSniff(): QueuedSniff? {                  // UI thread
        var best: QueuedSniff? = null
        for (q in sniffQueue) if (best == null || q.priority < best.priority) best = q   // strict < = stable
        if (best != null) sniffQueue.remove(best)
        return best
    }

    private fun startSniff(embedUrl: String, cb: String, runId: String?, priority: Int = Int.MAX_VALUE) {
        if (isCancelled(runId)) { emit(cb, null); return }
        activity.runOnUiThread {
            if (closed) return@runOnUiThread   // posted before onDestroy: no WebView on a dead window
            val q = QueuedSniff(embedUrl, cb, runId, priority)
            sniffQueue.addLast(q)
            // Waiting for a slot is itself bounded. A running sniffer has its own timeout, but
            // a queued one had none, so anything that held a slot held this callback with it.
            ui.postDelayed({ if (sniffQueue.remove(q)) emit(q.cb, null) }, SNIFF_QUEUE_TIMEOUT_MS)
            pumpSniffQueue()
        }
    }

    /** result = {streamUrls:[], subtitles:[]} or null (nothing found / timeout). */
    @JavascriptInterface
    fun sniffEmbed(embedUrl: String, cb: String) = startSniff(embedUrl, cb, null)

    /** Same as [sniffEmbed] but registered under [runId] so [cancelRun] can stop it. */
    @JavascriptInterface
    fun sniffEmbedRun(embedUrl: String, cb: String, runId: String) = startSniff(embedUrl, cb, runId.ifEmpty { null })

    /**
     * Like [sniffEmbedRun] plus a queue [priority] (0 = highest). When more sniffers are wanted
     * than slots exist, the lowest priority number starts first. runId may be "" (no run).
     */
    @JavascriptInterface
    fun sniffEmbedPrio(embedUrl: String, cb: String, runId: String, priority: Int) =
        startSniff(embedUrl, cb, runId.ifEmpty { null }, if (priority < 0) Int.MAX_VALUE else priority)

    /** Drop one sniff by its callback id: removed if still queued, destroyed if running. */
    @JavascriptInterface
    fun cancelSniff(cb: String) {
        if (cb.isEmpty()) return
        activity.runOnUiThread {
            dropQueued { it.cb == cb }
            activeSniffers.filter { it.tag == cb }.forEach { it.cancel() }
        }
    }

    // ── Cancellation ──────────────────────────────────────────────────────────
    /**
     * Abort everything registered under [runId]: OkHttp calls, queued + running sniffer WebViews
     * (destroyed on the UI thread), and Altcha loops. Idempotent; unknown ids are fine. A
     * cancelled runId refuses any later work (JS gets an immediate "cancelled").
     */
    @JavascriptInterface
    fun cancelRun(runId: String) {
        if (runId.isBlank()) return
        cancelledRuns.add(runId)
        runCalls.remove(runId)?.toList()?.forEach { runCatching { it.cancel() } }
        activity.runOnUiThread {
            dropQueued { it.runId == runId }
            activeSniffers.filter { it.runId == runId }.forEach { it.cancel() }   // copy: cancel() edits the list
            android.util.Log.d("ExtractBridge", "cancelRun $runId -> sniffers active=${activeSniffers.size} queued=${sniffQueue.size}")
        }
    }

    // ── Probe ─────────────────────────────────────────────────────────────────
    private class ProbeResult(val index: Int, val ok: Boolean, val reason: String?)
    private class Fetched(val code: Int, val bytes: ByteArray, val url: String)   // url: after redirects

    /** One bounded GET using the playback header policy (+ extractor headers). */
    private fun probeGet(
        url: String, extra: JSONObject?, deadlineNs: Long, range: Boolean, limit: Int,
        calls: MutableSet<Call>, runId: String?
    ): Fetched {
        val remainingMs = (deadlineNs - System.nanoTime()) / 1_000_000L
        if (remainingMs <= 50) throw java.io.IOException("timeout")
        val b = Request.Builder().url(url)
        for ((k, v) in StreamProxy.probeHeaders(url)) b.header(k, v)
        if (extra != null) for (k in extra.keys()) b.header(k, extra.optString(k))
        if (range) b.header("Range", "bytes=0-2047")
        b.header("Accept", "*/*")
        val call = http.newBuilder().callTimeout(remainingMs, TimeUnit.MILLISECONDS).build().newCall(b.build())
        calls.add(call)
        track(runId, call)
        try {
            return call.execute().use { resp ->
                val src = resp.body?.source()
                val bytes = if (src != null) {
                    src.request(limit.toLong())        // read at most `limit` bytes, then close
                    src.buffer.readByteArray(minOf(src.buffer.size, limit.toLong()))
                } else ByteArray(0)
                Fetched(resp.code, bytes, resp.request.url.toString())
            }
        } finally {
            calls.remove(call)
            untrack(runId, call)
        }
    }

    /**
     * CineFlix relay link: a MASTER playlist whose key (if any) answers 200 and whose first segment
     * passes the same probe the player gets (the 70-byte PNG of dead mirrors fails it). Same rules as
     * desktop acceptCineflix. Runs on a worker thread.
     */
    private fun acceptCineflix(u: String, runId: String?): Boolean {
        StreamProxy.register("cineflix.click", "https://cineflix.click/")
        val deadline = System.nanoTime() + 15_000L * 1_000_000L
        val calls: MutableSet<Call> = Collections.synchronizedSet(HashSet())
        try {
            val master = probeGet(u, null, deadline, false, 64 * 1024, calls, runId)
            val text = String(master.bytes, Charsets.UTF_8)
            val variant = Regex("#EXT-X-STREAM-INF[^\\n]*\\n\\s*([^#\\s]\\S*)").find(text)?.groupValues?.get(1)
            android.util.Log.d("CineFlix", "candidate HTTP ${master.code}${if (variant == null) ", no variants" else ""}")
            if (master.code != 200 || variant == null) return false
            StreamProxy.learnPlaylist(text, master.url)
            val media = resolveUrl(master.url, variant) ?: return false
            val mediaText = String(probeGet(media, null, deadline, false, 32 * 1024, calls, runId).bytes, Charsets.UTF_8)
            val key = Regex("#EXT-X-KEY:[^\\n]*URI=\"([^\"]+)\"").find(mediaText)?.groupValues?.get(1)
            if (key != null) {
                val k = resolveUrl(media, key) ?: return false
                if (probeGet(k, null, deadline, false, 64, calls, runId).code != 200) return false
            }
            val ok = probeOne(0, u, null, deadline, calls, runId)
            if (!ok.ok) android.util.Log.d("CineFlix", "candidate refused: ${ok.reason}")
            return ok.ok
        } catch (e: Exception) {
            android.util.Log.d("CineFlix", "candidate rejected: ${e.message}")
            return false
        } finally {
            calls.toList().forEach { runCatching { it.cancel() } }
        }
    }

    private fun firstUriLine(text: String): String? =
        text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") }

    private fun firstUriAfter(text: String, tag: String): String? {
        var seen = false
        for (raw in text.lineSequence()) {
            val l = raw.trim()
            if (l.startsWith(tag)) { seen = true; continue }
            if (seen && l.isNotEmpty() && !l.startsWith("#")) return l
        }
        return null
    }

    private fun resolveUrl(base: String, ref: String): String? =
        runCatching { base.toHttpUrlOrNull()?.resolve(ref)?.toString() }.getOrNull()

    private fun probeOne(
        index: Int, url: String, extra: JSONObject?, deadlineNs: Long,
        calls: MutableSet<Call>, runId: String?
    ): ProbeResult {
        fun fail(reason: String) = ProbeResult(index, false, reason)
        try {
            val path = url.lowercase().substringBefore('?')
            if (path.endsWith(".mp4") || path.endsWith(".webm") || path.endsWith(".mkv") || path.endsWith(".m4v")) {
                val r = probeGet(url, extra, deadlineNs, true, 2048, calls, runId)
                if (r.code != 200 && r.code != 206) return fail("http ${r.code}")
                return if (r.bytes.isNotEmpty()) ProbeResult(index, true, null) else fail("empty body")
            }

            // HLS (or unknown): the playlist first.
            val first = probeGet(url, extra, deadlineNs, false, 512 * 1024, calls, runId)
            if (first.code !in 200..299) return fail("http ${first.code}")
            var text = String(first.bytes, Charsets.UTF_8).trimStart('\uFEFF', ' ', '\n', '\r', '\t')
            if (!text.startsWith("#EXTM3U")) {
                // Not a playlist: accept real media bytes, reject HTML error/challenge pages.
                return if (first.bytes.isNotEmpty() && !text.startsWith("<")) ProbeResult(index, true, null)
                else fail("not a playlist")
            }
            var base = first.url
            StreamProxy.learnPlaylist(text, base)
            if (text.contains("#EXT-X-STREAM-INF")) {                     // master → first variant
                val variant = firstUriAfter(text, "#EXT-X-STREAM-INF") ?: return fail("empty master")
                val vUrl = resolveUrl(base, variant) ?: return fail("bad variant url")
                val v = probeGet(vUrl, extra, deadlineNs, false, 512 * 1024, calls, runId)
                if (v.code !in 200..299) return fail("variant http ${v.code}")
                text = String(v.bytes, Charsets.UTF_8).trimStart('\uFEFF', ' ', '\n', '\r', '\t')
                if (!text.startsWith("#EXTM3U")) return fail("variant not a playlist")
                base = v.url
                StreamProxy.learnPlaylist(text, base)
            }
            val segRef = firstUriLine(text)
            val mapRef = Regex("#EXT-X-MAP:[^\\n]*URI=\"([^\"]+)\"").find(text)?.groupValues?.get(1)
            val target = segRef ?: mapRef ?: return fail("no segments")
            val segUrl = resolveUrl(base, target) ?: return fail("bad segment url")
            val seg = probeGet(segUrl, extra, deadlineNs, true, 2048, calls, runId)
            if (seg.code != 200 && seg.code != 206) return fail("segment http ${seg.code}")
            if (seg.bytes.isEmpty()) return fail("empty segment")
            // Same verdicts the player would reach: an error page, or the 70-byte PNG that dead TikTok
            // mirrors answer with 200, is not video. (A real segment fills the 2 KB asked for.)
            if (segRef != null) {
                if (seg.bytes.size < 512) return fail("placeholder segment")
                if (Regex("^\\s*<(!doctype|html)", RegexOption.IGNORE_CASE)
                        .containsMatchIn(String(seg.bytes, 0, 256, Charsets.ISO_8859_1))) return fail("segment is a web page")
            }
            return ProbeResult(index, true, null)
        } catch (e: java.io.IOException) {
            val m = e.message ?: ""
            return fail(
                if (m.contains("timeout", true) || System.nanoTime() >= deadlineNs) "timeout"
                else if (m.contains("cancel", true)) "cancelled"
                else m.take(40).ifEmpty { "network error" }
            )
        } catch (e: Exception) {
            return fail(e.javaClass.simpleName)
        }
    }

    /**
     * req = {urls:[{url, headers?{}}...], timeoutMs?, runId?}. Probes up to 3 mirrors in parallel
     * and succeeds as soon as ANY one is playable.
     * result = {ok, index?, reason?, ms}
     */
    @JavascriptInterface
    fun probeStream(reqJson: String, cb: String) {
        io.execute {
            val t0 = System.nanoTime()
            val out = JSONObject()
            val calls: MutableSet<Call> = Collections.synchronizedSet(HashSet())
            try {
                val req = JSONObject(reqJson)
                val runId = req.optString("runId").takeIf { it.isNotEmpty() }
                val timeoutMs = req.optLong("timeoutMs", 6000L).coerceIn(500L, 20000L)
                val urls = req.optJSONArray("urls") ?: JSONArray()
                val n = minOf(urls.length(), 3)
                when {
                    n == 0 -> out.put("ok", false).put("reason", "no stream urls")
                    isCancelled(runId) -> out.put("ok", false).put("reason", "cancelled")
                    else -> {
                        val deadline = t0 + timeoutMs * 1_000_000L
                        val ecs = ExecutorCompletionService<ProbeResult>(io)
                        for (i in 0 until n) {
                            val o = urls.getJSONObject(i)
                            ecs.submit(Callable {
                                probeOne(i, o.getString("url"), o.optJSONObject("headers"), deadline, calls, runId)
                            })
                        }
                        var okRes: ProbeResult? = null
                        var firstReason: String? = null
                        var failed = 0
                        var timedOut = false
                        while (failed < n && okRes == null) {
                            val remaining = (deadline - System.nanoTime()) / 1_000_000L
                            if (remaining <= 0) { timedOut = true; break }
                            val fut = ecs.poll(remaining, TimeUnit.MILLISECONDS)
                            if (fut == null) { timedOut = true; break }
                            val r = try { fut.get() } catch (e: Exception) { ProbeResult(-1, false, "probe error") }
                            if (r.ok) okRes = r else { failed++; if (firstReason == null) firstReason = r.reason }
                        }
                        out.put("ok", okRes != null)
                        if (okRes != null) out.put("index", okRes.index)
                        else out.put(
                            "reason",
                            if (isCancelled(runId)) "cancelled" else if (timedOut) "timeout" else (firstReason ?: "failed")
                        )
                    }
                }
            } catch (e: Exception) {
                out.put("ok", false)
                out.put("reason", e.message?.take(40) ?: "probe error")
            } finally {
                // Stop the slower mirrors; no need to keep downloading once we know.
                calls.toList().forEach { runCatching { it.cancel() } }
            }
            out.put("ms", (System.nanoTime() - t0) / 1_000_000L)
            emit(cb, out)
        }
    }

    companion object {
        /**
         * Hidden sniffer WebViews allowed at once; more queue. Was 2: with ~8 servers falling back to
         * a sniff, the later ones sat in the queue (up to [SNIFF_QUEUE_TIMEOUT_MS]) and looked like
         * servers checked one after another. 6 lets the whole race start together.
         */
        private const val MAX_CONCURRENT_SNIFFERS = 6

        /** The same for boxes with about 2 GB of RAM or less. */
        private const val MAX_SNIFFERS_LOW_RAM = 4

        /** How long a sniff may wait for a slot before it is answered with "nothing found". */
        private const val SNIFF_QUEUE_TIMEOUT_MS = 25_000L
    }
}
