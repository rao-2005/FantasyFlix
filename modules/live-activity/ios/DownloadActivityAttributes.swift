import Foundation

#if canImport(ActivityKit)
import ActivityKit

/// Shared between the app (which starts and updates the activity) and the widget extension
/// (which draws it). The widget target compiles the very same file through a symlink, so the
/// two sides can never drift apart.
@available(iOS 16.2, *)
public struct DownloadActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    /// 0...1. Ignored while `phase` is `.completed` or `.failed`.
    public var progress: Double
    /// "S1:E1 · 480p", "1.2 GB of 2.5 GB", whatever the app wants under the title.
    public var subtitle: String
    public var phase: Phase

    public init(progress: Double, subtitle: String, phase: Phase = .downloading) {
      self.progress = max(0, min(1, progress))
      self.subtitle = subtitle
      self.phase = phase
    }
  }

  public enum Phase: String, Codable, Hashable {
    case downloading
    case completed
    case failed
  }

  /// Fixed for the life of the activity.
  public var title: String

  public init(title: String) {
    self.title = title
  }
}
#endif
