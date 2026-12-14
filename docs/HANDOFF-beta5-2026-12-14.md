# 0.3.8 beta 5 (14 Dec 2026)

Asked: tidy up, include every open draft, ship as a beta for friends, push only to `macbook`.

## What went in

`macbook` before this round: `9e8e41f`. On top of it, merged with `--no-ff` (one merge commit each, so any one can be reverted alone with `git revert -m 1 <merge>`):

| PR | Branch | What |
| --- | --- | --- |
| #10 | fix/kha-106-answer-quality | Live-web questions keep their thinking, every turn knows today's date (KHA-106) |
| #13 | perf/kha-98-notes-on-demand | Job-specific guides load when needed (KHA-98), notes v71 |
| #11 | claude/project-thread-12zmd3 | Close the bot's browser when its turn ends |
| #12 | claude/project-thread-pgw158 | Live task status on working threads (KHA-91) |
| #14 | feat/kha-103-live-activity | Dynamic Island Live Activity (KHA-103), native: needs the new iPhone build |
| #15 | claude/approval-card-detail | Approval cards say what the bot will run and why |

Ported from the private repo's drafts (Ghost-Bot #23 and #25, never merged there):

- Bot tags only for an explicit `@name` (cherry-pick of 261c1ad; one conflict in `app/src/components/Markdown.tsx`, kept `unwrapSources`).
- Bots act on the owner's direct orders without asking again: one Safety line in the hub notes, notes v72.

All merges were clean; NOTES_VERSION ends at 72. No app version change (still 0.3.8, runtimeVersion 0.1.4); the beta number is the tag.

## Tested

- In the cloud only: `scripts/test.sh` with a fresh Hermes main checkout (14 Dec) as the hub's Python: every hub test, every app and iPhone test, and the app type check pass. iPhone type check passes. `cargo` was not run.
- Not tested on a Mac, a PC, an iPhone or with real bots. The release workflow builds the downloads; check its result on the release page.

## Not done

- The private repo `example/private-project` (`rn/iphone`) was not touched. It still lacks beta 3 to beta 5, and `macbook` still lacks the private 0.3.9 iPhone update-check fix and the PC sidebar lag fix.
- `main` of this repo was not touched; PR #9 (macbook -> main) stays open.
