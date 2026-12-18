import ActivityKit
import Foundation
import Security

/// The hub's address and pairing code, for answering an approval from the Live Activity (KHA-103). Kept in this
/// app's keychain and readable only while the iPhone is unlocked, so a locked phone can't approve anything.
enum GhostLiveHub {
  private static let service = "ghost.live.hub"
  private static let account = "hub"

  enum Failure: Error { case locked, missing }

  private static var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
  }

  /// Saves the hub (both set) or forgets it (either empty).
  static func save(base: String?, token: String?) {
    SecItemDelete(query as CFDictionary)
    guard let base, let token, !base.isEmpty, !token.isEmpty,
          let data = try? JSONSerialization.data(withJSONObject: ["base": base, "token": token]) else { return }
    var add = query
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  static func load() throws -> (base: String, token: String) {
    var read = query
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: AnyObject?
    let status = SecItemCopyMatching(read as CFDictionary, &out)
    if status == errSecInteractionNotAllowed { throw Failure.locked }
    guard status == errSecSuccess, let data = out as? Data,
          let saved = try? JSONSerialization.jsonObject(with: data) as? [String: String],
          let base = saved["base"], let token = saved["token"] else { throw Failure.missing }
    return (base, token)
  }
}

/// Approve or Deny pressed on the Live Activity. Runs in the app's process (AnswerLiveIntent in native/), sends the
/// answer to the hub as the app's approval cards do (/api/approvals/answer), then says on the activity what happened.
public enum GhostLiveAnswer {
  static let timeout: TimeInterval = 15

  @available(iOS 16.2, *)
  public static func answer(ask: String, choice: String) async {
    guard let activity = Activity<GhostWorkAttributes>.activities.first(where: { $0.content.state.ask == ask }) else { return }
    let shown = activity.content.state
    guard choice == "once" || choice == "deny" else { return }
    let hub: (base: String, token: String)
    do {
      hub = try GhostLiveHub.load()
    } catch GhostLiveHub.Failure.locked {
      await say(activity, shown, line: "Unlock your iPhone, then tap again.", keepAsk: true)
      return
    } catch {
      await say(activity, shown, line: "Open Ghost Bot to answer.", keepAsk: true)
      return
    }
    switch await post(hub, ask: ask, choice: choice) {
    case 200:
      await say(activity, shown, line: choice == "deny" ? "Denied. \(shown.name) won't do it." : "Approved. \(shown.name) goes on.", keepAsk: false)
    case 410:
      await say(activity, shown, line: "Already answered.", keepAsk: false)
    default:
      await say(activity, shown, line: "Couldn't reach Ghost Bot. Tap to open it.", keepAsk: true)
    }
  }

  /// The hub's status code, or 0 when it couldn't be reached.
  private static func post(_ hub: (base: String, token: String), ask: String, choice: String) async -> Int {
    guard let url = URL(string: "\(hub.base)/api/approvals/answer"),
          let body = try? JSONSerialization.data(withJSONObject: ["id": ask, "choice": choice]) else { return 0 }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(hub.token, forHTTPHeaderField: "X-Groove-Token")
    guard let (_, response) = try? await URLSession.shared.data(for: request) else { return 0 }
    return (response as? HTTPURLResponse)?.statusCode ?? 0
  }

  /// Shows what happened. Once answered the buttons go and the bot counts as working again until the app says more.
  @available(iOS 16.2, *)
  private static func say(_ activity: Activity<GhostWorkAttributes>, _ shown: GhostWorkAttributes.ContentState, line: String, keepAsk: Bool) async {
    var next = shown
    next.line = line
    if !keepAsk {
      next.state = "working"
      next.ask = nil
      next.allow = nil
      next.deny = nil
    }
    await activity.update(ActivityContent(state: next, staleDate: Date().addingTimeInterval(GhostLiveModule.freshFor)))
  }
}
