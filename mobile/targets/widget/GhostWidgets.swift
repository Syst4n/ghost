// Ghost Bot widgets and controls. The app refreshes them whenever the bot list changes (src/lib/extensions.ts).
import AppIntents
import SwiftUI
import WidgetKit

@main
struct GhostWidgets: WidgetBundle {
  var body: some Widget {
    AskWidget()
    BotsWidget()
    AskControl()
    SpeakControl()
    GhostLiveActivity()
  }
}

// MARK: - Ask a bot: buttons to type, talk, take a photo or pick one (home screen); tap to ask (lock screen)

struct SelectBotIntent: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose Bot"
  static var description = IntentDescription("The bot this widget asks.")

  @Parameter(title: "Bot")
  var bot: BotEntity?
}

struct BotEntry: TimelineEntry {
  let date: Date
  let bot: GhostBotInfo?
}

struct BotProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> BotEntry { BotEntry(date: .now, bot: GhostBots.all().first) }

  func snapshot(for configuration: SelectBotIntent, in context: Context) async -> BotEntry {
    entry(for: configuration)
  }

  func timeline(for configuration: SelectBotIntent, in context: Context) async -> Timeline<BotEntry> {
    Timeline(entries: [entry(for: configuration)], policy: .never)
  }

  private func entry(for configuration: SelectBotIntent) -> BotEntry {
    let chosen = configuration.bot.flatMap { GhostBots.find($0.id) }
    return BotEntry(date: .now, bot: chosen ?? GhostBots.all().first)
  }
}

