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

  var content: GhostWorkAttributes.ContentState {
    GhostWorkAttributes.ContentState(
      state: state, profile: profile, name: name, color: color, line: line,
      since: since > 0 ? Date(timeIntervalSince1970: since / 1000) : Date(), more: more, chat: chat.isEmpty ? profile : chat)
  }
}

/// Starts, updates and ends Ghost Bot's one Live Activity. No push token: a free Apple account can't send Live
/// Activity pushes, so every change comes from the app while it runs. Each update carries a stale date a few
/// minutes ahead; past it, the view asks you to open the app instead of showing an old step as current.
public class GhostLiveModule: Module {
  /// How long an update stays current without a newer one.
  static let freshFor: TimeInterval = 4 * 60
  /// How long an ended activity stays on the lock screen.
  static let endedFor: TimeInterval = 2 * 60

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

    /// Nothing is working: show the last state (done or failed) for a moment on the lock screen, then go.
    /// Without a record, it goes at once.
    AsyncFunction("end") { (record: GhostWorkRecord?) async -> Void in
      guard #available(iOS 16.2, *) else { return }
      for activity in Activity<GhostWorkAttributes>.activities {
        if let record {
          await activity.end(ActivityContent(state: record.content, staleDate: nil),
                             dismissalPolicy: .after(Date().addingTimeInterval(Self.endedFor)))
        } else {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
    }

    /// How many Ghost Bot Live Activities are open (for tests on the phone).
    Function("count") { () -> Int in
      guard #available(iOS 16.2, *) else { return 0 }
      return Activity<GhostWorkAttributes>.activities.count
    }
  }
}
