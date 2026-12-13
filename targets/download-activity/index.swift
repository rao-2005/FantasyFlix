import SwiftUI
import WidgetKit

// The target's deployment target is 16.2, so the Live Activity is always available here.
@main
struct DownloadActivityBundle: WidgetBundle {
  var body: some Widget {
    DownloadLiveActivity()
  }
}
