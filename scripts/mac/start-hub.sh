#!/bin/bash
# Starts the Ghost Hub on a Mac (the hub the desktop app, web app and iPhone app talk to).
# Usage: scripts/mac/start-hub.sh [--restart]
set -euo pipefail
PORT="${GROOVE_HUB_PORT:-7430}"
source "$(dirname "$0")/hermes-home.sh"
HERMES="$(groove_hermes_home)"
PYTHON="$HERMES/hermes-agent/venv/bin/python"
HUB_DIR="$(cd "$(dirname "$0")/../../hub" && pwd)"
STATE="${GROOVE_STATE_DIR:-$HOME/Library/Application Support/GrooveBot}"
LOG="$STATE/hub.log"

wait_for_hub() {
  for _ in $(seq 1 180); do
    sleep 0.5
    if lsof -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then echo "Ghost Hub started on http://127.0.0.1:$PORT (log: $LOG)"; exit 0; fi
  done
  echo "Ghost Hub did not start. See $LOG"; exit 1
}

# With the launchd agent installed, launchd runs the hub (with the agent's own HERMES_HOME): ask it, never start a
# second copy beside it.
if groove_agent_loaded; then
  if [ "${1:-}" = "--restart" ]; then launchctl kickstart -k "gui/$(id -u)/$GROOVE_AGENT_LABEL"
  else launchctl kickstart "gui/$(id -u)/$GROOVE_AGENT_LABEL"; fi
  wait_for_hub
fi

[ -x "$PYTHON" ] || { echo "Hermes Python not found at $PYTHON. Install Hermes Agent first (see docs/MAC-SETUP.md)."; exit 1; }
mkdir -p "$STATE"
PID="$(lsof -ti tcp:"$PORT" -sTCP:LISTEN || true)"
if [ -n "$PID" ] && [ "${1:-}" = "--restart" ]; then kill "$PID"; sleep 1; PID=""; fi
if [ -n "$PID" ]; then echo "Ghost Hub already running (pid $PID) on http://127.0.0.1:$PORT"; exit 0; fi
[ -f "$LOG" ] && mv -f "$LOG" "$LOG.1"
cd "$HUB_DIR"
HERMES_HOME="$HERMES" PYTHONIOENCODING=utf-8 nohup "$PYTHON" -m groove_hub >"$LOG.out" 2>"$LOG" &
wait_for_hub