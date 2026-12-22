package app.fantasyflix.tv

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import app.fantasyflix.tv.bridge.AdBlocker
import app.fantasyflix.tv.bridge.DownloadBridge
import app.fantasyflix.tv.bridge.ExtractBridge
import app.fantasyflix.tv.bridge.StreamProxy
import app.fantasyflix.tv.bridge.FlixNativeBridge
import app.fantasyflix.tv.bridge.UpdateManager

/**
 * Single-activity WebView host for the FantasyFlix TV app.
 *
 * The entire UI is the existing Flix_Win web build, bundled under
 * assets/www and served over a *secure* https origin via WebViewAssetLoader.
 * A secure origin is required so the web layer can use crypto.subtle (needed by
 * the stream extractors ported from the Electron main process) and so embedded
 * players (YouTube) don't reject a file:// origin.
 */
class MainActivity : AppCompatActivity(), FlixNativeBridge.PermissionHost {

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var nativeBridge: FlixNativeBridge
    private lateinit var updateManager: UpdateManager
    private lateinit var extractBridge: ExtractBridge
    private val adBlocker = AdBlocker

    // Fullscreen video (WebChromeClient custom view) state
    private var imeWasVisible = false
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var pendingPermissionRequest: PermissionRequest? = null
    private var pendingRuntimePermission: (() -> Unit)? = null

