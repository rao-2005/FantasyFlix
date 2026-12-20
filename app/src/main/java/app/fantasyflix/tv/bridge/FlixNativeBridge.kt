package app.fantasyflix.tv.bridge

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView
import app.fantasyflix.tv.BuildConfig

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
            // The page may already be destroyed when a late update/download event arrives.
            runCatching {
                webView.evaluateJavascript(
                    "window.__flixEmit && window.__flixEmit('$channel', $payload)", null
                )
            }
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

    // ── Device identity (backs electronAPI.device, used by DeviceGuard) ───────
    /**
     * Stable per-box id for "one device, one registration": SHA-256 of `fantasyflix:<ANDROID_ID>`,
     * the same scheme desktop uses for its OS machine id, so the raw id never leaves the TV.
     * ANDROID_ID survives reinstalling the app (it is per signing key + user since Android 8),
     * so a blocked TV cannot shed the block by reinstalling. "" when unavailable.
     */
    @JavascriptInterface
    fun machineId(): String {
        val raw = try {
            android.provider.Settings.Secure.getString(
                activity.contentResolver, android.provider.Settings.Secure.ANDROID_ID
            )
        } catch (_: Exception) { null }?.trim()?.lowercase()
        // 9774d56d682e549c: the id a batch of old Android 2.2 builds shared; never trust it.
        if (raw.isNullOrEmpty() || raw == "9774d56d682e549c") return ""
        val digest = java.security.MessageDigest.getInstance("SHA-256")
            .digest("fantasyflix:$raw".toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    // ── Permissions (backs electronAPI.permissions → Settings › Permissions) ──
    private fun permName(kind: String): String? = when (kind) {
        "microphone" -> android.Manifest.permission.RECORD_AUDIO
        "camera" -> android.Manifest.permission.CAMERA
        else -> null
    }

    private fun permState(kind: String): String {
        val p = permName(kind) ?: return "unknown"
        if (kind == "camera" && !hasCamera()) return "restricted"
        if (androidx.core.content.ContextCompat.checkSelfPermission(activity, p) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED) return "granted"
        val prefs = activity.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
        if (!prefs.getBoolean("asked_$kind", false)) return "not-determined"
        // Asked before and the system will no longer show its prompt: only Settings can change it.
        return if (androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(activity, p))
            "not-determined" else "denied"
    }

    @JavascriptInterface
    fun permissionsStatus(): String = org.json.JSONObject().apply {
        put("platform", "android-tv")
        put("isPackaged", true)
        put("isDev", BuildConfig.DEBUG)
        put("microphone", permState("microphone"))
        put("camera", permState("camera"))
        put("localNetwork", "granted")   // plain INTERNET permission covers LAN on Android TV
    }.toString()

    /** Shows the system prompt; the outcome arrives on `permissions:result` as {kind, state}. */
    @JavascriptInterface
    fun permissionsRequest(kind: String) {
        val p = permName(kind) ?: return
        activity.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("asked_$kind", true).apply()
        activity.runOnUiThread {
            (activity as? PermissionHost)?.requestRuntimePermission(p) {
                emit("permissions:result",
                    org.json.JSONObject().put("kind", kind).put("state", permState(kind)).toString())
            }
        }
    }

    /** The app's page in system Settings (Android has no in-app revoke). */
    @JavascriptInterface
    fun permissionsOpenSettings() {
        activity.runOnUiThread {
            try {
                activity.startActivity(
                    android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                        .setData(android.net.Uri.fromParts("package", activity.packageName, null))
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) {
                try {
                    activity.startActivity(android.content.Intent(android.provider.Settings.ACTION_SETTINGS))
                } catch (_: Exception) { }
            }
        }
    }

    // ── Watch party (backs electronAPI.watchParty) ────────────────────────────
    /** True while this TV hosts a party: exiting must first remove the room code. */
    @Volatile var hostingParty = false
        private set
    @Volatile private var onPartyLeft: (() -> Unit)? = null

    @JavascriptInterface fun watchPartySetHosting(hosting: Boolean) { hostingParty = hosting }
    @JavascriptInterface fun watchPartyLeft() {
        val cb = onPartyLeft
        onPartyLeft = null
        if (cb != null) activity.runOnUiThread(cb)
    }

    /** Ask the page to leave the hosted room, then run [then] (at most [timeoutMs] later). */
    fun leaveHostedParty(timeoutMs: Long, then: () -> Unit) {
        var done = false
        val finish = { if (!done) { done = true; hostingParty = false; then() } }
        onPartyLeft = finish
        emit("watchparty:leave", "null")
        webView.postDelayed({ onPartyLeft = null; finish() }, timeoutMs)
    }

    /** Implemented by the host activity: run a runtime-permission request, then [after]. */
    interface PermissionHost {
        fun requestRuntimePermission(permission: String, after: () -> Unit)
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

    private companion object {
        const val PREFS = "flix_native"
    }
}
