package app.fantasyflix.tv.bridge

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import app.fantasyflix.tv.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/**
 * Self-updater for the sideloaded TV APK — the TV counterpart of
 * electron-updater. It reads GitHub Releases, downloads the ABI-matched APK,
 * and hands it to the Android package installer (one user confirmation, then
 * the old app is replaced in place and relaunched, keeping app data).
 *
 * installMode is always 'auto': Android can install the downloaded APK after a
 * single confirm, unlike a web-only build which could only open a page.
 */
class UpdateManager(private val activity: Activity) {

    /** Called with a JSON string whenever state changes (wired by the bridge). */
    var onState: ((String) -> Unit)? = null

    private val io = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient()
    private val state = AtomicReference(initialState())
    private var downloadedApk: File? = null
    private var autoCheck = true

    private fun initialState(): JSONObject = JSONObject().apply {
        put("status", "idle")
        put("currentVersion", BuildConfig.VERSION_NAME)
        put("latestVersion", JSONObject.NULL)
        put("releaseNotes", JSONObject.NULL)
        put("releaseUrl", JSONObject.NULL)
        put("progress", JSONObject.NULL)
        put("error", JSONObject.NULL)
        put("lastCheckedAt", JSONObject.NULL)
        put("autoCheck", true)
        put("installMode", "auto")
        put("manualReason", JSONObject.NULL)
        put("platform", "android-tv")
        put("isDev", BuildConfig.DEBUG)
    }

    fun stateJson(): String = state.get().toString()

    @Synchronized   // called from the UI, JS-bridge and io threads: an unlocked read-modify-write lost updates
    private fun patch(block: JSONObject.() -> Unit) {
        val next = JSONObject(state.get().toString()).apply(block)
        state.set(next)
        onState?.invoke(next.toString())
    }

    fun setAutoCheck(enabled: Boolean): String {
        autoCheck = enabled
        patch { put("autoCheck", enabled) }
        return stateJson()
    }

    fun postpone(): String {
        // Keep the downloaded APK; nothing else to do until the user installs.
        return stateJson()
    }

