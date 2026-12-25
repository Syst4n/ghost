# Friend setup: rebuild the owner's Ghost Bot Mac setup (KHA-126)

**For Claude.** Your person wants the same Ghost Bot setup that the owner runs on a Mac: the hub, the bots on
Hermes Agent 1.0, the local router model **Laya**, the local page reader **Firecrawl**, **Tavily** web search
(with Exa as backup), **Composio** for connected apps, the model sign-ins, Tailscale and the iPhone app.
For the bot teams, the Buyer and expert research (20 Dec 2026), also see
[FRIEND-UPDATE-2026-12-20.md](FRIEND-UPDATE-2026-12-20.md).
Work through the steps in order. Each step ends with a **Check**: run it and don't go on until it passes.
When a step needs your person (a password, a browser sign-in, a payment page), stop, say exactly what to
click, and wait.

Everything below was read off the owner's live Mac on 19 Dec 2026 (MacBook Air M2, 24 GB, macOS 27.2).
Where a version is given, that is the version running there. A newer one usually works; if something breaks,
go back to the listed version first.

## Ground rules

1. **No keys in chats, docs or git.** Your person makes their own accounts and keys. Keys go only in the files
   named here (each bot's `.env`, Hermes' auth files). Never print a key back, never paste one in a commit.
2. **Fresh data.** Don't copy the owner's bots, chats, memory or sign-ins. This is a new install of the same setup.
3. **Ask before money or anything irreversible** (paid plans, deleting folders, sending messages).
4. **Don't patch Hermes.** Install it and configure it with its own commands.
5. This page is the Mac setup. On Windows the hub, app and bots work the same way, but Laya and Firecrawl
   here run as macOS launch agents; see *Windows notes* at the end.

## What runs, at a glance

| Piece | What it does | Where | Port | Started by |
|---|---|---|---|---|
| Hermes Agent 1.0.0 | The bots' engine; each bot is a profile | `~/GhostHermes` | gateway socket | the hub / app |
| Hub (`groove_hub` 0.3.8) | Chats, threads, router, approvals, settings; serves the web app | `~/GhostBot/hub` | **7430** | launch agent `bot.groove.hub` |
| Laya 0.6.0 | Local decision model for the router (which bot fits a message) | `~/GhostHermes/laya-venv` | **7431** | launch agent `bot.groove.laya` |
| firecrawl-local 0.1.1 | Local page reader (Firecrawl v2 API) | `~/Library/Application Support/GrooveBot/firecrawl` | **3002** | launch agent `bot.groove.firecrawl` |
| Tavily | Web search (cloud, API key) | key in each bot's `.env` | - | - |
| Exa | Backup web search (cloud, API key) | key in each bot's `.env` | - | - |
| Composio | Gmail, Calendar, GitHub, Spotify... for the bots | MCP server per bot + CLI | - | - |
| Google Chrome | The bots' browser, one shared profile | `~/.groovebot/browser/shared` | - | Hermes |
| faster-whisper (Whisper) | Voice to text, on the CPU | hub's Python | - | hub |
| Tailscale | iPhone reaches the hub away from home | `tailscale serve` | 8443 | Tailscale app |

**Models (cloud):** the bots run on the ChatGPT/Codex sign-in (`openai-codex` provider). The owner uses three:
`gpt-6.2-sol` (strongest, slow, costs most), `gpt-6.1-terra` (middle), `gpt-6-luna` (fast, cheap, the daily
default). Context summaries use `gpt-6-luna` with no reasoning. OpenRouter (API key) and Nous Portal (sign-in)
are extra providers. **No big local chat model runs on the Mac:** local chat models were tested and rejected
(minutes per reply on an M2 Air). The only local models are Laya (router) and Whisper (voice). Ollama is not used.

## Accounts and subscriptions your person needs

| Service | Needed? | What the owner uses | What for |
|---|---|---|---|
| ChatGPT with Codex access | **Yes** | paid ChatGPT plan (Codex credits) | The bots' main models |
| GitHub | Yes | free | Clone `Syst4n/ghost` |
| Tavily (tavily.com) | Yes | API key (free tier is enough to start) | Web search |
| Exa (exa.ai) | Recommended | API key | Backup search |
| Composio (composio.dev) | Recommended | free account | Connected apps for the bots |
| Tailscale | Only for the iPhone | free | Phone to Mac |
| Apple ID in Xcode | Only for the iPhone | free Personal Team | Build the iPhone app (re-install every 7 days) |
| OpenRouter | Optional | pay per use, API key | Extra models; the router can cap spend per bot per day |
| Nous Portal | Optional | sign-in | Nous models in Hermes |
| ntfy (iPhone app) | Optional | free | iPhone alerts |

