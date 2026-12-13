# KHA-103: Live Activity (Dynamic Island and lock screen) on the iPhone

Branch `feat/kha-103-live-activity` (from `macbook`), draft PR. Not merged, not in a beta.

## What it does

- While a bot works, the iPhone shows one Live Activity: the bot's avatar and a running clock in the compact island;
  long-press for the bot's name, the KHA-91 live line ("Searching: riga hotels…") and "+N more working".
- Something waiting for Owner (an approval or a question) beats a working task and shows orange.
- The lock screen shows the same. A tap opens that chat or thread (`groovebot://chat/<key>`).
- When the shown task ends: "Done" (or "Stopped with an error") stays on the lock screen for 2 minutes, then goes.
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

- `node mobile/tests/livePick.test.mjs`: 7/7. `npx tsc --noEmit` in `mobile/`: clean.
- Release build with `expo run:ios --configuration Release` succeeded and installed on Owner's iPhone 17 Pro over the
  cable; the app launched. The built app has `NSSupportsLiveActivities` and both the app and widget carry
  `GhostWorkAttributes`.
- **Not yet seen on the phone:** the island itself with a bot working. Needs someone to send a bot a message on
  the iPhone and look at the island and lock screen.

## Not done

- Approve / Answer buttons inside the activity (needs App Intents calling the hub). Tap opens the chat instead.
- The Mac notch island part of KHA-103.
- Apple Watch (optional).
