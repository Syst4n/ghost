// Ghost Bot's macOS notifier: the hub runs this small helper (bundled in Ghost Bot.app/Contents/Helpers) to show a
// native notification titled with the bot's name and picture, the way Windows shows a toast. Clicking it opens
// groovebot://open/<profile>, which brings Ghost Bot forward on that bot's chat.
//
//   GhostBotNotifier --title T --body B --profile P [--image /path.png] [--silent]   show one (prints "shown")
//   GhostBotNotifier --status                                                         print the permission state
//   GhostBotNotifier --request                                                        ask for permission
//
// Launched with no arguments it is macOS delivering a click: it opens the bot and quits.
import AppKit
import UserNotifications

let TIMEOUT_S = 20.0
let ASK_TIMEOUT_S = 110.0  // the person answers macOS' permission prompt
let CLICK_WAIT_S = 6.0

/// Options as `--name value` pairs and lone `--flag`s, read left to right, so a value (a bot's message that happens
/// to be "--status") is never taken for a flag.
struct Options {
    var values: [String: String] = [:]
    var flags: Set<String> = []

    init(_ args: [String]) {
        let valued: Set<String> = ["title", "body", "profile", "image"]
        var i = 0
        while i < args.count {
            let name = args[i].hasPrefix("--") ? String(args[i].dropFirst(2)) : ""
            if valued.contains(name), i + 1 < args.count {
                values[name] = args[i + 1]
                i += 2
            } else {
                if !name.isEmpty { flags.insert(name) }
                i += 1
            }
        }
    }
}

func finish(_ text: String, code: Int32) -> Never {
    print(text)
    fflush(stdout)
    exit(code)
}

func statusName(_ status: UNAuthorizationStatus) -> String {
    switch status {
    case .authorized, .provisional: return "authorized"
    case .denied: return "denied"
    case .notDetermined: return "not-determined"
    default: return "authorized"
    }
}

final class Notifier: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    let opts = Options(Array(CommandLine.arguments.dropFirst()))
    let center = UNUserNotificationCenter.current()

    func applicationWillFinishLaunching(_ notification: Notification) {
        center.delegate = self  // must be set before launch finishes, or a click that launched us is lost
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let waitFor = opts.flags.contains("request") ? ASK_TIMEOUT_S : TIMEOUT_S
        DispatchQueue.main.asyncAfter(deadline: .now() + waitFor) { finish("timeout", code: 4) }
        if let title = opts.values["title"] {
            show(title: title)
        } else if opts.flags.contains("status") {
            center.getNotificationSettings { finish(statusName($0.authorizationStatus), code: 0) }
        } else if opts.flags.contains("request") {
            center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                finish(granted ? "authorized" : "denied", code: granted ? 0 : 3)
            }
        } else {
            // A click relaunched us: didReceive arrives shortly; quit if it never does.
            DispatchQueue.main.asyncAfter(deadline: .now() + CLICK_WAIT_S) { NSApp.terminate(nil) }
        }
    }

    func show(title: String) {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            guard granted else {
                finish("denied" + (error.map { ": \($0.localizedDescription)" } ?? ""), code: 3)
            }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = self.opts.values["body"] ?? ""
            let profile = self.opts.values["profile"] ?? ""
            content.userInfo = ["profile": profile]
            content.threadIdentifier = profile  // Notification Center groups each bot's messages together
            if !self.opts.flags.contains("silent") { content.sound = .default }
            if let attachment = self.attachment() { content.attachments = [attachment] }
            // One notification per bot: a newer message replaces the older one, like the Windows toast tag.
            let request = UNNotificationRequest(identifier: "groove-\(profile)", content: content, trigger: nil)
            self.center.add(request) { error in
                if let error { finish("failed: \(error.localizedDescription)", code: 2) }
                finish("shown", code: 0)
            }
        }
    }

    /// The bot's picture. macOS moves an attachment's file into its own store, so it gets a private copy.
    func attachment() -> UNNotificationAttachment? {
        guard let path = opts.values["image"], FileManager.default.fileExists(atPath: path) else { return nil }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("ghostbot-\(UUID().uuidString).png")
        guard (try? FileManager.default.copyItem(atPath: path, toPath: copy.path)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "picture", url: copy, options: nil)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let profile = response.notification.request.content.userInfo["profile"] as? String ?? ""
        let allowed = profile.unicodeScalars.allSatisfy { CharacterSet.alphanumerics.contains($0) || "_-.".unicodeScalars.contains($0) }
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier, allowed,
           let url = URL(string: profile.isEmpty ? "groovebot://open" : "groovebot://open/\(profile)") {
            NSWorkspace.shared.open(url)
        }
        completionHandler()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

let app = NSApplication.shared
let delegate = Notifier()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
