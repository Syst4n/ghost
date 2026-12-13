# Handoff: live task status in the Threads list (KHA-91 follow-up, 13 Dec 2026)

Item 6 of OPEN-WORK.md ("live task status in the Threads list like OpenBot"). The live line itself (KHA-91,
ab2d9e2) was already on `macbook`; this branch builds on it. Branch `claude/project-thread-pgw158`, draft PR into
`macbook`. Nothing merged, tagged or released.

## What changed

* **Status at the right of a working row** (Mac/PC/web `TasksPage.tsx`): instead of repeating the step that the live
  line already shows, it shows how far the bot is and how long it has been on it: `2 of 5 · 3m`, ticking every
  second. "2 of 5" comes from the bot's own task list (Hermes todo tool) and only shows for 3 or more steps, like the
  chat's live steps. `workingStatus` / `elapsedText` in `app/src/lib/tasks.ts`; `BotTask.startedAt` and `progress`.
* **iPhone** (`mobile/src/components/ThreadsPage.tsx`): the same text replaces the start time in the row's corner
  while the thread works.
* **Live line after a reload or on another device**: a chat loaded while the bot was already working used to say
  only "Working…" (the events that set the line were missed). `liveLineOf(items)` in `app/src/lib/chat.ts` reads it
  back from the turn: the newest step in plain words, or the bot's commentary between steps. Used by both stores'
  `fetchSession`.

## Tested

* `app/tests/kha91.test.mjs` (2 new tests) and all 29 app test files pass; app and mobile typecheck clean.
* Web app with demo data at 1280x800: two working threads showed `43s` and `2 of 4 · 3m` with their live lines
  (state injected into the store; screenshot in the project files `threads-live-status/pc-working-rows.png`).
* Not tested: real bots, the Mac app, the iPhone (needs the next phone build/update to show anything from KHA-91).

## Next

Item 7 (Watch view and Take over inside a thread) touches the same row; the Watch button would sit on the live line.
