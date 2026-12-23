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
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * Hidden-WebView network sniffer — port of `sniffEmbedStream` in
 * Flix_Win/electron/ipc/streamExtractor.ts (off-screen BrowserWindow +
 * session.webRequest.onBeforeRequest).
 *
 * Loads a provider embed page in an invisible WebView, watches every request in
 * `shouldInterceptRequest` for HLS/MP4 stream URLs and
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
    /** CineFlix only: decides (off the UI thread) whether a relay link is a stream worth playing. */
    private val acceptCandidate: ((String) -> Boolean)? = null,
    private val onResult: (JSONObject?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val streams = ArrayList<String>()
    private val subs = ArrayList<String>()
    private val deadStreams: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())
    @Volatile private var finished = false
    private var webView: WebView? = null
    private var clickRunnable: Runnable? = null
    private var committed = false
    private val isCineflix = embedUrl.startsWith("https://cineflix.click/")
    private var cineflixLastResort = false
    private val cineflixSeen: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())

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
            // Hidden page: never allowed to start audible playback. Muted autoplay (what MUTE_JS forces) still works.
            mediaPlaybackRequiresUserGesture = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            // Keep the default WebView UA (Electron sniffer didn't override it either,
            // avoiding Turnstile UA mismatches).
            blockNetworkImage = true       // nobody sees this page: leave CPU and bandwidth to its player
        }
        // Older TV WebViews add "X-Requested-With: <app package>" to every request, which tells a
        // provider it is not a browser. Electron sends no such header.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            runCatching { WebSettingsCompat.setRequestedWithHeaderOriginAllowList(wv.settings, emptySet()) }
        }
        wv.alpha = 0.01f
        wv.translationX = -6000f           // off-screen, but still "visible" so scripts run
        (activity.window.decorView as ViewGroup).addView(
            wv, FrameLayout.LayoutParams(1280, 720)
        )
        wv.visibility = View.VISIBLE
        // Never takes D-pad focus, never exposed to accessibility / screen readers.
        wv.isFocusable = false
        wv.isFocusableInTouchMode = false
        wv.isClickable = false
        wv.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        // Silence: the script must run before ANY page script, so register it as a document-start script.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            runCatching { androidx.webkit.WebViewCompat.addDocumentStartJavaScript(wv, MUTE_JS, setOf("*")) }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView, request: WebResourceRequest
            ): WebResourceResponse? {
                val u = request.url.toString()
                if (AdBlocker.shouldBlock(request.url.host)) return AdBlocker.BLOCKED_RESPONSE
                if (isTracker(u) || isNextEpisode(u)) return AdBlocker.BLOCKED_RESPONSE
                if (isCineflix && u.startsWith(CINEFLIX_RELAY)) {
                    // CineFlix tries its sources in turn and starts with vixsrc (720p at most, often
                    // refused): hold that one back until the others had their turn, as desktop does.
                    if (!cineflixLastResort && cineflixSource(u).contains("//vixsrc.")) return AdBlocker.BLOCKED_RESPONSE
                    offerCineflix(u)
                    return null
                }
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

            // The page is up: from here it gets the same 12s to produce a stream as on desktop.
            override fun onPageCommitVisible(view: WebView, url: String) {
                if (committed) return
                committed = true
                if (!isCineflix) main.postDelayed({ giveUp() }, RUN_MS)   // CineFlix has its own, longer limit
            }

            // Fallback for WebViews without DOCUMENT_START_SCRIPT: as early as a page lets us.
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                view.evaluateJavascript(MUTE_JS, null)
            }

            override fun onPageFinished(view: WebView, url: String) {
                view.evaluateJavascript(MUTE_JS, null)
                view.evaluateJavascript(SPOOF_JS, null)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                isNextEpisode(request.url.toString())

            // Fail fast when the provider page itself is clearly gone, instead of waiting 12s.
            // Only unambiguous cases: 404/410 and connection/DNS failures on the MAIN frame.
            // (403/503 are deliberately NOT here: Cloudflare challenge pages use them and the
            // page script clears the challenge.)
            override fun onReceivedHttpError(
                view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse
            ) {
                // A stream is captured when REQUESTED, before anyone knows it works (VidFast asks its servers
                // one after another: 403, 500, ... then one that plays). Drop a capture whose own response
                // failed so the sniffer keeps listening for the page's next server. Only requests the
                // WebView itself makes are visible here; a URL the page merely holds in a variable is not.
                if (errorResponse.statusCode >= 400 && !finished) {
                    val failed = request.url.toString()
                    val removed = synchronized(streams) { streams.remove(failed) }
                    if (removed) {
                        deadStreams.add(failed)
                        android.util.Log.i("StreamSniffer", "Dropped capture that answered HTTP ${errorResponse.statusCode}: ${failed.take(100)}")
                    }
                }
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
        // FilmU's player (vidly.pro) plays only inside a frame, as on any site that embeds it; opened on
        // its own it redirects to /embed-only. Same page the desktop sniffer builds.
        if (embedUrl.startsWith("https://vidly.pro/")) {
            val frame = "<body style=\"margin:0\"><iframe src=\"${embedUrl.replace("\"", "%22")}\" " +
                "allow=\"autoplay; fullscreen; encrypted-media\" style=\"border:0;width:100vw;height:100vh\"></iframe>"
            wv.loadDataWithBaseURL("https://embed.invalid/", frame, "text/html", "utf-8", null)
        } else wv.loadUrl(embedUrl)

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

        // Ceiling from the start, page load included. A flat 12s was measured on a fast computer; a TV
        // box can spend most of that just loading the page, and every server then read "No stream".
        main.postDelayed({ giveUp() }, if (isCineflix) CINEFLIX_MAX_MS else MAX_MS)
        if (isCineflix) main.postDelayed({
            if (!finished) { cineflixLastResort = true; webView?.reload() }   // now vixsrc links are allowed too
        }, 12_000L)
    }

    /** The address a CineFlix relay link stands for (base64url JSON in the link, field "u"). */
    private fun cineflixSource(url: String): String = runCatching {
        val part = url.substringBefore('?').substringAfterLast('/').substringBefore('.')
        val json = String(android.util.Base64.decode(part, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING), Charsets.UTF_8)
        JSONObject(json).optString("u")
    }.getOrDefault("")

    private fun offerCineflix(u: String) {
        val check = acceptCandidate ?: return
        if (!cineflixSeen.add(u)) return                       // request thread; set only touched here
        Thread {
            val ok = runCatching { check(u) }.getOrDefault(false)
            if (ok) main.post {
                if (finished) return@post
                synchronized(streams) { streams.add(u) }
                finish(true)
            }
        }.start()
    }

    private fun giveUp() {
        if (!finished) finish(synchronized(streams) { streams.isNotEmpty() })
    }

    // ── Request inspection (port of the onBeforeRequest `filter`) ─────────────
    /** VidRift's page moves on to the next episode by itself; its stream must not be taken for this one's. */
    private fun isNextEpisode(u: String) = u.contains("autonext=1") && u != embedUrl

    /** Audio-only and subtitle playlists of a master: not something to play on their own. */
    private val trackPlaylist = Regex("/(audio|subtitles)_[^/]*\\.m3u8|/(audio|subs)/[^/]+/index\\.m3u8")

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
            !u.endsWith(".png") && !u.endsWith(".jpeg") && !u.contains("demo") &&
            !trackPlaylist.containsMatchIn(u)

        val isDirectMp4 = u.contains(".mp4") && !u.contains("init.mp4") && !u.contains("/init-") && !u.contains("demo") &&
            !u.contains("/hls/") && !u.contains("/segment") && !u.endsWith(".ts")

        if (!(isM3U8 || isDirectMp4)) return
        val isNew = synchronized(streams) { if (streams.contains(u)) false else { streams.add(u); true } }
        if (!isNew) return
        if (deadStreams.contains(u)) { synchronized(streams) { streams.remove(u) }; return }

        registerHosts(u)
        // Wait for additional mirror/quality manifests, then resolve. A master playlist already lists
        // its variants, so what follows it is mostly its own children: wait half as long (as desktop).
        val settleMs = if (u.contains("master.m3u8", ignoreCase = true)) 600L else 1200L
        main.postDelayed({
            // Every capture so far failed: keep listening (the next capture arms a new timer).
            if (!finished && synchronized(streams) { streams.isNotEmpty() }) finish(true)
        }, settleMs)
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
                if (u.isEmpty() || deadStreams.contains(u)) continue
                val isNew = synchronized(streams) { if (streams.contains(u)) false else { streams.add(u); true } }
                if (isNew) { registerHosts(u); added = true }
            }
            if (added || synchronized(streams) { streams.isNotEmpty() }) finish(true)
        } catch (_: Exception) { /* ignore malformed probe output */ }
    }

    /** Stop everything and release the WebView. Idempotent; returns false if already closed. */
    private fun teardown(): Boolean {
        if (finished) return false
        finished = true
        main.removeCallbacksAndMessages(null)          // click loop, timeouts, settle timers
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
        /** Time a loaded page gets to request a stream. */
        private const val RUN_MS = 12_000L

        /** Longest a sniff may run in total. tv-extract.js SNIFF_CALL_TIMEOUT_MS must stay above this + the queue wait. */
        private const val MAX_MS = 20_000L

        /** CineFlix works through its sources one after the other, so it gets longer (desktop: 27 s). */
        private const val CINEFLIX_MAX_MS = 27_000L
        private const val CINEFLIX_RELAY = "https://cineflix.click/sp/hls/"

        /** Forces every media element and audio path of a hidden page silent; nobody should hear or see these. */
        private const val MUTE_JS = """
            (function(){try{
              if(window.__flixMuted)return;window.__flixMuted=true;
              var M=HTMLMediaElement.prototype;
              var dM=Object.getOwnPropertyDescriptor(M,'muted'),dV=Object.getOwnPropertyDescriptor(M,'volume');
              var setM=dM&&dM.set,setV=dV&&dV.set;
              function hush(e){try{setM&&setM.call(e,true);setV&&setV.call(e,0);}catch(x){}}
              if(dM)Object.defineProperty(M,'muted',{get:function(){return true},set:function(){hush(this)},configurable:true});
              if(dV)Object.defineProperty(M,'volume',{get:function(){return 0},set:function(){hush(this)},configurable:true});
              var play=M.play;
              M.play=function(){hush(this);return play.apply(this,arguments)};
              try{Object.defineProperty(M,'defaultMuted',{get:function(){return true},set:function(){},configurable:true})}catch(e){}
              ['loadstart','loadedmetadata','canplay','playing','volumechange'].forEach(function(t){
                document.addEventListener(t,function(ev){if(ev.target&&ev.target.tagName)hush(ev.target)},true)});
              // Web Audio: nothing may reach the speakers.
              var C=window.AudioContext||window.webkitAudioContext;
              if(window.AudioNode&&AudioNode.prototype.connect){
                var con=AudioNode.prototype.connect;
                AudioNode.prototype.connect=function(t){
                  if(window.AudioDestinationNode&&t instanceof AudioDestinationNode)return t;
                  return con.apply(this,arguments)};
              }
              try{window.speechSynthesis.speak=function(){};}catch(e){}
              // No media session: no Now Playing card, no transport-control capture.
              var ms={metadata:null,playbackState:'none',setActionHandler:function(){},setPositionState:function(){},setCameraActive:function(){},setMicrophoneActive:function(){}};
              try{Object.defineProperty(navigator,'mediaSession',{get:function(){return ms},configurable:true})}catch(e){}
            }catch(e){}})();
        """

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
