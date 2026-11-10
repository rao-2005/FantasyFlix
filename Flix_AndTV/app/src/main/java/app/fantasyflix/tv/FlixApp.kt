package app.fantasyflix.tv

import android.app.Application
import android.webkit.WebView

class FlixApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // Helps debugging the web bundle over `chrome://inspect` on dev builds.
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
    }
}
