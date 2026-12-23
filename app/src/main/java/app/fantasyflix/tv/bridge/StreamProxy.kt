package app.fantasyflix.tv.bridge

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.util.Collections
import java.util.concurrent.TimeUnit

/**
 * TV counterpart of the Electron `session.defaultSession.webRequest`
 * onBeforeSendHeaders / onHeadersReceived hooks in streamExtractor.ts.
 *
 * Stream CDNs demand specific Referer/Origin headers that a page cannot set
 * (forbidden headers) and don't send CORS headers. For hosts that match the
 * rules below, [intercept] performs the request natively with OkHttp (correct
 * headers, normal TLS validation), then returns it to the WebView with CORS
 * opened up — which is exactly what hls.js / <video> need to play the stream.
 *
 * Hosts discovered at runtime (extractor results, sniffer hits) are added via
 * [register], mirroring Electron's `activeStreamHosts` / `hostReferers`.
 */
object StreamProxy {
    const val CHROME_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

    private const val DEFAULT_REFERER = "https://nextgencloudfabric.com/"
    private const val VIDORA_REFERER = "https://vidora.ac/"

    /** Vidora's API and CDN hosts (all want the vidora.ac Referer/Origin). */
    private fun isVidoraHost(host: String) =
        host.contains("vidora.ac") || host.contains("hls.lol") || host.contains("totallyacdn.") ||
            host.contains("obj3.top") || host.contains("obj1.top") || host.contains("transcode.cfd") ||
            host.contains("vmpx.online")

    /** Vidora CDNs that serve TS segments labelled as HTML/JS to dodge scrapers. */
    private fun isVidoraSegmentHost(host: String) =
        host.contains("totallyacdn.") || host.contains("transcode.cfd") ||
            host.contains("obj3.top") || host.contains("obj1.top")

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    // ── Dynamic registry (mirrors activeStreamHosts / hostReferers) ───────────
    private val activeStreamHosts: MutableSet<String> = Collections.synchronizedSet(
        hashSetOf(
            "vaplayer.ru", "streamdata.vaplayer.ru", "nextgencloudfabric.com",
            "vidrock.net", "streamembed.cc", "cinesrc.st",
            "vidlink.pro", "bcdn.hakunaymatata.com", "cacdn.hakunaymatata.com",
            "cdn.ngcorp.dad", "cdn1.ngcorp.dad", "celestialdreamer.lol",
            "polaroidfever.live", "crmseraph.site", "lucidmechanism.site",
            "p16-sg.tiktokcdn.com", "tiktokcdn.com", "p16-ttam-va.ibyteimg.com",
            "ibyteimg.com",
            "viduki.net", "multilang-api.viduki.net", "luxki440das.com",
            "slast430did.com", "vidly.pro", "embed.filmu.in", "filmu.in", "img.rousav.tech", "api.rousav.tech",
            "img.animecurx.tech", "box.filmu.in", "wormhole.filmu.in", "api.movy.lol",
            // Vidora (multi-language) API + CDNs
            "vidora.ac", "cdn.hls.lol", "stream.hls.lol", "shegu.hls.lol", "pal.hls.lol",
            "it.hls.lol", "totallyacdn.cc", "api.obj3.top", "suzzy.obj1.top",
            "route.transcode.cfd", "prx-1566-ant-r.vmpx.online"
        )
    )

