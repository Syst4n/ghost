#!/bin/bash
# Runs every Ghost Bot check in one go: the hub's tests, the app's tests and its type check.
# Usage: scripts/test.sh [--rust]   (--rust also runs `cargo check` and `cargo test` on the desktop shell)
# Exits non-zero if anything failed, and lists what failed at the end.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAILED=()

if [ -n "${GROOVE_PYTHON:-}" ]; then PYTHON="$GROOVE_PYTHON"
elif [ "$(uname)" = "Darwin" ]; then
  source "$ROOT/scripts/mac/hermes-home.sh"
  PYTHON="$(groove_hermes_home)/hermes-agent/venv/bin/python"
else PYTHON="${HERMES_HOME:-$HOME/.hermes}/hermes-agent/venv/bin/python"; fi
[ -x "$PYTHON" ] || { echo "The hub's Python was not found at $PYTHON (set GROOVE_PYTHON)."; exit 1; }

# Node 24 first: Homebrew's plain node can be a broken build (see hub/groove_hub/code_updates.py).
export PATH="/opt/homebrew/opt/node@24/bin:/usr/local/opt/node@24/bin:$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"

run() {  # run <label> <command...>: quiet when it passes, the output's tail when it fails
  local label="$1"; shift
  local out
  if out="$("$@" 2>&1)"; then echo "  pass  $label"
  else echo "  FAIL  $label"; echo "$out" | tail -15 | sed 's/^/        /'; FAILED+=("$label"); fi
}

echo "Hub ($PYTHON)"
for test in "$ROOT"/hub/tests/test_*.py; do
  run "hub/tests/$(basename "$test")" env PYTHONPATH="$ROOT/hub" "$PYTHON" "$test"
done

echo "App"
for test in "$ROOT"/app/tests/*.test.mjs; do run "app/tests/$(basename "$test")" node "$test"; done
run "app type check" bash -c "cd '$ROOT/app' && npx tsc --noEmit"

if [ "${1:-}" = "--rust" ]; then
  echo "Desktop shell"
  run "cargo check" bash -c "cd '$ROOT/app/src-tauri' && cargo check --quiet"
  run "cargo test" bash -c "cd '$ROOT/app/src-tauri' && cargo test --quiet --lib"
fi

if [ ${#FAILED[@]} -gt 0 ]; then echo; echo "${#FAILED[@]} failed: ${FAILED[*]}"; exit 1; fi
echo; echo "Everything passed."
