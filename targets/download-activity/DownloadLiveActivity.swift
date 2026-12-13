import SwiftUI
import WidgetKit

#if canImport(ActivityKit)
import ActivityKit

// MARK: - Design system
//
// One system across every presentation (minimal, compact, expanded, lock screen):
//
//   Colour   accent violet, lightened at the head of the ring so the sweep reads as motion.
//            Green for done, red for failed. Nothing else is coloured — the ring is the one
//            bold element, everything around it is white/secondary text.
//   Type     rounded SF, monospaced digits everywhere a number changes, so the percent and the
//            byte counts never jitter the layout as they count up.
//   Motion   the island is fluid, so every value is a spring, never a linear tween: the trim
//            of the ring, the width of the bar, the percent digits (numericText), and the
//            phase swap (the ring's centre morphs between percent, tick and bang). Nothing
//            pops in — views that appear scale up from 0.8 while fading.
//   Layout   the same three elements in the same order at every size: mark, text, progress.
//            Smaller presentations drop elements from the middle outwards, never reorder.

@available(iOS 16.2, *)
private enum DS {
  static let accent = Color("$accent")
  static let track = Color("ringTrack")

  static func tint(_ phase: DownloadActivityAttributes.Phase) -> Color {
    switch phase {
    case .downloading: return accent
    case .completed: return .green
    case .failed: return .red
    }
  }

  /// The ring's sweep: lighter at the leading edge so the head of the arc catches the eye.
  static func sweep(_ phase: DownloadActivityAttributes.Phase) -> AngularGradient {
    let base = tint(phase)
    return AngularGradient(
      gradient: Gradient(colors: [base.opacity(0.55), base, base.opacity(0.95)]),
      center: .center,
      startAngle: .degrees(-90),
      endAngle: .degrees(270)
    )
  }

  /// One spring for everything that moves, so separate elements stay in step.
  static let fluid = Animation.spring(response: 0.45, dampingFraction: 0.82)
  static let settle = Animation.spring(response: 0.55, dampingFraction: 0.7)
}

// MARK: - Progress ring

@available(iOS 16.2, *)
private struct ProgressRing: View {
  let progress: Double
  let phase: DownloadActivityAttributes.Phase
  var lineWidth: CGFloat = 3
  /// Percent inside the ring. Off in the tightest slots, where the arc alone carries the state.
  var showsLabel: Bool = false
  var labelSize: CGFloat = 11

  private var tint: Color { DS.tint(phase) }

  var body: some View {
    ZStack {
      Circle().stroke(DS.track, lineWidth: lineWidth)

      // The arc itself is always drawn; done and failed simply fill it to the end, so the
      // transition into those states is the same sweep continuing rather than a new shape.
      Circle()
        .trim(from: 0, to: phase == .downloading ? max(0.015, progress) : 1)
        .stroke(DS.sweep(phase), style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
        .rotationEffect(.degrees(-90))

      centre
    }
    .animation(DS.fluid, value: progress)
    .animation(DS.settle, value: phase)
  }

  @ViewBuilder
  private var centre: some View {
    switch phase {
    case .downloading:
      if showsLabel {
        percentLabel
      }
    case .completed:
      glyph("checkmark")
    case .failed:
      glyph("exclamationmark")
    }
  }

  private var percentLabel: some View {
    Group {
      if #available(iOS 17.0, *) {
        Text("\(Int(progress * 100))")
          .contentTransition(.numericText(value: progress * 100))
      } else {
        Text("\(Int(progress * 100))")
      }
    }
    .font(.system(size: labelSize, weight: .semibold, design: .rounded))
    .monospacedDigit()
    .minimumScaleFactor(0.6)
    .transition(.scale(scale: 0.8).combined(with: .opacity))
  }

  private func glyph(_ name: String) -> some View {
    Image(systemName: name)
      .font(.system(size: labelSize, weight: .bold))
      .foregroundStyle(tint)
      .transition(.scale(scale: 0.6).combined(with: .opacity))
  }
}

// MARK: - Linear progress

/// A capsule bar with the same sweep as the ring. Used where there is width to spend: the
/// expanded island's bottom region and the lock screen.
@available(iOS 16.2, *)
private struct ProgressBar: View {
  let progress: Double
  let phase: DownloadActivityAttributes.Phase
  var height: CGFloat = 6

  var body: some View {
    GeometryReader { geo in
      ZStack(alignment: .leading) {
        Capsule().fill(DS.track)
        Capsule()
          .fill(DS.sweep(phase))
          .frame(width: max(height, geo.size.width * (phase == .downloading ? min(max(progress, 0), 1) : 1)))
      }
    }
    .frame(height: height)
    .animation(DS.fluid, value: progress)
    .animation(DS.settle, value: phase)
  }
}

// MARK: - Shared text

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

@available(iOS 16.2, *)
private extension DownloadActivityAttributes.ContentState {
  /// The title line never changes with phase: which title finished matters more than the word
  /// "Downloaded", and the outcome is already carried by the ring, the colour and the caption.
  func headline(_ title: String) -> String { title }

