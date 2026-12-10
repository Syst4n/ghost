#!/usr/bin/env bash
# Build Ghost Bot and install it on the iPhone plugged into this Mac (or on the same Wi-Fi).
#
#   ./scripts/install-iphone.sh            release build: runs on its own, no Mac needed afterwards
#   ./scripts/install-iphone.sh --dev      development build: live reload from this Mac while you work
#
# First time only: Xcode (with the iOS platform), Node 20+, CocoaPods (`brew install cocoapods`),
# your Apple Account in Xcode > Settings > Accounts, and Developer Mode on the iPhone.
set -euo pipefail
# CocoaPods crashes (Encoding::CompatibilityError) without a UTF-8 locale.
export LANG="${LANG:-en_US.UTF-8}" LC_ALL="${LC_ALL:-en_US.UTF-8}"
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing: $1. $2"; exit 1; }; }

need xcodebuild "Install Xcode from the App Store, then open it once."
need node "Install Node 20 or newer (https://nodejs.org or brew install node)."
need pod "Install CocoaPods: brew install cocoapods"

if [ -d ../.git ] && [ -z "$(git status --porcelain)" ]; then
  say "Getting the latest code from GitHub"
  git pull --ff-only || echo "Could not pull; building what is here."
fi

say "Installing packages"
npm ci --no-audit --no-fund

say "Finding your Ghost Bot hub (the app takes its updates from it)"
node scripts/find-hub.js

say "Generating the Xcode project"
npx expo prebuild --platform ios --clean

if [ "${1:-}" = "--dev" ]; then
  say "Building a development build (keep this window open while you use the app)"
  npx expo run:ios --device
else
  say "Building the release app and installing it on your iPhone"
  echo "Pick your iPhone when asked. If Xcode asks for a team, choose your Personal Team."
  npx expo run:ios --device --configuration Release
fi

say "Done. On the iPhone: open Ghost Bot, allow Local Network, then Settings > Pair with your PC."
