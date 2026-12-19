// A working bot, live in the Dynamic Island and on the lock screen (KHA-103).
// The app starts, updates and ends it (modules/ghost-live). There is no push: a free Apple account can't send
// Live Activity pushes, so it only changes while the app is open or just closed. After a few minutes without an
// update it says so instead of showing an old step as if it were current.
// Look (Owner, 13 Dec 2026: "like a call, with seconds… I want it to show that it's working, green loading"):
// no clock. A green spinner while it works, an orange "!" when it needs you, a green check when it's done.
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
    /// When this piece of work started (picks the newest task; not shown).
    var since: Date
    /// Other bots or threads working or waiting at the same time.
    var more: Int
    /// The chat to open on a tap: a bot's profile or a thread's key.
    var chat: String
    /// The bot's own plan (Hermes todo list): steps finished and steps in all. 0 of 0 when it has none.
    var done: Int
    var total: Int
    /// Which look (a = calm, b = busy) while Owner compares them; see StatusMark.
    var style: String
    /// The hub approval the Approve / Deny buttons answer, and their words (nil: no buttons, a tap opens the chat).
    var ask: String?
    var allow: String?
    var deny: String?
    /// What a working bot is doing, for its pose (KHA-120); nil from older apps.
    var mode: String?
  }
}

private let workGreen = Color(red: 0.20, green: 0.84, blue: 0.42)
private let amber = Color(red: 1.0, green: 0.72, blue: 0.22)

struct GhostLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: GhostWorkAttributes.self) { context in
      LockScreenView(state: context.state, stale: context.isStale)
        .widgetURL(chatURL(context.state.chat))
        .activityBackgroundTint(nil)
    } dynamicIsland: { context in
      let s = context.state
      let stale = context.isStale
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          LiveAvatar(state: s, side: 44).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          StatusMark(state: s, stale: stale, side: 26).padding(.trailing, 6)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(s.name).font(.headline).lineLimit(1)
            Text(headline(s, stale: stale)).font(.caption.weight(.medium)).foregroundStyle(liveTint(s)).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            Text(detail(s, stale: stale)).font(.subheadline).lineLimit(2)
              .frame(maxWidth: .infinity, alignment: .leading)
            PlanBar(state: s)
            AnswerButtons(state: s)
            if s.more > 0 {
              Text(moreText(s.more)).font(.caption2).foregroundStyle(.secondary)
            }
          }
          .padding(.horizontal, 4)
        }
      } compactLeading: {
        LiveAvatar(state: s, side: 22)
      } compactTrailing: {
        CompactTrailing(state: s, stale: stale)
      } minimal: {
        StatusMark(state: s, stale: stale, side: 20)
      }
      .widgetURL(chatURL(s.chat))
      .keylineTint(liveTint(s))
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
  case "approval", "question": return amber
  case "failed": return .red
  default: return workGreen
  }
}

private func headline(_ s: GhostWorkAttributes.ContentState, stale: Bool) -> String {
  switch s.state {
  case "approval": return "Needs your OK"
  case "question": return "Needs your answer"
  case "done": return "Done"
  case "failed": return "Stopped with an error"
  default:
    if stale || s.total == 0 { return "Working" }
    return "Working · \(min(s.done + 1, s.total)) of \(s.total)"
  }
}

private func detail(_ s: GhostWorkAttributes.ContentState, stale: Bool) -> String {
  if stale && !ended(s) { return "Open Ghost Bot to see where it is." }
  return s.line.isEmpty ? headline(s, stale: false) : s.line
}

private func moreText(_ n: Int) -> String { n == 1 ? "+1 more working" : "+\(n) more working" }

/// The bot's pose for its state (KHA-120): the island can't run the app's looping animations, so the bot takes a
/// pose for what it is doing and moves into the next one when the app sends an update.
private func pose(_ s: GhostWorkAttributes.ContentState) -> String {
  switch s.state {
  case "approval", "failed": return "stuck"
  case "question": return "question"
  case "done": return "done"
  default: return s.mode ?? "thinking"
  }
}

/// The bot's own avatar from the App Group, else a dot in its color.
private struct LiveAvatar: View {
  let state: GhostWorkAttributes.ContentState
  let side: CGFloat

  var body: some View {
    Group {
      if let bot = GhostBots.find(state.profile) {
        GhostAvatar(bot: bot, side: side, pose: pose(state))
      } else {
        Circle().fill(Color(hex: state.color)).frame(width: side, height: side)
      }
    }
    .frame(width: side, height: side)
  }
}