    private val hostReferers: MutableMap<String, String> = Collections.synchronizedMap(
        hashMapOf(
            "vaplayer.ru" to "https://nextgencloudfabric.com/",
            "streamdata.vaplayer.ru" to "https://nextgencloudfabric.com/",
            "nextgencloudfabric.com" to "https://nextgencloudfabric.com/",
            "viduki.net" to "https://slast430did.com",
            "multilang-api.viduki.net" to "https://viduki.net/",
            "luxki440das.com" to "https://slast430did.com",
            "slast430did.com" to "https://slast430did.com",
            "vidly.pro" to "https://vidly.pro/",
            "api.rousav.tech" to "https://vidly.pro/",
            "embed.filmu.in" to "https://vidly.pro/",
            "filmu.in" to "https://vidly.pro/",
            "img.rousav.tech" to "https://vidly.pro/",
            "img.animecurx.tech" to "https://vidly.pro/",
            "box.filmu.in" to "https://vidly.pro/",
            "wormhole.filmu.in" to "https://vidly.pro/",
            "vidrock.net" to "https://vidrock.net/",
            "streamembed.cc" to "https://vidrock.net/",
            "cdn.ngcorp.dad" to "https://vidrock.net/",
            "cdn1.ngcorp.dad" to "https://vidrock.net/",
            "celestialdreamer.lol" to "https://vidrock.net/",
            "polaroidfever.live" to "https://vidrock.net/",
            "crmseraph.site" to "https://vidrock.net/",
            "lucidmechanism.site" to "https://vidrock.net/",
            "p16-sg.tiktokcdn.com" to "https://vidrock.net/",
            "tiktokcdn.com" to "https://vidrock.net/",
            "p16-ttam-va.ibyteimg.com" to "https://vidrock.net/",
            "ibyteimg.com" to "https://vidrock.net/",
            "cinesrc.st" to "https://cinesrc.st/",
            "vidlink.pro" to "https://vidlink.pro/",
            "bcdn.hakunaymatata.com" to "https://vidlink.pro/",
            "cacdn.hakunaymatata.com" to "https://vidlink.pro/",
            "vidora.ac" to VIDORA_REFERER,
            "cdn.hls.lol" to VIDORA_REFERER,
            "stream.hls.lol" to VIDORA_REFERER,
            "shegu.hls.lol" to VIDORA_REFERER,
            "pal.hls.lol" to VIDORA_REFERER,
            "it.hls.lol" to VIDORA_REFERER,
            "totallyacdn.cc" to VIDORA_REFERER,
            "api.obj3.top" to VIDORA_REFERER,
            "suzzy.obj1.top" to VIDORA_REFERER,
            "route.transcode.cfd" to VIDORA_REFERER,
            "prx-1566-ant-r.vmpx.online" to VIDORA_REFERER
        )
    )

    /**
     * CDN hosts named by a playlist we served that no rule below covers. The desktop window runs with
     * webSecurity off, so hls.js may read a segment from ANY host; here the WebView enforces CORS, and
     * a server whose segments sit on a new CDN passed the native probe and then failed on every
     * segment in the player. These hosts are proxied only to open CORS: like on desktop, they get no
     * Referer/Origin.
     */
    private val playlistHosts: MutableSet<String> = Collections.synchronizedSet(HashSet())

    fun register(host: String?, referer: String?) {
        if (host.isNullOrBlank()) return
        activeStreamHosts.add(host)
        if (!referer.isNullOrBlank()) hostReferers[host] = referer
    }

    // ── Header policy (port of onBeforeSendHeaders) ───────────────────────────
    /** Returns null when no rewrite applies; otherwise Referer/Origin/UA policy. */
    private class Policy(val referer: String?, val origin: String?, val stripReferer: Boolean = false)

