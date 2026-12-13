// A working bot, live in the Dynamic Island and on the lock screen (KHA-103).
// The app starts, updates and ends it (modules/ghost-live). There is no push: a free Apple account can't send
// Live Activity pushes, so it only changes while the app is open or just closed. After a few minutes without an
// update it says so instead of showing an old step as if it were current.
import ActivityKit
import SwiftUI
import WidgetKit

/// Must match GhostWorkAttributes in modules/ghost-live/ios/GhostLiveModule.swift field for field: iOS pairs the
/// app's activity with this view by the type's name and its encoded fields.
struct GhostWorkAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// working | approval | question | done | failed
    var state: String
    var profile: String
    var name: String
    var color: String
    /// What the bot is doing now (the KHA-91 live line), or what it waits for.
    var line: String
    /// When this piece of work started, for the running clock.
    var since: Date
    /// Other bots or threads working or waiting at the same time.
    var more: Int
    /// The chat to open on a tap: a bot's profile or a thread's key.
    var chat: String
  }
}

struct GhostLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: GhostWorkAttributes.self) { context in
      LockScreenView(state: context.state, stale: context.isStale)
        .widgetURL(chatURL(context.state.chat))
        .activityBackgroundTint(nil)
    } dynamicIsland: { context in
      let s = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          LiveAvatar(state: s, side: 44).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Clock(state: s).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary).padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(s.name).font(.headline).lineLimit(1)
            Text(headline(s)).font(.caption).foregroundStyle(liveTint(s)).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 4) {
            Text(detail(s, stale: context.isStale)).font(.subheadline).lineLimit(2)
              .frame(maxWidth: .infinity, alignment: .leading)
            if s.more > 0 {
              Text(moreText(s.more)).font(.caption2).foregroundStyle(.secondary)
            }
          }
          .padding(.horizontal, 4)
        }
      } compactLeading: {
        LiveAvatar(state: s, side: 22)
      } compactTrailing: {
        CompactTrailing(state: s)
      } minimal: {
        LiveAvatar(state: s, side: 22)
      }
      .widgetURL(chatURL(s.chat))
      .keylineTint(Color(hex: s.color))
    }
  }
}

private func chatURL(_ chat: String) -> URL {
  let key = chat.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? chat
  return URL(string: "\(GhostGroup.scheme)://chat/\(key)") ?? URL(string: "\(GhostGroup.scheme)://")!
}

private func waits(_ s: GhostWorkAttributes.ContentState) -> Bool { s.state == "approval" || s.state == "question" }
private func ended(_ s: GhostWorkAttributes.ContentState) -> Bool { s.state == "done" || s.state == "failed" }

private func liveTint(_ s: GhostWorkAttributes.ContentState) -> Color {
  switch s.state {
  case "approval", "question": return .orange
  case "failed": return .red
  case "done": return .green
  default: return Color(hex: s.color)
  }
}

private func headline(_ s: GhostWorkAttributes.ContentState) -> String {
  switch s.state {
  case "approval": return "Needs your OK"
  case "question": return "Waits for your answer"
  case "done": return "Done"
  case "failed": return "Stopped with an error"
  default: return "Working"
  }
}

private func detail(_ s: GhostWorkAttributes.ContentState, stale: Bool) -> String {
  if stale && !ended(s) { return "Open Ghost Bot to see where it is." }
  return s.line.isEmpty ? headline(s) : s.line
}

private func moreText(_ n: Int) -> String { n == 1 ? "+1 more working" : "+\(n) more working" }

/// The bot's own avatar from the App Group, else a dot in its color.
private struct LiveAvatar: View {
  let state: GhostWorkAttributes.ContentState
  let side: CGFloat

  var body: some View {
    ZStack(alignment: .bottomTrailing) {
      if let bot = GhostBots.find(state.profile) {
        GhostAvatar(bot: bot, side: side)
      } else {
        Circle().fill(Color(hex: state.color)).frame(width: side, height: side)
      }
      if waits(state) {
        Circle().fill(.orange).frame(width: side * 0.34, height: side * 0.34)
          .overlay(Circle().stroke(.black, lineWidth: 1.5))
      }
    }
    .frame(width: side, height: side)
  }
}

/// Elapsed time while it works; a word when it waits or has ended.
private struct Clock: View {
  let state: GhostWorkAttributes.ContentState

  var body: some View {
    if ended(state) || waits(state) {
      Image(systemName: state.state == "done" ? "checkmark.circle.fill" : state.state == "failed" ? "xmark.octagon.fill" : "hand.raised.fill")
        .foregroundStyle(liveTint(state))
    } else {
      Text(timerInterval: state.since...Date.distantFuture, countsDown: false)
        .multilineTextAlignment(.trailing)
        .frame(maxWidth: 64, alignment: .trailing)
    }
  }
}

private struct CompactTrailing: View {
  let state: GhostWorkAttributes.ContentState

  var body: some View {
    if ended(state) || waits(state) {
      Clock(state: state)
    } else {
      Text(timerInterval: state.since...Date.distantFuture, countsDown: false)
        .font(.caption2.monospacedDigit())
        .foregroundStyle(Color(hex: state.color))
        .multilineTextAlignment(.trailing)
        .frame(maxWidth: 44)
    }
  }
}

private struct LockScreenView: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      LiveAvatar(state: state, side: 44)
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          Text(state.name).font(.headline).lineLimit(1)
          Text(headline(state)).font(.caption.weight(.medium)).foregroundStyle(liveTint(state)).lineLimit(1)
          Spacer(minLength: 0)
          Clock(state: state).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
        }
        Text(detail(state, stale: stale)).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
        if state.more > 0 {
          Text(moreText(state.more)).font(.caption2).foregroundStyle(.tertiary)
        }
      }
    }
    .padding(14)
  }
}