## Step 1: Mac tools

Follow `docs/INSTALL-WITH-CLAUDE.md` Step 1 and Step 2 (command-line tools, Homebrew, `node@24`, `pnpm`,
`ffmpeg`, `cocoapods`, Rust, Chrome, Tailscale, Xcode). On top of that, install the Python the Laya venv uses:

```bash
brew install python@3.13
```

**Check:** `node -v` is v24, `pnpm -v` works, `/opt/homebrew/opt/python@3.13/bin/python3.13 --version`
is 3.13.x, `ls "/Applications/Google Chrome.app"` works, `cargo -V` works in a new terminal.

## Step 2: Hermes Agent 1.0 in its own home, `~/GhostHermes`

Ghost Bot gets its own Hermes home so it never mixes with another Hermes install (the owner also has an older
`~/.hermes`; leave any existing one alone).

1. Install Hermes with its official installer into the new home. Check
   https://hermes-agent.nousresearch.com/docs/getting-started/installation for the current command, and run it
   with `HERMES_HOME` set:

   ```bash
   export HERMES_HOME="$HOME/GhostHermes"
   curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash
   ```

   The owner's install: **Hermes Agent v1.0.0 (2026.9.24), stable, install method git**, code in
   `~/GhostHermes/hermes-agent`, launcher `~/GhostHermes/bin/hermes`.
2. From now on run every Hermes command for Ghost Bot as `HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes ...`.
   Without `HERMES_HOME`, Hermes uses `~/.hermes`, which is the wrong install.
3. Install the add-ons the bots need for page reading and backup search. They go into Hermes' **own** managed
   environment (`~/GhostHermes/installs/.../venv`), not into `hermes-agent/venv`; this command finds the right one:

   ```bash
   HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes pm install --extra firecrawl --extra exa
   ```

   Missing add-ons fail silently (the bot falls back to a weaker free search), so don't skip this.

**Check:** `HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes --version` prints v1.0.x and
`ls ~/GhostHermes/hermes-agent/venv/bin/python` exists (the hub runs on that Python).

## Step 3: Model sign-ins

1. **ChatGPT / Codex (main):**

   ```bash
   HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes model
   ```

   Choose the OpenAI Codex / ChatGPT sign-in provider; your person finishes the sign-in in the browser. Pick
   `gpt-6-luna` as the default to keep costs low (the owner's main config still says `gpt-6.2-sol`, which spends
   credits fast; per-bot models are set later in the app). Result in `~/GhostHermes/config.yaml`:

   ```yaml
   model:
     provider: "openai-codex"
     base_url: "https://chatgpt.com/backend-api/codex"
     default: "gpt-6-luna"
   ```

2. **Nous Portal (optional):** `HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes auth add nous` and sign in.
3. **OpenRouter (optional):** after the hub runs (Step 5), paste the key in the app: Settings > **Models and API
   keys** > OpenRouter. The hub checks it and writes `OPENROUTER_API_KEY` into every bot's `.env` itself; it never
   stores or logs the key.

Sign-ins are kept in `~/GhostHermes/auth.json`. Never open or print that file.

**Check:** `HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes status` shows the provider signed in, and
`HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes -z "Say hi in five words"` answers.

## Step 4: Get Ghost Bot and start the hub (port 7430)

```bash
git clone https://github.com/Syst4n/ghost.git ~/GhostBot && cd ~/GhostBot
git switch macbook                     # has the router, the Laya server and this guide
cd app && pnpm install --frozen-lockfile && pnpm build && cd ..
HERMES_HOME=~/GhostHermes bash scripts/mac/install-hub-agent.sh
```

`install-hub-agent.sh` writes `~/Library/LaunchAgents/bot.groove.hub.plist`. The owner's plist runs
`~/GhostHermes/hermes-agent/venv/bin/python -m groove_hub` in `~/GhostBot/hub` with `HERMES_HOME=~/GhostHermes`.
**Open the plist and confirm `HERMES_HOME` is the `GhostHermes` folder**; if it says `.hermes`, rerun with the
variable set.