    private fun policyFor(uri: Uri): Policy? {
        val host = uri.host ?: return null
        val path = uri.path ?: ""

        // 0. Vidora. Checked BEFORE the VaPlayer rule: that one claims every "/content/" path,
        //    and Vidora's cdn.hls.lol serves its API and streams under /content/ too.
        if (isVidoraHost(host)) return Policy(VIDORA_REFERER, "https://vidora.ac")

        // 1. VaPlayer / NextGenCloudFabric
        if (host.contains("vaplayer.ru") || host.contains("nextgencloudfabric.com") ||
            host.contains("hiddenmountaintravelstories") ||
            path.contains("/pl/") || path.contains("/content/")
        ) return Policy("https://nextgencloudfabric.com/", "https://nextgencloudfabric.com")

        // 2. VidRock CDNs
        if (host.contains("tiktokcdn.com") || host.contains("ibyteimg.com") ||
            host.contains("ngcorp.dad") || host.contains("celestialdreamer") ||
            host.contains("polaroidfever") || host.contains("crmseraph") ||
            host.contains("lucidmechanism") || host.contains("ngcloud.app") ||
            host.contains("doomsday.mom") || host.contains("streamembed.cc") ||
            host.contains("vidrock.net")
        ) return Policy("https://vidrock.net/", "https://vidrock.net")

        // 2c. Viduki
        if (host.contains("multilang-api.viduki.net"))
            return Policy("https://viduki.net/", "https://viduki.net")
        if (host.contains("viduki.net") || host.contains("luxki440das") || host.contains("slast430did"))
            return Policy("https://slast430did.com", "https://viduki.net")

        // 2d. FilmU (vidly.pro): its API and every CDN host answer 404 to any other Referer
        if (host.contains("vidly.pro") || host.contains("filmu.in") || host.contains("rousav.tech") ||
            host.contains("animecurx.tech")
        ) return Policy("https://vidly.pro/", "https://vidly.pro")

        // 2d'. VidFast: its CDNs 403 without the VidFast page as Referer. Without this rule its
        // segments matched no host policy, went out bare, and a share of them 403'd — playback
        // flickered as the player dropped and recovered. Same rule as desktop and phone.
        if (host.contains("vidfast.") || host.contains("goldenkite.top"))
            return Policy("https://vidfast.pro/", "https://vidfast.pro")

        // 3. VidLink CDNs: MUST NOT send Referer/Origin (otherwise 429)
        if (host.contains("hakunaymatata.com")) return Policy(null, null, stripReferer = true)
        if (host.contains("vidlink.pro")) return Policy("https://vidlink.pro/", "https://vidlink.pro")

        // 4. CineSrc
        if (host.contains("cinesrc.st") || host.contains("bright67.online"))
            return Policy("https://cinesrc.st/", "https://cinesrc.st")

        // 5. Other registered streaming hosts / HLS-looking paths
        if (activeStreamHosts.contains(host) || path.contains("/playlist/") ||
            path.contains("/hls/") || path.endsWith(".m3u8")
        ) {
            val ref = hostReferers[host] ?: DEFAULT_REFERER
            val origin = runCatching {
                val u = Uri.parse(ref); "${u.scheme}://${u.authority}"
            }.getOrDefault("https://nextgencloudfabric.com")
            return Policy(if (ref.endsWith("/")) ref else "$ref/", origin)
        }

        // 7. CDN named inside a served playlist
        if (playlistHosts.contains(host)) return Policy(null, null, stripReferer = true)
        return null
    }

    /**
     * Headers the playback path ([intercept]) would send for [url]: User-Agent plus the
     * Referer/Origin chosen by the same host policy. Used by the native stream probe so it
     * checks exactly what hls.js will receive. Hosts without a policy get only the UA.
     */
    fun probeHeaders(url: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        out["User-Agent"] = CHROME_UA
        val policy = runCatching { policyFor(Uri.parse(url)) }.getOrNull() ?: return out
        if (!policy.stripReferer) {
            policy.referer?.let { out["Referer"] = it }
            policy.origin?.let { out["Origin"] = it }
        }
        return out
    }

    fun shouldProxy(uri: Uri): Boolean {
        val scheme = uri.scheme ?: return false
        if (scheme != "http" && scheme != "https") return false
        return policyFor(uri) != null
    }

    private val corsHeaders = mapOf(
        "Access-Control-Allow-Origin" to "*",
        "Access-Control-Allow-Methods" to "GET, POST, OPTIONS, HEAD",
        "Access-Control-Allow-Headers" to "*",
        "Access-Control-Expose-Headers" to "Content-Range, Accept-Ranges, Content-Length"
    )

    private val uriAttr = Regex("URI=\"([^\"]+)\"")

