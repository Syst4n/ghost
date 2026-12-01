import AVFoundation
import SwiftUI
import Tauri
import UIKit
import WebKit

private struct MenuItem: Decodable, Identifiable {
    let id: String
    let label: String
    let icon: String
}

private struct MenuRequest: Decodable {
    let groups: [[MenuItem]]
    let reactions: [String]
    let anchored: Bool
    struct Preview: Decodable { let name: String; let text: String }
    let preview: Preview?
}

private struct HapticRequest: Decodable { let kind: String }
private struct BackGestureRequest: Decodable { let enabled: Bool }

private struct ShareRequest: Decodable {
    let text: String
}

private struct AudioRequest: Decodable {
    enum Mode: String, Decodable { case start, stop, cancel, meter }
    let mode: Mode
}

private struct ActionGlass: ViewModifier {
    let radius: CGFloat

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: .rect(cornerRadius: radius))
        } else {
            content.background(.thinMaterial, in: RoundedRectangle(cornerRadius: radius))
        }
    }
}

private struct ActionMenu: View {
    let request: MenuRequest
    let select: (String) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                if let preview = request.preview {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(preview.name).font(.headline)
                        if !preview.text.isEmpty {
                            Divider()
                            Text(preview.text).lineLimit(8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(15)
                    .modifier(ActionGlass(radius: 22))
                }
                if !request.reactions.isEmpty {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 6), spacing: 12) {
                        ForEach(request.reactions, id: \.self) { emoji in
                            Button { select("react:" + emoji) } label: {
                                Text(emoji).font(.title2).frame(width: 40, height: 40)
                                    .modifier(ActionGlass(radius: 20))
                            }.buttonStyle(.plain)
                              .accessibilityLabel(Text("React " + emoji))
                        }
                    }
                    .padding(.vertical, 6)
                }
                ForEach(request.groups.indices, id: \.self) { index in
                    VStack(spacing: 0) {
                        ForEach(request.groups[index]) { item in
                            Button { select(item.id) } label: {
                                Label(item.label, systemImage: item.icon)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 16)
                                    .frame(minHeight: 48)
                                    .contentShape(Rectangle())
                            }.buttonStyle(.plain)
                            if item.id != request.groups[index].last?.id {
                                Divider().padding(.leading, 44)
                            }
                        }
                    }
                    .modifier(ActionGlass(radius: 16))
                }
            }
            .padding(request.anchored ? 8 : 16)
        }
        .accessibilityElement(children: .contain)
    }
}

final class GrooveNative: Plugin, UIPopoverPresentationControllerDelegate {
    private weak var webView: WKWebView?
    private weak var menu: UIViewController?
    private var pending: Invoke?
    private var recorder: AVAudioRecorder?

