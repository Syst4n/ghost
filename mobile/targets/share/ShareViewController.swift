// "Ghost Bot" in the iPhone share list. It copies what was shared into the App Group (inbox/<id>/), lets you pick a
// bot, then opens the app at groovebot://share?inbox=<id>&profile=<bot>. The app uploads the files to the PC and puts
// everything in that bot's composer (src/app/share.tsx), so nothing here needs the PC's address or pairing code.
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct SharedFile: Codable {
  let file: String
  let name: String
  let mime: String
}

struct SharedPayload: Codable {
  var text: String
  var files: [SharedFile]
}

@MainActor
final class ShareModel: ObservableObject {
  enum Phase { case reading, ready, failed(String) }

  @Published var phase: Phase = .reading
  @Published var summary = ""
  let bots = GhostBots.all()
  let inboxId = UUID().uuidString.lowercased()

  var inboxDir: URL? {
    GhostGroup.container?.appendingPathComponent("inbox", isDirectory: true).appendingPathComponent(inboxId, isDirectory: true)
  }

  func read(_ items: [NSExtensionItem]) async {
    guard let dir = inboxDir else {
      phase = .failed("Ghost Bot can't save what you shared. Open the app once, then try again.")
      return
    }
    do {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      var payload = SharedPayload(text: "", files: [])
      var texts: [String] = []
      for item in items {
        if let typed = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines), !typed.isEmpty {
          texts.append(typed)
        }
        for provider in item.attachments ?? [] {
          if let file = try await ShareModel.saveFile(provider, into: dir, index: payload.files.count) {
            payload.files.append(file)
          } else if let link = try await ShareModel.loadLink(provider) {
            texts.append(link)
          } else if let text = try await ShareModel.loadText(provider) {
            texts.append(text)
          }
        }
      }
      payload.text = ShareModel.unique(texts).joined(separator: "\n")
      guard !payload.text.isEmpty || !payload.files.isEmpty else {
        phase = .failed("Nothing to send: Ghost Bot takes links, text, photos and files.")
        return
      }
      let data = try JSONEncoder().encode(payload)
      try data.write(to: dir.appendingPathComponent("share.json"), options: .atomic)
      summary = ShareModel.describe(payload)
      phase = .ready
    } catch {
      phase = .failed("Ghost Bot couldn't read what you shared (\(error.localizedDescription)).")
    }
  }

  func discard() {
    if let dir = inboxDir { try? FileManager.default.removeItem(at: dir) }
  }

  func link(profile: String?, note: String? = nil) -> URL? {
    var parts = URLComponents()
    parts.scheme = GhostGroup.scheme
    parts.host = "share"
    var items = [URLQueryItem(name: "inbox", value: inboxId), URLQueryItem(name: "id", value: inboxId)]
    if let profile { items.append(URLQueryItem(name: "profile", value: profile)) }
    // "Send to Sauron" (KHA-124): the router picks the bot, or the @name in the note does.
    if let note {
      items.append(URLQueryItem(name: "router", value: "1"))
      let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { items.append(URLQueryItem(name: "note", value: String(trimmed.prefix(600)))) }
    }
    parts.queryItems = items
    return parts.url
  }

  // MARK: reading the shared items

  private static func saveFile(_ provider: NSItemProvider, into dir: URL, index: Int) async throws -> SharedFile? {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    // Text and web links stay text, unless they are a file (a shared .txt keeps its name).
    let isWebLink = types.contains { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }
    let isPlainText = types.allSatisfy { $0.conforms(to: .text) } && provider.suggestedName == nil
    if isPlainText || (isWebLink && !types.contains(where: { $0.conforms(to: .fileURL) || $0.conforms(to: .image) })) {
      return nil
    }
    guard let type = types.first(where: { $0.conforms(to: .image) || $0.conforms(to: .movie) })
      ?? types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .url) }) else { return nil }
    let (source, original): (URL, String) = try await withCheckedThrowingContinuation { done in
      // The URL is only valid inside the callback, so copy it out there.
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        guard let url else { return done.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + url.lastPathComponent)
        do {
          try FileManager.default.copyItem(at: url, to: temp)
          done.resume(returning: (temp, url.deletingPathExtension().lastPathComponent))
        } catch {
          done.resume(throwing: error)
        }
      }
    }
    let ext = source.pathExtension.isEmpty ? (type.preferredFilenameExtension ?? "bin") : source.pathExtension
    // The temporary copy carries a UUID in front: name the file after the original (IMG_1292.PNG, KHA-50).
    let base = (provider.suggestedName ?? (original.isEmpty ? "Shared file" : original))
      .replacingOccurrences(of: "/", with: "-")
    let name = base.lowercased().hasSuffix(".\(ext.lowercased())") ? base : "\(base).\(ext)"
    let stored = "\(index)-\(name)"
    try FileManager.default.moveItem(at: source, to: dir.appendingPathComponent(stored))
    let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? type.preferredMIMEType ?? "application/octet-stream"
    return SharedFile(file: stored, name: name, mime: mime)
  }

  private static func loadLink(_ provider: NSItemProvider) async throws -> String? {
    guard provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) else { return nil }
    let item = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
    if let url = item as? URL, !url.isFileURL { return url.absoluteString }
    if let data = item as? Data, let url = URL(dataRepresentation: data, relativeTo: nil), !url.isFileURL { return url.absoluteString }
    return nil
  }

  private static func loadText(_ provider: NSItemProvider) async throws -> String? {
    guard provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) else { return nil }
    let item = try await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
    let text = (item as? String) ?? (item as? Data).flatMap { String(data: $0, encoding: .utf8) }
    return text?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
  }

  private static func unique(_ texts: [String]) -> [String] {
    var seen = Set<String>()
    return texts.filter { seen.insert($0).inserted }
  }

  private static func describe(_ payload: SharedPayload) -> String {
    switch payload.files.count {
    case 0: return payload.text.count > 90 ? String(payload.text.prefix(90)) + "…" : payload.text
    default:
      let photos = payload.files.allSatisfy { $0.mime.hasPrefix("image/") }
      let count = payload.files.count
      if photos { return count == 1 ? "1 photo" : "\(count) photos" }
      return count == 1 ? payload.files[0].name : "\(count) files"
    }
  }
}