The same script then installs **Laya** (Step 7) by calling `scripts/mac/install-laya-agent.sh`: its own venv,
laya 0.6.0, the model download and the `bot.groove.laya` launch agent on 7431. It takes a few minutes the first
time (torch). If Laya fails, the hub install still finishes with a warning and the router uses its rules; set
`GHOSTBOT_SKIP_LAYA=1` to skip it.

At start the hub installs its own Python add-ons into that venv if missing (PyYAML 6.0.3, faster-whisper 1.2.1,
av 18.1.0, for voice). It also writes its notes block into each bot's `SOUL.md`, installs the action guard and
`botctl`, adds the Composio server (Step 8), points every bot at Chrome and the shared browser profile, sets web
search and page reading (Steps 5 and 6) and sets context trimming.

- Restart the hub: `launchctl kickstart -k gui/$(id -u)/bot.groove.hub`. **Don't** use
  `scripts/mac/start-hub.sh --restart`: it defaults to `~/.hermes`.
- Real log: `~/Library/Application Support/GrooveBot/hub.log.out` (`hub.log` mostly shows a harmless
  "address already in use" from a duplicate start).
- Don't run `hermes gateway restart` from a shell: it ties the gateway to that shell. To reload the gateway,
  `kill -TERM` the `python3 -m hermes_cli.main --profile default gateway run` process; the app restarts it in ~10 s.

**Check:** open http://127.0.0.1:7430, set your person's first name in Settings, send "hi" to the first bot
(**Assistant**) and get an answer. `grep -c "groove:notes" ~/GhostHermes/SOUL.md` shows 2.

## Step 5: Local Firecrawl (page reader, port 3002)

firecrawl-local is a small Rust program that serves the Firecrawl v2 API on the Mac, uses its own hidden browser
for JavaScript pages and refuses localhost and home-network addresses. No account, no key.

```bash
cd ~/GhostBot && bash scripts/mac/install-firecrawl-agent.sh
```

This builds firecrawl-local **0.1.1** with our change `scripts/mac/page-reader/self-repair.patch` (a few minutes, needs
Rust), downloads its browser once (Google's chrome-headless-shell, about 106 MB, from Google's Chrome for Testing
storage), and writes the launch agent `~/Library/LaunchAgents/bot.groove.firecrawl.plist` (`serve --host 127.0.0.1
--port 3002`, starts at login, restarts by itself). Everything is in
`~/Library/Application Support/GrooveBot/firecrawl`. Log: `~/Library/Application Support/GrooveBot/firecrawl.log`.

- **It repairs itself (KHA-148):** when its browser stops answering it starts a new one, at most 3 times an hour. Lines
  with `[browser]` in the log say when and why. If that does not help, the log says "gave up", the hub sends
  one notice and the reader tries again later.
- **Its own browser (KHA-149):** with the normal Chrome app, links you open in other apps could land in the hidden
  copy, because macOS gives them to the copy that started first.
- **Back to the reader before:** `bash scripts/mac/install-firecrawl-agent.sh --undo`.
- **Tests:** `python3 scripts/mac/page-reader/fault_test.py READER BROWSER` (own port, never the live reader).

The hub points every bot at it by itself, at every start and for every new bot (`abilities.ensure_web_search`):
`web.extract_backend: firecrawl` and `web.extract_char_limit: 8000` in the bot's `config.yaml`, and
`FIRECRAWL_API_URL=http://127.0.0.1:3002` in the bot's `.env`. Don't write those by hand. Restart the hub once
after installing Firecrawl so it writes them.

**Check:**

```bash
curl -s -X POST http://127.0.0.1:3002/v2/scrape -H 'content-type: application/json' -d '{"url":"https://example.com","formats":["markdown"]}' | head -c 200
```

starts with `{"success":true`. (`/v1/...` answers NOT_FOUND on purpose: it serves only v2.)
If it is down: `launchctl kickstart -k gui/$(id -u)/bot.groove.firecrawl`.

## Step 6: Tavily web search, with Exa as backup

The hub sets every bot's `web.search_backend: tavily` by itself. Tavily works without a key at a small hourly
limit; a key makes it reliable.

