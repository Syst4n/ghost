// Ghost Bot's macOS notifier: the hub runs this small helper (bundled in Ghost Bot.app/Contents/Helpers) to show a
// native notification titled with the bot's name and picture, the way Windows shows a toast. Clicking it opens
// groovebot://open/<profile>, which brings Ghost Bot forward on that bot's chat.
//
//   Ghost Bot --title T --body B --profile P [--image /path.png] [--silent] [--approve ID]
//                                                                              show one (prints "shown"); --approve adds
//                                                                              Approve / Deny buttons for a waiting action
//   Ghost Bot --status                                                         print the permission state
//   Ghost Bot --request                                                        ask for permission
//   Ghost Bot --serve <socket> <token>                                         whole-Mac take-over (server.swift)
//
// Launched with no arguments it is macOS delivering a click: it opens the bot and quits.
import AppKit
import UserNotifications

let TIMEOUT_S = 20.0
let ASK_TIMEOUT_S = 110.0  // the person answers macOS' permission prompt
let CLICK_WAIT_S = 6.0
let REPLY_CATEGORY = "groove-reply"
let REPLY_ACTION = "reply"
let APPROVE_CATEGORY = "groove-approve"
let APPROVE_ACTION = "approve"
let DENY_ACTION = "deny"

/// Options as `--name value` pairs and lone `--flag`s, read left to right, so a value (a bot's message that happens
/// to be "--status") is never taken for a flag.
struct Options {
    var values: [String: String] = [:]
    var flags: Set<String> = []

    init(_ args: [String]) {
        let valued: Set<String> = ["title", "body", "profile", "image", "approve"]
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
        // A Reply box on every bot message, like Messages. Registered on every launch: macOS asks the app that
        // delivers the reply (this helper, relaunched) for its categories.
        let reply = UNTextInputNotificationAction(identifier: REPLY_ACTION, title: "Reply", options: [],
                                                  textInputButtonTitle: "Send", textInputPlaceholder: "Message")
        // A bot waiting for Owner's OK: Approve (only on an unlocked Mac) and Deny right on the notification.
        let approve = UNNotificationAction(identifier: APPROVE_ACTION, title: "Approve", options: [.authenticationRequired])
        let deny = UNNotificationAction(identifier: DENY_ACTION, title: "Deny", options: [.destructive])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: REPLY_CATEGORY, actions: [reply], intentIdentifiers: [], options: []),
            UNNotificationCategory(identifier: APPROVE_CATEGORY, actions: [approve, deny], intentIdentifiers: [], options: []),
        ])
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
            let approval = self.opts.values["approve"] ?? ""
            content.userInfo = ["profile": profile, "approve": approval]
            content.threadIdentifier = profile  // Notification Center groups each bot's messages together
            if !approval.isEmpty {
                content.categoryIdentifier = APPROVE_CATEGORY
            } else if !profile.isEmpty {
                content.categoryIdentifier = REPLY_CATEGORY
            }
            if !self.opts.flags.contains("silent") { content.sound = .default }
            if let attachment = self.attachment() { content.attachments = [attachment] }
            // One notification per bot: a newer message replaces the older one, like the Windows toast tag.
            // An approval keeps its own notification, so a later message from the same bot doesn't replace it.
            let id = approval.isEmpty ? "groove-\(profile)" : "groove-approve-\(approval)"
            let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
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
        let approval = response.notification.request.content.userInfo["approve"] as? String ?? ""
        let approvalValid = (8...64).contains(approval.count) && approval.unicodeScalars.allSatisfy {
            ("A"..."Z").contains($0) || ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_"
        }
        var link: URL?
        var bringForward = true
        if approvalValid, response.actionIdentifier == APPROVE_ACTION || response.actionIdentifier == DENY_ACTION {
            // The answer goes to Ghost Bot, which hands it to the hub; its window stays put.
            let choice = response.actionIdentifier == APPROVE_ACTION ? "once" : "deny"
            link = URL(string: "groovebot://approve/\(approval)?choice=\(choice)")
            bringForward = false
        } else if let typed = response as? UNTextInputNotificationResponse, response.actionIdentifier == REPLY_ACTION,
           allowed, !profile.isEmpty {
            // The reply goes to Ghost Bot, which sends it like a message typed in that chat; its window stays put.
            var parts = URLComponents()
            parts.scheme = "groovebot"
            parts.host = "reply"
            parts.path = "/\(profile)"
            parts.queryItems = [URLQueryItem(name: "text", value: String(typed.userText.prefix(4000)))]
            link = typed.userText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : parts.url
            bringForward = false
        } else if response.actionIdentifier == UNNotificationDefaultActionIdentifier, allowed {
            link = URL(string: profile.isEmpty ? "groovebot://open" : "groovebot://open/\(profile)")
        }
        completionHandler()
        guard let link else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
            return
        }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = bringForward
        NSWorkspace.shared.open(link, configuration: config) { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

let serverModes: Set<String> = ["--serve", "--screen-server"]
if CommandLine.arguments.contains(where: serverModes.contains) { serve(CommandLine.arguments) }  // server.swift; never returns

let app = NSApplication.shared
let delegate = Notifier()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
