# Friend setup: Ghost Bot with Laya, Composio and Tavily (KHA-124)

Plain steps for a second Mac. No keys are in this file: each person gets their own.

## 1. Base install
Follow [MAC-SETUP.md](MAC-SETUP.md) sections 1 to 3 (Hermes Agent, Homebrew tools, Chrome, the hub, the desktop app).

## 2. Laya (the local router, port 7431)
Laya runs on its own, never in the hub's or the bots' Python.
1. Make a venv: `python3 -m venv ~/GhostHermes/laya-venv` and activate it.
2. Install the `laya` package into it (the package source is not in this repo yet; ask Contributor for the exact install line).
3. Start it under a launch agent named `bot.groove.laya` that runs `hub/groove_hub/laya_server.py` with that venv.
   It listens on `127.0.0.1:7431`. Check with `curl http://127.0.0.1:7431/` (it answers once the model has loaded).
4. The router falls back to the normal path if Laya is down, so Ghost Bot still works without it.

Note: the Ghost Bot installer does not set Laya up yet. This step is manual.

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
- Ask Beacon (the router) a simple question to confirm Laya answers.

## Where the keys go
Each person keeps their own keys in their own `.env` files and Hermes auth files. Never commit them, never put them in Linear or in chats.
