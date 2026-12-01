#!/bin/bash
# Keeps the Groove Hub running on a Mac: starts it at login and restarts it if it stops (launchd, per user).
# Usage: scripts/mac/install-hub-agent.sh [--remove]
set -euo pipefail
LABEL="bot.groove.hub"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
if [ "${1:-}" = "--remove" ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo "Removed."; exit 0; fi
HERMES="${HERMES_HOME:-$HOME/.hermes}"
HUB_DIR="$(cd "$(dirname "$0")/../../hub" && pwd)"
STATE="$HOME/Library/Application Support/GrooveBot"
mkdir -p "$STATE" "$HOME/Library/LaunchAgents"
cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$HERMES/hermes-agent/venv/bin/python</string><string>-m</string><string>groove_hub</string></array>
  <key>WorkingDirectory</key><string>$HUB_DIR</string>
  <key>EnvironmentVariables</key><dict><key>PYTHONIOENCODING</key><string>utf-8</string><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$STATE/hub.log</string>
  <key>StandardOutPath</key><string>$STATE/hub.log.out</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Groove Hub runs at login and restarts by itself. Web app: http://127.0.0.1:7430"