    /**
     * Learn the hosts a playlist points at (see [playlistHosts]). When the playlist was reached through
     * a redirect its relative URIs are made absolute: the WebView only knows the URL it asked for, so
     * hls.js would resolve them against the wrong host.
     */
    private fun preparePlaylist(text: String, finalUrl: HttpUrl, redirected: Boolean): String {
        // VidRift's segment hosts change names and answer 403 without the page's Referer.
        val parentReferer = hostReferers[finalUrl.host]?.takeIf { it.contains("vidrift.net") }
        fun visit(ref: String): String {
            val abs = finalUrl.resolve(ref) ?: return ref          // data:, skd: ... stay as they are
            if (parentReferer != null) register(abs.host, parentReferer)
            else if (policyFor(Uri.parse(abs.toString())) == null) playlistHosts.add(abs.host)
            return if (redirected) abs.toString() else ref
        }
        return text.lineSequence().joinToString("\n") { raw ->
            val line = raw.trim()
            when {
                line.isEmpty() -> line
                line.startsWith("#") ->
                    if (line.contains("URI=\"")) uriAttr.replace(line) { "URI=\"${visit(it.groupValues[1])}\"" } else line
                else -> visit(line)
            }
        }
    }

    /** Same learning for the native probe, so it sends what the player will send. */
    fun learnPlaylist(text: String, url: String) {
        url.toHttpUrlOrNull()?.let { preparePlaylist(text, it, false) }
    }

    /** Perform the request natively with the correct headers; open CORS on the reply. */
    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        val policy = policyFor(uri) ?: return null

        // CORS preflight: answer directly.
        if (request.method.equals("OPTIONS", ignoreCase = true)) {
            return WebResourceResponse(
                "text/plain", "utf-8", 204, "No Content", corsHeaders,
                ByteArrayInputStream(ByteArray(0))
            )
        }
        if (!request.method.equals("GET", ignoreCase = true) &&
            !request.method.equals("HEAD", ignoreCase = true)
        ) return null   // POST bodies aren't visible to shouldInterceptRequest

