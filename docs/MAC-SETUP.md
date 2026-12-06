# Ghost Bot on a Mac (beta)

Ghost Bot runs on the owner's own computer: a small local server (the hub), the desktop app, a web app
and the iPhone app all talk to it. The bots are Hermes Agent profiles. This page sets it up on a Mac.

> The repo is `github.com/Syst4n/ghost`, branch `main` (a Mac tester works on their own `macbook` branch; see INSTALL-WITH-CLAUDE.md). The app, the Mac desktop build and
> the iPhone app all already carry the **Ghost Bot** name (Tauri `productName`, Expo `name`); nothing here
> needs renaming by hand.

## 1. Install what Ghost Bot needs

1. **Hermes Agent** (the bots' engine). Follow its installer; it lives in `~/.hermes` with its own Python
   (`~/.hermes/hermes-agent/venv`). Sign in to a model provider in Hermes (for example ChatGPT/Codex).
2. **Homebrew tools:** `brew install ffmpeg node pnpm` (ffmpeg is needed for voice).
3. **Google Chrome** (the bots browse with it; sign-ins are shared by every bot).
4. **Tailscale** (only if the iPhone app should reach the Mac away from home).

## 2. Get Ghost Bot and start the hub

```bash
git clone https://github.com/Syst4n/ghost.git ~/GhostBot && cd ~/GhostBot
cd app && pnpm install && pnpm build && cd ..        # builds the web app the hub serves
scripts/mac/install-hub-agent.sh                     # starts the hub now and at every login
```

Open <http://127.0.0.1:7430> on the Mac. Settings → your name (the bots use it).

## 3. Desktop app (macOS)

Build it on the Mac (Tauri can't cross-build a Mac app from Windows). The base config targets Windows' NSIS,
and Tauri merges `src-tauri/tauri.macos.conf.json` over it on a Mac by itself. That file sets the Mac window
(macOS's own close, minimize and full-screen buttons at the top left, over the sidebar) and builds only the `.app`.
It must stay plain JSON with only Tauri's own keys: Tauri refuses unknown keys such as `_comment`.

```bash
cd app && pnpm tauri build --bundles app
# result: app/src-tauri/target/release/bundle/macos/Ghost Bot.app
# a .dmg too: pnpm tauri build --bundles app,dmg (fails when macOS says the disk image is busy; the .app is enough)
```

**Signing.** A local/personal build needs no Apple account: Tauri ad-hoc-signs the `.app`, and macOS runs it after
the first right-click → Open. To ship a signed, notarized build, set these before `tauri build` and add
`"macOS": { "signingIdentity": "Developer ID Application: <name> (<team>)" }` to `tauri.macos.conf.json`:

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: <name> (<TEAMID>)"
export APPLE_ID="<apple-id-email>"; export APPLE_PASSWORD="<app-specific-password>"; export APPLE_TEAM_ID="<TEAMID>"
```

Updates come through Settings > About Ghost Bot > Ghost Bot updates. The old auto-updater pointed at a private releases page; signing the updater artifact uses the same
minisign key pair as the Windows build (`TAURI_SIGNING_PRIVATE_KEY`), so releases from either OS verify.

## 4. iPhone app (optional)

The app already installs as **Ghost Bot** (Expo `name`), bundle id `ai.groove.bot.native`, URL scheme `groovebot`.

- Copy `mobile/app.local.json.example` to `mobile/app.local.json` and put this Mac's Tailscale address in it
  (`https://<mac-name>.<tailnet>.ts.net:8443/api/phone-update/manifest`). This file stays out of git;
  `mobile/scripts/find-hub.js` (run by `npm run iphone`) fills it from `tailscale status` automatically.
- `tailscale serve --bg --https 8443 http://127.0.0.1:7430` publishes the hub to the phone over Tailscale.
- Build and install with Xcode (`cd mobile && npm run iphone`), then pair from Settings → Pair with your PC.
  A free Personal Team signing cert expires after 7 days — rerun `npm run iphone` to reinstall.

## 5. First run: the team sets itself up

A new install starts with one bot, **Assistant**. Tell it which helpers you want ("make me a shopping bot and a
tutor"); it creates them itself with `botctl create`, gives each a name, role and job, and hands them work.
Each bot's Abilities → *Editing bots* decides whether those changes apply at once (**Allow**) or wait for your OK
(**Ask every time**).

Sign in to websites once: any bot's Details → Abilities → **Open browser**, sign in, close the window. Every bot
then uses that sign-in.

## Notes

- Where things live on a Mac: hub state `~/Library/Application Support/GrooveBot`, bots `~/.hermes`,
  shared bot browser and tools `~/.groovebot`.
- Voice runs on the CPU on a Mac (Whisper "small"); it takes about 2 s for 15 s of speech.
- Nothing about the owner is in the repo: names, facts and the bot team live only on that computer.

## Build checklist (for ChatGPT on the Mac)

Everything below is already named **Ghost Bot** and ready to build — no renaming needed.

1. `git clone https://github.com/Syst4n/ghost.git ~/GhostBot && cd ~/GhostBot`
2. `cd app && pnpm install && pnpm build` — the web app the hub and the desktop app both use.
3. Hub: `scripts/mac/install-hub-agent.sh` (or `scripts/mac/start-hub.sh`), then open <http://127.0.0.1:7430>.
4. Desktop app: `cd app && pnpm tauri build --bundles app` → `.app` in
   `app/src-tauri/target/release/bundle/`. Unsigned is fine for a personal build (right-click → Open the first time).
5. iPhone app: `cd mobile && pnpm install && npm run iphone` with the phone plugged into the Mac and Xcode installed.
   It writes `app.local.json` from Tailscale, prebuilds, and installs **Ghost Bot** onto the phone.
6. Versions to bump before a public release (not needed for a personal build): `app/src-tauri/tauri.conf.json`
   `version`, `mobile/app.json` `version`/`buildNumber`, and `app/src/lib/releases.ts`.

Names are fixed in: `app/src-tauri/tauri.conf.json` (`productName`, window `title`), `app/src-tauri/tauri.macos.conf.json`
(macOS bundle targets/signing), and `mobile/app.json` (`name`). Bundle id `ai.groove.bot` (desktop) /
`ai.groove.bot.native` (iPhone) and the `groovebot://` URL scheme are intentionally stable — do not change them,
or the apps become new installs and lose pairing and notifications.
