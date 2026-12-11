#!/bin/bash
# Keeps a local Firecrawl (firecrawl-local) running on this Mac for the bots' page reading (KHA-94).
# It serves Firecrawl's HTTP API on 127.0.0.1:3002, uses the local Chrome for JavaScript pages, and refuses
# localhost and home-network addresses. The hub points every bot's web_extract at it.
# Usage: scripts/mac/install-firecrawl-agent.sh [--remove]
#   FIRECRAWL_BIN=/path/to/firecrawl-local  use that binary instead of installing one with cargo
set -euo pipefail
LABEL="bot.groove.firecrawl"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
STATE="$HOME/Library/Application Support/GrooveBot"
DIR="$STATE/firecrawl"
BIN="$DIR/firecrawl-local"
PORT="${FIRECRAWL_PORT:-3002}"
if [ "${1:-}" = "--remove" ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo "Removed."; exit 0; fi
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
if [ -n "${FIRECRAWL_BIN:-}" ]; then
  cp "$FIRECRAWL_BIN" "$BIN"
elif [ ! -x "$BIN" ]; then
  cargo install firecrawl-local --root "$DIR/cargo" && cp "$DIR/cargo/bin/firecrawl-local" "$BIN"
fi
chmod +x "$BIN"
cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$BIN</string><string>serve</string><string>--host</string><string>127.0.0.1</string><string>--port</string><string>$PORT</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>$STATE/firecrawl.log</string>
  <key>StandardOutPath</key><string>$STATE/firecrawl.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Local Firecrawl runs at login and restarts by itself: http://127.0.0.1:$PORT"
