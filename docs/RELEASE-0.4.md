# Ghost Bot 0.4.0: what changed, how it works, how to get it

**For Claude.** Your person runs Ghost Bot and wants this release. Read this whole page first. Work step by step,
check each step before the next, and stop when a step needs your person (a password, a sign-in, a tap on the iPhone,
money). Never put keys or personal details into the repo. This repository is public.

- Release: tag `v0.4.0`, [GitHub Releases](https://github.com/Syst4n/ghost/releases). Code: branches `main` and `macbook`.
- It replaces the betas (0.3.8-beta.14 was never published) and pull request 20.
- Nobody's bots, chats, memory, keys or settings are in the repo. Every install keeps its own.

## 1. Which case are you?

| Your person's install | Do this |
|---|---|
| No Ghost Bot yet (Mac) | [INSTALL-WITH-CLAUDE.md](INSTALL-WITH-CLAUDE.md), then section 3 |
| A full copy of the Mac setup this was built on (Laya, page reader, search, connected apps) | [FRIEND-SETUP.md](FRIEND-SETUP.md), then section 3 |
| Already runs Ghost Bot from this public repo | Section 2, then 3 |
| Runs it from another repository or a fork with its own changes | Section 2, "Own line of work" |
| Windows | Download `-setup.exe` from the release, or update the checkout. Laya: `scripts\install-laya.ps1`, see [WINDOWS-LAYA.md](WINDOWS-LAYA.md) |

## 2. Update an existing install

In the app: **Settings > About Ghost Bot**, then **Download**, **Install** (rebuilds and restarts the hub), then send it to
the iPhone and tap **Update** there. By hand:

```bash
cd ~/GhostBot
git status --short            # local edits? keep them: git stash
git fetch origin --tags
git merge origin/macbook      # or origin/main, the same commit at this release
cd app && pnpm install --frozen-lockfile && pnpm build && cd ..
launchctl kickstart -k gui/$(id -u)/bot.groove.hub
```

Then build the Mac app (`cd app && pnpm tauri build --config src-tauri/tauri.macos.conf.json`) and the iPhone app
(`cd mobile && npm ci && npm run iphone`). This release changes native iPhone code, so use a cable build once.
Run builds when the bots are idle: a full-power build can starve the hub, and bots and routines then look empty.

**Check:** Settings > About Ghost Bot shows 0.4.0 on the computer and on the iPhone.

**Own line of work.** Don't force anything and don't push without your person's yes. Make a branch, run
`git fetch https://github.com/Syst4n/ghost.git --tags` and `git merge v0.4.0`, settle clashes keeping their own
features, then run `bash scripts/test.sh` before installing.

## 3. Turn on the new parts

Each is optional. Details for the first four are in [FRIEND-UPDATE-2026-12-20.md](FRIEND-UPDATE-2026-12-20.md).

1. **Search and page reading** (research needs them): FRIEND-SETUP Steps 5 and 6.
2. **Laya**, the local model that helps pick the bot: FRIEND-SETUP Step 7 (`scripts/mac/install-laya-agent.sh`).
3. **The bot team** from the job cards in `bots/cards`. The first command only shows the plan:
   ```bash
   PY=~/GhostHermes/hermes-agent/venv/bin/python     # or your Hermes home
   $PY scripts/bots/build_bots.py
   $PY scripts/bots/build_bots.py --apply            # ask your person first: it creates and updates bots
   ```
   Never add `--remove-others` or `--reset-default` unless your person asks: they delete bots or memory.
   The cards' own schedules (06:00 briefing, 19:30 study reading, 20:00 review) are a separate step. For another
   time zone than this computer's, first put `timezone: Europe/Paris` (yours) in `bots/mine.local.yaml`.
   ```bash
   $PY scripts/bots/schedules.py                     # shows the plan
   $PY scripts/bots/schedules.py --apply             # ask first: these run every day and use ChatGPT allowance
   ```
   Both scripts expect the Mac's folders. On Windows, make bots and routines in the app (section 4).
4. **Buyer** (Mac only): its own Bitwarden account on the EU server, a low-balance card, then
   `scripts/mac/buyer-keychain-setup.sh`, which your person runs in their own Terminal.
5. **Pick bots by topic:** Settings > Routing, switch **Trial mode** off once the bots have jobs. Until then the
   router only logs what it would have picked.
6. **Google Calendar and other apps** go through Composio (FRIEND-SETUP Step 8). **WHOOP** for Coach: your person
   makes a developer app at developer.whoop.com with the redirect URL exactly
   `http://localhost:7430/api/whoop/callback`, writes `WHOOP_CLIENT_ID` and `WHOOP_CLIENT_SECRET` into
   `whoop.env` in the hub's state folder (`~/Library/Application Support/GrooveBot` on a Mac), and opens
   http://localhost:7430/api/whoop/connect on that computer. It is read only.

## 4. How it works, and how your person uses it

- **One front door.** A message to the router (called Sauron) goes to the bot whose job it is, in its own thread.
  A bot that gets another bot's job hands it over by itself. **Change bot** on a thread corrects a wrong pick, and
  the router learns from it. "Close the thread" ends it.
- **Mac Ask box** (the shortcut) goes through the same router and shows which bot will answer while you type.
- **Small things** are answered by the bot you asked. Health, medicine, buying and paying always go to their bot.
- **Teams** (`bots/teams.yaml`): Command (El Cucuy, Planner), Training (Coach, Chef), School (Librarian, Study
  Planner, Recall), Learn (Mentor, Researcher, Advisor), Content (Strategist, Writer), Shopping (Buyer).
  Rename or change any of them: they are starting points.
- **Bot creator** (Mac, PC, web): **+ > New bot** in the bot list. Write one sentence about the job. Ghost Bot says
  if a bot already does it, asks up to three questions, then shows a job card you can edit: name, title, job,
  example messages, group, schedule and how it works. The card is tested against the other bots, so the new one
  doesn't take their messages. Nothing exists until **Create bot**. **Fill in the form yourself** skips all that;
  the iPhone has only the plain form. Bots made here belong to this install and are never written to the repo.
- **Team creator:** a team is a group in the bot list. **Add group** is at the end of the list. Right-click a group
  or press its ⋯ (hold it on the iPhone) to rename or delete it. Deleting a group deletes no bot: they go to
  Unassigned. Put a bot in a group with **Move to**. The ready-made team above comes from `bots/cards` and
  `bots/teams.yaml` through `build_bots.py` (section 3).
- **Routine creator:** **Routines > New routine**. Write one sentence, such as "every weekday at 7 tell me the
  weather". Ghost Bot suggests the name, bot, time and model, and nothing runs until **Create**. The same page (Mac,
  web, iPhone) lists every scheduled job of every bot: run now, edit, move to another bot, delete. A routine can't
  buy, pay or send. Scheduled jobs need the computer awake and online.
