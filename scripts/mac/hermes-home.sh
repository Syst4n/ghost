#!/bin/bash
# Which Hermes install the Ghost Hub uses on this Mac, for the other scripts here (source this file).
# Order: $HERMES_HOME, then the one the hub's launchd agent already uses, then Hermes' default ~/.hermes.
# A Mac can have more than one install; guessing ~/.hermes silently moved a hub onto the wrong one.
GROOVE_AGENT_LABEL="bot.groove.hub"
GROOVE_AGENT_PLIST="$HOME/Library/LaunchAgents/$GROOVE_AGENT_LABEL.plist"

groove_hermes_home() {
  if [ -n "${HERMES_HOME:-}" ]; then echo "$HERMES_HOME"; return; fi
  if [ -f "$GROOVE_AGENT_PLIST" ]; then
    local from_agent
    from_agent="$(/usr/libexec/PlistBuddy -c "Print :EnvironmentVariables:HERMES_HOME" "$GROOVE_AGENT_PLIST" 2>/dev/null || true)"
    if [ -n "$from_agent" ]; then echo "$from_agent"; return; fi
  fi
  echo "$HOME/.hermes"
}

# True when the launchd agent is installed and loaded (then launchd owns starting and restarting the hub).
groove_agent_loaded() {
  launchctl print "gui/$(id -u)/$GROOVE_AGENT_LABEL" >/dev/null 2>&1
}
