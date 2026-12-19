// Shared by the app, the widget and the Share Sheet (targets/_shared is linked into every target).
// The app writes the bot list into the App Group (src/lib/extensions.ts); the extensions only read it, so none of
// them needs the PC's address or pairing code.
import AppIntents
import Foundation
import SwiftUI
import UIKit

enum GhostGroup {
  /// "group.<app bundle id>". An extension's bundle id is the app's plus one more part (".widget", ".share").
  static var id: String {
    let bundleId = Bundle.main.bundleIdentifier ?? ""
    let appId = Bundle.main.bundlePath.hasSuffix(".appex")
      ? bundleId.split(separator: ".").dropLast().joined(separator: ".")
      : bundleId
    return "group.\(appId)"
  }

  static var defaults: UserDefaults? { UserDefaults(suiteName: id) }

  static var container: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
  }

  /// The app's link scheme (groovebot://).
  static let scheme = "groovebot"
}

/// One bot as the app last saw it.
struct GhostBotInfo: Codable, Hashable {
  let profile: String
  let name: String
  let role: String
  let color: String
  /// The mascot outline (SVG path data in a 100×100 box) and its tilt; unused when the bot has a photo.
  let path: String
  let tilt: Double
  let photo: Bool
}

enum GhostBots {
  static let key = "bots"
  static let maxCount = 40

  static func all() -> [GhostBotInfo] {
    guard let text = GhostGroup.defaults?.string(forKey: key), let data = text.data(using: .utf8) else { return [] }
    let bots = (try? JSONDecoder().decode([GhostBotInfo].self, from: data)) ?? []
    return Array(bots.prefix(maxCount))
  }

  static func find(_ profile: String) -> GhostBotInfo? {
    all().first { $0.profile == profile }
  }

  /// The bot's photo, shrunk for a widget (widgets have little memory).
  static func photo(_ profile: String, side: CGFloat = 160) -> UIImage? {
    guard let dir = GhostGroup.container?.appendingPathComponent("avatars", isDirectory: true) else { return nil }
    let file = dir.appendingPathComponent("\(profile).img")
    guard let image = UIImage(contentsOfFile: file.path) else { return nil }
    return image.preparingThumbnail(of: CGSize(width: side, height: side)) ?? image
  }

  static func chatURL(_ profile: String) -> URL {
    var parts = URLComponents()
    parts.scheme = GhostGroup.scheme
    parts.host = "chat"
    parts.path = "/\(profile)"
    return parts.url ?? URL(string: "\(GhostGroup.scheme)://")!
  }
}

/// The team router as the app last saw it (KHA-124): its name, and its face saved as avatars/__router.img.
enum GhostRouter {
  struct Info: Codable { let name: String }
  static let photoKey = "__router"

  static var name: String {
    guard let text = GhostGroup.defaults?.string(forKey: "router"), let data = text.data(using: .utf8),
      let info = try? JSONDecoder().decode(Info.self, from: data), !info.name.isEmpty else { return "Sauron" }
    return info.name
  }
}

// MARK: - Opening the app at a groovebot:// link

/// Widget buttons, controls and Siri run their action inside the app (openAppWhenRun). The link is opened right away
/// and also left in the App Group, because a link handed over while the app is still starting can arrive before the
/// app listens for links; the app runs it once either way (src/lib/extensions.ts).
enum GhostLinks {
  static func link(_ host: String, _ query: [String: String]) -> URL {
    var parts = URLComponents()
    parts.scheme = GhostGroup.scheme
    parts.host = host
    parts.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
      + [URLQueryItem(name: "id", value: UUID().uuidString.lowercased())]
    return parts.url ?? URL(string: "\(GhostGroup.scheme)://")!
  }

  static func compose(_ profile: String?, mode: String) -> URL {
    var query = ["mode": mode]
    if let profile, !profile.isEmpty { query["profile"] = profile }
    return link("compose", query)
  }

  @MainActor
  static func open(_ url: URL) {
    let pending: [String: Any] = ["url": url.absoluteString, "at": Date().timeIntervalSince1970]
    if let data = try? JSONSerialization.data(withJSONObject: pending), let text = String(data: data, encoding: .utf8) {
      GhostGroup.defaults?.set(text, forKey: "pendingLink")
    }
    // Only from inside the app: UIApplication.shared isn't allowed in extension code, so it's looked up by name.
    guard !Bundle.main.bundlePath.hasSuffix(".appex"),
          let app = UIApplication.value(forKey: "sharedApplication") as? UIApplication else { return }
    openURL(url, with: app)
  }

