import ExpoModulesCore
import UIKit

#if canImport(ActivityKit)
import ActivityKit
#endif

/// Device identifiers that have a Dynamic Island. Anything newer is caught by the safe-area
/// fallback below, so this list does not have to be updated for every release.
private let dynamicIslandModels: Set<String> = [
  "iPhone14,7", "iPhone14,8",                                 // 14 / 14 Plus (Pro pair below)
  "iPhone15,2", "iPhone15,3",                                 // 14 Pro / Pro Max
  "iPhone15,4", "iPhone15,5", "iPhone16,1", "iPhone16,2",     // 15 line
  "iPhone17,1", "iPhone17,2", "iPhone17,3", "iPhone17,4",     // 16 line
  "iPhone17,5",                                               // 16e
  "iPhone18,1", "iPhone18,2", "iPhone18,3", "iPhone18,4",     // 17 line
]

private func currentDeviceModel() -> String {
  // The simulator reports the host machine, so ask it which device it is simulating.
  if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] {
    return simulated
  }
  var systemInfo = utsname()
  uname(&systemInfo)
  return withUnsafePointer(to: &systemInfo.machine) {
    $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(validatingUTF8: $0) ?? "" }
  }
}

/// iPhone 14 Pro and later: the island pushes the top safe area to 59pt or more, where notched
/// phones sit at 44-48pt. Used as a fallback so devices released after this build still count.
@MainActor
private func hasDynamicIsland() -> Bool {
  guard UIDevice.current.userInterfaceIdiom == .phone else { return false }
  if dynamicIslandModels.contains(currentDeviceModel()) { return true }
  let window = UIApplication.shared.connectedScenes
    .compactMap { $0 as? UIWindowScene }
    .flatMap { $0.windows }
    .first { $0.isKeyWindow } ?? UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first
  guard let top = window?.safeAreaInsets.top else { return false }
  return top >= 51
}

public class LiveActivityModule: Module {
  /// Our own ids, so JS never holds an ActivityKit object.
  private var activities: [String: Any] = [:]

  public func definition() -> ModuleDefinition {
    Name("LiveActivity")

    /// True only where the Dynamic Island can actually show this: iOS 16.2+, Live Activities
    /// allowed by the user, and a device that has an island.
    AsyncFunction("isSupported") { () -> Bool in
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *) else { return false }
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
      return await MainActor.run { hasDynamicIsland() }
      #else
      return false
      #endif
    }

    Function("start") { (title: String, subtitle: String, progress: Double) -> String? in
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *),
            ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
      let attributes = DownloadActivityAttributes(title: title)
      let state = DownloadActivityAttributes.ContentState(
        progress: progress, subtitle: subtitle, phase: .downloading
      )
      do {
        let activity = try Activity.request(
          attributes: attributes,
          content: .init(state: state, staleDate: nil),
          pushType: nil
        )
        self.activities[activity.id] = activity
        return activity.id
      } catch {
        NSLog("[LiveActivity] start failed: %@", error.localizedDescription)
        return nil
      }
      #else
      return nil
      #endif
    }

    AsyncFunction("update") { (id: String, progress: Double, subtitle: String) in
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *),
            let activity = self.activities[id] as? Activity<DownloadActivityAttributes> else { return }
      let state = DownloadActivityAttributes.ContentState(
        progress: progress, subtitle: subtitle, phase: .downloading
      )
      await activity.update(ActivityContent(state: state, staleDate: nil))
      #endif
    }

    /// Final state. While the app is in the background the finished activity is left on screen
    /// for a while so the Dynamic Island can show that the download is done; in the foreground
    /// the app itself already says so, so it goes away at once.
    AsyncFunction("finish") { (id: String, failed: Bool, subtitle: String) in
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *),
            let activity = self.activities[id] as? Activity<DownloadActivityAttributes> else { return }
      let state = DownloadActivityAttributes.ContentState(
        progress: failed ? 0 : 1,
        subtitle: subtitle,
        phase: failed ? .failed : .completed
      )
      let inForeground = await MainActor.run { UIApplication.shared.applicationState == .active }
      let policy: ActivityUIDismissalPolicy = inForeground ? .immediate : .after(Date().addingTimeInterval(120))
      await activity.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: policy)
      self.activities.removeValue(forKey: id)
      #endif
    }

    AsyncFunction("cancel") { (id: String) in
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *),
            let activity = self.activities[id] as? Activity<DownloadActivityAttributes> else { return }
      await activity.end(nil, dismissalPolicy: .immediate)
      self.activities.removeValue(forKey: id)
      #endif
    }

    /// Clears anything left over from a previous launch (a crash, or a force quit mid-download).
    AsyncFunction("endAll") {
      #if canImport(ActivityKit)
      guard #available(iOS 16.2, *) else { return }
      for activity in Activity<DownloadActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
      self.activities.removeAll()
      #endif
    }
  }
}