        return try {
            val builder = Request.Builder().url(uri.toString()).method(request.method, null)
            // Copy WebView headers except hop/identity ones we control.
            for ((k, v) in request.requestHeaders) {
                val lk = k.lowercase()
                if (lk == "host" || lk == "referer" || lk == "origin" || lk == "user-agent" ||
                    lk == "accept-encoding" || lk == "cookie"
                ) continue
                builder.header(k, v)
            }
            builder.header("User-Agent", CHROME_UA)
            if (!policy.stripReferer) {
                policy.referer?.let { builder.header("Referer", it) }
                policy.origin?.let { builder.header("Origin", it) }
            }

            val resp = client.newCall(builder.build()).execute()
            val body = resp.body
            val ct = resp.header("Content-Type") ?: ""
            var mime = ct.substringBefore(';').trim().ifEmpty { guessMime(uri) }
            val charset = Regex("charset=([^;]+)", RegexOption.IGNORE_CASE).find(ct)?.groupValues?.get(1)

            // Obfuscated segments (.html / image extensions / tos objects) → treat as TS.
            val host = uri.host ?: ""
            val path = uri.path ?: ""
            val disguisedVidoraSeg = isVidoraSegmentHost(host) &&
                Regex("^(text/html|text/javascript|application/javascript)", RegexOption.IGNORE_CASE)
                    .containsMatchIn(ct)
            // A playlist is read whole (they are small); everything else is streamed through.
            var stream = body?.byteStream() ?: ByteArrayInputStream(ByteArray(0))
            var isPlaylist = false
            if (body != null && resp.isSuccessful && request.method.equals("GET", ignoreCase = true)) {
                val head = body.source().peek().let { p -> p.request(16); p.readUtf8(minOf(p.buffer.size, 16L)) }
                if (head.trimStart('\uFEFF', ' ', '\r', '\n', '\t').startsWith("#EXTM3U")) {
                    isPlaylist = true
                    val finalUrl = resp.request.url
                    val out = preparePlaylist(body.string(), finalUrl, finalUrl != uri.toString().toHttpUrlOrNull())
                    stream = out.byteInputStream()
                }
            }
            if (isPlaylist) mime = "application/vnd.apple.mpegurl"
            else if (disguisedVidoraSeg || host.contains("tiktokcdn.com") || host.contains("ibyteimg.com") ||
                (path.contains("/content/") && path.endsWith(".html")) ||
                (path.contains("/hls/") && (path.endsWith(".jpg") || path.endsWith(".png") || path.endsWith(".jpeg"))) ||
                path.contains("/obj/tos-")
            ) mime = "video/mp2t"

            val headers = HashMap<String, String>()
            for (name in resp.headers.names()) {
                val ln = name.lowercase()
                if (ln.startsWith("access-control-") || ln == "x-frame-options" ||
                    ln == "content-security-policy" || ln == "content-disposition" ||
                    ln == "content-encoding" || ln == "transfer-encoding" ||
                    (isPlaylist && (ln == "content-length" || ln == "content-range")) ||
                    ln == "content-type" || ln == "x-content-type-options" || ln == "set-cookie"
                ) continue
                headers[name] = resp.header(name) ?: continue
            }
            // Every proxied response gets open CORS (hosts were already policy-matched).
            headers.putAll(corsHeaders)

            var code = resp.code
            // The WebView treats the stream it is given as the whole file even for a Range request (see
            // SkipAheadStream), so every seek or refill of a direct MP4 from byte N > 0 failed and the
            // picture froze after the first few seconds (VidStuck, VidLink MP4s).
            if (code == 206 && !isPlaylist) {
                val m = Regex("bytes (\\d+)-(\\d+)/(\\d+)").find(resp.header("Content-Range") ?: "")
                val start = m?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                val total = m?.groupValues?.get(3)?.toLongOrNull() ?: -1L
                if (start > 0 && total > 0) {
                    stream = SkipAheadStream(stream, start, total)
                }
            }
            if (code in 300..399) code = 200
            if (code < 100 || code > 599) code = 502
                WebResourceResponse(
                mime, if (isPlaylist) "utf-8" else charset, code,
                resp.message.ifEmpty { "OK" }, headers, stream
            )
        } catch (e: Exception) {
            android.util.Log.w("StreamProxy", "proxy failed ${uri}: ${e.message}")
            WebResourceResponse(
                "text/plain", "utf-8", 502, "Bad Gateway", corsHeaders,
                ByteArrayInputStream((e.message ?: "proxy error").toByteArray())
            )
        }
    }

    private fun guessMime(uri: Uri): String {
        val p = uri.path ?: ""
        return when {
            p.endsWith(".m3u8") -> "application/vnd.apple.mpegurl"
            p.endsWith(".ts") -> "video/mp2t"
            p.endsWith(".mp4") -> "video/mp4"
            p.endsWith(".m4s") -> "video/iso.segment"
            p.endsWith(".vtt") -> "text/vtt"
            else -> "application/octet-stream"
        }
    }
}

/**
 * The WebView treats the stream it is given as the whole file: it asks [available] how big that is (a
 * seek past it is refused, which failed every MP4 seek), then skip()s to the requested offset. This
 * one reports the file's size and absorbs the first [skipFirst] bytes without reading, so a ranged
 * answer from byte N can be handed over as the whole file.
 */
private class SkipAheadStream(
    private val inner: java.io.InputStream, private var skipFirst: Long, total: Long
) : java.io.InputStream() {
    private var remaining = total
    override fun skip(n: Long): Long {
        if (n <= 0) return 0
        val k = if (skipFirst > 0) minOf(n, skipFirst).also { skipFirst -= it } else inner.skip(n)
        remaining -= k
        return k
    }
    override fun read(): Int = inner.read().also { if (it >= 0) remaining-- }
    override fun read(b: ByteArray, off: Int, len: Int): Int =
        inner.read(b, off, len).also { if (it > 0) remaining -= it }
    override fun available(): Int = minOf(remaining.coerceAtLeast(0L), Int.MAX_VALUE.toLong()).toInt()
    override fun close() = inner.close()
}
