// Ghost Bot widgets. The app refreshes them whenever the bot list changes (src/lib/extensions.ts).
import AppIntents
import SwiftUI
import WidgetKit

@main
struct GhostWidgets: WidgetBundle {
  var body: some Widget {
    BotWidget()
    BotsWidget()
  }
}

// MARK: - One bot (home screen small, lock screen)

struct SelectBotIntent: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose Bot"
  static var description = IntentDescription("The bot this widget opens.")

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

struct BotWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "GhostBot.bot", intent: SelectBotIntent.self, provider: BotProvider()) { entry in
      BotWidgetView(entry: entry)
    }
    .configurationDisplayName("Bot")
    .description("Open a chat with one bot.")
    .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular])
  }
}

struct BotWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: BotEntry

  var body: some View {
    content
      .widgetURL(entry.bot.map { GhostBots.chatURL($0.profile) } ?? URL(string: "\(GhostGroup.scheme)://"))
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
            Text(bot.name).font(.headline).lineLimit(1)
            Text(bot.role.isEmpty ? "Open chat" : bot.role).font(.caption).lineLimit(1)
          }
          Spacer(minLength: 0)
        }
      default:
        VStack(alignment: .leading, spacing: 6) {
          GhostAvatar(bot: bot, side: 58)
          Spacer(minLength: 0)
          Text(bot.name).font(.headline).lineLimit(1)
          Text(bot.role.isEmpty ? "Tap to chat" : bot.role)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }
    } else {
      EmptyBots()
    }
  }
}

// MARK: - Several bots (home screen medium, large)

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
    .description("Your bots. Tap one to open its chat.")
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
            Link(destination: GhostBots.chatURL(bot.profile)) {
              VStack(spacing: 6) {
                GhostAvatar(bot: bot, side: 50)
                Text(bot.name).font(.caption).lineLimit(1)
              }
            }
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
