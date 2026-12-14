package expo.modules.liveactivity

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LiveActivityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LiveActivity")

    // percent < 0 means indeterminate (queued / finding a stream).
    Function("showDownloadNotification") { title: String, subtitle: String, percent: Int ->
      appContext.reactContext?.let { DownloadForegroundService.show(it, title, subtitle, percent) }
      null
    }

    Function("hideDownloadNotification") {
      appContext.reactContext?.let { DownloadForegroundService.stop(it) }
      null
    }

    OnDestroy {
      appContext.reactContext?.let { DownloadForegroundService.stop(it) }
    }
  }
}
