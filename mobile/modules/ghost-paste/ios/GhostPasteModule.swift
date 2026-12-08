import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

/// Reads files from the iPhone clipboard: a PDF or document copied in Files, a photo copied in Photos, a file copied
/// in Mail. React Native's text field and expo-clipboard only see text, images and links, so a copied file could not be
/// pasted into a chat (Owner, Dec 2026). Each file is copied into the app's cache and handed to JS as a file:// URI.
public class GhostPasteModule: Module {
  /// The live module, so iOS's own Paste in a chat's text field can hand copied files to the composer.
  static weak var current: GhostPasteModule?
  /// True while the composer listens for pasted files; only then does the text field's Paste take files.
  static var listening = false

  public func definition() -> ModuleDefinition {
    Name("GhostPaste")

    /// This build lets iOS's own Paste (hold the text field, Paste) put copied photos and files into the chat
    /// (Owner, 8 Dec 2026: only the app's "Paste copied file" chip worked). The app hides that chip when true.
    Constant("nativePaste") { true }

    Events("onPasteFiles")

    OnCreate {
      GhostPasteModule.current = self
      GhostPasteHook.install()
    }
    OnStartObserving { GhostPasteModule.listening = true }
    OnStopObserving { GhostPasteModule.listening = false }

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

  static func save(_ provider: NSItemProvider, index: Int) async throws -> [String: String]? {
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

/// iOS's own Paste in React Native's text field only takes text: with a photo or file on the clipboard the menu
/// offered no Paste, or Paste did nothing. The text view's `canPerformAction` and `paste:` are wrapped once so that,
/// in the app's own multiline fields (RCTUITextView) and while the composer listens, a clipboard holding a photo or
/// file shows Paste, and Paste hands the files to the composer. Text pastes exactly as before.
enum GhostPasteHook {
  private static var installed = false

  static func install() {
    guard !installed else { return }
    installed = true
    swap(UITextView.self, #selector(UITextView.paste(_:)), #selector(UITextView.ghost_paste(_:)))
    swap(UITextView.self, #selector(UITextView.canPerformAction(_:withSender:)), #selector(UITextView.ghost_canPerformAction(_:withSender:)))
  }

  private static func swap(_ cls: AnyClass, _ original: Selector, _ replacement: Selector) {
    guard let a = class_getInstanceMethod(cls, original), let b = class_getInstanceMethod(cls, replacement) else { return }
    if class_addMethod(cls, original, method_getImplementation(b), method_getTypeEncoding(b)) {
      class_replaceMethod(cls, replacement, method_getImplementation(a), method_getTypeEncoding(a))
    } else {
      method_exchangeImplementations(a, b)
    }
  }

  static func applies(to view: UITextView) -> Bool {
    GhostPasteModule.listening && GhostPasteModule.current != nil && view.isEditable && NSStringFromClass(type(of: view)).hasPrefix("RCT")
  }

  /// A photo, video, PDF or other file on the clipboard (not text, links or rich text). Reads only the types, so no
  /// "Allow Paste" prompt.
  static func clipboardHasFile() -> Bool {
    UIPasteboard.general.types.contains { id in
      if id.hasPrefix("dyn.") || id.hasPrefix("org.chromium.") { return false }
      if id.hasPrefix("com.apple.") && (id.contains("rtf") || id.contains("webarchive") || id.contains("mobilenotes")) { return false }
      guard let type = UTType(id) else { return false }
      if type.conforms(to: .text) || type.conforms(to: .url) { return false }
      return type.conforms(to: .data) || type.conforms(to: .content)
    }
  }

  static func deliver() {
    let providers = UIPasteboard.general.itemProviders
    Task {
      var files: [[String: String]] = []
      for (index, provider) in providers.enumerated() {
        if let file = try? await GhostPasteModule.save(provider, index: index) { files.append(file) }
      }
      GhostPasteModule.current?.sendEvent("onPasteFiles", ["files": files])
    }
  }
}

extension UITextView {
  @objc func ghost_paste(_ sender: Any?) {
    if GhostPasteHook.applies(to: self) && GhostPasteHook.clipboardHasFile() {
      GhostPasteHook.deliver()
      return
    }
    ghost_paste(sender) // the original paste (the implementations are swapped)
  }

  @objc func ghost_canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(UIResponderStandardEditActions.paste(_:)) && GhostPasteHook.applies(to: self) && GhostPasteHook.clipboardHasFile() {
      return true
    }
    return ghost_canPerformAction(action, withSender: sender)
  }
}
