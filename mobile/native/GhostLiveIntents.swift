// Approve / Deny on the Live Activity (KHA-103). iOS runs a LiveActivityIntent in the app's own process, so this
// copy (in the app target, added by plugins/with-siri-shortcuts.js) does the work; the widget has a twin with the
// same name and parameters that only draws the button (targets/widget/GhostLiveIntents.swift).
import AppIntents
internal import GhostLive

@available(iOS 17.0, *)
struct AnswerLiveIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Answer a bot"
  static var isDiscoverable = false

  @Parameter(title: "Approval") var ask: String
  /// once | deny
  @Parameter(title: "Choice") var choice: String

  init() {}

  init(ask: String, choice: String) {
    self.ask = ask
    self.choice = choice
  }

  func perform() async throws -> some IntentResult {
    await GhostLiveAnswer.answer(ask: ask, choice: choice)
    return .result()
  }
}
