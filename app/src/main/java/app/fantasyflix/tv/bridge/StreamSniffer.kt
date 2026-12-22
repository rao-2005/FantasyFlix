package app.fantasyflix.tv.bridge

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * Hidden-WebView network sniffer — port of `sniffEmbedStream` in
 * Flix_Win/electron/ipc/streamExtractor.ts (off-screen BrowserWindow +
 * session.webRequest.onBeforeRequest).
 *
 * Loads a provider embed page in an invisible WebView, watches every request in
 * `shouldInterceptRequest` for HLS/MP4/TouStream/VidEasy stream URLs and
 * subtitles, and auto-clicks play buttons. Resolves with the captured URLs
 * (1.2s after the first hit so mirror manifests can arrive) or null on timeout.
 * Must be constructed/started on the UI thread.
 *
 * [cancel] tears the WebView down immediately without reporting a result (used when a
 * parallel server race has a winner, so losing servers stop consuming CPU/network while
 * the user's video plays). [onClosed] fires exactly once on any teardown (finish or cancel).
 */
class StreamSniffer(
    private val activity: Activity,
    private val embedUrl: String,
    val runId: String? = null,
    val tag: String? = null,                 // JS callback id; lets one sniff be cancelled individually
    private val onClosed: (() -> Unit)? = null,
    private val onResult: (JSONObject?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val streams = ArrayList<String>()
    private val subs = ArrayList<String>()
    @Volatile private var finished = false
    private var webView: WebView? = null
    private var clickRunnable: Runnable? = null

    private val embedOrigin: String by lazy {
        runCatching { URI(embedUrl).let { "${it.scheme}://${it.authority}" } }.getOrDefault("")
    }
    private val embedHost: String by lazy { runCatching { URI(embedUrl).host ?: "" }.getOrDefault("") }

    @SuppressLint("SetJavaScriptEnabled")
    fun start() {
        if (finished) return                      // cancelled before it ever started
        val wv = WebView(activity)
        webView = wv
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            // Keep the default WebView UA (Electron sniffer didn't override it either,
            // avoiding Turnstile UA mismatches).
        }
        wv.alpha = 0.01f
        wv.translationX = -6000f           // off-screen, but still "visible" so scripts run
        (activity.window.decorView as ViewGroup).addView(
            wv, FrameLayout.LayoutParams(1280, 720)
        )
        wv.visibility = View.VISIBLE

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView, request: WebResourceRequest
            ): WebResourceResponse? {
                val u = request.url.toString()
                if (AdBlocker.shouldBlock(request.url.host)) return AdBlocker.BLOCKED_RESPONSE
                if (isTracker(u)) return AdBlocker.BLOCKED_RESPONSE
                inspect(u)
                return null
            }

            // Shares the renderer process with the main WebView: every client must handle its death.
            @androidx.annotation.RequiresApi(26)
            override fun onRenderProcessGone(
                view: WebView, detail: android.webkit.RenderProcessGoneDetail
            ): Boolean {
                main.post { finish(false) }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                view.evaluateJavascript(SPOOF_JS, null)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = false

            // Fail fast when the provider page itself is clearly gone, instead of waiting 12s.
            // Only unambiguous cases: 404/410 and connection/DNS failures on the MAIN frame.
            // (403/503 are deliberately NOT here: Cloudflare challenge pages use them and the
            // page script clears the challenge.)
            override fun onReceivedHttpError(
                view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse
            ) {
                if (request.isForMainFrame && (errorResponse.statusCode == 404 || errorResponse.statusCode == 410) &&
                    synchronized(streams) { streams.isEmpty() }
                ) main.post { finish(false) }
            }

            override fun onReceivedError(
                view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError
            ) {
                if (!request.isForMainFrame) return
                when (error.errorCode) {
                    android.webkit.WebViewClient.ERROR_HOST_LOOKUP,
                    android.webkit.WebViewClient.ERROR_CONNECT,
                    android.webkit.WebViewClient.ERROR_BAD_URL,
                    android.webkit.WebViewClient.ERROR_UNSUPPORTED_SCHEME ->
                        if (synchronized(streams) { streams.isEmpty() }) main.post { finish(false) }
                }
            }
        }

        // Provider main-frame loads should look like a normal page.
        if (embedUrl.contains("toustream.xyz")) StreamProxy.lastTouStreamReferer = embedUrl
        wv.loadUrl(embedUrl)

        // Auto-click play + read exposed stream URLs every 500ms.
        val r = object : Runnable {
            override fun run() {
                if (finished) return
                webView?.evaluateJavascript(CLICK_JS) { raw -> handleDomResult(raw) }
                main.postDelayed(this, 500)
            }
        }
        clickRunnable = r
        main.postDelayed(r, 500)

        // Hard timeout: 12s.
        main.postDelayed({
            if (!finished) finish(streams.isNotEmpty())
        }, 12_000)
    }

    // ── Request inspection (port of the onBeforeRequest `filter`) ─────────────
    private fun isTracker(u: String) =
        u.contains("google-analytics.com") || u.contains("googlesyndication.com") ||
            u.contains("doubleclick.net") || u.contains("clarity.ms") || u.contains("popads")

    private fun inspect(u: String) {
        if ((u.endsWith(".vtt") || u.endsWith(".srt") || u.contains("format=vtt")) && !u.contains("wyzie.io")) {
            synchronized(subs) { if (!subs.contains(u)) subs.add(u) }
        }

        val isM3U8 = (u.contains(".m3u8") || u.contains("/playlist/")) &&
            !u.endsWith(".ts") && !u.endsWith(".m4s") && !u.endsWith(".html") &&
            !u.endsWith(".js") && !u.endsWith(".css") && !u.endsWith(".jpg") &&
            !u.endsWith(".png") && !u.endsWith(".jpeg") && !u.contains("demo")

        val isDirectMp4 = u.contains(".mp4") && !u.contains("init.mp4") && !u.contains("demo") &&
            !u.contains("/hls/") && !u.contains("/segment") && !u.endsWith(".ts")

        val isTou = (u.contains("streams.toustream.xyz") || u.contains("/tou/bp/")) &&
            !u.contains(".jpg") && !u.contains(".png") && !u.contains(".webp") &&
            !u.contains("/subtitles") && !u.contains("/intro")

        val isVidEasy = (u.contains("videasy.to") || u.contains("speedracelight.com")) &&
            (u.contains(".m3u8") || u.contains(".mp4") || u.contains("/stream/"))

        if (!(isM3U8 || isDirectMp4 || isTou || isVidEasy)) return
        val isNew = synchronized(streams) { if (streams.contains(u)) false else { streams.add(u); true } }
        if (!isNew) return

        registerHosts(u)
        // Wait 1.2s for additional mirror/quality manifests, then resolve.
        main.postDelayed({ if (!finished) finish(true) }, 1200)
    }

    private fun registerHosts(u: String) {
        runCatching {
            val streamHost = URI(u).host ?: return
            StreamProxy.register(streamHost, embedOrigin)
            if (embedHost.isNotEmpty()) StreamProxy.register(embedHost, embedOrigin)

            if (streamHost.contains("ngcorp.dad") || streamHost.contains("celestialdreamer")) {
                for (h in listOf("p16-sg.tiktokcdn.com", "tiktokcdn.com", "p16-ttam-va.ibyteimg.com", "ibyteimg.com"))
                    StreamProxy.register(h, "https://vidrock.net/")
            }
            if (streamHost.contains("toustream.xyz")) {
                StreamProxy.lastTouStreamReferer = embedUrl
                StreamProxy.register("streams.toustream.xyz", embedUrl)
                StreamProxy.register("toustream.xyz", embedUrl)
            }
            if (streamHost.contains("videasy.to") || embedUrl.contains("videasy.to")) {
                for (h in listOf("player.videasy.to", "videasy.to", "api.speedracelight.com"))
                    StreamProxy.register(h, "https://player.videasy.to/")
            }
        }
    }

    // ── DOM probe result ──────────────────────────────────────────────────────
    private fun handleDomResult(raw: String?) {
        if (finished || raw.isNullOrEmpty() || raw == "null") return
        try {
            val o = JSONObject(raw)
            if (o.optString("type") != "streams") return
            val arr = o.optJSONArray("urls") ?: return
            var added = false
            for (i in 0 until arr.length()) {
                val u = arr.optString(i)
                if (u.isEmpty()) continue
                val isNew = synchronized(streams) { if (streams.contains(u)) false else { streams.add(u); true } }
                if (isNew) { registerHosts(u); added = true }
            }
            if (added || streams.isNotEmpty()) finish(true)
        } catch (_: Exception) { /* ignore malformed probe output */ }
    }

    /** Stop everything and release the WebView. Idempotent; returns false if already closed. */
    private fun teardown(): Boolean {
        if (finished) return false
        finished = true
        main.removeCallbacksAndMessages(null)          // click loop, 12s timeout, 1.2s settle timers
        clickRunnable = null
        webView?.let { wv ->
            runCatching {
                wv.stopLoading()
                wv.webViewClient = WebViewClient()      // drop our interceptor reference
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
            }
        }
        webView = null
        runCatching { onClosed?.invoke() }
        return true
    }

    /** Abort without reporting a result. Safe to call from any thread. */
    fun cancel() {
        if (Looper.myLooper() == Looper.getMainLooper()) teardown()
        else main.post { teardown() }
    }

    private fun finish(success: Boolean) {
        if (finished) return
        val snapshot = synchronized(streams) { ArrayList(streams) }
        val subSnapshot = synchronized(subs) { ArrayList(subs) }
        if (!teardown()) return
        if (success && snapshot.isNotEmpty()) {
            val res = JSONObject()
            res.put("streamUrls", JSONArray(snapshot))
            val sarr = JSONArray()
            for (s in subSnapshot) sarr.put(JSONObject().put("label", "Provider Subtitle").put("lang", "en").put("url", s))
            res.put("subtitles", sarr)
            onResult(res)
        } else {
            onResult(null)
        }
    }

    companion object {
        private const val SPOOF_JS = """
            (function(){try{
              Object.defineProperty(document,'hidden',{get:function(){return false},configurable:true});
              Object.defineProperty(document,'visibilityState',{get:function(){return 'visible'},configurable:true});
              window.dispatchEvent(new Event('visibilitychange'));
              var cf=document.getElementById('cf-turnstile');
              if(cf){cf.style.display='block';cf.style.visibility='visible';cf.style.width='300px';cf.style.height='65px';}
            }catch(e){}})();
        """

        private const val CLICK_JS = """
            (function(){try{
              window.alert=function(){};window.confirm=function(){return true};window.prompt=function(){return null};
              if(window.currentStreams&&typeof window.currentStreams==='object'){
                var urls=Object.entries(window.currentStreams)
                  .filter(function(kv){return kv[0]!=='source'&&kv[0]!=='isHls'&&typeof kv[1]==='string'&&kv[1].indexOf('http')===0})
                  .map(function(kv){return kv[1]});
                if(urls.length>0)return {type:'streams',urls:urls};
              }
              var vid=document.getElementById('vid')||document.querySelector('video');
              if(vid&&vid.src&&vid.src.indexOf('http')===0&&vid.src.indexOf('blob:')!==0){
                return {type:'streams',urls:[vid.src]};
              }
              var vb=document.querySelector('button.rounded-full')||document.querySelector('div.fixed.cursor-pointer');
              if(vb){try{vb.click()}catch(e){}}
              document.querySelectorAll('video').forEach(function(v){v.muted=true;v.play().catch(function(){})});
              var btns=document.querySelectorAll('.play-btn,#play-btn,.ctrl-btn,.vjs-big-play-button,.jw-display-icon-container,[aria-label*="Play" i],button[title*="Play" i]');
              btns.forEach(function(b){
                if(b.id!=='download-btn'&&b.id!=='loading-skip-btn'&&b.id!=='skip-intro-btn'&&b.id!=='airplay-btn'&&b.id!=='cast-btn'){
                  try{b.click()}catch(e){}
                }
              });
            }catch(e){}
            return null;})();
        """
    }
}
