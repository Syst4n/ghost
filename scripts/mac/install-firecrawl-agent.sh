#!/bin/bash
# Keeps a local Firecrawl (firecrawl-local) running on this Mac for the bots' page reading (KHA-94).
# It serves Firecrawl's HTTP API on 127.0.0.1:3002 and refuses localhost and home-network addresses. The hub points
# every bot's web_extract at it.
# - It is built from the published source plus page-reader/self-repair.patch, so it replaces a browser that stopped
#   answering by itself (KHA-148). Building takes a few minutes and needs Rust (cargo); it is done once per version.
# - JavaScript pages open in its own browser, Google's chrome-headless-shell (about 106 MB, from Google's Chrome for
#   Testing storage). It is no Mac app, so macOS can't send it links you open elsewhere (KHA-149).
# Safe to run again: it only builds and downloads what is missing or changed. The reader restarts at the end.
# Usage: scripts/mac/install-firecrawl-agent.sh [--remove | --undo]
#   --undo                                    put back the reader that ran before the last change, with normal Chrome
#   FIRECRAWL_BIN=/path/to/firecrawl-local    use that binary instead of building one
#   FIRECRAWL_BROWSER=/path/to/browser        use that browser instead of downloading one
#   FIRECRAWL_PORT, FIRECRAWL_LABEL, FIRECRAWL_STATE_DIR   override the defaults (tests)
set -euo pipefail
LABEL="${FIRECRAWL_LABEL:-bot.groove.firecrawl}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
STATE="${FIRECRAWL_STATE_DIR:-$HOME/Library/Application Support/GrooveBot}"
DIR="$STATE/firecrawl"
BIN="$DIR/firecrawl-local"
PREVIOUS="$DIR/firecrawl-local.previous"
STAMP="$DIR/built-from"
PORT="${FIRECRAWL_PORT:-3002}"
DOMAIN="gui/$(id -u)"
PATCH="$(cd "$(dirname "$0")" && pwd)/page-reader/self-repair.patch"

READER_VERSION="0.1.1"
READER_SHA256="5a0f837d8b3687aab45c6d4ad5c2dddf21849c883501e24145df4c32787be964"
READER_URL="https://static.crates.io/crates/firecrawl-local/firecrawl-local-$READER_VERSION.crate"
BROWSER_VERSION="159.0.8154.112"
BROWSER_URL="https://storage.googleapis.com/chrome-for-testing-public/$BROWSER_VERSION"
BROWSER_MD5_ARM64="EZ9/lhp01MrOrjhyE6yK0A=="  # as Google publishes it for each file (x-goog-hash)
BROWSER_MD5_X64="6ojTmEBGDqliEQ+hOhb9gw=="

if [ "${1:-}" = "--remove" ]; then launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo "Removed."; exit 0; fi
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

put_reader() {  # put_reader <binary> <stamp>: the running reader keeps its file until it restarts
  if [ -x "$BIN" ] && ! cmp -s "$1" "$BIN"; then cp -p "$BIN" "$PREVIOUS"; fi
  cp "$1" "$BIN.new"; chmod +x "$BIN.new"; mv -f "$BIN.new" "$BIN"
  echo "$2" > "$STAMP"
}

ensure_reader() {
  local want
  want="$READER_VERSION $(shasum -a 256 "$PATCH" | cut -d' ' -f1)"
  if [ -n "${FIRECRAWL_BIN:-}" ]; then put_reader "$FIRECRAWL_BIN" "own binary"; return; fi
  if [ -x "$BIN" ] && [ "$(cat "$STAMP" 2>/dev/null)" = "$want" ]; then return; fi
  echo "Building the page reader (a few minutes, once)"
  curl -fsSL --retry 3 -o "$WORK/reader.crate" "$READER_URL"
  echo "$READER_SHA256  $WORK/reader.crate" | shasum -a 256 -c - >/dev/null
  tar -xzf "$WORK/reader.crate" -C "$WORK"
  patch -s -p1 -d "$WORK/firecrawl-local-$READER_VERSION" < "$PATCH"
  cargo install --quiet --locked --path "$WORK/firecrawl-local-$READER_VERSION" --root "$WORK/out"
  put_reader "$WORK/out/bin/firecrawl-local" "$want"
}

ensure_browser() {  # prints the browser's path
  if [ -n "${FIRECRAWL_BROWSER:-}" ]; then echo "$FIRECRAWL_BROWSER"; return; fi
  local arch=arm64 md5="$BROWSER_MD5_ARM64"
  if [ "$(uname -m)" = "x86_64" ]; then arch=x64; md5="$BROWSER_MD5_X64"; fi
  local name="chrome-headless-shell-mac-$arch" home="$DIR/browser/$BROWSER_VERSION"
  if [ ! -x "$home/$name/chrome-headless-shell" ]; then
    echo "Downloading the page reader's own browser (about 106 MB)" >&2
    curl -fsSL --retry 3 -o "$WORK/browser.zip" "$BROWSER_URL/mac-$arch/$name.zip" || return 1
    [ "$(openssl md5 -binary "$WORK/browser.zip" | base64)" = "$md5" ] || { echo "The download is damaged." >&2; return 1; }
    rm -rf "$DIR/browser"; mkdir -p "$home"  # only one version is kept
    ditto -xk "$WORK/browser.zip" "$home" || return 1
  fi
  echo "$home/$name/chrome-headless-shell"
}

BROWSER=""
if [ "${1:-}" = "--undo" ]; then
  [ -x "$PREVIOUS" ] || { echo "There is no earlier reader to put back."; exit 1; }
  mv -f "$PREVIOUS" "$BIN"; rm -f "$STAMP"
else
  ensure_reader
  BROWSER="$(ensure_browser)" || { BROWSER=""; echo "Warning: no browser of its own, so the reader uses the installed Chrome. Links you open can land in it; run this again later."; }
fi

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$BIN</string><string>serve</string><string>--host</string><string>127.0.0.1</string><string>--port</string><string>$PORT</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>${BROWSER:+<key>FIRECRAWL_CHROME_PATH</key><string>$BROWSER</string>}<key>FIRECRAWL_LOCAL_STATE</key><string>$STATE/page-reader.json</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>$STATE/firecrawl.log</string>
  <key>StandardOutPath</key><string>$STATE/firecrawl.log</string>
</dict></plist>
EOF
plutil -lint -s "$PLIST"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
for _ in 1 2 3 4 5 6 7 8 9 10; do launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null && break; sleep 1; done
launchctl print "$DOMAIN/$LABEL" >/dev/null
echo "Local Firecrawl runs at login and restarts by itself: http://127.0.0.1:$PORT"
echo "Its browser: ${BROWSER:-the installed Chrome}"
