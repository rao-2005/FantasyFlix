package app.fantasyflix.tv.bridge

import android.content.Context
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight host-based ad/tracker blocker, the TV counterpart to the
 * @ghostery/adblocker-electron network blocking used in the desktop build.
 *
 * It matches the request host against a blocklist (suffix match) and returns an
 * empty 200 response for blocked hosts. YouTube-related hosts are always
 * allowed so the embedded player config / segments are never cut (the Electron
 * build whitelists the same hosts to avoid "Error 153" / blank player).
 */
object AdBlocker {

    val BLOCKED_RESPONSE: WebResourceResponse
        get() = WebResourceResponse(
            "text/plain", "utf-8", ByteArrayInputStream(ByteArray(0))
        )

    private val initialized = AtomicBoolean(false)

    // Never block these — playback depends on them.
    private val allowSuffixes = listOf(
        "youtube.com", "youtube-nocookie.com", "ytimg.com",
        "googlevideo.com", "googleusercontent.com", "gstatic.com",
        "ggpht.com"
    )

    // Seed blocklist. Extend by loading a filter list file in init() later.
    private val blockedSuffixes = linkedSetOf(
        "doubleclick.net",
        "googlesyndication.com",
        "google-analytics.com",
        "googletagmanager.com",
        "googletagservices.com",
        "adservice.google.com",
        "adnxs.com",
        "scorecardresearch.com",
        "moatads.com",
        "pubmatic.com",
        "rubiconproject.com",
        "openx.net",
        "criteo.com",
        "taboola.com",
        "outbrain.com",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "onclickads.net",
        "adsterra.com",
        "exoclick.com",
        "juicyads.com",
        "hilltopads.net",
        "mgid.com",
        "revcontent.com",
        "amazon-adsystem.com",
        "facebook.net",
        "connect.facebook.net"
    )

    fun init(context: Context) {
        if (!initialized.compareAndSet(false, true)) return
        // Optional: load extra rules bundled in assets/adblock/hosts.txt
        runCatching {
            context.assets.open("adblock/hosts.txt").bufferedReader().useLines { lines ->
                lines.map { it.trim() }
                    .filter { it.isNotEmpty() && !it.startsWith("#") }
                    .forEach { blockedSuffixes.add(it) }
            }
        }
    }

    fun shouldBlock(host: String?): Boolean {
        if (host.isNullOrEmpty()) return false
        val h = host.lowercase()
        if (allowSuffixes.any { h == it || h.endsWith(".$it") }) return false
        return blockedSuffixes.any { h == it || h.endsWith(".$it") }
    }
}