1. Your person makes a Tavily account at https://tavily.com and copies their API key. Same for Exa at
   https://exa.ai (backup).
2. Put the keys in **each** bot's `.env`: the main bot is `~/GhostHermes/.env`, every other bot is
   `~/GhostHermes/profiles/<bot>/.env`. Let your person paste the values themselves, or write them without
   printing them. The lines:

   ```
   TAVILY_API_KEY=<their key>
   EXA_API_KEY=<their key>
   ```

   A bot made later needs the same two lines in its new `.env`.
3. Restart the hub (Step 4).

What each bot ends up with in its `config.yaml`:

```yaml
web:
  search_backend: tavily
  extract_backend: firecrawl
  extract_char_limit: 8000
```

If Tavily fails, Hermes' backup ring is Exa, then Parallel, Firecrawl, Keenable. The bots' notes say: search
first, open the browser only when a page read misses the fact (prices, hours, times).

**Check:** ask a bot "What is today's top headline on bbc.com? Give the source." It answers with a link, and
`~/GhostHermes/logs/agent.log` (other bots: `profiles/<bot>/logs/agent.log`) shows a `web_search` call, not an
error. Never print a `.env` to check; `grep -c '^TAVILY_API_KEY=' ~/GhostHermes/.env` shows 1.

## Step 7: Laya, the router's local decision model (port 7431)

Laya (`laya` on PyPI, Apache 2.0, English encoder `convaiinnovations/laya`, a few MB on disk) answers small
multiple-choice questions for the router: which bot's job fits a message best. It runs in its **own** Python so
torch never lands in the hub's or the bots' Python. The server is in the repo: `hub/groove_hub/laya_server.py`
(`GET /` for status, `POST /decide`). The owner's venv: Python 3.13.13, laya 0.6.0, torch 2.16.0, transformers
5.27.1, huggingface_hub 2.8.0; it uses the Mac GPU (MPS).

**The hub installer in Step 4 already did this step.** Just run the **Check** below. If Step 4 printed a Laya
warning, fix what it says (usually `brew install python@3.13`) and run
`HERMES_HOME=~/GhostHermes bash scripts/mac/install-laya-agent.sh` (safe to rerun; `--remove` takes the launch
agent off). The manual steps below are the fallback and show what the script does.

1. Make the venv and install Laya:

   ```bash
   /opt/homebrew/opt/python@3.13/bin/python3.13 -m venv ~/GhostHermes/laya-venv
   ~/GhostHermes/laya-venv/bin/pip install laya==0.6.0
   mkdir -p ~/GhostHermes/laya
   ```

2. Download the model once while online (the launch agent runs offline with `HF_HUB_OFFLINE=1`):

   ```bash
   USE_TF=0 ~/GhostHermes/laya-venv/bin/python -c "import laya; laya.Agent('convaiinnovations/laya')"
   ```

   It lands in `~/.cache/huggingface/hub/models--convaiinnovations--laya`.
3. Create the launch agent (the heredoc fills in the home folder; no secrets):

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
     <key>StandardOutPath</key><string>$HOME/GhostHermes/laya/laya.log</string>
     <key>StandardErrorPath</key><string>$HOME/GhostHermes/laya/laya.log</string>
   </dict></plist>
   EOF
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/bot.groove.laya.plist
   ```

   Optional server settings: `GHOST_LAYA_PORT` (default 7431), `GHOST_LAYA_MODEL` (default
   `convaiinnovations/laya`). The hub expects `http://127.0.0.1:7431` (`team_router.LAYA_URL`).

**Check:**

```bash
curl -s http://127.0.0.1:7431/
```

prints `{"ready": true, "model": "convaiinnovations/laya"}`, and `tail ~/GhostHermes/laya/laya.log` shows
`laya ready in ...s` (about 11 s to load). A real pick:

```bash
curl -s -X POST http://127.0.0.1:7431/decide -H 'content-type: application/json' -d '{"state":"what is 2+2","questions":{"x":{"type":"choice","instructions":"is this hard","criteria":{"easy":"simple","hard":"complex"}}}}'
```

returns `"choice": "easy"` with probabilities. A warm pick takes 60 to 150 ms (the first after a quiet spell can
take a few seconds). A `BrokenPipeError` in the log is harmless: the hub stopped waiting after its 1 s limit.

