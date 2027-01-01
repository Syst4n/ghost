#!/usr/bin/env bash
# Reads the chat trace (src/lib/chatTrace.ts) off the iPhone plugged into this Mac and sums it up. Changes nothing on
# the phone. Usage: ./scripts/read-chat-trace.sh <file to keep it in> [--all]
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:?Say where to keep it, for example /tmp/before.json}"
# The list as data: the printed table looks different from one Xcode to the next.
devices="$(mktemp)"
xcrun devicectl list devices --json-output "$devices" >/dev/null
device="${GROOVE_DEVICE:-$(node scripts/pick-iphone.mjs "$devices")}"
[ -n "$device" ] || { echo "No iPhone found. Plug it in and unlock it."; exit 1; }
# A build with its own app id names it in app.local.json; every other one has the id from app.json.
bundle="$(node -p "let own; try { own = require('./app.local.json').ios?.bundleIdentifier } catch {} own || require('./app.json').expo.ios.bundleIdentifier")"
xcrun devicectl device copy from --device "$device" --domain-type appDataContainer --domain-identifier "$bundle" \
  --source Documents/chat-trace.json --destination "$out" >/dev/null
node scripts/chat-motion.mjs "$out" "${@:2}"
