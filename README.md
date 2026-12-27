# Ghost Bot

Ghost Bot is a self-hosted app for chatting with multiple Hermes Agent bots from Windows, macOS, a browser, or an iPhone. Chats, bot settings, and uploaded files live on your hub. Model providers and connectors receive the requests you send to them.

## Install Ghost Bot

Open [GitHub Releases](https://github.com/Syst4n/ghost/releases) and choose the latest release (0.4.0). Already running Ghost Bot, or using Claude Code to set it up? Start with [docs/RELEASE-0.4.md](docs/RELEASE-0.4.md). If a platform's asset is missing, use the source instructions below.

| Platform | Download or install |
| --- | --- |
| Windows x64 | Download the `-setup.exe` installer. Windows may warn that it is unsigned. |
| macOS | Download the DMG marked `aarch64` for Apple silicon or `x64` for Intel. Drag Ghost Bot to Applications. The app is ad-hoc signed and is not notarized. You can also build locally using the instructions below. |
| iPhone | Build and install from a Mac with Xcode using the steps below. If the release has an unsigned IPA, it requires signing and provisioning before it can run. There's no App Store or TestFlight build for this release. |
| Web | Run your own hub and open [http://127.0.0.1:7430](http://127.0.0.1:7430) on the host. |

### Install on a Mac with Claude Code

Open Claude Code on the Mac and paste the master prompt in [docs/INSTALL-WITH-CLAUDE.md](docs/INSTALL-WITH-CLAUDE.md). It installs Hermes, connects your ChatGPT (Codex) account, builds the hub, the Mac app and your own iPhone app, pairs the iPhone over Tailscale and sets up ntfy alerts, with fresh data of your own. Each step it can't do for you (Apple ID, sign-ins, taps on the iPhone) it explains in plain words.

### Set up your hub

Install [the Hermes Agent source distribution](https://hermes-agent.nousresearch.com/docs/getting-started/installation) on the host and configure a model provider. Ghost Bot uses Hermes's Python environment at `~/.hermes/hermes-agent/venv` on macOS or `%LOCALAPPDATA%\hermes\hermes-agent\venv` on Windows. You can set `HERMES_HOME` if your setup is in a different location. The hub was checked against Hermes [v0.23.6](https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.6) (commit a6d60ed). From v0.23 Hermes runs on its own managed Python 3.14; the hub still runs on the `venv` Python and imports Hermes from its source folder. A store-only Hermes install may not have the required source checkout. A fresh setup starts with a generic Assistant. If you already run Hermes or Ghost Bot, use a separate OS account for an empty setup.

The desktop app can start the bundled hub. To use the web client, start the hub from source. If the release has Ghost-Bot-Web.zip, extract it into the checkout's `app/` directory so that `app/dist/index.html` exists, then skip the web build commands.

```sh
git clone https://github.com/Syst4n/ghost.git
cd ghost
```

Install Node.js 24 and pnpm 10, then run these commands from the repository root on Windows or macOS.

```sh
cd app
pnpm install --frozen-lockfile
pnpm build
cd ..
```

Start the hub with `bash scripts/mac/start-hub.sh` on macOS or `.\scripts\start-hub.ps1` in Windows PowerShell. Then open [http://127.0.0.1:7430](http://127.0.0.1:7430).

### Install on your iPhone

1. On a Mac, install Xcode with the iOS platform, Node.js 24, and CocoaPods. Add your Apple Account in Xcode under Settings → Accounts.
2. Plug in the iPhone and enable Developer Mode on it. From the cloned repository, run the following and choose the iPhone. If Xcode asks for a team, select your own team. Give the app a bundle id of your own first: copy `mobile/app.local.json.example` to `mobile/app.local.json` and change `ios.bundleIdentifier`.

   ```sh
   cd mobile
   npm run iphone
   ```

3. Run your own hub. To reach it securely away from home, put the host and iPhone on your own Tailscale network. On the host run `tailscale serve --bg --https 8443 http://127.0.0.1:7430`.
4. On the host, open Settings → Notifications and copy the Tailscale pairing link. In the iPhone app, open Settings → This PC → Pair with your PC, then paste it. Treat the pairing link like a password.
5. This full build includes widget and Share Sheet targets that use App Groups. Sign it with a team that supports App Groups. The unsigned release IPA has no automatic update endpoint. A source build can connect to your own hub.

### Let bots use your own open browser

The extension in [browser-extension/](browser-extension/README.md) lets bots use the Chrome, Edge or Firefox you have open, in the tabs you choose. It is off until you turn it on.

### Build desktop installers from source

After installing the web dependencies above, install Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. From `app/` run `pnpm tauri build` on Windows or `pnpm tauri build --config src-tauri/tauri.macos.conf.json` on macOS. Installers are under `app/src-tauri/target/release/bundle/`.

### Platform limits

Whole-computer control (take-over) and system notifications work on Windows and macOS; on a Mac, take-over needs Screen Recording and Accessibility for Ghost Bot (Settings asks for them). The Mac app also has a Quick Ask box (shortcut, voice and files), Services menu items, Dock-icon file drops and start at login (see [docs/MAC-SETUP.md](docs/MAC-SETUP.md)). The Windows app has the same Quick Ask box: press Alt+Space in any app (Settings › This PC to change or turn it off); hold it to talk, Ctrl+1–9 or `@name` picks the bot, and the camera button adds a snip. The iPhone client connects to an existing hub. Android and native Linux installers are outside this release.
