# Friend setup: Ghost Bot with Laya, Composio and Tavily (KHA-124)

Plain steps for a second Mac. No keys are in this file: each person gets their own.

## 1. Base install
Follow [MAC-SETUP.md](MAC-SETUP.md) sections 1 to 3 (Hermes Agent, Homebrew tools, Chrome, the hub, the desktop app),
with two changes so the rest of this page matches:

- **Use this Hermes home.** Everything below lives in `~/GhostHermes`. Run `export HERMES_HOME=~/GhostHermes` in
  Terminal before you install Hermes and before `scripts/mac/install-hub-agent.sh`. Without it the bots end up in
  `~/.hermes`, and the paths in sections 3 and 4 are wrong.
- **Get the beta 7 code, not `main`.** The router and Laya (section 2) are only on the `macbook` branch
  (release `v0.3.8-beta.7`). Clone it with:

```bash
git clone -b macbook https://github.com/Syst4n/ghost.git ~/GhostBot
```

  The release page's DMG is the same desktop app. The hub still runs from this folder, so the clone is needed
  either way.

## 2. Laya (the local router, port 7431)
Laya runs on its own, never in the hub's or the bots' Python. Versions tested: `laya==0.6.0`.

1. Make the venv and install Laya (run in Terminal):

```bash
python3 -m venv ~/GhostHermes/laya-venv
~/GhostHermes/laya-venv/bin/pip install laya==0.6.0
mkdir -p ~/GhostHermes/laya
```

2. Warm the model once while online, because the launch agent runs offline (`HF_HUB_OFFLINE=1`):

```bash
~/GhostHermes/laya-venv/bin/python -c "import laya; laya.Agent('convaiinnovations/laya')"
```

3. Create the launch agent. This writes the plist with your own home folder (no secrets):

```bash
cat > ~/Library/LaunchAgents/bot.groove.laya.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>bot.groove.laya</string>
  <key>ProgramArguments</key><array>
    <string>$HOME/GhostHermes/laya-venv/bin/python</string>
    <string>$HOME/GhostBot/hub/groove_hub/laya_server.py</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>USE_TF</key><string>0</string><key>HF_HUB_OFFLINE</key><string>1</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$HOME/GhostHermes/laya/laya.log</string>
  <key>StandardErrorPath</key><string>$HOME/GhostHermes/laya/laya.log</string>
</dict></plist>
EOF
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/bot.groove.laya.plist
```

4. Check it: `curl http://127.0.0.1:7431/` and `tail ~/GhostHermes/laya/laya.log` (it should say "laya ready").

If Laya is down, the router falls back to the normal path, so Ghost Bot still works.

## 3. Composio (tool connections for the bots)
No CLI and no key file: the hub adds Composio to every bot by itself (`connect.composio.dev/mcp`, signed in with OAuth).
1. Make your own Composio account at composio.dev.
2. In Ghost Bot open Settings → Connectors and Plugins, pick Composio and sign in in the browser page that opens.
   One sign-in is enough: the hub shares it with every bot (`~/GhostHermes/profiles/<bot>/mcp-tokens`).
3. Connect the apps you want the bots to use (Google, Linear, GitHub, and so on) on Composio's own pages.
   Never paste the sign-in or its tokens in chats.

## 4. Tavily (web search)
Search already works without a key (Tavily's free keyless mode, with an hourly limit). Your own key lifts the limit.
1. Get your own Tavily API key at tavily.com.
2. Add the line `TAVILY_API_KEY=...` to the main bot's `~/GhostHermes/.env` and to each other bot's
   `~/GhostHermes/profiles/<bot>/.env`. Bots you add later need it too.
3. Restart the hub so the bots read it: `launchctl kickstart -k gui/$(id -u)/bot.groove.hub`.
4. Exa is the backup search; it works the same way with its own key.

## 4b. Page reading (local Firecrawl)
The hub points every bot's page reading at a local Firecrawl on port 3002. Without it, reading a web page falls back
to weaker tools. It needs Rust once (`brew install rust`), then:

```bash
bash ~/GhostBot/scripts/mac/install-firecrawl-agent.sh
```

## 5. Model sign-ins
Sign in to each model provider in Hermes (for example ChatGPT/Codex, OpenRouter with your own key).

## 6. Check it works
- Open http://127.0.0.1:7430 and send a message to a bot.
- Ask a question that needs the web to confirm Tavily.
- Ask Sauron (the router) a simple question to confirm Laya answers.

## Where the keys go
Each person keeps their own keys in their own `.env` files and Hermes auth files. Never commit them, never put them in Linear or in chats.