  /// UIApplication.open(_:options:completionHandler:), called by selector so this file also builds into extensions.
  static func openURL(_ url: URL, with app: UIApplication) {
    let selector = NSSelectorFromString("openURL:options:completionHandler:")
    guard app.responds(to: selector) else { return }
    typealias Open = @convention(c) (NSObject, Selector, URL, [UIApplication.OpenExternalURLOptionsKey: Any], ((Bool) -> Void)?) -> Void
    let open = unsafeBitCast(app.method(for: selector), to: Open.self)
    open(app, selector, url, [:], nil)
  }
}

// MARK: - Bots for Siri, Shortcuts and the widget's "Choose bot"

struct BotEntity: AppEntity {
  static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Bot")
  static var defaultQuery = BotQuery()

  let id: String
  let name: String
  let role: String

  init(_ bot: GhostBotInfo) {
    id = bot.profile
    name = bot.name
    role = bot.role
  }

  var displayRepresentation: DisplayRepresentation {
    role.isEmpty ? DisplayRepresentation(title: "\(name)") : DisplayRepresentation(title: "\(name)", subtitle: "\(role)")
  }
}

struct BotQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [BotEntity] {
    let bots = GhostBots.all()
    return identifiers.compactMap { id in bots.first { $0.profile == id }.map(BotEntity.init) }
  }

  func entities(matching string: String) async throws -> [BotEntity] {
    let needle = string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return GhostBots.all()
      .filter { needle.isEmpty || $0.name.lowercased().contains(needle) || $0.profile.lowercased().contains(needle) }
      .map(BotEntity.init)
  }

  func suggestedEntities() async throws -> [BotEntity] {
    GhostBots.all().map(BotEntity.init)
  }
}

// MARK: - The Ghost Bot mascot, drawn from the same outline as the app (app/src/lib/avatarShapes.ts)

extension Color {
  init(hex: String) {
    let digits = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    let value = UInt64(digits, radix: 16) ?? 0x905AFB
    self.init(
      red: Double((value >> 16) & 0xFF) / 255,
      green: Double((value >> 8) & 0xFF) / 255,
      blue: Double(value & 0xFF) / 255
    )
  }
}

/// SVG path data (M L H V C S Q T Z, absolute and relative) in a 100×100 box, scaled to fit the rect.
struct SVGShape: Shape {
  let data: String

  func path(in rect: CGRect) -> Path {
    let scale = min(rect.width, rect.height) / 100
    let base = SVGPathParser.parse(data)
    return base.applying(CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: scale, y: scale))
  }
}

enum SVGPathParser {
  static func parse(_ data: String) -> Path {
    var path = Path()
    var tokens = tokenize(data)[...]
    var command: Character = "M"
    var current = CGPoint.zero
    var start = CGPoint.zero
    var lastControl: CGPoint?

    func number() -> CGFloat? {
      guard case .number(let value)? = tokens.first else { return nil }
      tokens.removeFirst()
      return CGFloat(value)
    }
    func point(_ relative: Bool) -> CGPoint? {
      guard let x = number(), let y = number() else { return nil }
      return relative ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
    }

    while let token = tokens.first {
      if case .command(let c) = token {
        command = c
        tokens.removeFirst()
        if c == "Z" || c == "z" {
          path.closeSubpath()
          current = start
          lastControl = nil
          continue
        }
      }
      let relative = command.isLowercase
      var control: CGPoint?
      switch command.uppercased().first! {
      case "M":
        guard let p = point(relative) else { return path }
        path.move(to: p)
        current = p
        start = p
        command = relative ? "l" : "L"  // more pairs after a move are lines
      case "L":
        guard let p = point(relative) else { return path }
        path.addLine(to: p)
        current = p
      case "H":
        guard let x = number() else { return path }
        current = CGPoint(x: relative ? current.x + x : x, y: current.y)
        path.addLine(to: current)
      case "V":
        guard let y = number() else { return path }
        current = CGPoint(x: current.x, y: relative ? current.y + y : y)
        path.addLine(to: current)
      case "C":
        guard let c1 = point(relative), let c2 = point(relative), let p = point(relative) else { return path }
        path.addCurve(to: p, control1: c1, control2: c2)
        control = c2
        current = p
      case "S":
        let c1 = reflect(lastControl, around: current)
        guard let c2 = point(relative), let p = point(relative) else { return path }
        path.addCurve(to: p, control1: c1, control2: c2)
        control = c2
        current = p
      case "Q":
        guard let c = point(relative), let p = point(relative) else { return path }
        path.addQuadCurve(to: p, control: c)
        control = c
        current = p
      case "T":
        let c = reflect(lastControl, around: current)
        guard let p = point(relative) else { return path }
        path.addQuadCurve(to: p, control: c)
        control = c
        current = p
      default:
        return path  // arcs and anything else: the mascots don't use them
      }
      lastControl = control
    }
    return path
  }