  var statusLine: String {
    switch phase {
    case .downloading: return subtitle
    case .completed: return subtitle.isEmpty ? "Saved to Downloads" : subtitle
    case .failed: return subtitle.isEmpty ? "Download failed" : subtitle
    }
  }
}

/// Percent as its own element, rounded and monospaced so it counts up in place.
@available(iOS 16.2, *)
private struct PercentText: View {
  let progress: Double
  var size: CGFloat = 15
  /// The "%" is dropped in the compact pill, where "100%" plus the ring would be clipped.
  var showsSign: Bool = true

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 1) {
      Group {
        if #available(iOS 17.0, *) {
          Text("\(Int(progress * 100))")
            .contentTransition(.numericText(value: progress * 100))
        } else {
          Text("\(Int(progress * 100))")
        }
      }
      .font(.system(size: size, weight: .semibold, design: .rounded))
      .monospacedDigit()
      if showsSign {
        Text("%")
          .font(.system(size: size * 0.7, weight: .semibold, design: .rounded))
          .foregroundStyle(.secondary)
      }
    }
    .animation(DS.fluid, value: progress)
  }
}

// MARK: - Lock screen / banner

@available(iOS 16.2, *)
private struct LockScreenView: View {
  let attributes: DownloadActivityAttributes
  let state: DownloadActivityAttributes.ContentState

  var body: some View {
    HStack(alignment: .center, spacing: 14) {
      AppLogo(size: 42)

      VStack(alignment: .leading, spacing: 6) {
        Text(state.headline(attributes.title))
          .font(.system(size: 15, weight: .semibold, design: .rounded))
          .lineLimit(1)
        Text(state.statusLine)
          .font(.system(size: 13, design: .rounded))
          .foregroundStyle(.secondary)
          .lineLimit(1)
        ProgressBar(progress: state.progress, phase: state.phase)
          .padding(.top, 2)
      }

      ProgressRing(
        progress: state.progress,
        phase: state.phase,
        lineWidth: 4,
        showsLabel: true,
        labelSize: 13
      )
      .frame(width: 44, height: 44)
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
        // Leading: just the mark. Trailing: the percent. The title used to sit beside the mark
        // and came out as "Violent…" — each flank is only about a third of the pill, so a
        // title there is cut after one word. It now has the full width under the bar.
        DynamicIslandExpandedRegion(.leading) {
          AppLogo(size: 34).padding(.leading, 2)
        }

        DynamicIslandExpandedRegion(.trailing) {
          Group {
            switch context.state.phase {
            case .downloading:
              PercentText(progress: context.state.progress, size: 20)
            case .completed:
              Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(.green)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            case .failed:
              Image(systemName: "exclamationmark.circle.fill")
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(.red)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
          }
          .frame(maxWidth: .infinity, alignment: .trailing)
          .padding(.trailing, 2)
          .animation(DS.settle, value: context.state.phase)
        }

        // Bottom: title, bar, status — one column on the full pill width, so nothing truncates
        // that does not have to. The bar keeps its place through every phase; only its colour
        // and the caption change.
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 8) {
            Text(context.state.headline(context.attributes.title))
              .font(.system(size: 16, weight: .semibold, design: .rounded))
              .lineLimit(1)
              .minimumScaleFactor(0.8)
            ProgressBar(progress: context.state.progress, phase: context.state.phase, height: 6)
            HStack(spacing: 6) {
              Text(context.state.statusLine)
                .font(.system(size: 12, design: .rounded))
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
              Spacer(minLength: 4)
              if context.state.phase != .downloading {
                Text(context.state.phase == .completed ? "Saved to Downloads" : "Tap to try again")
                  .font(.system(size: 12, weight: .medium, design: .rounded))
                  .foregroundStyle(DS.tint(context.state.phase))
                  .lineLimit(1)
                  .transition(.opacity)
              }
            }
          }
          // The pill's bottom corners curve in under the last line, which shaved the first
          // digit off "35 MB of 1.0 GB". Lift the column off the bottom edge and inset it, so
          // the status line sits inside the straight part of the pill.
          .padding(.top, 2)
          .padding(.bottom, 12)
          .padding(.horizontal, 8)
          .animation(DS.settle, value: context.state.phase)
        }
      } compactLeading: {
        AppLogo(size: 20)
      } compactTrailing: {
        // Ring plus the number: the compact slot is the one most people actually look at, and
        // an arc on its own is hard to read at a glance. Narrow digits keep it inside the pill.
        HStack(spacing: 3) {
          if context.state.phase == .downloading {
            PercentText(progress: context.state.progress, size: 12, showsSign: false)
          }
          ProgressRing(progress: context.state.progress, phase: context.state.phase, lineWidth: 2.5)
            .frame(width: 16, height: 16)
        }
      } minimal: {
        ProgressRing(progress: context.state.progress, phase: context.state.phase, lineWidth: 2.5)
          .frame(width: 18, height: 18)
      }
      .widgetURL(URL(string: "movierecommendation://downloads"))
      .keylineTint(DS.tint(context.state.phase))
    }
  }
}
#endif
