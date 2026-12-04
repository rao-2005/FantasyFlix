package app.fantasyflix.tv.bridge

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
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
        host.contains("vidora.ac") || host.contains("hls.lol") || host.contains("totallyacdn.cc") ||
            host.contains("obj3.top") || host.contains("obj1.top") || host.contains("transcode.cfd") ||
            host.contains("vmpx.online")

    /** Vidora CDNs that serve TS segments labelled as HTML/JS to dodge scrapers. */
    private fun isVidoraSegmentHost(host: String) =
        host.contains("totallyacdn.cc") || host.contains("transcode.cfd") ||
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
            "vidrock.net", "streamembed.cc", "cinesrc.st", "vidsync.xyz",
            "vidlink.pro", "bcdn.hakunaymatata.com", "cacdn.hakunaymatata.com",
            "cdn.ngcorp.dad", "cdn1.ngcorp.dad", "celestialdreamer.lol",
            "polaroidfever.live", "crmseraph.site", "lucidmechanism.site",
            "p16-sg.tiktokcdn.com", "tiktokcdn.com", "p16-ttam-va.ibyteimg.com",
            "ibyteimg.com", "toustream.xyz", "streams.toustream.xyz",
            "videasy.to", "player.videasy.to", "api.speedracelight.com",
            "viduki.net", "multilang-api.viduki.net", "luxki440das.com",
            "slast430did.com", "embed.filmu.in", "filmu.in", "img.rousav.tech",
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
            "embed.filmu.in" to "https://embed.filmu.in/",
            "filmu.in" to "https://embed.filmu.in/",
            "img.rousav.tech" to "https://embed.filmu.in/",
            "img.animecurx.tech" to "https://embed.filmu.in/",
            "box.filmu.in" to "https://embed.filmu.in/",
            "wormhole.filmu.in" to "https://embed.filmu.in/",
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
            "vidsync.xyz" to "https://vidsync.xyz/",
            "vidlink.pro" to "https://vidlink.pro/",
            "bcdn.hakunaymatata.com" to "https://vidlink.pro/",
            "cacdn.hakunaymatata.com" to "https://vidlink.pro/",
            "toustream.xyz" to "https://toustream.xyz/tou/movies/550",
            "streams.toustream.xyz" to "https://toustream.xyz/tou/movies/550",
            "videasy.to" to "https://player.videasy.to/",
            "player.videasy.to" to "https://player.videasy.to/",
            "api.speedracelight.com" to "https://player.videasy.to/",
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

    @Volatile
    var lastTouStreamReferer: String = "https://toustream.xyz/tou/movies/550"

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
            host.contains("lucidmechanism") || host.contains("streamembed.cc") ||
            host.contains("vidrock.net")
        ) return Policy("https://vidrock.net/", "https://vidrock.net")

        // 2b. VidEasy
        if (host.contains("videasy.to") || host.contains("speedracelight.com"))
            return Policy("https://player.videasy.to/", "https://player.videasy.to")

        // 2c. Viduki
        if (host.contains("multilang-api.viduki.net"))
            return Policy("https://viduki.net/", "https://viduki.net")
        if (host.contains("viduki.net") || host.contains("luxki440das") || host.contains("slast430did"))
            return Policy("https://slast430did.com", "https://viduki.net")

        // 2d. FilmU
        if (host.contains("filmu.in") || host.contains("rousav.tech") || host.contains("animecurx.tech"))
            return Policy("https://embed.filmu.in/", "https://embed.filmu.in")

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

        // 5. TouStream
        if (host.contains("toustream.xyz")) {
            var ref = lastTouStreamReferer.ifEmpty { hostReferers[host] ?: "https://toustream.xyz/tou/movies/550" }
            if (!ref.contains("/tou/") && !ref.contains("/watch/")) {
                ref = lastTouStreamReferer.ifEmpty { "https://toustream.xyz/tou/movies/550" }
            }
            return Policy(ref, "https://toustream.xyz")
        }

        // 6. Other registered streaming hosts / HLS-looking paths
        if (activeStreamHosts.contains(host) || path.contains("/playlist/") ||
            path.contains("/hls/") || path.endsWith(".m3u8")
        ) {
            val ref = hostReferers[host] ?: DEFAULT_REFERER
            val origin = runCatching {
                val u = Uri.parse(ref); "${u.scheme}://${u.authority}"
            }.getOrDefault("https://nextgencloudfabric.com")
            return Policy(if (ref.endsWith("/")) ref else "$ref/", origin)
        }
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
            if (disguisedVidoraSeg || host.contains("tiktokcdn.com") || host.contains("ibyteimg.com") ||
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
                    ln == "content-type" || ln == "x-content-type-options" || ln == "set-cookie"
                ) continue
                headers[name] = resp.header(name) ?: continue
            }
            // Every proxied response gets open CORS (hosts were already policy-matched).
            headers.putAll(corsHeaders)

            var code = resp.code
            if (code in 300..399) code = 200
            if (code < 100 || code > 599) code = 502
            WebResourceResponse(
                mime, charset, code,
                resp.message.ifEmpty { "OK" }, headers, body?.byteStream()
                    ?: ByteArrayInputStream(ByteArray(0))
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
