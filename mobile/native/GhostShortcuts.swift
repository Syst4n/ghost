// Siri and Shortcuts actions: "Ask Ghost Bot", "Open <bot> in Ghost Bot". They live in the app itself (added by
// plugins/with-siri-shortcuts.js) because each one opens the app. App Shortcuts need no Siri entitlement, so they
// work with a free Apple account.
import AppIntents
import UIKit

/// Opens a groovebot:// link in the app. A link handed over while the app is still starting can arrive before the
/// app listens for links, so it's also left in the App Group; the app picks it up once (src/lib/extensions.ts).
@MainActor
enum GhostLinks {
  static func open(_ url: URL) async {
    let pending: [String: Any] = ["url": url.absoluteString, "at": Date().timeIntervalSince1970]
    if let data = try? JSONSerialization.data(withJSONObject: pending), let text = String(data: data, encoding: .utf8) {
      GhostGroup.defaults?.set(text, forKey: "pendingLink")
    }
    _ = await UIApplication.shared.open(url)
  }

  static func link(_ host: String, _ query: [String: String]) -> URL {
    var parts = URLComponents()
    parts.scheme = GhostGroup.scheme
    parts.host = host
    parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
      + [URLQueryItem(name: "id", value: UUID().uuidString.lowercased())]
    return parts.url!
  }
}

struct AskBotIntent: AppIntent {
  static var title: LocalizedStringResource = "Ask a Bot"
  static var description = IntentDescription("Sends your question to a bot and opens its chat.")
  static var openAppWhenRun = true

  @Parameter(title: "Bot", requestValueDialog: "Which bot?")
  var bot: BotEntity

  @Parameter(title: "Question", requestValueDialog: "What do you want to ask?")
  var question: String

  static var parameterSummary: some ParameterSummary {
    Summary("Ask \(\.$bot) \(\.$question)")
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
    await GhostLinks.open(GhostLinks.link("ask", ["profile": bot.id, "text": String(text.prefix(4000))]))
    return .result()
  }
}

struct OpenBotIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Bot Chat"
  static var description = IntentDescription("Opens a bot's chat in Ghost Bot.")
  static var openAppWhenRun = true

  @Parameter(title: "Bot", requestValueDialog: "Which bot?")
  var bot: BotEntity

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$bot)")
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    await GhostLinks.open(GhostLinks.link("open-chat", ["profile": bot.id]))
    return .result()
  }
}

struct GhostShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskBotIntent(),
      phrases: [
        "Ask \(.applicationName)",
        "Ask \(\.$bot) in \(.applicationName)",
        "Ask \(.applicationName) something",
      ],
      shortTitle: "Ask a Bot",
      systemImageName: "bubble.left.and.text.bubble.right"
    )
    AppShortcut(
      intent: OpenBotIntent(),
      phrases: [
        "Open \(\.$bot) in \(.applicationName)",
        "Chat with \(\.$bot) in \(.applicationName)",
      ],
      shortTitle: "Open Bot Chat",
      systemImageName: "bubble.left.and.bubble.right"
    )
  }

  /// Siri learns the bot names for "Ask <bot> in Ghost Bot" from the list; refresh it whenever the app comes forward,
  /// since the app may have just written a new list.
  static func start() {
    updateAppShortcutParameters()
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      updateAppShortcutParameters()
    }
  }
}
