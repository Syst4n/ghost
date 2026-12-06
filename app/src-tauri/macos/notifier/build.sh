#!/bin/sh
# Builds GhostBotNotifier.app, the helper the hub runs to show native macOS notifications.
# Run by tauri.macos.conf.json before bundling; the bundle copies it into Ghost Bot.app/Contents/Helpers.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../target/notifier/GhostBotNotifier.app"
rm -rf "$out"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources"
cp "$here/Info.plist" "$out/Contents/Info.plist"
cp "$here/../../icons/icon.icns" "$out/Contents/Resources/icon.icns"
arch="$(uname -m)"
swiftc -O -target "$arch-apple-macos11.0" -framework AppKit -framework UserNotifications \
  -Xlinker -weak_framework -Xlinker ScreenCaptureKit -framework UniformTypeIdentifiers \
  "$here/screen.swift" "$here/main.swift" -o "$out/Contents/MacOS/GhostBotNotifier"
codesign --force --sign - "$out" >/dev/null
echo "built $out"
