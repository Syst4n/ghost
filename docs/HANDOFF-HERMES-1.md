# Handoff: Ghost Bot on Hermes 1.0 (test copy and redesign)

This is the running handoff for the Hermes 1.0 test copy and the redesign built on it. Read it first if you pick
the work up from another account or machine. Update it with every change (Linear KHA-73).

Last updated: 10 Dec 2026 (KHA-55, Linear clean-up).

## What this is

- A test copy of Ghost Bot running on Hermes v1.0.0, kept apart from the live setup.
- The redesign Contributor asked for on 9 Dec 2026, modelled on how OpenBot (openbot.run) works. OpenBot 0.87.0 is
  installed on the Mac for reference only. **Its license forbids commercial use: never copy its code, strings or
  assets.** Look at how it behaves, then build our own version.
- Linear project "Ghostbot": https://linear.app/Contributor/project/ghostbot-2e47a90fc5eb. Every commit names its
  KHA- issue.

## Where things live

| What | Where |
|---|---|
| Code (git worktree, branch `hermes-1.0`) | `~/GhostBot-hermes1` |
| Hermes 1.0 home for the test bots | `~/GhostHermes-test` (own venv in `hermes-agent/venv`) |
| Test hub state (token, approvals, workflows) | `~/Library/Application Support/GrooveBot-test` |
| Test hub port | 7431 (localhost, and the Mac's Tailscale IP 192.0.2.10 when started with `GROOVE_LAN_HOST`) |
| **Live setup, do not touch** | `~/GhostHermes`, the hub on port 7430, state in `~/Library/Application Support/GrooveBot`, branch `macbook` |

Branch rules: `hermes-1.0` is local only. Nothing is pushed or merged without Contributor saying so, and nothing goes
into `main` without the friend Syst4n's approval. No Claude attribution or co-author lines on commits.

## How to run the test copy

```bash
cd ~/GhostBot-hermes1/app && npm run build        # the hub serves app/dist
cd ~/GhostBot-hermes1 && GROOVE_LAN_HOST=192.0.2.10 scripts/start-test-hub.sh
```

- Open http://127.0.0.1:7431/ on the Mac, or `http://192.0.2.10:7431/#pair=<token>` on the iPhone over
  Tailscale. The token is `token` in the test hub's `hub-state.json`.
- After a frontend change, `npm run build` is enough: reload the page, no hub restart.
- First start of Hermes 1.0 runs a "source completion" (about a minute). Until then the gateway says
  `draining: update_paused`.
- Tests: `scripts/test.sh`. Do not set `HERMES_HOME` when running them (test_usage_spend then opens the real
  state.db and fails).
- Node 24 is at `/opt/homebrew/opt/node@24/bin` (Homebrew's plain node can be broken).

## Done so far (newest first)

| Issue | Change | Main files |
|---|---|---|
| KHA-75 | **Teammates from threads.** Hermes gives `message_agent` only in a bot's "Bot Chat" session, so a bot in a thread (session "Task: …") said it couldn't reach teammates. The hub now installs the `ghost-threads` Hermes plugin into every bot (`hub/hermes_plugins/ghost-threads`, `hub/groove_hub/thread_plugin.py`, at hub start; the gateway must restart to load a changed plugin). It wraps `tools.message_agent_tool._session_title` so a "Task: " session passes that one gate; delivery, attribution and chain rules are Hermes' own, and the teammate's answer wakes the thread it was asked from. A thread has no Hermes roster in its prompt, so `abilities.team_note` adds the exact `message_agent` target of each teammate the request names. **App:** one call to several bots (`a,b`) shows each bot's picture and name in the "Messaged" line (`targetsOf`, `finishFanOut` in `lib/chat.ts`); the "I've asked them" reply becomes a step once the answer follows (`lib/handOffs.ts`); a hand-off error the bot recovered from no longer fails the thread (`lib/tasks.ts`). **Thread bar:** back arrow, then "bot / title" left-aligned, then ⋯ (✕ removed: back and Esc close). The old back label overlapped the title because a global `.back` rule made it absolute. **Short titles:** after a thread's first message (from + on the Tasks page, or the first message of a "New task" thread, sent with `auto: true`), the hub asks Hermes' small title model (`complete(..., task="title_generation")`, `threads.SHORT_TITLE_SYSTEM`, `short_title`) for a 2-6 word name and renames the thread, unless Owner renamed it first. Older threads keep their names. Tested: "can you suggest three good podcasts…" became "Three startup podcasts for tomorrow's commute". | `hub/hermes_plugins/ghost-threads/`, `hub/groove_hub/thread_plugin.py`, `abilities.py`, `lib/chat.ts`, `lib/handOffs.ts`, `lib/tasks.ts`, `components/ThreadParts.tsx`, `styles/tasks.css`, tests `app/tests/kha75.test.mjs`, `hub/tests/test_kha75.py` |
| KHA-76 | **Only the asked bot answers in a thread.** Contributor asked Mira in a thread to ask Cody and Casey and got a mess: teammate tasks ("Contributor wants to know…") in the Tasks list, the teammates' raw answers as bubbles in the task panel, one Mira answer per teammate, and Failed after a misspelt hand-off. Now: a teammate's request is never a task (`lib/tasks.ts`: Owner's task in a bot's chat ends at the next teammate request, and the bot working for a teammate doesn't make Owner's task "working"; a permission it waits on still shows). The task panel folds relays like the chat (`foldRelays` in `TaskThread.tsx`), so teammates show only as "Messaged …" / "Message from …" lines, and the "Messaged" line there opens the bot-to-bot conversation in the bot's chat (`MetaLine from`). One call to several bots reports every reply in one `replies` list, now read (`addRelayCompletion`); those bots get no extra "Message from" line. While teammates are still out the task shows Working ("Waiting for teammates", at most 10 min), not Answered. Bots reply [SILENT] until the last teammate answers, then once for all (notes v66 + `team_note`). A hand-off to a name that isn't a teammate (Hermes `reason: unknown`) adds no error line. Tested in the Ghost Bot Test app: fan-out and two separate hand-offs each ended in one Mira answer, no teammate tasks, no Failed (`docs/openbot-ref/41-ours-thread-teammates-one-answer.jpg`). | `lib/tasks.ts`, `lib/chat.ts`, `components/TaskThread.tsx`, `components/Cards.tsx`, hub `app.py` (notes v66), `abilities.py`, tests `app/tests/kha76.test.mjs` |
| KHA-74 | Contributor's 9 Dec review. **Answers:** the managed SOUL notes (v64, `hub/groove_hub/app.py`) tell bots that plans, itineraries, how-tos and research must be the full answer in the reply (bold one-line summary, bullets that start with a bold time or name and give real places, prices and hours, [n] references and a **Sources** list); a page is an extra copy. Model citation tokens (`\ue200cite\ue202turn…\ue201`, shown as boxes and "citeturn…") are dropped in the app (`lib/citations.ts`, used by bubbles and previews). **Pages in Tasks:** the Tasks panel now shows page and file cards (`LatestPages` is null outside a chat). **Threads as sub-chats:** the tab row that floated over the chat is gone; the bot's chat shows a card where each thread began (state, title, latest answer, message count); clicking opens the thread in the chat under a solid bar (back to the bot, title, double-click to rename, ⋯, ✕; Esc closes); ⋯ and right-click offer Rename, Archive, Delete (`/api/threads/delete`, also deletes the Hermes session when Hermes allows). New thread: right-click a bot, or the chat's ⋯ menu. **Old messages:** Mac and PC load the whole chat; "Load old messages" stays on the phone only. **Right-click:** one menu for the app (`lib/contextMenu.ts`, `components/ContextMenu.tsx`): messages (Reply, Copy message, Forward, React ▸, Mark as unread, Delete), bots (New thread, View profile, Mark read/unread, Pin, Move to ▸, Abilities, Copy ID, Hide, Clear chat, Delete bot), threads and task rows (Open, Open in chat, Archive). Text boxes, links and selected text keep the system menu; anywhere else nothing opens (no more "Reload"). Also: the hub sets SO_REUSEADDR so a restart with phones connected doesn't fail with "Address already in use". **Follow-up (9 Dec, review 2):** a thread's step lines no longer leak into the bot's own chat (the hub tags each step line with the stored session id, `HermesLink.stored_id`, and `/api/interim` leaves out the bot's threads unless asked for one with `session=`). The Mac's right-click word selection no longer switches to the system menu (selection is read at mousedown). **Steps like OpenBot:** the bot's in-between lines are no longer bubbles; they sit in italics inside the one steps row with every tool step (`groupSteps` turns them into `__note` lines), each line has an icon (`stepIcon` in `components/Cards.tsx`) and says what it did ("Writing riga.page.tsx", "Running python3", "Using the maps skill"); the row is open while the bot works. **Answers:** notes v65 plus a per-message `ANSWER_NOTE` (`abilities.py`): bold first line, sources as a link written as the site's name after the fact (shown as a small pill, `a.link.source`), no file paths, no failed self-checks. The model's own cite/turn codes have no links behind them (no tool made those ids), so they are dropped, not converted. Previews drop file lines (`plain()`). | `lib/citations.ts`, `lib/threadRows.ts`, `components/ThreadParts.tsx`, `components/ContextMenu.tsx`, `lib/contextMenu.ts`, `styles/contextMenu.css`, `hub/groove_hub/threads.py`, tests `app/tests/kha74.test.mjs`, `hub/tests/test_threads.py` |
| KHA-72 | The owner's letter avatar (initials of the name in Settings > You, "K" for Contributor) sits at the bottom of the side column and opens Settings. The gear, the sidebar's "You" row and the Settings item in the apps menu are gone. The phone keeps its own profile badge at the top of Home. | `components/PageRail.tsx`, `components/Sidebar.tsx`, `lib/initials.ts` |
| KHA-71 | Tasks page (second icon in the side column, with a count of what waits for you). Each bot's latest work is a task in Needs you / Working / Done. The panel beside it shows what was asked, live steps, the answer, the approvals and questions with their buttons (Allow once, Deny, Allow in this chat, Always allow, or the question's answers), Stop, a reply box and Open in chat. + starts a new task with a chosen bot. Floating approval cards stay hidden on this page, since the panel shows them. | `lib/tasks.ts` (pure logic, tested in `app/tests/tasks.test.mjs`), `components/TasksPage.tsx`, `styles/tasks.css`, `components/ApprovalTray.tsx` |
| KHA-66 to KHA-70 | Workflows page: builder, triggers, schedules, agents, conditions, approvals, attachments, image and video steps, results in the bot's chat, version and output history; Mira can create and run workflows from chat. | `components/workflows/`, `hub/groove_hub/workflow_*.py` |
| KHA-65 | Side column with Bots, Workflows, Canvas, Skills and Plugins. | `components/PageRail.tsx` |
| KHA-64 | Usage circle in two halves (5-hour on top, weekly below). | `components/UsageMeter.tsx` |
| KHA-17 | Start script for the test hub on port 7431. | `scripts/start-test-hub.sh` |

## Decisions

- **Tasks are read from the bots' chats.** Each bot has one chat (Hermes session "Bot Chat"), so a task is that
  chat's latest request and everything after it. Nothing new is stored and the hub did not change. OpenBot runs
  several threads per agent at once; doing that here needs a session per task in the hub and a store keyed by
  session instead of by bot. That is the main follow-up if Contributor wants parallel tasks per bot.
- Approvals: a hub "Needs your OK" card whose request the chat already draws (`inChat`) shows once, as the chat's
  card, exactly as in the chat view.
- The letter avatar uses the owner name the hub keeps (`/api/user`). The test hub's name was set to "Contributor" on
  9 Dec 2026 to match the live one.

## Checked

- 9 Dec 2026, test hub on 7431: the Tasks page lists the three test bots; a task started from + reached Mira; her
  `rm` of a throwaway file showed "Waiting for your OK", Allow once ran it and the task moved to Done with her
  answer; a second one was denied and she reported she did not remove the file. Full `scripts/test.sh` passes.

## Open items

- **Tasks page rebuilt like OpenBot's Threads page (KHA-71, 9 Dec 2026), waiting on Contributor's review.** Start box
  with a bot picker ("Describe the task"), a "Mira took …  Undo  Open" strip (the task is held 4 s before it is sent,
  so Undo works), thin rows grouped Needs you / Working / Waiting / Archived, and a panel on the right with the
  thread (your bubbles in the bot's colour, "N steps · N failed · time"), Archive, Open in chat, a "Mira needs you"
  card and a reply box. Permissions get Allow once / Deny / Allow in this chat / Always allow; questions get lettered
  answers, Something else, Skip and Done; hub actions get wording for their kind (Send it / Don't send, Pay, Delete
  it / Keep it). Number keys pick, Enter sends, Esc closes. Failed tasks get Retry; a denied step shows a red ✕.
  On the phone, a Tasks button sits in the bot list's top bar. Files: `lib/tasks.ts`, `lib/taskHold.ts`,
  `lib/taskArchive.ts` (archived keys in localStorage), `components/TasksPage.tsx`, `TaskThread.tsx`,
  `NeedsYouCard.tsx`, `TaskIcon.tsx`, `styles/tasks.css`. Our screenshots: `docs/openbot-ref/20-…24-ours-*.jpg`.
  Not like OpenBot yet: no mic in the start box, short titles done in KHA-75,
  and one task per bot.
- **Parallel task threads (KHA-71, 9 Dec 2026).** Each task started on the Tasks page (or with + in a bot's tab row) is
  its own hidden Hermes session titled "Task: …", so one bot runs several tasks at once. The hub lists them in
  `threads.json` in the state folder (`hub/groove_hub/threads.py`, `/api/threads`, `/api/threads/new`,
  `/api/threads/update` for rename and archive; a `threads` socket message tells every app to reload). In the app a
  chat is found by its chat key: the profile for the bot's own chat, `profile~threadId` for a thread
  (`lib/threads.ts`); `lib/store.ts` sends Hermes calls to `profileOf(key)` and routes events by session id. A bot
  with threads shows them as thread cards in its chat (KHA-74; the tab row is gone). Bot-to-bot messages, memory,
  reactions and unread marks still use "Bot Chat" only. Tested on 7431: two Casey tasks ran at once, a follow-up in
  a thread tab, + made a thread named from its first message, the bot's own chat stayed clean.
  Known gaps: thread replies set the bot list preview; notifications still come only from Bot Chat; replying to a
  message inside a thread tab quotes into the bot's chat. Phone design of the tabs and Tasks page: to discuss with
  Contributor.
- **The island (KHA-71, 9 Dec 2026, Mac).** A black pill at the top of the screen around the notch, like OpenBot's
  (looked at, not copied; its pictures are `docs/openbot-ref/30-31-island-*.jpg`). It shows when a bot waits for
  Contributor: a question, a permission for a command, or a hub-held action (an email to send). Closed it shows the bot
  and a chip (Question, Approval, or "N waiting"); hover or click opens the ask, answered with a pick, a typed answer,
  or Allow/Deny ("Send it" for an email). "Later" hides it until a new ask comes; "Open in Ghost Bot" opens the chat
  or thread. The main window works out the list (`lib/island.ts`, sent from `lib/macShell.ts`), the shell owns the
  window (`src-tauri/src/island.rs`, a non-activating panel above the menu bar, `quick_ask_mac.rs::style_island`),
  and the page is `components/Island.tsx` + `styles/island.css`. Tests: `app/tests/island.test.mjs`.
  To run a separate test Mac app against the test hub (never the live one): the shell now reads `GROOVE_HUB_PORT`
  like the hub does; build `npx tauri build --debug --bundles app -c '{"identifier":"ai.groove.bot.test",
  "productName":"Ghost Bot Test"}'` and start its binary with `GROOVE_HUB_PORT=7431`,
  `GROOVE_STATE_DIR=~/Library/Application Support/GrooveBot-test`, `HERMES_HOME=~/GhostHermes-test` (its Ask
  shortcut is off in `~/Library/Application Support/ai.groove.bot.test/quick-ask.json` so it doesn't fight the live
  app's Alt+Space).
  The island window sits above the menu bar (level 101, `island_front`) and macOS may not push it down
  (`constrainFrameRect` is overridden in `GhostBotIslandPanel`). A window in the background gets no mouse-over
  events, so the shell polls the pointer every 120 ms and sends `island-hover` to the page. Tested on the test app:
  hover opens and closes it, a typed answer and Deny went through, "Open in Ghost Bot" opened the thread's tab.
  Screenshots: `docs/openbot-ref/32-37-ours-*.jpg`.
- **Bots ask with their question tool (KHA-71, 9 Dec 2026).** A per-turn note (`abilities.ASK_NOTE`, messages of 4+
  words) tells bots to ask with Hermes' clarify tool (choices, multi_select) instead of writing questions in the reply,
  so they show as the lettered card. Tested: Mira asked "Where would you fly from?" and the Lisbon questions with
  choices. Questions a bot still writes in plain text are found in its last answer (`lib/tasks.ts questionsIn`: a
  list like "where …, how many …, and what's …?" splits into one question each, "X or Y?" gives two choices) and the
  task waits for Contributor with a card of answer boxes (`QuestionsCard.tsx`); the island shows them too.
- **Mic in the task box (KHA-71).** The "Describe the task" box has a mic: it records, the hub transcribes, and the
  text lands in the box to send with the arrow (Esc throws a recording away).
- Approvals, voice and the iPhone on Hermes 1.0 have not had a full test yet.
- **macbook brought up to 0.3.8 beta (KHA-82, 10 Dec 2026).** Syst4n's main (the public 0.3.8 beta rebuild with
  the Windows updater loop fix, up to 8b08ece) was merged into `macbook` (70b54db, no conflicts) and pushed to
  origin `macbook`. `scripts/test.sh --rust` passed in full. main was not touched; the hermes-1.0 branches were left
  as they are.
- **0.3.8 installed as the live Mac app (KHA-83, 10 Dec 2026).** Built from `macbook` with `code_updates._mac_app()`
  into /Applications, hub restarted with `launchctl kickstart` (log shows "Ghost Hub 0.3.8"). The first 0.3.8 build
  crashed at launch: the public rebuild set `"plugins": {}` in `app/src-tauri/tauri.conf.json` while `lib.rs` still
  loads the updater plugin. The 0.3.7 `plugins.updater` block is back on `macbook`; with it the app opens and shows
  the bots. Syst4n should check the released 0.3.8 builds, which likely crash the same way. The Hermes 1.0 test
  copy (port 7431) was not touched.
- **Workflow board polish (KHA-84, 10 to 11 Dec 2026, branch `macbook`, pushed, in PR Syst4n/ghost#9).** Contributor's asks
  from OpenBot's board (looked at, not copied). **Right-click** a step: Run step, Run from this step, Copy (⌘C),
  Duplicate (⌘D), Bring to front, Send to back, Lock/Unlock (⇧⌘L), Delete (⌫); the board: Add step, Add a note,
  Paste (⌘V), Select all (⌘A), Fit, Tidy; a line: Delete line. Menu items can show shortcut chips (`MenuItem.keys`).
  Escape now closes only the right-click menu, not the page. **Toolbar** over a single selected step (Show/hide the
  result, Show/hide the settings, Duplicate, Lock, Delete with tooltips), drawn at a fixed size at any zoom; the
  selected step gets a ring in its own colour. Locked steps can't be moved or deleted (`locked` is kept by the hub's
  `clean`). **Menus instead of system drop-downs** on every step (`StepPicker.tsx`, drawn on the page so they stay
  sharp): bots with their avatars, models with provider marks, shape boxes, trigger as By hand / Schedule. Agent and
  Review steps show the bot's face in their header. **Per-step model** on Agent, Review and LLM steps
  (`fields.provider`/`fields.model`, "Bot's own model" = empty): the hub moves the bot's chat onto that model for the
  step and back to the model its chat was on just before (an auto-mode bot may sit on its deep model; falls back to its own model) (`workflows.ask_bot(model=…)`, `set_bot_model(save=False)`, one
  at a time per bot); its setting never changes. LLM steps pass the model to Hermes' `call_llm` (`aux_worker.py`).
  Real run 11 Dec: the default bot answered on gpt-6.1-terra in a step while set to gpt-6-luna, and its setting and
  chat were back on gpt-6-luna afterwards. The Add step menu shows each step's icon.
  **Run from this step**: `/api/workflows/run {id, from}`; the step and everything after it run, earlier steps keep
  the last run's answers, steps off that path are skipped (`Runner.run(start=…)`). **Logos**: 40 marks from
  `@lobehub/icons-static-svg` 1.107.0 (MIT) in `lib/providerLogoData.ts` (generated, unchanged SVGs; trademarks belong
  to their owners), chosen by `lib/providers.ts` (provider for a group, maker for a model: an OpenRouter
  `anthropic/…` model shows Anthropic's mark). Files: `components/workflows/{StepPicker,StepPickers,StepToolbar,
  ProviderLogo,WorkflowNodeCard,WorkflowBoard,MediaFields}.tsx`, `styles/workflowSteps.css`, hub `workflow_engine.py`,
  `workflows.py`, `hermes.py`, `aux_worker.py`. Tests: `app/tests/kha84.test.mjs`,
  `hub/tests/test_workflow_board_kha84.py`. Checked in the demo build (menus, toolbar, duplicate, lock, model menu);
  a real per-step model run on the live hub is the thing to check next.
- **iPhone first launch (KHA-55, 10 Dec 2026, branch `macbook`).** The phone keeps a small snapshot in AsyncStorage
  (`mobile/src/lib/startupCache.ts`, key `ghost.startup.v1`): the bot list and the newest 40 messages of Home's chat
  and of the chat open last. At launch it is drawn at once and the logo goes; the PC's own messages replace it
  (`replaceCached`, no doubled bubbles; read/unread and alerts only follow the PC). Home's chat now loads together
  with the bot list, and the first socket after launch gives up after 4 s instead of 9 s (later ones keep 9 s). The
  snapshot is dropped on Forget, a new pairing and demo mode. Tests: `mobile/tests/startupCache.test.mjs`. Not yet
  tried on a real iPhone: that and a fresh-install timing are the next check (needs Contributor's phone).
- **Linear clean-up (10 Dec 2026).** The redesign issues that shipped in Syst4n's 0.3.8 beta (KHA-65 to KHA-78,
  KHA-80) and KHA-17 (the Hermes 1.0 decision) are Done. Still open and waiting on people: KHA-79 (voice and
  thread approvals on a real iPhone, Contributor), KHA-14 (approval card on a real Windows PC), KHA-83 (Syst4n's released
  0.3.8 builds lack the updater settings), and Syst4n's own issues (KHA-21, 31, 38 to 47).
- **Bots know the Canvas (KHA-40, 10 Dec 2026, branch `macbook`).** Notes v68 add a "Canvas" section
  (`CANVAS_NOTES` in `hub/groove_hub/app.py`): what the page shows, and the optional ```canvas block (`doing:`,
  `result:`, and a small `chart:` bar/line/pie/progress) that `app/src/lib/canvasStory.ts` reads and the chat hides.
  Live hub restarted; all three live bots have v68. Test: `hub/tests/test_canvas_notes_kha40.py`.
- **Native iPhone build installed (KHA-43, 10 Dec 2026, branch `macbook`).** A signed Release build (0.3.8,
  runtime 0.1.4, team JH8L46ZC2Q, bundle `ai.ghostbot.u273e21fc`) with the App Group, the widget (`GhostWidget`)
  and the Share Sheet (`GhostShare`) is on Contributor's iPhone 17 Pro "Poatan", built with
  `mobile/scripts/install-iphone.sh` steps (prebuild --clean, `expo run:ios --device --configuration Release`).
  CocoaPods 1.17 under Ruby 4 crashes without a UTF-8 locale, so the script now sets `LANG`/`LC_ALL`.
  Still to test on the phone (Contributor, later): paste of files, black splash, widget, Share Sheet, Siri (KHA-43);
  voice and thread approvals (KHA-79); fresh-launch speed with the snapshot (KHA-55).
- **Contributor's iPhone test, round 2 (10 Dec 2026, branch `macbook`).** Paste of files, widget, Share Sheet and Siri
  work (KHA-43 Done); voice works. Fixed from his notes, on iPhone, Mac and PC (shared code):
  KHA-85: small talk ("I'm good, how are you?") no longer counts as a question, so the thread doesn't sit in Needs
  you (`isSmallTalk` in `app/src/lib/tasks.ts`); the phone's bot chat now shows its threads as cards where they began
  (`mobile/src/components/ThreadCard.tsx`, `placeThreads`), as the Mac/PC already did.
  KHA-86: the phone loads other chats, Libraries and thread chats only once the first screen is idle, two at a time
  (`mobile/src/lib/idle.ts`, requestIdleCallback; React Native 0.88 removed InteractionManager).
  KHA-87: a mic in the new-thread box (phone and desktop) and in a desktop thread's reply box; Send takes the mic's
  place once you type, in every composer (`app/src/components/DictateMic.tsx`).
  KHA-88: a bot's questions come one at a time with "2/4": Hermes' clarify takes up to 5 questions per call and the
  gateway sends them one by one, so `app/src/lib/askSteps.ts` reads the set size from the clarify step's
  `args.questions`; answered ones fold to one line; every question has a typed-answer box and Skip (empty answer =
  Hermes skip). Written questions (QuestionsCard, the Mac island) step through with Next/Back. ASK_NOTE tells bots
  about the counter, to ask follow-ups with clarify when unsure, and not to ask small talk back. Checked in the demo
  build (`trip` asks a 2-question set). Not tried on a real Windows PC.
  KHA-89: "Don't answer" for a thread or chat that waits on you, never automatic: an X on the row and in the
  long-press / right-click menu of the Threads list. A thread skips its open questions and ends (Done everywhere); a
  bot's own chat just leaves the list on that device (`taskDismiss.ts` in app and mobile).
- **Beta 0.3.8-beta.3 published (10 Dec 2026).** Tag `v0.3.8-beta.3` on `macbook` (a9d71db plus the release-notes commit),
  built by `.github/workflows/release.yml` on Syst4n/ghost: Windows installer, Mac DMGs (Apple silicon and Intel), unsigned
  iPhone IPA and web ZIP, all builds green, marked pre-release. Includes the updater-settings fix (KHA-83) and KHA-85 to
  KHA-89. Versions in the package files stay 0.3.8; only the tag and `.github/release-notes.md` carry the beta number.
  main and PR 9 were not touched and nothing was merged.
- **Chats and threads in sync (KHA-90, 11 Dec 2026).** Contributor: a bot's chat and its threads sometimes did not update at
  all, sometimes late. Causes: (1) a reload asked while the same chat was loading joined that load, which could have read
  Hermes before the answer was saved, so the answer stayed missing until the next event; (2) an event reached a thread
  only if this device had already loaded it with the same live session id, so a thread still loading, or one whose live
  id moved after a hub re-attach, got no reload after its answer; (3) PC only: a reconnect marked every chat not loaded
  but never reloaded the thread on screen, focus refreshed only the bot's own chat, and a refresh skipped not-loaded
  chats. Fix: the hub adds `stored` (the stored session id) to every event (`hermes.py`); `app/src/lib/chatSync.ts`
  (shared with the phone) finds an event's chat by live or stored id through the threads list (`eventChatKey`) and runs
  a reload asked mid-load once more after it (`singleLoads`); the PC reloads the thread on screen after a reconnect and
  on focus. Tests: `app/tests/chatSync.test.mjs`. Probed on the live hub: a resumed thread keeps the same id, so (1) and
  (3) are the everyday causes. Needs the Mac app rebuilt; the phone gets it from the hub's phone update.