/// Kind "GhostBot.bot" is kept from the first version so widgets already on the home screen stay.
struct AskWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "GhostBot.bot", intent: SelectBotIntent.self, provider: BotProvider()) { entry in
      AskWidgetView(entry: entry)
    }
    .configurationDisplayName("Ask a Bot")
    .description("Type, talk, or send a photo to a bot in one tap.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}

struct AskWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: BotEntry

  var body: some View {
    content
      .widgetURL(GhostLinks.compose(entry.bot?.profile, mode: ComposeMode.type.rawValue))
      .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
  }

  @ViewBuilder private var content: some View {
    if let bot = entry.bot {
      switch family {
      case .accessoryCircular:
        ZStack {
          AccessoryWidgetBackground()
          GhostAvatar(bot: bot, side: 34).widgetAccentable()
        }
      case .accessoryRectangular:
        HStack(spacing: 8) {
          GhostAvatar(bot: bot, side: 30).widgetAccentable()
          VStack(alignment: .leading, spacing: 1) {
            Text(bot.name).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            Text("Tap to ask").font(.caption).lineLimit(1)
          }
          Spacer(minLength: 0)
        }
      case .systemMedium:
        HStack(spacing: 14) {
          VStack(alignment: .leading, spacing: 6) {
            GhostAvatar(bot: bot, side: 52)
            Spacer(minLength: 0)
            Text(bot.name).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            if !bot.role.isEmpty {
              Text(bot.role).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            GridRow {
              ActionButton(bot: bot, mode: .type, labeled: true)
              ActionButton(bot: bot, mode: .voice, labeled: true)
            }
            GridRow {
              ActionButton(bot: bot, mode: .camera, labeled: true)
              ActionButton(bot: bot, mode: .photo, labeled: true)
            }
          }
          .frame(width: 168)
        }
      default:
        VStack(alignment: .leading, spacing: 8) {
          HStack(spacing: 8) {
            GhostAvatar(bot: bot, side: 32)
            Text(bot.name).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
          }
          Spacer(minLength: 0)
          Button(intent: ComposeIntent(profile: bot.profile, mode: .type)) {
            HStack {
              Text("Ask…").font(.subheadline).foregroundStyle(.secondary)
              Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .frame(height: 34)
            .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
          .buttonStyle(.plain)
          HStack(spacing: 6) {
            ActionButton(bot: bot, mode: .voice, labeled: false)
            ActionButton(bot: bot, mode: .camera, labeled: false)
            ActionButton(bot: bot, mode: .photo, labeled: false)
          }
        }
      }
    } else {
      EmptyBots()
    }
  }
}

/// One round button that opens the bot's chat ready for that action.
struct ActionButton: View {
  let bot: GhostBotInfo
  let mode: ComposeMode
  let labeled: Bool

  var body: some View {
    Button(intent: ComposeIntent(profile: bot.profile, mode: mode)) {
      Group {
        if labeled {
          Label(mode.title, systemImage: mode.symbol)
            .font(.caption.weight(.semibold))
            .labelStyle(.titleAndIcon)
            .frame(maxWidth: .infinity, minHeight: 40)
        } else {
          Image(systemName: mode.symbol)
            .font(.system(size: 15, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 34)
        }
      }
      .foregroundStyle(Color(hex: bot.color).opacity(0.95))
      .background(Color(hex: bot.color).opacity(0.16), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(mode.title) \(bot.name)")
  }
}

// MARK: - Several bots (home screen medium, large): a tap opens the chat ready to type

struct BotsEntry: TimelineEntry {
  let date: Date
  let bots: [GhostBotInfo]
}

struct BotsProvider: TimelineProvider {
  func placeholder(in context: Context) -> BotsEntry { BotsEntry(date: .now, bots: GhostBots.all()) }

  func getSnapshot(in context: Context, completion: @escaping (BotsEntry) -> Void) {
    completion(BotsEntry(date: .now, bots: GhostBots.all()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<BotsEntry>) -> Void) {
    completion(Timeline(entries: [BotsEntry(date: .now, bots: GhostBots.all())], policy: .never))
  }
}

struct BotsWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "GhostBot.bots", provider: BotsProvider()) { entry in
      BotsWidgetView(entry: entry)
    }
    .configurationDisplayName("Bots")
    .description("Your bots. Tap one to ask it something.")
    .supportedFamilies([.systemMedium, .systemLarge])
  }
}

struct BotsWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: BotsEntry

  private var shown: [GhostBotInfo] { Array(entry.bots.prefix(family == .systemLarge ? 8 : 4)) }

  var body: some View {
    Group {
      if shown.isEmpty {
        EmptyBots()
      } else {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: family == .systemLarge ? 18 : 8) {
          ForEach(shown, id: \.profile) { bot in
            Button(intent: ComposeIntent(profile: bot.profile, mode: .type)) {
              VStack(spacing: 6) {
                GhostAvatar(bot: bot, side: 50)
                Text(bot.name).font(.caption).lineLimit(1).minimumScaleFactor(0.7)
              }
            }
            .buttonStyle(.plain)
          }
        }
        .frame(maxHeight: .infinity)
      }
    }
    .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
  }
}

struct EmptyBots: View {
  var body: some View {
    VStack(spacing: 4) {
      Text("Ghost Bot").font(.headline)
      Text("Open the app once to show your bots here.")
        .font(.caption)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
  }
}

// MARK: - Control Center, lock screen controls and the Action button

struct AskControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    AppIntentControlConfiguration(kind: "GhostBot.control.ask", intent: ControlBotConfiguration.self) { config in
      ControlWidgetButton(action: ComposeIntent(profile: config.bot?.id, mode: .type)) {
        Label(config.bot.map { "Ask \($0.name)" } ?? "Ask Ghost Bot", systemImage: "bubble.left.and.text.bubble.right.fill")
      }
    }
    .displayName("Ask Ghost Bot")
    .description("Opens a bot's chat with the keyboard up.")
  }
}

struct SpeakControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    AppIntentControlConfiguration(kind: "GhostBot.control.speak", intent: ControlBotConfiguration.self) { config in
      ControlWidgetButton(action: ComposeIntent(profile: config.bot?.id, mode: .voice)) {
        Label(config.bot.map { "Talk to \($0.name)" } ?? "Talk to Ghost Bot", systemImage: "mic.fill")
      }
    }
    .displayName("Talk to Ghost Bot")
    .description("Opens a bot's chat and starts listening.")
  }
}
