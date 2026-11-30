package app.fantasyflix.tv

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

/**
 * Remote kill switch — TV counterpart of desktop electron/killSwitch.ts.
 *
 * The owner sets `enabled: true` on the Firestore document `config/killSwitch`; the next launch
 * reads it and the app stops working for good. Desktop shreds its own program files. An Android
 * app cannot delete or corrupt its own APK, so the TV does the closest safe thing:
 *  - it remembers the kill and never loads the app again (until it is reinstalled);
 *  - `mode: "delete"` also opens the system uninstall prompt (the user confirms it).
 * Same safety rules as desktop:
 *  - release builds only (a debug build on a dev machine is never touched);
 *  - fails OPEN: no network, no document, or `enabled` not strictly true -> launch normally;
 *  - never touches user data (watch history, settings): only the app itself is disabled.
 *
 * The check runs in the background after the UI has started, so a slow network never delays
 * launch; if it fires, the UI is replaced at that moment.
 */
object KillSwitch {
    private const val PROJECT_ID = "audio-midas"
    private const val API_KEY = "AIzaSyBKv9a70P9TAaK2TVuPdNL2elHx-lwP6Uk"
    private const val DOC_URL =
        "https://firestore.googleapis.com/v1/projects/$PROJECT_ID/databases/(default)/documents/config/killSwitch?key=$API_KEY"
    private const val PREFS = "flix_kill"
    private const val KEY_KILLED = "killed"
    private const val KEY_MODE = "mode"

    /** True when an earlier launch already received the kill. */
    fun isKilled(context: Context): Boolean =
        !BuildConfig.DEBUG &&
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_KILLED, false)

    /** Read the flag off the UI thread; calls [onKill] on the UI thread only if it is set. */
    fun check(activity: Activity, onKill: () -> Unit) {
        if (BuildConfig.DEBUG) return
        Thread {
            val mode = readFlag() ?: return@Thread
            activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_KILLED, true).putString(KEY_MODE, mode).apply()
            android.util.Log.w("KillSwitch", "Remote kill flag is set (mode=$mode). Disabling the app.")
            activity.runOnUiThread { if (!activity.isFinishing) onKill() }
        }.apply { isDaemon = true; name = "kill-switch" }.start()
    }

    /** "corrupt" | "delete" when enabled, null otherwise (and on any error). */
    private fun readFlag(): String? = try {
        val client = OkHttpClient.Builder().callTimeout(3500, TimeUnit.MILLISECONDS).build()
        client.newCall(Request.Builder().url(DOC_URL).build()).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val fields = org.json.JSONObject(resp.body?.string() ?: return null).optJSONObject("fields")
                ?: return null
            val enabled = fields.optJSONObject("enabled")?.let { it.has("booleanValue") && it.getBoolean("booleanValue") } == true
            if (!enabled) return null
            if (fields.optJSONObject("mode")?.optString("stringValue") == "delete") "delete" else "corrupt"
        }
    } catch (_: Exception) {
        null
    }

    /** Replace the activity's content with the "no longer available" screen. */
    fun showDisabled(activity: Activity) {
        val mode = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_MODE, "corrupt")
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.BLACK)
            setPadding(96, 96, 96, 96)
        }
        root.addView(TextView(activity).apply {
            text = "FantasyFlix is no longer available"
            setTextColor(Color.WHITE)
            textSize = 28f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        })
        root.addView(TextView(activity).apply {
            text = if (mode == "delete") "Please uninstall the app." else "This app has been turned off."
            setTextColor(0xB3FFFFFF.toInt())
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 0)
        })
        activity.setContentView(root)
        if (mode == "delete") {
            try {
                activity.startActivity(
                    Intent(Intent.ACTION_DELETE, Uri.parse("package:${activity.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) { /* the disabled screen stays */ }
        }
    }
}
