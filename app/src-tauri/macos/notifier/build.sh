#!/bin/sh
# Builds the helper "Ghost Bot.app" (bundle id ai.groove.bot.notifier) that the hub runs to show native macOS
# notifications and, for whole-Mac take-over, to capture the screen and move the mouse and type (so macOS asks for
# those permissions for Ghost Bot).
# Run by tauri.macos.conf.json before bundling; the bundle copies it into Ghost Bot.app/Contents/Helpers. Its folder
# and program are both named "Ghost Bot" because System Settings lists the helper under those names.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../target/notifier/Ghost Bot.app"
rm -rf "$out" "$here/../../target/notifier/GhostBotNotifier.app"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources"
cp "$here/Info.plist" "$out/Contents/Info.plist"
cp "$here/../../icons/icon.icns" "$out/Contents/Resources/icon.icns"
arch="${GHOSTBOT_NOTIFIER_ARCH:-$(uname -m)}"
swiftc -O -target "$arch-apple-macos11.0" -framework AppKit -framework UserNotifications \
  -Xlinker -weak_framework -Xlinker ScreenCaptureKit -framework UniformTypeIdentifiers \
  "$here/screen.swift" "$here/input.swift" "$here/server.swift" "$here/main.swift" -o "$out/Contents/MacOS/Ghost Bot"
# Signed like the installed app when the Keychain has a signing identity (GHOSTBOT_SIGN_IDENTITY, else the first
# "Apple Development" one): macOS grants Screen Recording and Accessibility to the bundle id plus that identity, and
# an ad hoc copy of the helper with the same bundle id can leave macOS checking the grant against the wrong copy.
identity="${GHOSTBOT_SIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null \
  | sed -n 's/.*"\(Apple Development: [^"]*\)".*/\1/p' | head -n 1)}"
codesign --force --timestamp=none --sign "${identity:--}" "$out" >/dev/null 2>&1 || codesign --force --sign - "$out" >/dev/null
echo "built $out"
