# Handoff: approval cards say what the bot wants (13 Dec 2026)

Branch `claude/approval-card-detail` from `macbook`, draft PR into `macbook`. Not merged, not released.

## What happened

On the Mac, the owner asked Mira Vale (default profile) "Send me a picture of a tree". After three web steps the iPhone
showed "Mira Vale wants to change Ghost Bot's approval settings" with no other detail.

The real call (from `~/GhostHermes/state.db`, message 849, 09:05:09 Mac time; audit.db rows 54 and 56 are the same kind):

```
p='~/GhostHermes/workspace/oak-tree.jpg'; curl -fLsS --max-time 15 -o "$p" 'https://upload.wikimedia.org/.../Oak_tree_quercus_robur.jpg'
  && test -s "$p" && file "$p" && '<hermes venv>/bin/python' '~/.groovebot/tools/tag_image.py' "$p" --title 'Oak tree' --source '...' --note '...'
```

So: download the photo, then write its title and source into it with `tag_image.py`, exactly as the Groove notes tell
bots to. `guard.py` lets a lone `tag_image.py` / `botctl.py` run through, but here it was chained after `curl`, and any
command that mentions `~/.groovebot/tools` and writes counted as "changing the guard". A false alarm: a picture request
should never ask. Hermes' own card only shows `<terminal> (plugin approval rule)`, so the apps had nothing else to show.

## What changed

- `hub/groove_hub/guard.py`
  - `TOOL_INVOKE`: a `python … .groovebot/tools/(botctl|tag_image).py` call anywhere in a command is cut out before the
    "touches Ghost Bot's own files" check. Its arguments stay in, so a hub file as an argument, a redirect or a copy over
    the tool still asks (tests added).
  - The guard summary names what is touched (`GUARD_PARTS`): approval hook, approval settings, action log, bot tools,
    hub files.
  - `_ask` now sends extra lines after the first: `Step:` (what will run, in plain words, `plain_step`), `For:` (Owner's
    message the bot is working on, `owner_ask`, without the hub's notes) and `Command:` (the exact command, secrets
    redacted, 500 chars). The audit row now keeps the command in `detail`.
- `hub/groove_hub/approvals.py` `describe` reads those lines (`step`, `why`, `detail` = command). Old one-line questions
  read as before.
- `hub/groove_hub/notify.py`: the alert body adds "It will … For: …" (240 chars).
- Apps (shared `app/src/lib/approvals.ts`): `approvalReason`, `guardQuestion`, `approvalCommand`. Under the headline
  the cards show "It will …" and "For your message: “…”"; the chat card shows them too and has "Show the exact step"
  for the command. PC: `ApprovalTray`, `NeedsYouCard`, `Cards.tsx` `ApprovalCard`, island. iPhone: `ApprovalTray`,
  `ChatItems` `ApprovalCard`.

## Tested

- `python3 hub/tests/test_guard.py` (77 cases incl. the real tree command, plus card-words checks), `pytest
  hub/tests/test_approvals.py` (15), `node --test app/tests/*.mjs` (180), `tsc --noEmit` in `app` and `mobile`,
  `py_compile`. All in the cloud.
- Read Hermes 1.0's `approval/gate.py` on the Mac: a hook's message is passed on unchanged as the description.
- Not tested: on the Mac hub with a live bot, on the PC, on the iPhone. Needs a hub restart to install the new guard
  copy, and the apps' update to show the new lines (an old app shows the whole multi-line text in the chat card).

## Open

- Bots' prompts were not changed.
