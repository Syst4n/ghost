# Friend setup: Ghost Bot with Laya, Composio and Tavily (KHA-124)

Plain steps for a second Mac. No keys are in this file: each person gets their own.

## 1. Base install
Follow [MAC-SETUP.md](MAC-SETUP.md) sections 1 to 3 (Hermes Agent, Homebrew tools, Chrome, the hub, the desktop app).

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
1. Make your own Composio account and sign in with the Composio CLI.
2. Connect the apps you want the bots to use (Google, Linear, GitHub, and so on) through Composio's own sign-in pages.
3. The bots' Hermes profiles keep the Composio login in their own auth files under `~/GhostHermes`. Never paste it in chats.

## 4. Tavily (web search)
1. Get your own Tavily API key at tavily.com.
2. Put it as `TAVILY_API_KEY=...` in each bot profile's `.env` under `~/GhostHermes`.
3. Exa is the backup search; it works the same way with its own key.

## 5. Model sign-ins
Sign in to each model provider in Hermes (for example ChatGPT/Codex, OpenRouter with your own key).

## 6. Check it works
- Open http://127.0.0.1:7430 and send a message to a bot.
- Ask a question that needs the web to confirm Tavily.
- Ask Sauron (the router) a simple question to confirm Laya answers.

## Where the keys go
Each person keeps their own keys in their own `.env` files and Hermes auth files. Never commit them, never put them in Linear or in chats.
