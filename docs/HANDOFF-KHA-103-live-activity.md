# KHA-103: Live Activity (Dynamic Island and lock screen) on the iPhone

Branch `feat/kha-103-live-activity` (from `macbook`), draft PR. Not merged, not in a beta.

## What it does

- While a bot works, the iPhone shows one Live Activity: the bot's avatar on the left and a green loading ring on the
  right of the island; long-press for the bot's name, "Working · 2 of 5", the KHA-91 live line ("Searching: riga
  hotels…"), a green bar for the bot's plan (Hermes todo list) and "+N more working".
- No clock: Owner found the first version's running seconds "like a call" (13 Dec) and asked for green loading.
  The ring uses the system's symbol animation (`progress.indicator` with variableColor); if iOS draws it still, it is
  a still green ring.
- Something waiting for Owner (an approval or a question) beats a working task and shows orange.
- The lock screen shows the same. A tap opens that chat or thread (`groovebot://chat/<key>`).
- When the shown task ends: a green check (or red X) shows in the island for 4 seconds, then it closes; the lock
  screen keeps it for 1 minute.
  A stopped task ends it at once.

## No paid Apple account: no push

Live Activity pushes need APNs, which a free (Personal Team) account can't use. So the app updates it itself while it
runs (throttled to one update per 1.5 s, plus a heartbeat every 90 s). Every update sets a stale date 4 minutes ahead;
past it the activity says "Open Ghost Bot to see where it is." instead of showing an old step as current.
Opening the app sends the current state at once. If a paid account comes later, add `pushType: .token` and have the
hub send updates.

## Files

- `mobile/targets/widget/GhostLiveActivity.swift`: the island and lock screen views (widget extension).
- `mobile/modules/ghost-live/`: local Expo module (`show`, `end`, `enabled`, `count`). Its `GhostWorkAttributes` must
  match the widget's copy field for field.
- `mobile/src/lib/livePick.ts`: which task to show (pure, tested by `mobile/tests/livePick.test.mjs`).
- `mobile/src/lib/liveActivity.ts`: the hook, mounted in `ThreadsPage`.
- `mobile/app.config.js`: `NSSupportsLiveActivities`.

## Tested (13 Dec 2026)

- `node mobile/tests/livePick.test.mjs`: 8/8. `npx tsc --noEmit` in `mobile/`: clean.
- Release build with `expo run:ios --configuration Release` succeeded and installed on Owner's iPhone 17 Pro over the
  cable; the app launched. The built app has `NSSupportsLiveActivities` and both the app and widget carry
  `GhostWorkAttributes`.
- Owner saw the first version (clock) work on the phone on 13 Dec. The new look was rebuilt and installed the same
  morning.
- **Not yet seen on the phone:** whether the green ring animates, and the island itself with a bot working. Needs someone to send a bot a message on
  the iPhone and look at the island and lock screen.

## Built 18 Dec 2026

- **Approve / Deny on the activity:** when the shown bot waits on a hub approval, the expanded island and the lock
  screen show two buttons with the app's words (Send it / Don't send, Pay / Don't pay, Approve / Deny). They run
  `AnswerLiveIntent` (a LiveActivityIntent: iOS runs it in the app's process). The app copy in
  `mobile/native/GhostLiveIntents.swift` (added to the app target by `plugins/with-siri-shortcuts.js`) calls
  `GhostLiveAnswer` in the ghost-live module, which posts to `/api/approvals/answer` and says on the activity what
  happened. The widget has a twin with the same name that only draws the button.
- The hub address and pairing code are copied into the app's keychain (`ghost.live.hub`, readable only while
  unlocked, this device only) by `setLiveHub` in `mobile/src/lib/hub.ts`. A locked phone says "Unlock your iPhone,
  then tap again." Questions still open the chat (they need typing).
- **Mac notch:** when nothing waits, the island shows the bots at work (green ring, "Working" / "N working"; open:
  live line and plan per bot, a click opens the chat). Switch in Settings > This Mac. Code: `app/src/lib/island.ts`
  (`islandWorking`), `Island.tsx`, `island.rs` (`island_working`).
- Checked: tests, iPhone release build, simulator (buttons show; a press runs the intent in the app).

## Not done

- Real-device test with a bot working and an approval (iPhone), and the Mac part in a new Mac app build.
- Apple Watch (optional).

## Look, round 3 (13 Dec 2026)

Owner disliked the spinner and the "!". Tested in the iPhone 18 Pro simulator (iOS 27.2): SF Symbol effects
(breathe, pulse, variable color) do **not** move in the Dynamic Island; the system timer ring
(`ProgressView(timerInterval:)`) does, also with the app closed. So now:

- Working: avatar on the left, a green ring on the right that fills once a minute (restarts on each app update).
  Expanded: name, "Working · 3 of 4", live line, green plan bar.
- Waiting: amber dot and the word "Reply" (question) or "OK?" (approval); expanded shows the question itself.
  Style "a" (amber icon instead of the word) is kept in code for comparison.
- Done: green check for 4 s, then it closes.
- After 4 minutes without an update: a grey "zzz" and "Open Ghost Bot to see where it is."
- `groovebot://island-demo?style=a|b&state=working|approval|question|done|end` shows a sample (for comparing looks).

Installed on Owner's iPhone after the simulator check. Screenshots: `island-options.png` in the HANDOFF parent folder.
