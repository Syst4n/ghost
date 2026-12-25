#!/bin/bash
# Keeps the Ghost Hub running on a Mac: starts it at login and restarts it if it stops (launchd, per user).
# Usage: scripts/mac/install-hub-agent.sh [--remove]   (also installs Laya; GHOSTBOT_SKIP_LAYA=1 skips it)
set -euo pipefail
source "$(dirname "$0")/hermes-home.sh"
LABEL="$GROOVE_AGENT_LABEL"
PLIST="$GROOVE_AGENT_PLIST"
if [ "${1:-}" = "--remove" ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo "Removed."; exit 0; fi
HERMES="$(groove_hermes_home)"  # read before the plist below is rewritten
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
  <key>EnvironmentVariables</key><dict><key>HERMES_HOME</key><string>$HERMES</string><key>PYTHONIOENCODING</key><string>utf-8</string><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardErrorPath</key><string>$STATE/hub.log</string>
  <key>StandardOutPath</key><string>$STATE/hub.log.out</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Hermes install: $HERMES"
echo "Ghost Hub runs at login and restarts by itself. Web app: http://127.0.0.1:7430"
# Laya, the router's local model (KHA-127). Optional: if it fails the router decides by its rules.
HERMES_HOME="$HERMES" bash "$(dirname "$0")/install-laya-agent.sh" \
  || echo "Warning: Laya did not install. The router still works without it; rerun scripts/mac/install-laya-agent.sh later."