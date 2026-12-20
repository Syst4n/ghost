#!/bin/bash
# Installs Laya, the router's local decision model (KHA-124), and keeps it running on this Mac (KHA-127).
# It gets its own Python (never the hub's or the bots'), pins laya 0.6.0, downloads the English model once,
# writes the launch agent bot.groove.laya (127.0.0.1:7431) and waits until it answers.
# Safe to run again: it only reinstalls or restarts what is missing or changed.
# install-hub-agent.sh calls it; if it fails there the hub install still finishes and the router uses its rules.
# Usage: scripts/mac/install-laya-agent.sh [--remove]
#   GHOSTBOT_SKIP_LAYA=1   skip this step
#   LAYA_PYTHON=/path      Python 3.11+ for the venv (default: Homebrew 3.13, 3.12, 3.11, then python3)
#   LAYA_VENV, LAYA_LOG_DIR, LAYA_LABEL, GHOST_LAYA_PORT, LAYA_WAIT_SECONDS   override the defaults (tests)
set -euo pipefail
source "$(dirname "$0")/hermes-home.sh"

if [ "${GHOSTBOT_SKIP_LAYA:-}" = "1" ]; then echo "Laya: skipped (GHOSTBOT_SKIP_LAYA=1)."; exit 0; fi

LAYA_VERSION="0.6.0"
LAYA_MODEL="convaiinnovations/laya"
HUB_LAYA_PORT="7431"  # the port the hub calls (team_router.LAYA_URL)
LABEL="${LAYA_LABEL:-bot.groove.laya}"
PORT="${GHOST_LAYA_PORT:-$HUB_LAYA_PORT}"
WAIT_SECONDS="${LAYA_WAIT_SECONDS:-120}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo "Removed $LABEL (venv and model kept)."; exit 0
fi

HERMES="$(groove_hermes_home)"
VENV="${LAYA_VENV:-$HERMES/laya-venv}"
LOG_DIR="${LAYA_LOG_DIR:-$HERMES/laya}"
SERVER="$(cd "$(dirname "$0")/../../hub" && pwd)/groove_hub/laya_server.py"

python_ok() {  # true when $1 runs Python 3.11 or newer
  "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null
}

find_python() {
  if [ -n "${LAYA_PYTHON:-}" ]; then
    python_ok "$LAYA_PYTHON" && { echo "$LAYA_PYTHON"; return 0; }
    echo "Laya: LAYA_PYTHON=$LAYA_PYTHON is not Python 3.11+" >&2; return 1
  fi
  local candidate
  for candidate in /opt/homebrew/opt/python@3.13/bin/python3.13 /opt/homebrew/opt/python@3.12/bin/python3.12 \
                   /opt/homebrew/opt/python@3.11/bin/python3.11 /usr/local/opt/python@3.13/bin/python3.13 \
                   "$(command -v python3 || true)"; do
    [ -n "$candidate" ] && [ -x "$candidate" ] && python_ok "$candidate" && { echo "$candidate"; return 0; }
  done
  echo "Laya: no Python 3.11+ found. Run 'brew install python@3.13' or set LAYA_PYTHON." >&2; return 1
}

ensure_venv() {
  if [ -x "$VENV/bin/python" ] && python_ok "$VENV/bin/python"; then return 0; fi
  local python; python="$(find_python)"
  echo "Laya: making its Python at $VENV ($("$python" -V))"
  "$python" -m venv "$VENV"
}

ensure_laya() {
  local have
  have="$("$VENV/bin/python" -c 'from importlib.metadata import version; print(version("laya"))' 2>/dev/null || true)"
  if [ "$have" = "$LAYA_VERSION" ]; then echo "Laya: laya $LAYA_VERSION already installed"; return 0; fi
  echo "Laya: installing laya==$LAYA_VERSION (first time pulls torch, a few hundred MB)"
  "$VENV/bin/python" -m pip install --quiet --upgrade pip
  "$VENV/bin/python" -m pip install --quiet "laya==$LAYA_VERSION"
}

ensure_model() {  # the agent runs with HF_HUB_OFFLINE=1, so the model must be in the cache first
  echo "Laya: checking the model $LAYA_MODEL (downloads once)"
  USE_TF=0 "$VENV/bin/python" -c "import laya; laya.Agent('$LAYA_MODEL')" >/dev/null
}

write_plist() {  # prints the plist for this Mac's real paths (no secrets)
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$VENV/bin/python</string>
    <string>$SERVER</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>USE_TF</key><string>0</string><key>HF_HUB_OFFLINE</key><string>1</string><key>GHOST_LAYA_PORT</key><string>$PORT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOG_DIR/laya.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/laya.log</string>
</dict></plist>
EOF
}

is_ready() { curl -s -m 3 "http://127.0.0.1:$PORT/" 2>/dev/null | grep -q '"ready": true'; }

start_agent() {
  mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents"
  local next; next="$(write_plist)"
  if [ -f "$PLIST" ] && [ "$(cat "$PLIST")" = "$next" ] && launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 && is_ready; then
    echo "Laya: $LABEL already running and unchanged"; return 0
  fi
  printf '%s\n' "$next" >"$PLIST"
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  launchctl bootstrap "$DOMAIN" "$PLIST"
  launchctl kickstart "$DOMAIN/$LABEL" 2>/dev/null || true
}

wait_ready() {
  local waited=0
  until is_ready; do
    if [ "$waited" -ge "$WAIT_SECONDS" ]; then
      echo "Laya: no answer on 127.0.0.1:$PORT after ${WAIT_SECONDS}s. See $LOG_DIR/laya.log" >&2; return 1
    fi
    sleep 2; waited=$((waited + 2))
  done
  echo "Laya runs at login and restarts by itself: http://127.0.0.1:$PORT (log: $LOG_DIR/laya.log)"
}

[ -f "$SERVER" ] || { echo "Laya: server not found at $SERVER" >&2; exit 1; }
ensure_venv
ensure_laya
ensure_model
start_agent
wait_ready
[ "$PORT" = "$HUB_LAYA_PORT" ] || echo "Laya: note, the hub calls port $HUB_LAYA_PORT, this one is on $PORT."
