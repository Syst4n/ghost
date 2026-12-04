#!/bin/bash
# Starts the Groove Hub on a Mac (the hub the desktop app, web app and iPhone app talk to).
# Usage: scripts/mac/start-hub.sh [--restart]
set -euo pipefail
PORT="${GROOVE_HUB_PORT:-7430}"
HERMES="${HERMES_HOME:-$HOME/.hermes}"
PYTHON="$HERMES/hermes-agent/venv/bin/python"
HUB_DIR="$(cd "$(dirname "$0")/../../hub" && pwd)"
STATE="${GROOVE_STATE_DIR:-$HOME/Library/Application Support/GrooveBot}"
LOG="$STATE/hub.log"

[ -x "$PYTHON" ] || { echo "Hermes Python not found at $PYTHON. Install Hermes Agent first (see docs/MAC-SETUP.md)."; exit 1; }
mkdir -p "$STATE"
PID="$(lsof -ti tcp:"$PORT" -sTCP:LISTEN || true)"
if [ -n "$PID" ] && [ "${1:-}" = "--restart" ]; then kill "$PID"; sleep 1; PID=""; fi
if [ -n "$PID" ]; then echo "Groove Hub already running (pid $PID) on http://127.0.0.1:$PORT"; exit 0; fi
[ -f "$LOG" ] && mv -f "$LOG" "$LOG.1"
cd "$HUB_DIR"
PYTHONIOENCODING=utf-8 nohup "$PYTHON" -m groove_hub >"$LOG.out" 2>"$LOG" &
for _ in $(seq 1 180); do
  sleep 0.5
  if lsof -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then echo "Groove Hub started on http://127.0.0.1:$PORT (log: $LOG)"; exit 0; fi
done
echo "Groove Hub did not start. See $LOG"; exit 1