**How the router uses it.** In the app: Settings > **Routing** (router name, Router on, Trial
mode, Ask when two bots fit, daily dollar caps) and **Router dashboard**. Order of a pick: a named bot
(@Name, "ask X to") > team question (answered free from the bot list) > follow-up (same bot, same model) > topic
(Laya plus the words in each bot's job) > main bot. Quick vs strong model is decided by rules, not Laya. Dollar caps
count only pay-per-use providers (OpenRouter, API keys), never Codex. In **Trial mode**
it only logs what it would pick (`router-log.jsonl`), because topic picking needs a written job
for each bot in Edit Bot first. Switch Trial mode off once the bots have real jobs. If Laya is down, the router decides
without it and everything still works. Stop it: `launchctl bootout gui/$(id -u)/bot.groove.laya`.

## Step 8: Composio (connected apps for the bots)

The bots reach Composio two ways. Set up both; the first matters most.

**A. Composio MCP server (every bot, set up by the hub).** The hub adds this server to every bot by itself:

```yaml
mcp_servers:
  composio:
    url: https://connect.composio.dev/mcp
    auth: oauth
```

Your person signs in once: ask any bot "connect my Gmail" (or Calendar, GitHub, Spotify...). It replies with a
**Sign in** card or link; your person opens it and signs in with their own Composio and app accounts. The hub
then shares that sign-in with every other bot (it links each bot's `mcp-tokens` folder to the signed-in one), so
each app is linked once for the whole team. Tokens live in the bot folders' `mcp-tokens/`. Never open them.

**B. Composio CLI (the main bot's terminal skill and the dashboard plugin).** The owner also has:

1. The Composio CLI (the owner: **0.6.5**). Install it from Composio's docs (https://docs.composio.dev), then
   `composio login` with your person's own account. The hub's PATH is `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`
   and doesn't include `~/.local/bin`, so link the CLI there: `ln -sf "$(command -v composio)" /opt/homebrew/bin/composio`.
2. `COMPOSIO_USER_API_KEY=<their key>` in `~/GhostHermes/.env` (and in any other bot's `.env` that should use the
   CLI). It must be a **user key starting with `uak_`**; project keys (`ck_...`) are refused.
3. The Hermes plugin **composio-connections 0.1.7** (connect and disconnect accounts from the Hermes dashboard):
   `git clone https://github.com/luisced/hermes-composio-connections ~/GhostHermes/plugins/composio-connections`,
   then add `composio-connections` to `plugins.enabled` in `~/GhostHermes/config.yaml`. It is a third-party
   plugin: read its code before installing.
4. A local skill so the main bot knows how to use the CLI: `~/GhostHermes/skills/productivity/composio/SKILL.md`
   (it tells the bot to run `composio connections list`, `composio search "<task>" --toolkits <app>`, then
   `composio execute`, with the terminal tool). Ask whoever sent you this guide for a copy of that file; it holds no keys.

**Check:** after linking Gmail, ask a bot "What are my last 3 email subjects?". It answers from Gmail, not the
browser. `composio connections list` shows the app as `ACTIVE`.

## Step 9: The bots' browser

The hub sets this on every bot; confirm it after the first start in `~/GhostHermes/config.yaml`:

```yaml
browser:
  cloud_provider: local
  executable_path: /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  user_data_dir: <home>/.groovebot/browser/shared   # one profile for every bot
  headed: true                                       # with --headless=new in chromium_args: no window, page stays open
  inactivity_timeout: 900
```

Sign in to websites once: any bot's Details > Abilities > **Open browser**, sign in, close the window. Every
bot then uses that sign-in. Don't point bots at your person's everyday Chrome profile.

## Step 10: The team, models and costs

- Ask **Assistant** to make the helpers ("make me a research bot and a shopping bot"). Give each bot **one clear
  job** in Edit Bot: the router's topic picking depends on it.
- Pick each bot's model in the app. The owner's split: main bot on `gpt-6-luna`, one bot on `gpt-6.1-terra`, Sol only
  for hard work. Bots on **Auto** let the router choose Luna for easy messages and Sol for hard ones.
- Codex credits per 1M tokens (input / cached / output), seen on 18 Dec: luna 2.5 / 0.25 / 12.5, terra
  25 / 1.25 / 125, sol 50 / 2.5 / 250. Sol uses credits about 20 times faster than Luna.
- Hermes' main `config.yaml` model is also used by the main bot's other channels and bot-to-bot turns. Keep it on
  Luna unless your person wants otherwise.

## Step 11: Desktop app, iPhone and alerts (optional)

Follow `docs/INSTALL-WITH-CLAUDE.md` Steps 7 to 10: Mac app (`cd app && pnpm tauri build --bundles app`),
iPhone app over Tailscale (`tailscale serve --bg --https 8443 http://127.0.0.1:7430`, own bundle id in
`mobile/app.local.json`, `cd mobile && npm run iphone`, re-install every 7 days on a free Personal Team), ntfy
alerts, and the Claude Code / Codex bridge. Mac app extras are in `docs/MAC-SETUP.md`. The Tailscale CLI is
`/Applications/Tailscale.app/Contents/MacOS/Tailscale` if `tailscale` isn't on the PATH.

**Check:** `tailscale serve status` shows `https://<mac>.<tailnet>.ts.net:8443` proxying to `127.0.0.1:7430`
(tailnet only), and the iPhone pairs from Settings > This PC.

## Final check (run all of these)

```bash
launchctl list | grep -E "bot.groove.(hub|laya|firecrawl)"     # three lines, each with a PID
curl -s -o /dev/null -w "hub %{http_code}\n" http://127.0.0.1:7430/
curl -s http://127.0.0.1:7431/                                    # {"ready": true, ...}
curl -s -X POST http://127.0.0.1:3002/v2/scrape -H 'content-type: application/json' -d '{"url":"https://example.com","formats":["markdown"]}' | head -c 40
HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes status
```

Then in the app: a web question (Tavily), "read https://example.com and summarise it" (Firecrawl), a Gmail
question (Composio), and a message to the router in Threads (Laya; the hand-off line says which bot got it and
why). Settings > Router dashboard shows Laya as on.

## Where the keys go (and nowhere else)

| Key or sign-in | File |
|---|---|
| ChatGPT/Codex, Nous | `~/GhostHermes/auth.json` (written by `hermes model` / `hermes auth add`) |
| OpenRouter | each bot's `.env` as `OPENROUTER_API_KEY` (written by the app, Settings > Models and API keys) |
| Tavily, Exa | each bot's `.env` as `TAVILY_API_KEY`, `EXA_API_KEY` |
| Composio CLI | `.env` as `COMPOSIO_USER_API_KEY` (`uak_...`), plus the CLI login in `~/.composio` |
| Composio MCP | `mcp-tokens/` in each bot's folder (written by the sign-in) |
| Hub pair token | `~/Library/Application Support/GrooveBot/hub-state.json` (made by the hub) |

Main bot `.env`: `~/GhostHermes/.env`. Other bots: `~/GhostHermes/profiles/<bot>/.env`.

## When something breaks

| What you see | Fix |
|---|---|
| Bots search badly or never cite pages | Step 2.3 add-ons missing, or no `TAVILY_API_KEY` in that bot's `.env` |
| Page reads fail | `launchctl kickstart -k gui/$(id -u)/bot.groove.firecrawl`, check `firecrawl.log` |
| Router never uses Laya | `curl 127.0.0.1:7431/`; if no answer, `tail ~/GhostHermes/laya/laya.log`; a download error means Step 7.2 was skipped |
| Composio sign-in card keeps coming back | sign in again from the card; for the CLI the key must start with `uak_` |
| Hub runs on the wrong Hermes | `HERMES_HOME` in `bot.groove.hub.plist` must be the `GhostHermes` folder; then kickstart the hub |
| Bots can't find `composio` | link it into `/opt/homebrew/bin` (Step 8 B.1) |
| Credits drain fast | main `config.yaml` model is Sol; set Luna (Step 10) |

## Windows notes

The hub, app, bots, Tavily, Exa and Composio steps are the same on Windows (keys in the same `.env` files under the
Windows Hermes home). For Laya on a PC, run `scripts\install-laya.ps1` (port 7432 there); see
[WINDOWS-LAYA.md](WINDOWS-LAYA.md). firecrawl-local has no Windows
service script in the repo yet: run `firecrawl-local serve --host 127.0.0.1 --port 3002` as a startup task, then
check the same URL. This is untested on a PC.
