// swift-tools-version:5.5
import PackageDescription

let package = Package(
    name: "tauri-plugin-groove-native",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "tauri-plugin-groove-native", type: .static, targets: ["tauri-plugin-groove-native"])
    ],
    dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
    targets: [.target(name: "tauri-plugin-groove-native", dependencies: ["Tauri"], path: "Sources")]
)
