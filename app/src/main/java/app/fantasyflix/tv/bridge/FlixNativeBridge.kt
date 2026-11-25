package app.fantasyflix.tv.bridge

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView

/**
 * The single native object exposed to the web layer as `window.FlixNative`.
 *
 * The injected shim (assets/shim/tv-bridge.js) wraps these methods into the
 * `window.electronAPI` shape the Flix_Win renderer already expects, so the web
 * code needs no changes. Methods run on the WebView's JS-bridge thread; any
 * call back into the WebView is posted to the UI thread.
 *
 * Events flowing web-ward (e.g. update progress) are delivered by calling
 * `window.__flixEmit(channel, payload)` in JS.
 */
class FlixNativeBridge(
    private val activity: Activity,
    private val webView: WebView,
    private val updateManager: UpdateManager
) {
    init {
        updateManager.onState = { json -> emit("update:state", json) }
    }

    /** Deliver an event to the web layer; `payload` must be a valid JS literal. */
    private fun emit(channel: String, payload: String) {
        webView.post {
            webView.evaluateJavascript(
                "window.__flixEmit && window.__flixEmit('$channel', $payload)", null
            )
        }
    }

    // ── Updates (backs window.electronAPI.updates) ────────────────────────────
    @JavascriptInterface fun updateGetState(): String = updateManager.stateJson()
    @JavascriptInterface fun updateCheck(): String = updateManager.check()
    @JavascriptInterface fun updateDownload(): String = updateManager.download()
    @JavascriptInterface fun updateInstall(): String = updateManager.install()
    @JavascriptInterface fun updatePostpone(): String = updateManager.postpone()
    @JavascriptInterface fun updateSetAutoCheck(enabled: Boolean): String =
        updateManager.setAutoCheck(enabled)

    // ── Continuity LAN server (backs ipcRenderer shim + continuityBridge) ─────
    @JavascriptInterface
    fun continuityUpdateState(json: String) = ContinuityServer.updateState(json)

    /** json = {active:boolean, deviceId?:string, deviceName?:string} */
    @JavascriptInterface
    fun continuitySetActive(json: String) {
        val o = try { org.json.JSONObject(json) } catch (_: Exception) { return }
        ContinuityServer.setActive(
            o.optBoolean("active", false),
            if (o.isNull("deviceId")) null else o.optString("deviceId"),
            if (o.isNull("deviceName")) null else o.optString("deviceName")
        )
    }

    /** LAN IPv4 for advertising the server in the device-group doc ("" if offline). */
    @JavascriptInterface fun continuityLocalIp(): String = ContinuityServer.localIpv4() ?: ""

    /** Human-readable device name (stands in for os.hostname()). */
    @JavascriptInterface
    fun deviceName(): String {
        val fromSettings = try {
            android.provider.Settings.Global.getString(activity.contentResolver, "device_name")
        } catch (_: Exception) { null }
        return fromSettings?.takeIf { it.isNotBlank() }
            ?: android.os.Build.MODEL?.takeIf { it.isNotBlank() }
            ?: "Android TV"
    }

    /** Authoritative camera presence (WebView enumerateDevices can be empty pre-permission). */
    @JavascriptInterface
    fun hasCamera(): Boolean =
        activity.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY)

    // Route LAN "transfer" POSTs to the renderer (same channel the desktop used).
    private val continuityTransferHook = run {
        ContinuityServer.onTransfer = { byName ->
            val payload = org.json.JSONObject().apply { if (byName != null) put("byName", byName) }
            emit("continuity:transfer-requested", payload.toString())
        }
    }

    // ── Platform info ─────────────────────────────────────────────────────────
    @JavascriptInterface fun platform(): String = "android-tv"
    @JavascriptInterface fun appVersion(): String =
        activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: ""

    @JavascriptInterface
    fun log(message: String) {
        android.util.Log.d("FlixBridge", message)
    }

    // ── Downloads (backs window.electronAPI.download via web-shim/tv-downloads.js) ──
    // downloadStart returns immediately ({"accepted":true}); progress arrives on channel
    // `download:progress` and the final outcome on `download:result` (see DownloadBridge).
    private val downloads = DownloadBridge(activity) { channel, payload -> emit(channel, payload) }

    @JavascriptInterface fun downloadStart(paramsJson: String): String = downloads.start(paramsJson)
    @JavascriptInterface fun downloadCancel(key: String): String = downloads.cancel(key)
    @JavascriptInterface fun downloadGetDir(): String = downloads.getDir()
    @JavascriptInterface fun downloadCheckExists(path: String): Boolean = downloads.checkExists(path)
    @JavascriptInterface fun downloadDeleteFile(path: String): String = downloads.deleteFile(path)
    /** No file manager on TV; the shim shows the path instead. */
    @JavascriptInterface fun downloadOpenFolder() {}
}
