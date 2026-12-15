import ExpoModulesCore
import UIKit
import AVFoundation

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

/// Keeps the process running while downloads are in flight.
///
/// Downloads here are driven by JavaScript (a pool of fetches that decrypt and write HLS
/// segments). iOS suspends a backgrounded app after about 30 seconds, and a suspended app's
/// sockets stall — which is exactly the "Waiting for the network" the downloads screen showed the
/// moment the app was left, and the full-speed resume on return. A background URLSession is the
/// sanctioned way to keep transferring, but it cannot decrypt AES-128 segments or write the local
/// playlist, so it would mean rewriting the downloader natively.
///
/// What this does instead is hold an audio session open with a silent buffer (the `audio`
/// background mode). iOS then treats the app as audible and does not suspend it, so the existing
/// downloader keeps running for as long as the audio session is alive. It plays at zero volume,
/// mixes with other audio so it never interrupts music or a call, and is stopped the moment the
/// last download ends. The trade-off is App Store policy: background audio must be genuine audio
/// playback, so this is for sideloaded / TestFlight builds, not a store submission.
final class DownloadKeepAlive {
  static let shared = DownloadKeepAlive()
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var task: UIBackgroundTaskIdentifier = .invalid
  private(set) var isRunning = false
  private var observers: [NSObjectProtocol] = []
  private var watchdog: Timer?

  func start() {
    // JS calls this on every progress tick, so it doubles as a health check: if iOS stopped the
    // engine (route change, interruption, another app took the session) bring it back.
    if isRunning {
      ensureAudio()
      return
    }
    isRunning = true
    // Covers the gap while the audio session spins up, and is the fallback if it cannot start.
    task = UIApplication.shared.beginBackgroundTask(withName: "downloads") { [weak self] in
      self?.endTask()
    }
    startAudio()
    let nc = NotificationCenter.default
    // A phone call, Siri or another app's audio stops our engine; bring it back afterwards.
    observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard let self, self.isRunning,
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .ended else { return }
      self.startAudio()
    })
    observers.append(nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self, self.isRunning else { return }
      self.engine = nil
      self.startAudio()
    })
    // Headphones in/out, Bluetooth, sample-rate changes: the engine stops itself.
    observers.append(nc.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] _ in
      guard let self, self.isRunning else { return }
      self.startAudio()
    })
    observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
      self?.ensureAudio()
    })
    observers.append(nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      self?.ensureAudio()
    })
    observers.append(nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      self?.ensureAudio()
    })
    // Last line of defence: check every few seconds and restart a dead engine.
    let timer = Timer(timeInterval: 3, repeats: true) { [weak self] _ in self?.ensureAudio() }
    RunLoop.main.add(timer, forMode: .common)
    watchdog = timer
  }

  func stop() {
    guard isRunning else { return }
    isRunning = false
    watchdog?.invalidate()
    watchdog = nil
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    teardown()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    endTask()
  }

  private func teardown() {
    player?.stop()
    engine?.stop()
    player = nil
    engine = nil
  }

  private func ensureAudio() {
    guard isRunning else { return }
    if let engine, let player, engine.isRunning, player.isPlaying { return }
    NSLog("[LiveActivity] keep-alive engine was down, restarting")
    startAudio()
  }

  private func endTask() {
    if task != .invalid {
      UIApplication.shared.endBackgroundTask(task)
      task = .invalid
    }
  }

  private func startAudio() {
    teardown()
    do {
      let session = AVAudioSession.sharedInstance()
      // .mixWithOthers: never pauses the user's music or podcast, and never ducks it.
      try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)

      let engine = AVAudioEngine()
      let player = AVAudioPlayerNode()
      engine.attach(player)
      let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
      engine.connect(player, to: engine.mainMixerNode, format: format)

      // One second of audio at about -80 dBFS: inaudible, but not digital silence, so iOS keeps
      // treating the app as one that is playing audio.
      let frames = AVAudioFrameCount(format.sampleRate)
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
      buffer.frameLength = frames
      if let samples = buffer.floatChannelData?[0] {
        for i in 0..<Int(frames) { samples[i] = (i % 2 == 0 ? 1 : -1) * 0.0001 }
      }
      try engine.start()
      player.scheduleBuffer(buffer, at: nil, options: .loops, completionHandler: nil)
      player.play()
      self.engine = engine
      self.player = player
    } catch {
      NSLog("[LiveActivity] keep-alive audio failed: %@ (watchdog will retry)", error.localizedDescription)
    }
  }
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

    /// Hold the process alive while downloads run (see DownloadKeepAlive).
    Function("startKeepAlive") {
      DispatchQueue.main.async { DownloadKeepAlive.shared.start() }
    }

    Function("stopKeepAlive") {
      DispatchQueue.main.async { DownloadKeepAlive.shared.stop() }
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