    @objc override func load(webview: WKWebView) {
        webView = webview
        webview.allowsBackForwardNavigationGestures = false
        webview.scrollView.showsVerticalScrollIndicator = false
        webview.scrollView.showsHorizontalScrollIndicator = false
        webview.scrollView.bounces = false
        // The page lays itself out above the keyboard (visualViewport). Without this, WKWebView also
        // scrolls the whole page up to the caret, which pushed the header and composer off screen.
        webview.scrollView.isScrollEnabled = false
        webview.scrollView.contentInsetAdjustmentBehavior = .never
        webview.scrollView.keyboardDismissMode = .interactive
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardFrameChanged(_:)),
                                               name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardFrameChanged(_:)),
                                               name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func keyboardFrameChanged(_ notification: Notification) {
        guard let webView, let window = webView.window else { return }
        let overlap: CGFloat
        if notification.name == UIResponder.keyboardWillHideNotification {
            overlap = 0
        } else if let end = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
            let frame = window.screen.coordinateSpace.convert(end, to: webView)
            overlap = webView.bounds.intersection(frame).height
        } else {
            return
        }
        let height = overlap > 0 ? Int(max(0, webView.bounds.height - overlap)) : 0
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('groove:native-keyboard', {detail: \(height)}))", completionHandler: nil)
    }

    private var presenter: UIViewController? {
        guard let window = webView?.window else { return nil }
        var controller = window.rootViewController
        while let presented = controller?.presentedViewController { controller = presented }
        return controller
    }

    @objc func presentMenu(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(MenuRequest.self)
            DispatchQueue.main.async { [weak self] in
                guard let self = self, let presenter = self.presenter else {
                    invoke.reject("The action menu is unavailable.")
                    return
                }
                guard self.pending == nil else {
                    invoke.resolve(["action": ""])
                    return
                }
                self.pending = invoke
                let controller = UIHostingController(rootView: ActionMenu(request: request) { [weak self] action in
                    self?.menu?.dismiss(animated: true) { self?.finish(action) }
                })
                controller.overrideUserInterfaceStyle = .dark
                controller.view.backgroundColor = .clear
                self.menu = controller
                if request.anchored {
                    controller.modalPresentationStyle = .popover
                    controller.preferredContentSize = CGSize(width: 240, height: request.groups.flatMap { $0 }.count * 49 + 17)
                    self.anchor(controller, to: presenter)
                } else {
                    controller.modalPresentationStyle = .pageSheet
                    controller.sheetPresentationController?.detents = [.medium(), .large()]
                    controller.sheetPresentationController?.prefersGrabberVisible = true
                }
                controller.presentationController?.delegate = self
                presenter.present(controller, animated: true)
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    @objc func shareText(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(ShareRequest.self)
            DispatchQueue.main.async { [weak self] in
                guard let self = self, let presenter = self.presenter else {
                    invoke.reject("The Share sheet is unavailable.")
                    return
                }
                let controller = UIActivityViewController(activityItems: [request.text], applicationActivities: nil)
                self.anchor(controller, to: presenter)
                controller.completionWithItemsHandler = { _, _, _, _ in invoke.resolve() }
                presenter.present(controller, animated: true)
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    @objc func copyText(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(ShareRequest.self)
            DispatchQueue.main.async {
                UIPasteboard.general.string = request.text
                invoke.resolve()
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    /// WebKit's own edge swipe (UIKit physics, snapshot of the roster) for chat → roster. The page turns it on
    /// only while the chat is the one step back, so sheets and other screens never slide like a page.
    @objc func backGesture(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(BackGestureRequest.self)
            DispatchQueue.main.async { [weak self] in
                self?.webView?.allowsBackForwardNavigationGestures = request.enabled
                invoke.resolve()
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    @objc func haptic(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(HapticRequest.self)
            DispatchQueue.main.async {
                switch request.kind {
                case "hold":
                    UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                case "light":
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                case "success":
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                default:
                    UISelectionFeedbackGenerator().selectionChanged()
                }
                invoke.resolve()
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    @objc func recordAudio(_ invoke: Invoke) {
        do {
            let request = try invoke.parseArgs(AudioRequest.self)
            DispatchQueue.main.async { [self] in
                switch request.mode {
                case .start:
                    startRecording(invoke)
                case .stop, .cancel:
                    endRecording(invoke, discard: request.mode == .cancel)
                case .meter:
                    recorder?.updateMeters()
                    let power = recorder?.averagePower(forChannel: 0) ?? -60
                    invoke.resolve(["level": Double(max(0, min(1, (power + 55) / 55)))])
                }
            }
        } catch {
            invoke.reject(error.localizedDescription)
        }
    }

    private func startRecording(_ invoke: Invoke) {
        let audio = AVAudioSession.sharedInstance()
        audio.requestRecordPermission { [self] granted in
            DispatchQueue.main.async {
                guard granted else {
                    invoke.reject("Microphone access was denied in iOS Settings.")
                    return
                }
                guard self.recorder == nil else {
                    invoke.reject("A recording is already in progress.")
                    return
                }
                let file = FileManager.default.temporaryDirectory.appendingPathComponent("groove-\(UUID().uuidString).m4a")
                do {
                    try audio.setCategory(.record, mode: .default)
                    try audio.setActive(true)
                    let recorder = try AVAudioRecorder(url: file, settings: [
                        AVFormatIDKey: kAudioFormatMPEG4AAC,
                        AVSampleRateKey: 24_000,
                        AVNumberOfChannelsKey: 1,
                        AVEncoderBitRateKey: 48_000,
                    ])
                    recorder.isMeteringEnabled = true
                    guard recorder.record(forDuration: 180) else {
                        throw CocoaError(.fileWriteUnknown)
                    }
                    self.recorder = recorder
                    invoke.resolve(["started": true])
                } catch {
                    try? audio.setActive(false, options: .notifyOthersOnDeactivation)
                    try? FileManager.default.removeItem(at: file)
                    invoke.reject(error.localizedDescription)
                }
            }
        }
    }

    private func endRecording(_ invoke: Invoke, discard: Bool) {
        guard let recorder = recorder else {
            invoke.resolve()
            return
        }
        self.recorder = nil
        recorder.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        defer { try? FileManager.default.removeItem(at: recorder.url) }
        if discard {
            invoke.resolve()
        } else {
            do {
                let data = try Data(contentsOf: recorder.url)
                invoke.resolve(["data": data.base64EncodedString()])
            } catch {
                invoke.reject(error.localizedDescription)
            }
        }
    }

    private func anchor(_ controller: UIViewController, to presenter: UIViewController) {
        guard let view = presenter.view else { return }
        controller.popoverPresentationController?.sourceView = view
        controller.popoverPresentationController?.sourceRect = CGRect(
            x: view.bounds.maxX - 42, y: view.safeAreaInsets.top + 22, width: 1, height: 1
        )
        controller.popoverPresentationController?.delegate = self
    }

    func adaptivePresentationStyle(for controller: UIPresentationController) -> UIModalPresentationStyle {
        .none
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if presentationController.presentedViewController === menu { finish(nil) }
    }

    func popoverPresentationControllerDidDismissPopover(_ popoverPresentationController: UIPopoverPresentationController) {
        if popoverPresentationController.presentedViewController === menu { finish(nil) }
    }

    private func finish(_ action: String?) {
        pending?.resolve(["action": action ?? ""])
        pending = nil
        menu = nil
    }
}

@_cdecl("init_plugin_groove_native")
func initPlugin() -> Plugin { GrooveNative() }
