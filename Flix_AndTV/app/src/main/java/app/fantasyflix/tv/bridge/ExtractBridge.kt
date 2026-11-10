package app.fantasyflix.tv.bridge

import android.app.Activity
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * `window.FlixExtract` — native helpers for the in-WebView stream extractors
 * (web-shim/tv-extract.js), replacing what Electron's main process offered:
 *
 *  - httpFetch   : HTTP with forbidden headers (Referer/Origin/UA), no CORS
 *                  (Electron's net.fetch / axios in the main process)
 *  - solveAltcha : fast SHA-256 proof-of-work (Node crypto in vidukiExtractor)
 *  - registerStreamHost / setTouReferer : the activeStreamHosts / hostReferers
 *                  registry consumed by [StreamProxy]
 *  - sniffEmbed  : hidden-WebView network sniffer ([StreamSniffer]) replacing
 *                  the off-screen BrowserWindow sniffer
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

    private fun emit(cb: String, payload: JSONObject?) {
        val literal = payload?.toString() ?: "null"
        webView.post {
            webView.evaluateJavascript(
                "window.__flixEmit && window.__flixEmit('x:$cb', $literal)", null
            )
        }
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

                client.newCall(b.build()).execute().use { resp ->
                    out.put("ok", resp.isSuccessful)
                    out.put("status", resp.code)
                    val h = JSONObject()
                    for (n in resp.headers.names()) h.put(n.lowercase(), resp.header(n))
                    out.put("headers", h)
                    val bytes = resp.body?.bytes() ?: ByteArray(0)
                    if (binary) out.put("bodyB64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    else out.put("body", String(bytes, Charsets.UTF_8))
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

    @JavascriptInterface
    fun setTouReferer(url: String) {
        StreamProxy.lastTouStreamReferer = url
        StreamProxy.register("streams.toustream.xyz", url)
        StreamProxy.register("toustream.xyz", url)
    }

    // ── Sniffer ───────────────────────────────────────────────────────────────
    /** result = {streamUrls:[], subtitles:[]} or null (nothing found / timeout). */
    @JavascriptInterface
    fun sniffEmbed(embedUrl: String, cb: String) {
        activity.runOnUiThread {
            StreamSniffer(activity, embedUrl) { res -> emit(cb, res) }.start()
        }
    }
}