  private static func reflect(_ control: CGPoint?, around point: CGPoint) -> CGPoint {
    guard let control else { return point }
    return CGPoint(x: 2 * point.x - control.x, y: 2 * point.y - control.y)
  }

  private enum Token { case command(Character), number(Double) }

  private static func tokenize(_ data: String) -> [Token] {
    var out: [Token] = []
    var buffer = ""
    func flush() {
      if let value = Double(buffer) { out.append(.number(value)) }
      buffer = ""
    }
    for ch in data {
      if ch.isLetter && ch != "e" && ch != "E" {
        flush()
        out.append(.command(ch))
      } else if ch == "-" && !buffer.isEmpty && !buffer.hasSuffix("e") && !buffer.hasSuffix("E") {
        flush()
        buffer = "-"
      } else if ch == "." && buffer.contains(".") {
        flush()
        buffer = "."
      } else if ch == "," || ch.isWhitespace {
        flush()
      } else {
        buffer.append(ch)
      }
    }
    flush()
    return out
  }
}

/// A bot's picture: its photo when it has one, otherwise the mascot with two eyes.
struct GhostAvatar: View {
  let bot: GhostBotInfo
  var side: CGFloat = 44
  /// A pose for what the bot is doing (KHA-120, the app's lib/workMode): where its eyes look, a squint when it is
  /// done, a droop when it needs you. "" is the plain bot.
  var pose: String = ""

  var body: some View {
    if bot.photo, let image = GhostBots.photo(bot.profile, side: side * 3) {
      Image(uiImage: image)
        .resizable()
        .scaledToFill()
        .frame(width: side, height: side)
        .clipShape(Circle())
    } else {
      mascot
    }
  }

  /// Where the eyes look (viewBox units), how tall they are, and the body's tilt and drop, per pose.
  private var look: (x: CGFloat, y: CGFloat, height: CGFloat, tilt: Double, drop: CGFloat) {
    switch pose {
    case "thinking": return (-5, -6, 1, -4, 0)
    case "browsing": return (7, -2, 1, 0, 0)
    case "asking": return (8, 0, 1, 5, -2)
    case "question": return (0, -4, 1.15, -7, -3)
    case "waiting": return (8, 4, 1, 3, 0)
    case "typing": return (0, 6, 1, 2, 2)
    case "working": return (6, -4, 1, 0, 0)
    case "stuck": return (-3, 7, 0.65, -5, 4)
    case "done": return (0, 0, 0.32, 0, -2)
    default: return (0, 0, 1, 0, 0)
    }
  }

  private var mascot: some View {
    let unit = side / 100
    let l = look
    return ZStack(alignment: .topLeading) {
      SVGShape(data: bot.path).fill(Color(hex: bot.color))
      Group {
        eye(x: 33, unit: unit, height: l.height)
        eye(x: 54, unit: unit, height: l.height)
      }
      .offset(x: l.x * unit, y: l.y * unit)
    }
    .frame(width: side, height: side)
    .rotationEffect(.degrees(bot.tilt + l.tilt), anchor: UnitPoint(x: 0.5, y: 0.78))
    .offset(y: l.drop * unit)
    .animation(.spring(response: 0.45, dampingFraction: 0.6), value: pose)
  }

  private func eye(x: CGFloat, unit: CGFloat, height: CGFloat = 1) -> some View {
    // A squinted eye keeps its middle where the open eye's middle was.
    RoundedRectangle(cornerRadius: 5 * unit)
      .fill(Color(hex: "#121212"))
      .frame(width: 11 * unit, height: 23 * unit * height)
      .rotationEffect(.degrees(-9))
      .offset(x: x * unit, y: (41 + 23 * (1 - height) / 2) * unit)
  }
}