private extension String {
  var nilIfEmpty: String? { isEmpty ? nil : self }
}

final class ShareViewController: UIViewController {
  private let model = ShareModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: SharePicker(model: model, pick: { [weak self] in self?.send(to: $0) }, route: { [weak self] in self?.send(to: nil, note: $0) }, cancel: { [weak self] in self?.cancel() }))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    Task { await model.read(items) }
  }

  private func send(to profile: String?, note: String? = nil) {
    guard let url = model.link(profile: profile, note: note) else { return cancel() }
    // Also left in the App Group: if iOS doesn't open the app from here, it picks the share up when you open it.
    GhostLinks.open(url)
    openApp(url)
    extensionContext?.completeRequest(returningItems: nil)
  }

  private func cancel() {
    model.discard()
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }

  /// Share extensions get no openURL API, but the app object is in the responder chain; call its
  /// open(_:options:completionHandler:) by selector (UIApplication.shared isn't allowed in an extension).
  private func openApp(_ url: URL) {
    var responder: UIResponder? = self
    while let current = responder {
      if let app = current as? UIApplication {
        GhostLinks.openURL(url, with: app)
        return
      }
      responder = current.next
    }
  }
}

struct SharePicker: View {
  @ObservedObject var model: ShareModel
  let pick: (String?) -> Void
  /// "Send to Sauron" with an optional note; an @name in it picks that bot (KHA-124).
  let route: (String) -> Void
  let cancel: () -> Void
  @State private var note = ""
  private let routerName = GhostRouter.name

  var body: some View {
    NavigationStack {
      Group {
        switch model.phase {
        case .reading:
          ProgressView("Reading…")
        case .failed(let message):
          Text(message).multilineTextAlignment(.center).padding()
        case .ready:
          List {
            Section {
              Text(model.summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
            }
            if model.bots.isEmpty {
              Section {
                Button("Open Ghost Bot") { pick(nil) }
              } footer: {
                Text("Open Ghost Bot once so your bots show here. You can pick one in the app.")
              }
            } else {
              Section {
                HStack(spacing: 12) {
                  RouterFace(side: 34)
                  Text("Send to \(routerName)").font(.headline)
                }
                TextField("Add a note, or @name a bot", text: $note, axis: .vertical)
                  .lineLimit(1...4)
                Button { route(note) } label: {
                  Text("Send").font(.headline).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(Color(red: 0.55, green: 0.36, blue: 0.96))
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
              } footer: {
                Text("Leave out the @ and \(routerName) picks the bot.")
              }
              Section("Or pick a bot") {
                ForEach(model.bots, id: \.profile) { bot in
                  Button { pick(bot.profile) } label: {
                    HStack(spacing: 12) {
                      GhostAvatar(bot: bot, side: 34)
                      VStack(alignment: .leading, spacing: 2) {
                        Text(bot.name).foregroundStyle(.primary)
                        if !bot.role.isEmpty {
                          Text(bot.role).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      .navigationTitle("Ghost Bot")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
      }
    }
  }
}

/// The router's face, as the app saved it; a flame until the app has run once with this version.
struct RouterFace: View {
  let side: CGFloat
  var body: some View {
    if let image = GhostBots.photo(GhostRouter.photoKey, side: side * 3) {
      Image(uiImage: image).resizable().scaledToFit().frame(width: side, height: side)
    } else {
      Image(systemName: "flame.fill").font(.system(size: side * 0.6)).foregroundStyle(.orange).frame(width: side, height: side)
    }
  }
}