    // Assistant voice search that arrived before the web app finished loading
    // (cold start via "search X on FantasyFlix") — delivered from onPageFinished.
    private var pageLoaded = false
    private var pendingVoiceQuery: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Remote kill switch (see KillSwitch): an earlier launch received the kill -> stay off.
        if (KillSwitch.isKilled(this)) { KillSwitch.showDisabled(this); return }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_ASSET_DOMAIN)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(0xFF000000.toInt())
        }
        setContentView(webView)

        // When the system keyboard is dismissed (Back key, Done), tell the page so it can hand
        // D-pad control back to the focus ring instead of leaving the user "inside" the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { v, insets ->
            val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (imeWasVisible && !visible) {
                webView.post {
                    webView.evaluateJavascript("window.__flixImeHidden && window.__flixImeHidden()", null)
                }
            }
            if (!imeWasVisible && visible) {
                webView.post { webView.evaluateJavascript("window.__flixImeShown && window.__flixImeShown()", null) }
            }
            imeWasVisible = visible
            ViewCompat.onApplyWindowInsets(v, insets)
        }

        configureWebView()

        updateManager = UpdateManager(this)
        nativeBridge = FlixNativeBridge(this, webView, updateManager)
        webView.addJavascriptInterface(nativeBridge, "FlixNative")
        // Stage 2: native HTTP / altcha / sniffer helpers for the in-WebView extractors
        extractBridge = ExtractBridge(this, webView)
        webView.addJavascriptInterface(extractBridge, "FlixExtract")
        // Stage 5: on-screen keyboard control for the D-pad focus layer
        webView.addJavascriptInterface(TvUi(), "FlixTV")

        adBlocker.init(this)

        webView.loadUrl(APP_ENTRY_URL)

        handleLaunchIntent(intent)
        registerBackHandler()
        // Checked after the UI is up so a slow network never delays launch. Recreating runs
        // onCreate again, which then shows the disabled screen and tears the WebView down.
        KillSwitch.check(this) { recreate() }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false   // autoplay, like Electron
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            allowFileAccess = true
            allowContentAccess = true
            loadWithOverviewMode = true
            useWideViewPort = true
            // Stream manifests/segments are frequently HTTP while the app origin is
            // HTTPS; allow mixed content so playback isn't broken. TLS certificate
            // validation is left at WebView defaults (invalid certs still rejected).
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            // Desktop-class UA so providers behave as they do in the Electron build
            userAgentString =
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                // 1a) Offline downloads (…/downloads/…): own handler for HTTP Range support
                if (url.host == APP_ASSET_DOMAIN &&
                    url.path?.startsWith(DownloadBridge.URL_PREFIX) == true
                ) {
                    return DownloadBridge.serve(this@MainActivity, request)
                }
                // 1) Serve the bundled web app from the secure appassets origin
                if (url.host == APP_ASSET_DOMAIN) {
                    return assetLoader.shouldInterceptRequest(url)
                }
                // 2a) Stream CDNs: re-issue with the required Referer/Origin and open CORS
                //     (TV equivalent of Electron onBeforeSendHeaders/onHeadersReceived)
                if (StreamProxy.shouldProxy(url)) {
                    StreamProxy.intercept(request)?.let { return it }
                }
                // 2b) Network-level ad/tracker blocking (mirrors @ghostery in Electron)
                if (adBlocker.shouldBlock(url.host)) {
                    return AdBlocker.BLOCKED_RESPONSE
                }
                return null
            }

            // Keep navigation inside the WebView; never spawn external browser.
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean = false

            // Low-memory TV boxes kill the WebView renderer. Unhandled, that crashes the whole app;
            // rebuild the screen instead.
            @androidx.annotation.RequiresApi(26)
            override fun onRenderProcessGone(
                view: WebView, detail: android.webkit.RenderProcessGoneDetail
            ): Boolean {
                android.util.Log.e("FlixLoad", "renderer gone, crashed=${detail.didCrash()}")
                if (!isFinishing && !isDestroyed) recreate()
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                android.util.Log.i("FlixLoad", "onPageFinished: $url")
                pageLoaded = true
                pendingVoiceQuery?.let { q ->
                    pendingVoiceQuery = null
                    deliverVoiceQuery(q)
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: android.webkit.WebResourceError
            ) {
                android.util.Log.e(
                    "FlixLoad",
                    "onReceivedError main=${request.isForMainFrame} ${error.errorCode} " +
                        "${error.description} url=${request.url}"
                )
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                android.util.Log.e(
                    "FlixLoad",
                    "onReceivedHttpError ${errorResponse.statusCode} url=${request.url}"
                )
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            // Watch-party WebRTC: grant mic/camera to the web layer after the OS
            // runtime permission is held. Voice/video chat is dev-build only — the web layer
            // never calls getUserMedia for it in a release build, but deny outright anyway.
            override fun onPermissionRequest(request: PermissionRequest) {
                if (!BuildConfig.DEBUG) { request.deny(); return }
                runOnUiThread {
                    val needed = mutableListOf<String>()
                    for (res in request.resources) {
                        if (res == PermissionRequest.RESOURCE_AUDIO_CAPTURE &&
                            !hasPermission(Manifest.permission.RECORD_AUDIO)
                        ) needed.add(Manifest.permission.RECORD_AUDIO)
                        if (res == PermissionRequest.RESOURCE_VIDEO_CAPTURE &&
                            !hasPermission(Manifest.permission.CAMERA)
                        ) needed.add(Manifest.permission.CAMERA)
                    }
                    if (needed.isEmpty()) {
                        request.grant(request.resources)
                    } else {
                        pendingPermissionRequest = request
                        ActivityCompat.requestPermissions(
                            this@MainActivity, needed.toTypedArray(), REQ_MEDIA_PERMS
                        )
                    }
                }
            }

            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (customView != null) { callback.onCustomViewHidden(); return }
                customView = view
                customViewCallback = callback
                (window.decorView as FrameLayout).addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                webView.visibility = View.GONE
            }

            override fun onHideCustomView() {
                customView?.let { (window.decorView as FrameLayout).removeView(it) }
                customView = null
                customViewCallback?.onCustomViewHidden()
                webView.visibility = View.VISIBLE
            }

            override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
                android.util.Log.d(
                    "FlixWeb",
                    "${msg.message()} @${msg.sourceId()}:${msg.lineNumber()}"
                )
                return true
            }
        }
    }

    // ── D-pad / remote back button ───────────────────────────────────────────
    private fun registerBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // HTML fullscreen video is showing as a native custom view: BACK just
                // leaves fullscreen (the web layer stays on the player page).
                if (customView != null) {
                    webView.evaluateJavascript(
                        "document.fullscreenElement && document.exitFullscreen && document.exitFullscreen()",
                        null
                    )
                    customViewCallback?.onCustomViewHidden()
                    return
                }
                // Let the web layer consume BACK first (close modal, exit player…).
                webView.evaluateJavascript(
                    "window.__flixHandleBack && window.__flixHandleBack()"
                ) { consumed ->
                    if (consumed != "true") {
                        if (webView.canGoBack()) webView.goBack() else exitApp()
                    }
                }
            }
        })
    }

    /**
     * Leave the app. A TV hosting a watch party first removes its room code (the page leaves the
     * room), as desktop does on window close; capped at 4 s so a dead connection never traps the
     * user. Home / task-switch are not exits and leave the party running, like minimising.
     */
    private fun exitApp() {
        if (nativeBridge.hostingParty) nativeBridge.leaveHostedParty(4000) { finish() } else finish()
    }

    override fun requestRuntimePermission(permission: String, after: () -> Unit) {
        if (hasPermission(permission)) { after(); return }
        pendingRuntimePermission?.invoke()
        pendingRuntimePermission = after
        ActivityCompat.requestPermissions(this, arrayOf(permission), REQ_RUNTIME_PERM)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!::webView.isInitialized) return
        handleLaunchIntent(intent)
    }

    /**
     * Route an assistant voice/search intent into the web layer.
     *
     * "open FantasyFlix" is a plain LEANBACK_LAUNCHER/MAIN launch (no query) and
     * needs no routing. "search X on FantasyFlix" / "play X on FantasyFlix" arrive
     * as ACTION_SEARCH or MEDIA_PLAY_FROM_SEARCH with the spoken text in `query`
     * (assistant) or SearchManager.QUERY (leanback search), or in
     * android.intent.extra.title for title-specific media requests.
     */
    private fun handleLaunchIntent(intent: Intent?) {
        intent ?: return
        val query = when (intent.action) {
            Intent.ACTION_SEARCH,
            "android.media.action.MEDIA_PLAY_FROM_SEARCH" ->
                intent.getStringExtra("query")?.takeIf { it.isNotBlank() }
                    ?: intent.getStringExtra(android.app.SearchManager.QUERY)?.takeIf { it.isNotBlank() }
                    ?: intent.getStringExtra("android.intent.extra.title")?.takeIf { it.isNotBlank() }
            else -> null
        }?.trim()
        if (query.isNullOrBlank()) return
        // Cold start: the page is still loading → hold the query until onPageFinished.
        // Warm start (onNewIntent): the app is already up → deliver straight away.
        if (pageLoaded) deliverVoiceQuery(query) else pendingVoiceQuery = query
    }

    /** Hand a spoken query to the web layer. __flixVoiceSearch itself waits for the search input. */
    private fun deliverVoiceQuery(query: String) {
        // JSONObject.quote yields a correctly escaped JS string literal (quotes, \n, U+2028 …).
        val literal = org.json.JSONObject.quote(query)
        webView.post {
            webView.evaluateJavascript(
                "window.__flixVoiceSearch && window.__flixVoiceSearch($literal)", null
            )
        }
    }

    /**
     * Remote media keys. The WebView does not reliably translate every Android
     * media keycode into a DOM key, so catch them here and forward to the shim
     * (tv-media-keys.js → __flixMediaKey), which maps them onto the player.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val name = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "playpause"
            KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
            KeyEvent.KEYCODE_MEDIA_PAUSE -> "pause"
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> "ff"
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD -> "rewind"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "next"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "prev"
            KeyEvent.KEYCODE_MEDIA_STOP -> "stop"
            else -> null
        }
        if (name != null && ::webView.isInitialized) {
            val repeatable = name == "ff" || name == "rewind"
            if (event.action == KeyEvent.ACTION_DOWN && (event.repeatCount == 0 || repeatable)) {
                webView.evaluateJavascript(
                    "window.__flixMediaKey && window.__flixMediaKey('$name')", null
                )
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    /** Exposed to JS as `FlixTV`: show/hide the IME when a text field gets D-pad focus. */
    inner class TvUi {
        @android.webkit.JavascriptInterface
        fun showKeyboard() {
            runOnUiThread {
                webView.requestFocus()
                val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                    as android.view.inputmethod.InputMethodManager
                // FORCED: IMPLICIT is ignored when a hardware keyboard/remote is attached, and the page
                // only has an input connection a moment after the box is focused.
                webView.postDelayed({
                    imm.showSoftInput(webView, android.view.inputmethod.InputMethodManager.SHOW_FORCED)
                }, 80)
            }
        }

        @android.webkit.JavascriptInterface
        fun hideKeyboard() {
            runOnUiThread {
                val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                    as android.view.inputmethod.InputMethodManager
                imm.hideSoftInputFromWindow(webView.windowToken, 0)
            }
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RUNTIME_PERM) {
            val cb = pendingRuntimePermission
            pendingRuntimePermission = null
            cb?.invoke()
        }
        if (requestCode == REQ_MEDIA_PERMS) {
            val req = pendingPermissionRequest
            pendingPermissionRequest = null
            if (req != null) {
                val allGranted = grantResults.isNotEmpty() &&
                    grantResults.all { it == PackageManager.PERMISSION_GRANTED }
                if (allGranted) req.grant(req.resources) else req.deny()
            }
        }
    }

    private fun hasPermission(p: String) =
        ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    override fun onPause() { super.onPause(); if (::webView.isInitialized) webView.onPause() }
    override fun onResume() { super.onResume(); if (::webView.isInitialized) webView.onResume() }
    override fun onDestroy() {
        if (::extractBridge.isInitialized) extractBridge.shutdown()   // sniffers, calls, worker pool
        if (::webView.isInitialized) {
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        /** androidx WebViewAssetLoader default domain → secure https context. */
        const val APP_ASSET_DOMAIN = "appassets.androidplatform.net"
        const val APP_ENTRY_URL = "https://$APP_ASSET_DOMAIN/assets/www/index.html"
        private const val REQ_MEDIA_PERMS = 7001
        private const val REQ_RUNTIME_PERM = 7002
    }
}
