// The helper's server mode for the hub's whole-Mac take-over: screen pictures in, mouse and keyboard out.
//
//   Ghost Bot --serve <socket path> <token>          the hub launches it through Launch Services (`open -n -g`),
//                                                    so macOS treats Ghost Bot, not the hub's Python, as the app
//                                                    asking for Screen Recording and Accessibility. It connects
//                                                    to the hub's Unix socket and says "HELLO <token>".
//   Ghost Bot --screen-server                        the older way: the same requests on stdin, answers on stdout.
//
// One request per line, one answer each (exits when the hub hangs up):
//   screen <display id> <max width> <jpeg quality>   OK <bytes> <width> <height>\n<jpeg>   (screen.swift)
//   <display id> <max width> <jpeg quality>          the same (what older hubs send)
//   mouse <type> <x> <y> <button> <clicks>           OK                                     (input.swift)
//   scroll <vertical> <horizontal>                   OK
//   key <code> <flags>                               OK
//   type <base64 text>                               OK
//   perms                                            OK screen=<0|1> access=<0|1>
//   ask screen|access                                OK screen=<0|1> access=<0|1>
//   ping                                             OK
// Anything that fails answers `ERR <reason>`.
import AppKit
import Darwin

/// Connects to the hub's socket and makes it this process' stdin and stdout, so the request loop reads lines
/// and `reply` writes answers the same way in both modes.
func connectToHub(path: String, token: String) -> Bool {
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard bytes.count < capacity else { return false }
    withUnsafeMutableBytes(of: &address.sun_path) { raw in
        raw.copyBytes(from: bytes)
        raw[bytes.count] = 0
    }
    let connected = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard connected == 0, dup2(fd, STDIN_FILENO) >= 0, dup2(fd, STDOUT_FILENO) >= 0 else { return false }
    close(fd)
    reply("HELLO \(token)")
    return true
}

func answerScreen(_ numbers: [Int], _ grabber: AnyObject?) {
    guard numbers.count == 3 else { return reply("ERR bad screen request") }
    guard #available(macOS 14.0, *), let server = grabber as? ScreenServer else { return reply("ERR needs macOS 14") }
    server.grab(id: CGDirectDisplayID(numbers[0]), maxWidth: numbers[1], quality: numbers[2])
}

func handle(_ line: String, _ grabber: AnyObject?) {
    let parts = line.split(separator: " ")
    let args = Array(parts.dropFirst())
    switch parts.first ?? "" {
    case "screen": answerScreen(args.compactMap { Int($0) }, grabber)
    case "mouse": reply(Input.mouse(args))
    case "scroll": reply(Input.scroll(args))
    case "key": reply(Input.key(args))
    case "type": reply(Input.type(args))
    case "perms": reply(Permissions.status())
    case "ask": reply(Permissions.ask(args))
    case "ping": reply("OK")
    default:
        let numbers = parts.compactMap { Int($0) }
        if numbers.count == 3, parts.count == 3 { answerScreen(numbers, grabber) } else { reply("ERR unknown request") }
    }
}

func serve(_ args: [String]) -> Never {
    if let at = args.firstIndex(of: "--serve") {
        guard at + 2 < args.count, connectToHub(path: args[at + 1], token: args[at + 2]) else { exit(6) }
    }
    signal(SIGPIPE, SIG_IGN)  // the hub hung up: the write fails, readLine ends, and we exit below
    var grabber: AnyObject?
    if #available(macOS 14.0, *) { grabber = ScreenServer() }
    while let line = readLine() {
        handle(line.trimmingCharacters(in: .whitespaces), grabber)
    }
    exit(0)
}
