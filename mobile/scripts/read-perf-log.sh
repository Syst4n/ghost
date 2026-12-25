#!/usr/bin/env bash
# Reads the speed log (src/lib/perfLog.ts) off the iPhone plugged into this Mac and sums it up. Changes nothing on the
# phone. Usage: ./scripts/read-perf-log.sh [device id] [file to keep it in]
set -euo pipefail
cd "$(dirname "$0")/.."
device="${1:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && match($0, /[0-9A-F]{8}-[0-9A-F]{16}/) {print substr($0, RSTART, RLENGTH); exit}')}"
[ -n "$device" ] || { echo "No iPhone found. Plug it in and unlock it."; exit 1; }
bundle="$(node -p "require('./app.local.json').ios.bundleIdentifier")"
out="${2:-$(mktemp -d)/perf-log.json}"
xcrun devicectl device copy from --device "$device" --domain-type appDataContainer --domain-identifier "$bundle" \
  --source Documents/perf-log.json --destination "$out" >/dev/null
echo "Saved to $out"
node scripts/perf-summary.mjs "$out"
