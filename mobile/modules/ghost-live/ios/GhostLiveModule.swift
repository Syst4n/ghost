import ActivityKit
import ExpoModulesCore
import Foundation

/// Must match GhostWorkAttributes in targets/widget/GhostLiveActivity.swift field for field (iOS pairs the two by
/// the type's name and its encoded fields).
struct GhostWorkAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var state: String
    var profile: String
    var name: String
    var color: String
    var line: String
    var since: Date
    var more: Int
    var chat: String
    var done: Int
    var total: Int
    var style: String
    /// The hub approval the Approve / Deny buttons answer, and their words (nil: no buttons).
    var ask: String?
    var allow: String?
    var deny: String?
    /// What a working bot is doing, for its pose in the island (KHA-120); nil from older apps.
    var mode: String?
  }
}

/// What JS sends: the content of the one Live Activity Ghost Bot shows (src/lib/liveActivity.ts).
struct GhostWorkRecord: Record {
  @Field var state: String = "working"
  @Field var profile: String = ""
  @Field var name: String = ""
  @Field var color: String = "#905AFB"
  @Field var line: String = ""
  /// Milliseconds since 1970, as JS dates are.
  @Field var since: Double = 0
  @Field var more: Int = 0
  @Field var chat: String = ""
  @Field var done: Int = 0
  @Field var total: Int = 0
  @Field var style: String = "a"
  /// The hub approval to answer from the activity, and the buttons' words ("" for none).
  @Field var ask: String = ""
  @Field var allow: String = ""
  @Field var deny: String = ""
  /// thinking | browsing | asking | waiting | typing | working ("" when not working).
  @Field var mode: String = ""

  var content: GhostWorkAttributes.ContentState {
    GhostWorkAttributes.ContentState(
      state: state, profile: profile, name: name, color: color, line: line,
      since: since > 0 ? Date(timeIntervalSince1970: since / 1000) : Date(), more: more, chat: chat.isEmpty ? profile : chat,
      done: done, total: total, style: style,
      ask: ask.isEmpty ? nil : ask, allow: allow.isEmpty ? nil : allow, deny: deny.isEmpty ? nil : deny,
      mode: mode.isEmpty ? nil : mode)
  }
}

/// Starts, updates and ends Ghost Bot's one Live Activity. No push token: a free Apple account can't send Live
/// Activity pushes, so every change comes from the app while it runs. Each update carries a stale date a few
/// minutes ahead; past it, the view asks you to open the app instead of showing an old step as current.
public class GhostLiveModule: Module {
  /// How long an update stays current without a newer one.
  static let freshFor: TimeInterval = 4 * 60
  /// How long the green check stays in the island before it closes.
  static let checkFor: TimeInterval = 4
  /// How long an ended activity stays on the lock screen.
  static let endedFor: TimeInterval = 60

  public func definition() -> ModuleDefinition {
    Name("GhostLive")

    /// False when Live Activities are off for Ghost Bot (Settings > Ghost Bot > Live Activities) or unsupported.
    Function("enabled") { () -> Bool in
      if #available(iOS 16.2, *) { return ActivityAuthorizationInfo().areActivitiesEnabled }
      return false
    }

    /// Show this work: updates the open activity, or starts one. Extra activities (an older build's) end.
    AsyncFunction("show") { (record: GhostWorkRecord) async throws -> Bool in
      guard #available(iOS 16.2, *) else { return false }
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
      let content = ActivityContent(state: record.content, staleDate: Date().addingTimeInterval(Self.freshFor))
      let open = Activity<GhostWorkAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }
      if let first = open.first {
        for extra in open.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
        await first.update(content)
        return true
      }
      _ = try Activity.request(attributes: GhostWorkAttributes(), content: content, pushType: nil)
      return true
    }

    /// Nothing is working. With a record (done or failed): show it in the island for a few seconds (the green
    /// check), then end it, leaving it on the lock screen for a moment. Without a record, it goes at once.
    AsyncFunction("end") { (record: GhostWorkRecord?) async -> Void in
      guard #available(iOS 16.2, *) else { return }
      let open = Activity<GhostWorkAttributes>.activities
      guard let record else {
        for activity in open { await activity.end(nil, dismissalPolicy: .immediate) }
        return
      }
      let last = ActivityContent(state: record.content, staleDate: nil)
      for activity in open { await activity.update(last) }
      try? await Task.sleep(nanoseconds: UInt64(Self.checkFor * 1_000_000_000))
      for activity in Activity<GhostWorkAttributes>.activities {
        // A new task may have started during the pause: leave it.
        if activity.content.state.state != record.state || activity.content.state.chat != record.content.chat { continue }
        await activity.end(last, dismissalPolicy: .after(Date().addingTimeInterval(Self.endedFor)))
      }
    }

    /// The hub to answer approvals from the activity; empty values forget it (the phone was unpaired).
    Function("setHub") { (base: String, token: String) in
      GhostLiveHub.save(base: base, token: token)
    }

    /// How many Ghost Bot Live Activities are open (for tests on the phone).
    Function("count") { () -> Int in
      guard #available(iOS 16.2, *) else { return 0 }
      return Activity<GhostWorkAttributes>.activities.count
    }
  }
}
