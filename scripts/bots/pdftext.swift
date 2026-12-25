// Prints a PDF's text one page per line as JSON ({"pages": [..]}), with macOS PDFKit (KHA-130).
// Build: swiftc -O scripts/bots/pdftext.swift -o <dir>/pdftext   Usage: pdftext <file.pdf>
import Foundation
import PDFKit

guard CommandLine.arguments.count > 1 else {
    FileHandle.standardError.write("usage: pdftext <file.pdf>\n".data(using: .utf8)!)
    exit(2)
}
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let doc = PDFDocument(url: url) else {
    print("{\"error\": \"unreadable\"}")
    exit(1)
}
if doc.isLocked {
    print("{\"error\": \"locked\"}")
    exit(1)
}
var pages: [String] = []
for i in 0..<doc.pageCount {
    pages.append(doc.page(at: i)?.string ?? "")
}
let data = try JSONSerialization.data(withJSONObject: ["pages": pages])
FileHandle.standardOutput.write(data)
