// Screen pictures for the hub's whole-Mac take-over, through ScreenCaptureKit (much faster than running
// `screencapture` once per frame). server.swift answers the hub's `screen` requests with these:
//
//   answer:   OK <byte count> <width> <height>\n<jpeg bytes>     or     ERR <reason>\n
//
// macOS asks for Screen Recording permission for whichever app is responsible for this helper: Ghost Bot itself
// when the hub launches it through Launch Services (`--serve`), the hub's Python when the hub runs it as a child.
import AppKit
import ScreenCaptureKit
import UniformTypeIdentifiers

let SCREEN_WAIT_S = 8.0

func reply(_ header: String, _ body: Data? = nil) {
    FileHandle.standardOutput.write((header + "\n").data(using: .utf8)!)
    if let body { FileHandle.standardOutput.write(body) }
}

@available(macOS 14.0, *)
final class ScreenServer {
    var displays: [CGDirectDisplayID: SCDisplay] = [:]

    func display(_ id: CGDirectDisplayID) -> SCDisplay? {
        if let known = displays[id] { return known }
        let done = DispatchSemaphore(value: 0)
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, _ in
            self.displays = Dictionary(uniqueKeysWithValues: (content?.displays ?? []).map { ($0.displayID, $0) })
            done.signal()
        }
        _ = done.wait(timeout: .now() + SCREEN_WAIT_S)
        return displays[id]
    }

    func grab(id: CGDirectDisplayID, maxWidth: Int, quality: Int) {
        guard let display = display(id) else { return reply("ERR no display \(id) (or no Screen Recording permission)") }
        let pixelWidth = CGDisplayPixelsWide(id), pixelHeight = CGDisplayPixelsHigh(id)
        let modeWidth = CGDisplayCopyDisplayMode(id).map { $0.pixelWidth } ?? pixelWidth
        let modeHeight = CGDisplayCopyDisplayMode(id).map { $0.pixelHeight } ?? pixelHeight
        let width = min(maxWidth, modeWidth)
        let height = max(1, Int((Double(modeHeight) * Double(width) / Double(max(modeWidth, 1))).rounded()))
        let config = SCStreamConfiguration()
        config.width = width  // ScreenCaptureKit scales on the GPU
        config.height = height
        config.showsCursor = true
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let done = DispatchSemaphore(value: 0)
        var picture: CGImage?
        var failure = ""
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { image, error in
            picture = image
            failure = error?.localizedDescription ?? ""
            done.signal()
        }
        if done.wait(timeout: .now() + SCREEN_WAIT_S) == .timedOut { return reply("ERR timeout") }
        guard let picture else {
            displays[id] = nil  // the display list may be stale (a screen unplugged)
            return reply("ERR " + (failure.isEmpty ? "no picture" : failure).replacingOccurrences(of: "\n", with: " "))
        }
        let data = NSMutableData()
        guard let out = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            return reply("ERR jpeg")
        }
        let options = [kCGImageDestinationLossyCompressionQuality: Double(min(max(quality, 1), 100)) / 100] as CFDictionary
        CGImageDestinationAddImage(out, picture, options)
        guard CGImageDestinationFinalize(out) else { return reply("ERR jpeg") }
        reply("OK \(data.length) \(picture.width) \(picture.height)", data as Data)
    }
}
