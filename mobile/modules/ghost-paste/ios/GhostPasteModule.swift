import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

/// Reads files from the iPhone clipboard: a PDF or document copied in Files, a photo copied in Photos, a file copied
/// in Mail. React Native's text field and expo-clipboard only see text, images and links, so a copied file could not be
/// pasted into a chat (Owner, Dec 2026). Each file is copied into the app's cache and handed to JS as a file:// URI.
public class GhostPasteModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GhostPaste")

    /// What the clipboard holds, as type identifiers. Reading the types does not show iOS's "Allow Paste" prompt.
    AsyncFunction("kinds") { () -> [String] in
      UIPasteboard.general.types
    }.runOnQueue(.main)

    /// The copied files (not plain text or web links). Reading them may show iOS's "Allow Paste" prompt once.
    AsyncFunction("files") { () async throws -> [[String: String]] in
      var out: [[String: String]] = []
      for (index, provider) in UIPasteboard.general.itemProviders.enumerated() {
        if let file = try? await GhostPasteModule.save(provider, index: index) {
          out.append(file)
        }
      }
      return out
    }
  }

  private static func isTextOnly(_ provider: NSItemProvider) -> Bool {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    return types.allSatisfy { $0.conforms(to: .text) || $0.conforms(to: .url) }
  }

  private static func save(_ provider: NSItemProvider, index: Int) async throws -> [String: String]? {
    let ids = provider.registeredTypeIdentifiers
    // Text and links stay text, unless they came from a file (a copied .txt or .md has a file name).
    if isTextOnly(provider) && provider.suggestedName == nil { return nil }
    let types = ids.compactMap { UTType($0) }
    let pick: UTType?
    if types.contains(where: { $0.conforms(to: .image) }) {
      // Photos offer HEIC first; most models read JPEG or PNG, so prefer those when the photo has them.
      pick = types.first { $0 == .jpeg } ?? types.first { $0 == .png } ?? types.first { $0.conforms(to: .image) }
    } else {
      pick = types.first { !$0.conforms(to: .text) && !$0.conforms(to: .url) && $0.conforms(to: .data) } ?? types.first
    }
    guard let type = pick else { return nil }

    let url: URL = try await withCheckedThrowingContinuation { done in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { tmp, error in
        guard let tmp = tmp else {
          done.resume(throwing: error ?? NSError(domain: "GhostPaste", code: 1))
          return
        }
        // The temporary file is removed when this returns, so copy it first.
        let ext = type.preferredFilenameExtension ?? tmp.pathExtension
        var base = (provider.suggestedName ?? tmp.deletingPathExtension().lastPathComponent)
          .replacingOccurrences(of: "/", with: "-")
        if base.isEmpty { base = "pasted-\(index + 1)" }
        let name = base.lowercased().hasSuffix(".\(ext.lowercased())") || ext.isEmpty ? base : "\(base).\(ext)"
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("ghost-paste", isDirectory: true)
        let dest = folder.appendingPathComponent("\(Int(Date().timeIntervalSince1970 * 1000))-\(index)", isDirectory: true)
          .appendingPathComponent(name)
        do {
          try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
          try FileManager.default.copyItem(at: tmp, to: dest)
          done.resume(returning: dest)
        } catch {
          done.resume(throwing: error)
        }
      }
    }
    return ["uri": url.absoluteString, "name": url.lastPathComponent, "mime": type.preferredMIMEType ?? "application/octet-stream"]
  }
}
