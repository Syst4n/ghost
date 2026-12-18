// The widget's twin of native/GhostLiveIntents.swift (KHA-103): same name and parameters, so the Live Activity can
// draw Approve / Deny buttons. iOS runs a LiveActivityIntent in the app's process, where the real one answers.
import AppIntents

@available(iOS 17.0, *)
struct AnswerLiveIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Answer a bot"
  static var isDiscoverable = false

  @Parameter(title: "Approval") var ask: String
  @Parameter(title: "Choice") var choice: String

  init() {}

  init(ask: String, choice: String) {
    self.ask = ask
    self.choice = choice
  }

  func perform() async throws -> some IntentResult { .result() }
}
