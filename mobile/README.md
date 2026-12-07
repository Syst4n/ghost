# Ghost Bot for iPhone (React Native)

The native iPhone app. Expo SDK 58, React Native 0.88, Expo Router (native stack), FlashList,
Reanimated 4, Keyboard Controller, expo-haptics, Liquid Glass (expo-glass-effect) with a blur
fallback on older iOS. The PC app (Tauri) and the browser app stay in `../app`.

## What is shared with the PC app

Imported from `../app/src` through the `@shared/*` alias (tsconfig paths + `metro.config.js`):

| File | What |
| --- | --- |
| `lib/chat.ts` | History parsing, live event reducer, reconcile, split bubbles, error wording |
| `lib/demo.ts` | Demo bots and replies (shown until the phone is paired) |
| `lib/files.ts` | File kinds and sizes |
| `lib/avatarShapes.ts` | Mascot shapes and colors |
| `types.ts` | Bot, ChatState, Item and the rest |

Fix chat behavior in those files and both apps get it. Only platform glue lives here:
`src/lib/hub.ts` (WebSocket + REST client, token in the Keychain, AppState instead of page
visibility) and `src/lib/store.ts` (Zustand store wiring the shared reducer to the hub).

## Screens

- `src/app/index.tsx`: home like Grok Bot. Glass buttons on top (you, new bot), pinned bot, groups
  that fold, and a glass dock at the bottom: apps button and search. Search has All, Messages,
  Bots, Files and Routines chips.
- `src/app/chat/[profile].tsx`: chat. Native push and edge swipe back, list starts at the newest
  message, new messages rise in, typing dots, composer stays above the keyboard, Stop while the bot works.
- `src/app/settings.tsx`: grouped cards (you, Connect apps, the main bot's permissions, Bot computer
  and pairing).
- `src/app/connect-apps.tsx`: hosted apps with Connect buttons, category chips, MCP servers on the PC.
- `src/app/new-bot.tsx`: Create New Bot (name, shape, color).

## Install it on the iPhone

On the MacBook, once:

1. Install Xcode from the App Store and open it once. Add your Apple Account in
   Xcode → Settings → Accounts (a free Personal Team is fine).
2. Install Node 20+ and CocoaPods: `brew install node cocoapods`.
3. On the iPhone: Settings → Privacy & Security → Developer Mode → On (it asks after the first install).

Then, with the iPhone plugged in (or on the same Wi-Fi after the first time):

```sh
git clone https://github.com/example/private-project.git   # first time only
cd Groove-Bot && git checkout rn/iphone
cd mobile
npm run iphone
```

`npm run iphone` pulls the latest code, installs packages, generates the Xcode project and builds a
**release** app onto the phone. It runs on its own afterwards (no Mac or Metro needed). If Xcode
asks for a signing team, pick your Personal Team. If it says the bundle id is taken, change
`ios.bundleIdentifier` in `app.json` to something unique (for example `ai.groove.bot.yourname`) and run again.

On the phone: open **Ghost Bot**, allow Local Network, then Settings → Pair with your PC and
paste the pairing link from the PC (Groove Bot → Settings → Phone).

## Cloud updates (no Mac needed)

The app checks the hub for new code each time it opens (`expo-updates`, URL in `app.json` → `updates.url`,
the hub's Tailscale address). The hub builds the update itself (`npx expo export --platform ios` in this
folder) about 90 seconds after it starts, whenever `mobile/` or `app/src` changed, and from PC Settings →
Computer → "Send update now". The phone downloads it in the background and shows "A new version is ready ·
Restart". If an update crashes on launch, the app goes back to the previous one by itself.

Only JavaScript changes travel this way. **After a native change** (a new native package, `app.json`
plugins or permissions, an Expo SDK bump) raise `version` in `app.json` and `package.json` and rebuild with
`npm run iphone`; the hub then serves updates for the new version only, so old builds never get code they
can't run. The free signing still expires after 7 days, so the weekly rebuild stays.

A free Personal Team build stops opening after 7 days; run `npm run iphone` again to refresh it.
Install over the old copy, don't delete the app first: reinstalling on top keeps the pairing, the widgets on
your home screen and the Siri phrases (all of them belong to the bundle id, which stays the same).

## Widget, Share Sheet and Siri

- **Share Sheet:** "Ghost Bot" in the share list takes links, text, photos and files. Pick a bot there and the
  app opens with them in that bot's composer (`targets/share`, `src/app/share.tsx`).
- **Widgets:** "Bot" (one bot you choose, home and lock screen) and "Bots" (a grid). A tap opens the chat
  (`targets/widget`).
- **Siri and Shortcuts:** "Ask Ghost Bot" (pick a bot, say the question; the chat opens and it's sent) and
  "Open <bot> in Ghost Bot" (`native/GhostShortcuts.swift`, added by `plugins/with-siri-shortcuts.js`).

The extensions never talk to the PC. The app writes the bot list and photos into an App Group named
`group.<bundle id>` (`src/lib/extensions.ts`) and does the uploading itself. All of it is generated on every
`expo prebuild` from `targets/`, `native/` and `plugins/`, so a clean rebuild keeps it. Put your Apple team
id in `app.local.json` (`ios.appleTeamId`, see the example) so the extensions are signed by the same team.
With a paid Apple Developer account, `eas.json` is ready for TestFlight (`npx eas build -p ios`).

`npm run iphone:dev` makes a development build instead: it reloads live from the Mac while you
work, but needs the Mac running Metro.

The bundle id is `ai.groove.bot.native` and the home screen name is "Ghost Bot", so it installs
next to the old Tauri app (`ai.groove.bot`) instead of replacing it.

Expo Go is not enough: the app uses native modules (glass, SwiftUI buttons, keyboard controller,
FlashList), so it needs this build.

Checks that run anywhere (no Mac needed): `npm install`, `npm run typecheck`, `npm run web`
(browser preview with demo data).

## Not done yet

Voice dictation, reply swipe and reactions, Abilities on the bot profile, lock-screen notifications
(APNs needs a paid Apple account), Live Activities. The PC app has most of
these; port them one area at a time.
