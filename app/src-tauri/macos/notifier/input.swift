// Mouse and keyboard for the hub's whole-Mac take-over, posted as CoreGraphics events by this helper, so macOS
// asks for Accessibility permission for "Ghost Bot" rather than for the hub's Python (which a Hermes update can
// replace, losing the permission). server.swift reads the hub's requests and calls these; each answers one line.
import AppKit
import ApplicationServices

let MAX_SCROLL = 1200
let MAX_TYPED = 4000

enum Input {
    /// `mouse <CGEventType> <x> <y> <CGMouseButton> <click count>`: x and y in global points (main display's
    /// top-left is 0,0). Moves and drags carry no click count; downs and ups need it to make a double-click.
    static func mouse(_ args: [Substring]) -> String {
        guard args.count == 5, let raw = UInt32(args[0]), let kind = CGEventType(rawValue: raw),
              let x = Double(args[1]), let y = Double(args[2]), let rawButton = UInt32(args[3]),
              let button = CGMouseButton(rawValue: rawButton), let clicks = Int64(args[4]) else {
            return "ERR bad mouse request"
        }
        guard let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: CGPoint(x: x, y: y),
                                  mouseButton: button) else { return "ERR no event" }
        if ![.mouseMoved, .leftMouseDragged, .rightMouseDragged].contains(kind) {
            event.setIntegerValueField(.mouseEventClickState, value: max(clicks, 1))
        }
        event.post(tap: .cghidEventTap)
        return "OK"
    }

    /// `scroll <vertical> <horizontal>` in pixels; positive moves the content up / left, as CoreGraphics counts.
    static func scroll(_ args: [Substring]) -> String {
        guard args.count == 2, let v = Int(args[0]), let h = Int(args[1]) else { return "ERR bad scroll request" }
        let clamp = { (n: Int) in Int32(min(max(n, -MAX_SCROLL), MAX_SCROLL)) }
        guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                                  wheel1: clamp(v), wheel2: clamp(h), wheel3: 0) else { return "ERR no event" }
        event.post(tap: .cghidEventTap)
        return "OK"
    }

    /// `key <virtual key code> <flags>`: one press and release, with modifiers (CGEventFlags bits) held.
    static func key(_ args: [Substring]) -> String {
        guard args.count == 2, let code = CGKeyCode(args[0]), let flags = UInt64(args[1]) else {
            return "ERR bad key request"
        }
        press(code: code, flags: CGEventFlags(rawValue: flags))
        return "OK"
    }

    /// `type <base64 UTF-8 text>`: each character as a key press carrying that character, so any keyboard layout
    /// and any language types correctly. Line breaks press Return.
    static func type(_ args: [Substring]) -> String {
        guard args.count == 1, let data = Data(base64Encoded: String(args[0])),
              let text = String(data: data, encoding: .utf8) else { return "ERR bad type request" }
        for ch in text.prefix(MAX_TYPED) {
            if ch == "\n" || ch == "\r" || ch == "\r\n" {
                press(code: 36)
                continue
            }
            press(code: 0, text: Array(String(ch).utf16))
        }
        return "OK"
    }

    static func press(code: CGKeyCode, flags: CGEventFlags = [], text: [UniChar] = []) {
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down) else { continue }
            if !text.isEmpty { event.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text) }
            if !flags.isEmpty { event.flags = flags }
            event.post(tap: .cghidEventTap)
        }
    }
}

enum Permissions {
    /// `perms`: what macOS lets this helper do, as it stands for the helper itself.
    static func status() -> String {
        let screen = CGPreflightScreenCaptureAccess() ? 1 : 0
        let access = AXIsProcessTrusted() ? 1 : 0
        return "OK screen=\(screen) access=\(access)"
    }

    /// `ask screen` / `ask access`: show macOS' own prompt and put Ghost Bot in that settings list (switched off
    /// until the person turns it on). Answers with the status as it is now.
    static func ask(_ args: [Substring]) -> String {
        switch args.first {
        case "screen": _ = CGRequestScreenCaptureAccess()
        case "access":
            let prompt = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
            _ = AXIsProcessTrustedWithOptions([prompt: true] as CFDictionary)
        default: return "ERR bad ask request"
        }
        return status()
    }
}
