import SwiftUI
import WidgetKit

#if canImport(ActivityKit)
import ActivityKit

// MARK: - Shared pieces

@available(iOS 16.2, *)
private struct ProgressRing: View {
  let progress: Double
  let phase: DownloadActivityAttributes.Phase
  var lineWidth: CGFloat = 3
  var showsLabel: Bool = false

  private var tint: Color {
    switch phase {
    case .downloading: return Color("$accent")
    case .completed: return .green
    case .failed: return .red
    }
  }

  var body: some View {
    ZStack {
      Circle()
        .stroke(Color("ringTrack"), lineWidth: lineWidth)
      switch phase {
      case .downloading:
        Circle()
          .trim(from: 0, to: max(0.02, progress))
          .stroke(tint, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
          .rotationEffect(.degrees(-90))
        if showsLabel {
          Text("\(Int(progress * 100))%")
            .font(.system(size: 11, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .minimumScaleFactor(0.6)
        }
      case .completed:
        Circle().stroke(tint, lineWidth: lineWidth)
        Image(systemName: "checkmark")
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(tint)
      case .failed:
        Circle().stroke(tint, lineWidth: lineWidth)
        Image(systemName: "exclamationmark")
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(tint)
      }
    }
    .animation(.easeOut(duration: 0.25), value: progress)
  }
}

@available(iOS 16.2, *)
private struct AppLogo: View {
  var size: CGFloat = 22

  var body: some View {
    Image("AppLogo")
      .resizable()
      .scaledToFill()
      .frame(width: size, height: size)
      .clipShape(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
  }
}

// MARK: - Lock screen / banner

@available(iOS 16.2, *)
private struct LockScreenView: View {
  let attributes: DownloadActivityAttributes
  let state: DownloadActivityAttributes.ContentState

  private var headline: String {
    switch state.phase {
    case .downloading: return attributes.title
    case .completed: return "Downloaded"
    case .failed: return "Download failed"
    }
  }

  var body: some View {
    HStack(spacing: 12) {
      AppLogo(size: 40)
      VStack(alignment: .leading, spacing: 4) {
        Text(headline)
          .font(.system(size: 15, weight: .semibold))
          .lineLimit(1)
        Text(state.subtitle)
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
          .lineLimit(1)
        if state.phase == .downloading {
          ProgressView(value: state.progress)
            .progressViewStyle(.linear)
            .tint(Color("$accent"))
        }
      }
      Spacer(minLength: 0)
      ProgressRing(progress: state.progress, phase: state.phase, lineWidth: 4, showsLabel: true)
        .frame(width: 42, height: 42)
    }
    .padding(16)
    .activityBackgroundTint(Color("$widgetBackground"))
    .activitySystemActionForegroundColor(.white)
  }
}

// MARK: - Widget

@available(iOS 16.2, *)
struct DownloadLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: DownloadActivityAttributes.self) { context in
      LockScreenView(attributes: context.attributes, state: context.state)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 8) {
            AppLogo(size: 28)
            VStack(alignment: .leading, spacing: 2) {
              Text(context.attributes.title)
                .font(.system(size: 14, weight: .semibold))
                .lineLimit(1)
              Text(context.state.subtitle)
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            }
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          ProgressRing(
            progress: context.state.progress,
            phase: context.state.phase,
            lineWidth: 4,
            showsLabel: true
          )
          .frame(width: 44, height: 44)
        }
        DynamicIslandExpandedRegion(.bottom) {
          switch context.state.phase {
          case .downloading:
            ProgressView(value: context.state.progress)
              .progressViewStyle(.linear)
              .tint(Color("$accent"))
          case .completed:
            Label("Download complete", systemImage: "checkmark.circle.fill")
              .font(.system(size: 13, weight: .medium))
              .foregroundStyle(.green)
          case .failed:
            Label("Download failed", systemImage: "exclamationmark.triangle.fill")
              .font(.system(size: 13, weight: .medium))
              .foregroundStyle(.red)
          }
        }
      } compactLeading: {
        AppLogo(size: 20)
      } compactTrailing: {
        ProgressRing(progress: context.state.progress, phase: context.state.phase)
          .frame(width: 20, height: 20)
      } minimal: {
        ProgressRing(progress: context.state.progress, phase: context.state.phase)
          .frame(width: 20, height: 20)
      }
      .widgetURL(URL(string: "movierecommendation://downloads"))
      .keylineTint(Color("$accent"))
    }
  }
}
#endif
