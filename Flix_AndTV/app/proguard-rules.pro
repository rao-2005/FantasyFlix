# Keep the JS bridge interface names (reflected by @JavascriptInterface).
-keepclassmembers class app.fantasyflix.tv.bridge.** { @android.webkit.JavascriptInterface <methods>; }
-keep class app.fantasyflix.tv.** { *; }