- **Research.** "What's best", "should I", health, money, safety and buying are researched and checked against the
  pages they cite. Plain facts and prices get a quick look-up. "go deep" or "quick" decides it yourself. Careful
  shopping research uses a noticeable part of the ChatGPT allowance.
- **Buying.** Another bot picks, only the Buyer pays. It asks which address every order, shows one card with the
  total, and pays only after your OK. Limits start at 50 EUR per purchase and 150 EUR per month
  (Settings > Buyer).
- **Approvals.** Bots ask before they send, post, buy, pay, delete or message anyone.
- **Bot's browser:** watch it live from the chat and take over.
- **iPhone:** threads with swipe, pin and hold, a new Dynamic Island, last known bots and routines at once, and
  smoother movement throughout.
- **Memory.** Each bot learns its own user from the chats. It stays on that computer.

## 5. What was fixed

- **Empty lists:** bots and routines show the last known list at once, also when the hub is busy.
- **iPhone taps and speed:** the first tap after going back was often missed; opening, scrolling and typing are
  faster, and the app rests when it is hidden.
- **Wrong bot picked:** better examples per bot, questions about how something works go to the Researcher, and
  **Change bot** now teaches the router.
- **Connected apps:** a bot uses the connection that works, and a needed sign-in shows as a card, not hidden.
- **Page reader:** it has its own browser and repairs itself after a crash.
- **Approval cards** are answered in the thread that raised them, and "close the thread" closes it.
- **Routines** show why a run failed.
- **Buyer:** fewer cards for only looking at a page, and other bots can no longer reach the payment tools.
- **Allowance:** research that is not about buying uses far less of the ChatGPT allowance than the first version.

## 6. Known gaps

- The Buyer's pay card has not been tried with a real purchase. Watch the first one.
- Some shops lose the decimal in a price, and a page can come back empty.
- The desktop apps on the release page are ad-hoc signed (Windows unsigned), and the IPA is unsigned.
- A free Apple signature makes the iPhone app stop opening after 7 days: run `npm run iphone` again.
- If the iPhone shows old lists, check that Tailscale is running on the computer.

## 7. When something breaks

- Hub log: `~/Library/Application Support/GrooveBot/hub.log.out`. Restart the hub with the `launchctl` line above.
- Back to before: `git log --oneline` shows the merge; `git reset --hard ORIG_HEAD` right after a merge undoes it
  (only when there are no local edits to lose), then rebuild and restart.
- Tests: `bash scripts/test.sh`. Don't change the version number in your own fixes, and send them as a pull request.
