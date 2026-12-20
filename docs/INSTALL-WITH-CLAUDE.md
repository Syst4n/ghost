# Master prompt: install Ghost Bot on a Mac with Claude Code

Paste everything below the line into Claude Code on the Mac (or tell it: "Read
https://github.com/Syst4n/ghost/blob/main/docs/INSTALL-WITH-CLAUDE.md and do it"). It is written for the
agent. The person it helps is called **the owner** here.

---

You are setting up **Ghost Bot** on the owner's Mac, from scratch, for the owner alone. Work step by step,
check each step before the next, and explain things to the owner in short, plain sentences. When a step needs
the owner (a password, an Apple ID sign-in, a tap on the iPhone, a browser sign-in), stop, tell them exactly
what to click or tap, and wait for them to say it's done.

## What Ghost Bot is

- A team of AI bots that live on the owner's own computer. Each bot is a **Hermes Agent** profile (Nous
  Research's open-source agent): its own name, job, model, tools and memory.
- **The hub** is a small Python server (`hub/`, port 7430) that runs on the Mac. It owns everything: chats,
  files, settings and the bot team. It runs on Hermes' own Python (`~/.hermes/hermes-agent/venv`).
- **The apps are views** of the hub: the Mac desktop app (Tauri, `app/`), the web app (served by the hub at
  http://127.0.0.1:7430) and the iPhone app (Expo/React Native, `mobile/`). The iPhone reaches the Mac over
  the owner's own private Tailscale network.
- Bots talk to each other ("message_agent"), share one Chrome profile for sign-ins, ask the owner before
  risky actions (send, buy, delete, edit another bot), and the hub adds its own operating notes to each bot.
- iPhone alerts go through the free **ntfy** app (no paid Apple account needed).
- **Claude Code and Codex can work with the bots** through the hub's MCP server (`/mcp`), see
  `docs/AGENT-BRIDGE.md` if it is in the repo.

Some internal names still say "groove" (the `groove_hub` Python package, the `GrooveBot` data folder, the
`X-Groove-Token` header, the `groovebot://` link scheme). That is expected. Don't rename them.

## Ground rules

1. **Fresh data only.** This setup is the owner's own. Never copy chats, bots, memory, keys or settings from
   anyone else. The repo has no personal data in it, so keep it that way.
2. **Never commit or print secrets.** The hub token, the pairing link, the ntfy topic and the agent keys are
   passwords. Don't paste them in chat logs, notes or git. `mobile/app.local.json` is not in git.
3. **Don't patch Hermes.** Install it, configure it with its own commands, and leave its code alone.
4. **Ask before anything that costs money or can't be undone** (purchases, paid plans, deleting files).
5. Don't push to `github.com/Syst4n/ghost`. If the owner wants their own copy on GitHub, make it their fork.
6. When something fails, read the log first (`~/Library/Application Support/GrooveBot/hub.log`), fix the
   cause, and tell the owner in one line what it was.

## Step 1: Check the Mac

- `sw_vers` (macOS 14 or newer is best), `uname -m` (`arm64` = Apple silicon, `x86_64` = Intel), and free disk
  space (`df -h ~`, about 25 GB free for Xcode and the builds).
- Hermes' desktop app is Apple-silicon only, but the command-line Hermes this setup uses works on both.

## Step 2: Install the tools

1. Apple's command-line tools: `xcode-select --install` (a window asks the owner to click Install).
2. Homebrew, if `brew` is missing: the one-line installer from https://brew.sh (asks for the Mac password).
   Then add it to the shell as the installer says (`eval "$(/opt/homebrew/bin/brew shellenv)"`).
3. `brew install git node@24 pnpm ffmpeg cocoapods` and make Node 24 the default
   (`brew link --overwrite --force node@24`). Check: `node -v` shows v24, `pnpm -v` shows 10 or newer.
4. Rust (for the desktop app): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y`,
   then `source "$HOME/.cargo/env"`. Check `cargo -V` in a NEW terminal. If Rust came from Homebrew's `rustup`
   instead, cargo is not on the PATH: add `export PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"`
   to `~/.zshrc` (the hub's own updater finds it either way).
5. **Google Chrome** (the bots browse with it): `brew install --cask google-chrome`.
6. **Tailscale** (the iPhone reaches the Mac through it): `brew install --cask tailscale`, open it, and have
   the owner sign in. They make a free account if they have none.
7. **Xcode** from the App Store (large; start it early). Open it once, accept the license, and in
   Xcode > Settings > Components install the iOS platform. Then:
   `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer && sudo xcodebuild -license accept`.

## Step 3: Install Hermes Agent and connect the owner's ChatGPT / Codex account

1. Install Hermes with its official installer (check https://hermes-agent.nousresearch.com/docs/getting-started/installation
   for the current command; at the time of writing it is
   `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`). Reload the shell (`exec zsh`) and
   check `hermes --version`.
2. Check that the hub's Python is there: `ls ~/.hermes/hermes-agent/venv/bin/python`. If Hermes was installed
   somewhere else, set `HERMES_HOME` to that folder for the hub.
3. The hub was tested with Hermes **v0.23.6**. A newer Hermes usually works. If the hub fails to start with an
   import error from `hermes_cli` or `agent`, tell the owner and suggest staying on v0.23.6.
4. **Connect the owner's ChatGPT (Codex) subscription as the bots' model:** run `hermes model`, choose the
   OpenAI Codex / ChatGPT sign-in provider, and let the owner finish the sign-in in the browser. Then pick a
   model. Check with `hermes status`. If they also have other providers (OpenRouter, Anthropic, Nous Portal),
   they can add them the same way later, one bot at a time, from the app's model picker.
5. Quick test: `hermes -z "Say hi in five words"` answers.

## Step 4: Get Ghost Bot and start the hub (the project folder)

```bash
git clone https://github.com/Syst4n/ghost.git ~/GhostBot
cd ~/GhostBot/app && pnpm install --frozen-lockfile && pnpm build && cd ..
bash scripts/mac/install-hub-agent.sh      # starts the hub now and at every login (launchd), then installs Laya
```

- `~/GhostBot` is the project folder (the code). The owner's own data lives outside it:
  hub state in `~/Library/Application Support/GrooveBot`, the bots in `~/.hermes`, the shared bot browser and
  tools in `~/.groovebot`.
- Check: `curl -s http://127.0.0.1:7430/api/health` answers, then open http://127.0.0.1:7430 in Safari.
- If port 7430 is taken: `lsof -ti tcp:7430` shows who has it.
- Restart the hub after a code update: `bash scripts/mac/start-hub.sh --restart`.

## Step 5: The first run (fresh team)

- A new hub starts with one bot, **Assistant** (from `hub/seed/roster.json`). In Settings, the owner puts in
  their first name (the bots use it) and fills **Your profile** if they want the bots to know them.
- To build the team, the owner just asks Assistant, for example: "Make me a 3D assets bot, a voice bot for
  ElevenLabs, a project files bot, and keep yourself as the coordinator." Assistant creates them with
  `botctl create`, each with one clear job (**one job, one owner**). Each bot's Abilities decide whether bot
  edits apply at once or wait for the owner's OK.
- Sign-ins: any bot's Details > Abilities > **Open browser**, sign in to a site once, close the window. Every
  bot then uses that sign-in.
- A new install has **no groups**, no saved facts about the owner, and no sample bots. The owner adds their own
  groups in the sidebar and their own facts in Settings > **Your profile**.
- **Memory is the owner's own.** The shared knowledge pages start as an empty index in this Mac's Hermes folder
  (`knowledge/index.md`). The bots and the memory keeper fill them from this owner's chats only; Settings >
  **Memory** shows them. Nothing is copied from another install.
- **Connectors are the owner's own.** Every bot gets the Composio server, but no account is linked yet. The owner
  asks any one bot to connect an app ("connect my Gmail"), opens the sign-in link it sends, and signs in with
  their own account. Every other bot then shares that sign-in. Websites without a connector use the shared
  browser sign-in above.
- Copying several chat messages labels each one with who said it: the owner's first name from Settings, then
  each bot's name. Set the name first so copies don't say "You".

### Installed before 6 Dec 2026? Clear the leftovers

Builds from before 6 Dec 2026 started with sample groups, sample "about me" lines and a fixed time-zone rule
that belong to the person who made Ghost Bot. Update the code (`git pull`), restart the hub, then:

- Groups: the old ones were saved into the hub state on the first start. Delete them in the iPhone app (hold a
  group name > Delete Group; its bots move to Unassigned), or stop the hub and set `"sections": []` in
  `~/Library/Application Support/GrooveBot/hub-state.json`, then start it again.
- Settings > **Your profile**: remove any line that isn't about the owner. New installs start empty.
- Rules for every bot: they now say to use this computer's local time. If the owner edited them earlier, check
  that no line names a city or time zone that isn't theirs.
- Rebuild the Mac app (Step 7) so it uses the Mac's own window buttons and the new name.

## Step 6: Make Hermes match the working setup

Most of this happens by itself: on each start the hub writes its managed notes block into every bot's
`SOUL.md` (between the `groove:notes` markers), installs the action guard as a Hermes hook, installs `botctl`,
points every bot at the installed Chrome and the shared browser profile, and sets the context and summary
settings the bots need. Check it after the first start:

- `grep -c "groove:notes" ~/.hermes/SOUL.md ~/.hermes/profiles/*/SOUL.md` shows 2 for each bot.
- The hub log has no errors: `tail -50 ~/Library/Application\ Support/GrooveBot/hub.log`.
- `hermes status` shows the provider signed in, and `hermes -p <bot> -z "hi"` answers for a new bot.
- Don't edit text outside the markers in a SOUL.md from code; the owner edits a bot's job in the app
  (Edit Bot).

## Step 7: Build the Mac desktop app

```bash
cd ~/GhostBot/app
pnpm tauri build --bundles app
```

The app is in `app/src-tauri/target/release/bundle/macos/Ghost Bot.app`. Tauri reads `tauri.macos.conf.json` on
a Mac by itself. No `.dmg` is built: macOS often reports the disk image as busy, and that failure stopped the
build before it signed the app. If you want one, `pnpm tauri build --bundles app,dmg`. Copy the app
to Applications. On a Mac it uses macOS's own close, minimize and full-screen buttons at the top left (the round
red, yellow and green ones), not the Windows ones. If you still see Windows-style buttons at the top right, the
app was built from old code: `git pull` and build again. It isn't notarized, so macOS blocks the first open:

- Right-click (or Control-click) the app > **Open** > Open. Or System Settings > Privacy & Security >
  **Open Anyway**.
- If macOS says the app "is damaged": `xattr -dr com.apple.quarantine "/Applications/Ghost Bot.app"`.

## Step 8: Build the owner's own iPhone app

1. On the Mac, put the hub on the owner's Tailscale network:
   `tailscale serve --bg --https 8443 http://127.0.0.1:7430` (the Tailscale CLI is
   `/Applications/Tailscale.app/Contents/MacOS/Tailscale` if `tailscale` isn't on the PATH). If it asks to
   enable HTTPS certificates, open the link it prints and the owner turns it on.
2. In Xcode > Settings > Accounts the owner adds their Apple ID. A free Personal Team works.
3. Give the app a bundle id of its own (Apple gives each id to one team only):
   `cp mobile/app.local.json.example mobile/app.local.json`, then set `ios.bundleIdentifier` to something
   unique like `ai.ghostbot.<ownername>`. Leave `updates.url` alone; the build fills it from Tailscale.
4. On the iPhone: plug it into the Mac, tap **Trust**, and turn on Settings > Privacy & Security >
   **Developer Mode** (the iPhone restarts; this option appears after Xcode has seen the phone once).
5. Build and install: `cd ~/GhostBot/mobile && npm run iphone`. Pick the iPhone when asked; if Xcode asks for
   a team, pick the Personal Team.
6. The first time, the iPhone says "Untrusted Developer": Settings > General > VPN & Device Management > the
   owner's Apple ID > **Trust**.
7. A free Personal Team build stops opening after **7 days**. Run `npm run iphone` again to refresh it (the
   data stays on the Mac, nothing is lost).

## Step 9: Pair the iPhone and turn on ntfy alerts

1. The iPhone needs the **Tailscale** app from the App Store, signed in to the same account, and turned on.
2. On the Mac, in the Ghost Bot desktop app: Settings > Notifications > **Copy link** (the iPhone link). Send
   it to the iPhone privately (AirDrop or Notes), open Ghost Bot on the iPhone, allow **Local Network**, then
   Settings > This PC > **Pair with your PC** and paste it.
3. Install **ntfy** from the App Store on the iPhone and allow its notifications.
4. In the Ghost Bot iPhone app: Settings > Alerts on this iPhone > turn on **Bot alerts through ntfy**, tap
   **Your private topic** to copy it, then in the ntfy app tap **+**, paste the topic, and **Subscribe** (server: ntfy.sh).
5. Back in Ghost Bot, tap **Send a test alert** and lock the phone. An alert should arrive in a few seconds;
   tapping it opens that bot's chat. The topic is private: anyone with it could read the alerts.

## Step 10: Connect Claude Code and Codex to the bots (optional)

If the repo has `docs/AGENT-BRIDGE.md`: in the app, Settings > Bots > **Claude and Codex** > Connect. It shows
one command for Claude Code (`claude mcp add ...`) and one for Codex (`codex mcp add ...`). Run each once.
Then Claude or Codex can read the bots setup briefing, see who owns which job, send tasks and files to a bot
and get the results back.

## Getting updates

The Mac app shows an **Update** prompt when it opens or comes back into view and a newer version is ready.
Choose **Later** to stay in the app. You can also check in **Settings > About**. One tap on **Update** then:

1. Gets the new code. The owner's bots, groups, facts, chats, settings, `mobile/app.local.json` and
   `hub/seed/roster.local.json` are never touched: they aren't part of the code.
2. Keeps local edits (yours, Claude Code's) and puts them back on the new code. If an edit and the new code
   change the same lines, nothing changes and the app names the files. Settle them with
   `git stash && git pull && git stash pop` in `~/GhostBot`, then tap Update again.
3. Checks that the new hub code starts; if not, nothing changes.
4. Rebuilds the web app and, when its code changed, installs the Mac app in Applications and reopens it.
   The first update from an older version uses its original Settings button and may require a manual reopen.
5. Restarts the hub (the launchd agent from Step 4 starts it again by itself).
6. The hub prepares the iPhone update. Open Ghost Bot on the iPhone and tap **Update** when prompted. The Mac's
   About screen shows the build status and offers a retry if the build fails.

If an older Mac updater reports `dyld: Library not loaded` for Node or `simdjson`, install a working Node 24
with `brew install node@24` (use `brew reinstall node@24` if already installed), then run
`brew link --overwrite --force node@24` and check `node --version` before retrying in the old app.
The new updater can find Homebrew's Node 24 directly.

If an update says the iPhone app needs a new build, run `cd mobile && npm run iphone` with the iPhone plugged in.

**Installed before this section existed?** Update once by hand, then the button takes over:
`cd ~/GhostBot && git stash && git pull && git stash pop`, then `bash scripts/mac/start-hub.sh --restart` and
build the Mac app again (Step 7). Then set up the `macbook` branch below.

## Fixing Mac problems yourself: the `macbook` branch

The owner of Ghost Bot builds on Windows and doesn't test on a Mac. This Mac is where the Mac version gets tested
and fixed. Rules:

- **Your fixes live on your own branch, `macbook`, on this Mac.** Updates from the owner come in on top of it
  (the Update button merges them and keeps your commits). Your fixes never reach the owner's app or hub unless the
  owner chooses to take them.
- **You can't push to the owner's GitHub repos, and must not try.** They only read from them. Share fixes through
  your own fork (below). Never ask to be added as a collaborator.
- **Never change the version number** (`releases.ts`, `package.json`, `app.json`, `tauri.conf.json`, `Cargo.toml`,
  the hub's `HUB_VERSION`). The owner sets one number for every install when they release; your fixes ship in their
  next release, and Settings > About then shows the same version on both sides. If it differs, run Ghost Bot updates.
- One fix per commit, so the owner can take each one on its own.
- Fix what's broken on the Mac. Keep changes small and Mac-only where you can (`sys.platform == "darwin"`,
  `isMacDesktop()`), so they don't change how Windows works. Don't change the hub's rules, the bots' notes, the
  guard or the update system; report those to the owner instead.

One-time setup (Claude Code runs it in `~/GhostBot`):

```bash
git switch -c macbook 2>/dev/null || git switch macbook
git branch --set-upstream-to=origin/main macbook   # updates still come from the owner's main
git config push.default current
```

For each fix: commit it on `macbook` with a clear message saying what was broken on the Mac and how it's fixed,
for example `Mac: Clear chats did nothing (window.confirm is blocked in the Mac app)`. Then run the checks:
`cd hub && ~/.hermes/hermes-agent/venv/bin/python -m pytest tests -q`, and `npx tsc --noEmit -p .` in `app` and
in `mobile`.

To share your fixes with the owner: fork `github.com/Syst4n/ghost` on GitHub with your own account (one time),
then:

```bash
git remote add mine https://github.com/<your-github-user>/ghost.git   # one time
git config remote.pushDefault mine                                     # one time: pushes go to your fork
git push mine macbook
```

Send the owner the link to your fork's `macbook` branch. The owner reviews it and puts the good fixes into the
next update. After that update, your branch and theirs agree again.

## When something goes wrong on the Mac

| What you see | What to do |
| --- | --- |
| `xcrun: error: invalid active developer path` | `xcode-select --install` |
| `xcodebuild` needs Xcode, or "iOS platform not installed" | `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`, then Xcode > Settings > Components > iOS |
| "Ghost Bot can't be opened" / "unidentified developer" | Right-click > Open, or Privacy & Security > Open Anyway |
| "Ghost Bot is damaged" | `xattr -dr com.apple.quarantine "/Applications/Ghost Bot.app"` |
| `pod` errors during `npm run iphone` | `brew install cocoapods` then `pod repo update`, run again |
| "Failed to register bundle identifier" | the id is taken: change `ios.bundleIdentifier` in `mobile/app.local.json` |
| "No signing certificate" / "No profiles" | Xcode > Settings > Accounts > add the Apple ID, pick the Personal Team |
| "Could not find your Ghost Bot hub on Tailscale" | Tailscale on, and `tailscale serve` from Step 8 done, then run again |
| iPhone app stopped opening after a week | `cd ~/GhostBot/mobile && npm run iphone` |
| Hub doesn't start | `tail -50 ~/Library/Application\ Support/GrooveBot/hub.log`; check Hermes' venv path from Step 3 |
| Bots don't answer | `hermes status` (provider signed in?), then the model picker in the app |
| Node or pnpm errors | `node -v` must be 24: `brew link --overwrite --force node@24` |

Finish by telling the owner, in a few short lines: where the app is, how to open the web app, how to refresh
the iPhone app every 7 days, and that their data stays on their Mac.
