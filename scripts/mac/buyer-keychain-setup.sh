#!/bin/bash
# Ghost Bot Buyer: save your Bitwarden access in this Mac's Keychain (KHA-133).
#
# Run it yourself in Terminal:   bash scripts/mac/buyer-keychain-setup.sh
# It asks for three things, with hidden typing, and saves each as a Keychain item for your Mac user only:
#   ghostbot.buyer.bw.client_id        your Bitwarden personal API key's client_id
#   ghostbot.buyer.bw.client_secret    its client_secret
#   ghostbot.buyer.bw.master_password  your Bitwarden master password (needed to unlock the vault)
# Get the API key at https://vault.bitwarden.eu > Settings > Security > Keys > View API key.
#
# Nothing is printed, logged or written to a file. Values go to `security` on stdin, never on its command line,
# so they don't show in `ps`. Run it again any time to replace them; run with --remove to delete them.
set -euo pipefail

PREFIX="${GHOSTBOT_KEYCHAIN_PREFIX:-ghostbot.buyer.bw.}"  # override only for the self-test
ACCOUNT="$(id -un)"
KEYS=(client_id client_secret master_password)
LABELS=("Bitwarden API client_id (starts with user.)" "Bitwarden API client_secret" "Bitwarden master password")

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This script is for macOS (it uses the Keychain)." >&2
  exit 1
fi

if [[ "${1:-}" == "--remove" ]]; then
  for key in "${KEYS[@]}"; do
    security delete-generic-password -s "${PREFIX}${key}" -a "$ACCOUNT" >/dev/null 2>&1 && echo "Removed ${PREFIX}${key}" || true
  done
  exit 0
fi

if ! command -v bw >/dev/null 2>&1; then
  echo "Installing the Bitwarden command-line tool (Homebrew)..."
  brew install bitwarden-cli
fi

echo "Ghost Bot Buyer setup for Mac user '$ACCOUNT'."
echo "Typing is hidden. Press Return after each one."
echo

save() {
  local key="$1" label="$2" value="" again=""
  while true; do
    IFS= read -r -s -p "$label: " value; echo
    if [[ -z "$value" ]]; then echo "  Empty, try again."; continue; fi
    if [[ "$key" == "master_password" ]]; then
      IFS= read -r -s -p "Type it again: " again; echo
      if [[ "$value" != "$again" ]]; then echo "  They don't match, try again."; again=""; continue; fi
    fi
    if [[ "$key" == "client_id" && "$value" != user.* ]]; then
      echo "  A personal API client_id starts with 'user.'. Check Settings > Security > Keys."; continue
    fi
    break
  done
  # -U replaces an old item. `security -i` reads the command from stdin, so the value never reaches argv.
  # The value goes in double quotes for security's own parser, with \ and " escaped (printf is a shell builtin).
  local quoted="${value//\\/\\\\}"; quoted="${quoted//\"/\\\"}"
  printf 'add-generic-password -U -s %s -a %s -l "Ghost Bot Buyer %s" -w "%s"\n' \
    "${PREFIX}${key}" "$ACCOUNT" "$key" "$quoted" | security -i >/dev/null
  value=""; again=""; quoted=""
  if ! security find-generic-password -s "${PREFIX}${key}" -a "$ACCOUNT" >/dev/null 2>&1; then
    echo "  Could not save ${PREFIX}${key} in the Keychain." >&2; exit 1
  fi
  echo "  Saved ${PREFIX}${key}"
}

for i in "${!KEYS[@]}"; do
  save "${KEYS[$i]}" "${LABELS[$i]}"
done

echo
echo "Done. The Ghost Bot hub reads these when the Buyer fills a page; the bot itself never sees them."
echo "To check: security find-generic-password -s ${PREFIX}client_id -a $ACCOUNT >/dev/null && echo saved"
