// A working bot, live in the Dynamic Island and on the lock screen (KHA-103).
// The app starts, updates and ends it (modules/ghost-live). There is no push: a free Apple account can't send
// Live Activity pushes, so it only changes while the app is open or just closed. After a few minutes without an
// update it says so instead of showing an old step as if it were current.
// Look (Owner, 13 Dec 2026: "like a call, with seconds… I want it to show that it's working, green loading"):
// no clock. Redone 19 Dec 2026 (KHA-128, khalil picked look C, "the bot talks"): see BotTalks and SideMark.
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
    /// Which look (a = calm, b = busy) from the 13 Dec comparison; no longer used by the island (KHA-128).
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
        .activityBackgroundTint(Color.black.opacity(0.82))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let s = context.state
      let stale = context.isStale
      return DynamicIsland {
        DynamicIslandExpandedRegion(.bottom) {
          BotTalks(state: s, stale: stale, side: 58, inIsland: true)
            .padding(.horizontal, 4)
            .padding(.bottom, 2)
        }
      } compactLeading: {
        LiveAvatar(state: s, side: 22)
      } compactTrailing: {
        SideMark(state: s, stale: stale, side: 22)
      } minimal: {
        SideMark(state: s, stale: stale, side: 22)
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
  case "done": return workGreen
  default: return botColor(s)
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
    BotTalks(state: state, stale: stale, side: 54)
      .padding(14)
  }
}

/// Look C (khalil, 19 Dec 2026, KHA-128): the bot is the star. It sits big, in its pose for the state, and says
/// its step in a speech bubble under "Name · browsing". Approve / Deny and "+N more working" go under it.
private struct BotTalks: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool
  let side: CGFloat
  /// The expanded island is short: with Approve / Deny it gets a smaller bot and no "+N more" line, so the
  /// question keeps its two lines.
  var inIsland = false

  private var asks: Bool { state.state == "approval" && state.ask != nil }
  private var tight: Bool { inIsland && asks }

  var body: some View {
    VStack(alignment: .leading, spacing: tight ? 6 : 8) {
      HStack(alignment: .bottom, spacing: 12) {
        LiveAvatar(state: state, side: tight ? side * 0.75 : side)
        VStack(alignment: .leading, spacing: 5) {
          Text(label(state, stale: stale))
            .font(.caption.weight(.semibold))
            .foregroundStyle(liveTint(state))
            .lineLimit(1)
          Text(detail(state, stale: stale))
            .font(.subheadline)
            .foregroundStyle(.white)
            .lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 11)
            .padding(.vertical, tight ? 6 : 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BubbleShape().fill(Color.white.opacity(0.12)))
            .contentTransition(.opacity)
        }
      }
      AnswerButtons(state: state)
      if state.more > 0 && !tight {
        Text(moreText(state.more)).font(.caption2).foregroundStyle(.white.opacity(0.55))
      }
    }
    .animation(.spring(response: 0.45, dampingFraction: 0.75), value: state)
  }
}

/// A speech bubble whose bottom-left corner points at the bot.
private struct BubbleShape: Shape {
  func path(in rect: CGRect) -> Path {
    Path(roundedRect: rect, cornerRadii: RectangleCornerRadii(topLeading: 16, bottomLeading: 4, bottomTrailing: 16, topTrailing: 16))
  }
}

/// The closed island's right side: a soft glow in the bot's color while it works, an amber "?" when it needs you,
/// a check or an X when it ends, a moon when the app hasn't updated it for a while.
private struct SideMark: View {
  let state: GhostWorkAttributes.ContentState
  let stale: Bool
  let side: CGFloat

  var body: some View {
    Group {
      if waits(state) {
        Text("?").font(.system(size: side * 0.78, weight: .heavy, design: .rounded)).foregroundStyle(amber)
      } else if state.state == "done" {
        mark("checkmark.circle.fill", workGreen)
      } else if state.state == "failed" {
        mark("xmark.circle.fill", .red)
      } else if stale {
        mark("moon.zzz.fill", .secondary)
      } else {
        let glow = botColor(state)
        // The glow is drawn inside the mark's own box: iOS clips shadows at the edge of the island's compact
        // region, which left a hard-edged half-moon on khalil's iPhone (19 Dec).
        ZStack {
          Circle().fill(RadialGradient(stops: [.init(color: glow.opacity(0.7), location: 0),
                                               .init(color: glow.opacity(0.5), location: 0.42),
                                               .init(color: glow.opacity(0.16), location: 0.72),
                                               .init(color: glow.opacity(0), location: 1)],
                                       center: .center, startRadius: 0, endRadius: side / 2))
          Circle().fill(glow).frame(width: side * 0.42, height: side * 0.42)
        }
      }
    }
    .frame(width: side, height: side)
    .contentTransition(.symbolEffect(.replace))
  }

  private func mark(_ name: String, _ color: some ShapeStyle) -> some View {
    Image(systemName: name).resizable().scaledToFit().foregroundStyle(color)
      .frame(width: side * 0.7, height: side * 0.7)
  }
}

private func botColor(_ s: GhostWorkAttributes.ContentState) -> Color {
  Color(hex: GhostBots.find(s.profile)?.color ?? s.color)
}

/// "Luna · browsing · 2 of 5": who, what it is doing (the app's MODE_WORD), and its plan step when it has one.
private func label(_ s: GhostWorkAttributes.ContentState, stale: Bool) -> String {
  let doing: String
  switch s.state {
  case "approval": doing = "needs your OK"
  case "question": doing = "asks you"
  case "done": doing = "done"
  case "failed": doing = "stopped with an error"
  default:
    if stale { doing = "paused" } else {
      switch s.mode ?? "working" {
      case "thinking": doing = "thinking"
      case "browsing": doing = "browsing"
      case "asking": doing = "asking a teammate"
      case "question": doing = "asks you"
      case "waiting": doing = "waiting"
      case "typing": doing = "writing"
      default: doing = "working"
      }
    }
  }
  var out = "\(s.name) · \(doing)"
  if s.state == "working" && !stale && s.total > 0 { out += " · \(min(s.done + 1, s.total)) of \(s.total)" }
  return out
}
