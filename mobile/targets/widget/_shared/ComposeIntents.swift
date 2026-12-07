// Actions behind the widget's buttons and the Control Center controls. In both the widget and the app (the _shared
// folder): each one opens the app, and an action that opens the app has to be part of it too.
import AppIntents
import SwiftUI
import WidgetKit

/// What the chat does once it opens. Matches src/lib/composeRequest.ts.
enum ComposeMode: String {
  case type, voice, camera, photo

  var title: String {
    switch self {
    case .type: return "Ask"
    case .voice: return "Speak"
    case .camera: return "Camera"
    case .photo: return "Photo"
    }
  }

  var symbol: String {
    switch self {
    case .type: return "keyboard"
    case .voice: return "mic.fill"
    case .camera: return "camera.fill"
    case .photo: return "photo.on.rectangle"
    }
  }
}

/// Opens a bot's chat ready to type, talk or send a picture.
struct ComposeIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Ghost Bot Composer"
  static var openAppWhenRun = true
  static var isDiscoverable = false

  @Parameter(title: "Bot")
  var profile: String?

  @Parameter(title: "Action")
  var mode: String

  init() {
    mode = ComposeMode.type.rawValue
  }

  init(profile: String?, mode: ComposeMode) {
    self.profile = profile
    self.mode = mode.rawValue
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    let action = ComposeMode(rawValue: mode) ?? .type
    GhostLinks.open(GhostLinks.compose(profile, mode: action.rawValue))
    return .result()
  }
}

// MARK: - Control Center and the Action button (iOS 18)

/// The settings of a control: which bot it opens (none = the first bot in the list).
@available(iOS 18.0, *)
struct ControlBotConfiguration: ControlConfigurationIntent {
  static var title: LocalizedStringResource = "Choose Bot"

  @Parameter(title: "Bot")
  var bot: BotEntity?

  func perform() async throws -> some IntentResult { .result() }
}