/// The look (Owner, 13 Dec 2026: didn't like the spinner or the "!"). Tested in the simulator: symbol effects
/// (breathe, pulse, variable color) do not move in the island, so the only motion that runs without the app is the
/// system's timer ring. Working: a green ring that keeps filling (WorkRing). Waiting: still amber marks, and in
/// style "b" a word ("Reply", "OK?"). Changes between states morph with a symbol replace.
private struct StatusMark: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool
  let side: CGFloat

  var body: some View {
    Group {
      if stale && !ended(state) && !waits(state) {
        mark("moon.zzz.fill", .secondary)
      } else if state.style == "b" {
        busy
      } else {
        calm
      }
    }
    .frame(width: side, height: side)
  }

  @ViewBuilder private var calm: some View {
    switch state.state {
    case "approval": mark("hand.raised.fill", amber)
    case "question": mark("bubble.left.and.text.bubble.right.fill", amber)
    case "done": mark("checkmark.circle.fill", workGreen)
    case "failed": mark("xmark.circle.fill", .red)
    default: WorkRing(since: state.since)
    }
  }

  @ViewBuilder private var busy: some View {
    switch state.state {
    case "approval", "question": mark("circle.fill", amber).scaleEffect(0.5)
    case "done": mark("checkmark.circle.fill", workGreen)
    case "failed": mark("xmark.circle.fill", .red)
    default: WorkRing(since: state.since)
    }
  }

  private func mark(_ name: String, _ color: some ShapeStyle) -> some View {
    Image(systemName: name).resizable().scaledToFit().foregroundStyle(color)
      .contentTransition(.symbolEffect(.replace))
  }
}

/// Style "b" puts a word next to the amber pulse when it waits, so the island says what it wants.
private struct CompactTrailing: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool

  var body: some View {
    if state.style == "b" && waits(state) {
      HStack(spacing: 3) {
        StatusMark(state: state, stale: stale, side: 12)
        Text(state.state == "approval" ? "OK?" : "Reply").font(.caption2.weight(.semibold)).foregroundStyle(amber)
      }
    } else {
      StatusMark(state: state, stale: stale, side: 20)
    }
  }
}

/// A green ring the system fills on its own, also with the app closed: one turn a minute, starting again
/// whenever the app sends an update in a new turn. The only motion iOS runs in the island without the app.
private struct WorkRing: View {
  let since: Date
  private let turn: TimeInterval = 60

  var body: some View {
    let laps = max(0, floor(Date().timeIntervalSince(since) / turn))
    let start = since.addingTimeInterval(laps * turn)
    ProgressView(timerInterval: start...start.addingTimeInterval(turn), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
      .progressViewStyle(.circular)
      .tint(workGreen)
  }
}

/// "2 of 5" as a green bar when the bot has a plan.
private struct PlanBar: View {
  let state: GhostWorkAttributes.ContentState

  var body: some View {
    if state.total > 0 && !waits(state) {
      ProgressView(value: Double(state.state == "done" ? state.total : state.done), total: Double(state.total))
        .tint(liveTint(state))
    }
  }
}

/// Approve / Deny for a hub approval, answered without opening the app (AnswerLiveIntent). The answer needs an
/// unlocked iPhone: locked, the activity says to unlock and tap again.
private struct AnswerButtons: View {
  let state: GhostWorkAttributes.ContentState

  var body: some View {
    if #available(iOS 17.0, *), state.state == "approval", let ask = state.ask {
      HStack(spacing: 8) {
        Button(intent: AnswerLiveIntent(ask: ask, choice: "deny")) {
          Text(state.deny ?? "Deny").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity)
        }
        .tint(.gray)
        Button(intent: AnswerLiveIntent(ask: ask, choice: "once")) {
          Text(state.allow ?? "Approve").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity)
        }
        .tint(amber)
      }
      .buttonStyle(.borderedProminent)
      .padding(.top, 2)
    }
  }
}

private struct LockScreenView: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      LiveAvatar(state: state, side: 44)
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 6) {
          Text(state.name).font(.headline).lineLimit(1)
          Text(headline(state, stale: stale)).font(.caption.weight(.medium)).foregroundStyle(liveTint(state)).lineLimit(1)
          Spacer(minLength: 0)
        }
        Text(detail(state, stale: stale)).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
        PlanBar(state: state)
        AnswerButtons(state: state)
        if state.more > 0 {
          Text(moreText(state.more)).font(.caption2).foregroundStyle(.tertiary)
        }
      }
      StatusMark(state: state, stale: stale, side: 28)
    }
    .padding(14)
  }
}