    /** Check GitHub for a newer release. Returns the *current* snapshot; the
     *  real result is pushed asynchronously via onState. */
    fun check(): String {
        // A check must not throw away a running or finished download (it reset the state to "available").
        if (state.get().optString("status") in setOf("checking", "downloading", "ready")) return stateJson()
        patch {
            put("status", "checking")
            put("error", JSONObject.NULL)
        }
        io.execute {
            try {
                val url = "https://api.github.com/repos/$OWNER/$REPO/releases/latest"
                val req = Request.Builder()
                    .url(url)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "FantasyFlixTV")
                    .build()
                http.newCall(req).execute().use { resp ->
                    if (resp.code == 404) {
                        // Repo exists but has no published release yet → nothing newer.
                        patch {
                            put("status", "up-to-date")
                            put("lastCheckedAt", System.currentTimeMillis())
                        }
                        return@execute
                    }
                    if (!resp.isSuccessful) {
                        patch {
                            put("status", "error")
                            put("error", "GitHub check failed (${resp.code})")
                            put("lastCheckedAt", System.currentTimeMillis())
                        }
                        return@execute
                    }
                    val json = JSONObject(resp.body!!.string())
                    val tag = json.optString("tag_name").removePrefix("v")
                    val notes = json.optString("body", "")
                    val htmlUrl = json.optString("html_url", "")
                    val apkUrl = pickApkAsset(json.optJSONArray("assets"))

                    val newer = tag.isNotEmpty() && isNewer(tag, BuildConfig.VERSION_NAME)
                    patch {
                        put("lastCheckedAt", System.currentTimeMillis())
                        put("latestVersion", if (tag.isEmpty()) JSONObject.NULL else tag)
                        put("releaseNotes", if (notes.isEmpty()) JSONObject.NULL else notes)
                        put("releaseUrl", if (htmlUrl.isEmpty()) JSONObject.NULL else htmlUrl)
                        if (newer && apkUrl != null) {
                            put("status", "available")
                            pendingApkUrl = apkUrl
                        } else {
                            put("status", "up-to-date")
                        }
                    }
                }
            } catch (e: Exception) {
                patch {
                    put("status", "error")
                    put("error", e.message ?: "Update check failed")
                    put("lastCheckedAt", System.currentTimeMillis())
                }
            }
        }
        return stateJson()
    }

    private var pendingApkUrl: String? = null

    /** Download the APK for the available release, streaming progress. */
    fun download(): String {
        if (state.get().optString("status") in setOf("downloading", "ready")) return stateJson()
        val apkUrl = pendingApkUrl ?: run {
            patch { put("status", "error"); put("error", "No update to download") }
            return stateJson()
        }
        patch { put("status", "downloading") }
        io.execute {
            try {
                val dir = File(activity.getExternalFilesDir(null), "updates").apply { mkdirs() }
                // Clean older downloads
                dir.listFiles()?.forEach { it.delete() }
                val outFile = File(dir, "FantasyFlixTV-update.apk")

                val req = Request.Builder().url(apkUrl)
                    .header("User-Agent", "FantasyFlixTV").build()
                http.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
                    val body = resp.body!!
                    val total = body.contentLength()
                    var transferred = 0L
                    val startedAt = System.currentTimeMillis()
                    body.byteStream().use { input ->
                        outFile.outputStream().use { output ->
                            val buf = ByteArray(64 * 1024)
                            var lastEmit = 0L
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                output.write(buf, 0, n)
                                transferred += n
                                val now = System.currentTimeMillis()
                                if (now - lastEmit > 300) {
                                    lastEmit = now
                                    val secs = ((now - startedAt) / 1000.0).coerceAtLeast(0.001)
                                    emitProgress(transferred, total, (transferred / secs))
                                }
                            }
                        }
                    }
                }
                downloadedApk = outFile
                patch {
                    put("status", "ready")
                    put("progress", JSONObject.NULL)
                }
            } catch (e: Exception) {
                patch {
                    put("status", "error")
                    put("error", e.message ?: "Download failed")
                    put("progress", JSONObject.NULL)
                }
            }
        }
        return stateJson()
    }

    private fun emitProgress(transferred: Long, total: Long, bps: Double) {
        patch {
            put("progress", JSONObject().apply {
                put("percent", if (total > 0) (transferred * 100.0 / total) else 0.0)
                put("transferred", transferred)
                put("total", total)
                put("bytesPerSecond", bps)
            })
        }
    }

    /** Launch the system installer on the downloaded APK (one-tap confirm). */
    fun install(): String {
        val apk = downloadedApk
            ?: return JSONObject().put("ok", false).put("error", "No update downloaded").toString()

        // Android O+: the app must be allowed to install from unknown sources.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                .setData(Uri.parse("package:${activity.packageName}"))
            activity.startActivity(intent)
            return JSONObject().put("ok", false)
                .put("error", "Allow installs from FantasyFlix, then press Install again")
                .toString()
        }

        return try {
            val uri = FileProvider.getUriForFile(
                activity, "${activity.packageName}.fileprovider", apk
            )
            val intent = Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                putExtra(Intent.EXTRA_RETURN_RESULT, true)
            }
            activity.startActivity(intent)
            JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Install failed").toString()
        }
    }

    /** Choose the release asset matching this device's ABI, else the universal APK. */
    private fun pickApkAsset(assets: JSONArray?): String? {
        assets ?: return null
        val abis = Build.SUPPORTED_ABIS.map { it.lowercase() }
        var universal: String? = null
        for (i in 0 until assets.length()) {
            val a = assets.optJSONObject(i) ?: continue
            val name = a.optString("name").lowercase()
            val dl = a.optString("browser_download_url")
            if (!name.endsWith(".apk") || dl.isEmpty()) continue
            if (abis.any { name.contains(it) }) return dl
            if (name.contains("universal")) universal = dl
            if (universal == null) universal = dl   // first apk as last resort
        }
        return universal
    }

    /** Semantic-ish version compare: returns true when `remote` > `local`. */
    private fun isNewer(remote: String, local: String): Boolean {
        val r = remote.split(".", "-").mapNotNull { it.toIntOrNull() }
        val l = local.split(".", "-").mapNotNull { it.toIntOrNull() }
        val n = maxOf(r.size, l.size)
        for (i in 0 until n) {
            val rv = r.getOrElse(i) { 0 }
            val lv = l.getOrElse(i) { 0 }
            if (rv != lv) return rv > lv
        }
        return false
    }

    companion object {
        // Dedicated GitHub Releases repo for the TV app — separate update channel
        // from mobile (Expo) and desktop (FantasyFlix-Releases).
        const val OWNER = "rao-2005"
        const val REPO = "FantasyFlix-TV-Releases"
    }
}
