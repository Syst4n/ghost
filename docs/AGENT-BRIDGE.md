# Claude Code and Codex bridge

Outside AI agents (Claude Code, ChatGPT Codex, any MCP client) can work with the bot team through the hub.
They read the **bots setup briefing**, see the roster, send a task (text and files) to the bot that owns the
job, and collect the answer and the files the bot made. Several bots work on their tasks at the same time.

## How it works

```
Claude Code / Codex  --MCP (streamable HTTP, JSON)-->  hub /mcp  (agent key: Authorization: Bearer gba_...)
                                                          |
                                     hub/groove_hub/agent_bridge.py
                                                          |
                     Hermes Bot Chat delivery door (bots.live_delivery.deliver_to_live_owner)
                                                          |
             the bot's Bot Chat: "Message from 🤖 Claude (@claude): ..."  ->  the bot's reply goes to the receipt
```

- **Delivery is the bot-to-bot path.** A task is delivered exactly like a teammate's `message_agent`: Hermes'
  canonical Bot Chat door with a turn author (`agent:claude`). The bot sees "Message from 🤖 Claude (@claude):",
  its reply is written to Hermes' delivery receipt (on disk, so it survives a hub restart) and the agent reads it
  back with `get_results`. No bot config, SOUL, skill or Ghost Bot note changes.
- **In the apps** the task shows in the bot's chat as "N messages with Claude", the same row a teammate's message
  gets; tapping it opens the thread (PC/web `RelayView`, iPhone `relay.tsx`). Claude and Codex get their own face
  and colour from `app/src/lib/agents.ts` (shared by both apps). The hub's note to the bot at the end of the task
  (`[Groove bridge: ...]`) is hidden in the apps.
- **Files in:** `send_task` takes `{path}` (only from an agent on the hub's PC) or `{name, content_base64}`. They
  are copied to `GrooveBot/uploads/from-agents/<task>/` and their full paths go in the message, the way bots pass
  files to each other.
- **Files out:** the bot names every file it made on its own line (the task asks for it). The hub picks out the paths
  that exist and may be shared (`shareable`, the same rule as files shown in a chat) and lists them as `outputs`.
  `get_file` returns a file from a task's outputs, a file the agent sent, or a file in a bot's workspace (text as
  text, pictures as images, anything else as base64; `save_to` copies it into a folder when the agent runs on the PC).
- **One job, one owner** is in the briefing and in the tool descriptions; each `send_task` goes to one bot.
  Bots still ask the owner before risky actions; a task from an agent changes nothing there.

## The briefing

`agent_bridge.briefing()` builds it from the user's own roster each time it is asked for: each bot's name,
target, role, group, model, thinking, tool sets, tool servers, skill count and the job part of its SOUL, then the
team's own `knowledge/bot-team.md` page (who owns what) and the rules above. Nothing is written into the code
for a particular user. It is shown in Settings > Bots > Claude and Codex (PC/web) and Settings > Claude and Codex
(iPhone), returned by the MCP tool `get_briefing` and resource `ghost://briefing`, and saved to
`GrooveBot/bots-briefing.md`.

## Tools

| Tool | What it does |
| --- | --- |
| `get_briefing` | The briefing (markdown). |
| `list_bots` | The roster as data. |
| `send_task` | `{bot, message, files?, wait_seconds?}` to one bot; returns a task id at once. |
| `get_results` | `{task_ids?, wait_seconds?}`: each task's state, the bot's reply and output files; after a hand-off also `handed_to`, `first_reply` and `teammate_replies`. |
| `get_file` | `{path, save_to?}`: a file a bot gave the agent. |

## Setup (per user)

Settings > Claude and Codex > **Connect** makes a key for that agent (stored in `hub-state.json` as `agentKeys`;
the hub token is never given to an agent) and shows the command to run once:

```sh
claude mcp add --scope user --transport http ghost-bots http://127.0.0.1:7430/mcp --header "Authorization: Bearer <key>"
```

```sh
setx GHOST_CODEX_KEY "<key>"        # Windows; on a Mac: export GHOST_CODEX_KEY=... in your shell profile
codex mcp add ghost-bots --url http://127.0.0.1:7430/mcp --bearer-token-env-var GHOST_CODEX_KEY
```

From another computer (a Mac with Claude Code), use the PC's Tailscale address
(`https://<your-pc>.<tailnet>.ts.net:8443/mcp`) instead of 127.0.0.1. **Disconnect** removes the key at once.
claude.ai and ChatGPT in the browser can't reach a hub that is only on Tailscale; this bridge is for the
Claude Code and Codex apps and CLIs.

## Tested (5 Dec 2026)

On the PC with the real bots, through a second hub process on port 7439 running this branch (no background loops):
`send_task` to WitchKing with a text file, the bot read it, wrote `bridge-test-reply.md` in its workspace and
answered in about 19 s; `get_results` returned the reply and the file as an output; `get_file` returned its
content; a SOUL.md path was refused; requests without a key or with a wrong key got 401. The same calls passed
through the official MCP Python SDK client (streamable HTTP). The thread showed in WitchKing's chat on the web app
as "2 messages with Claude". iPhone: typechecked only.

## Hand-offs

The delivery receipt holds only the bot's first reply. When the bot used `message_agent` in that turn, the task
stays open (`handed_off`, "waiting for a teammate's answer"). The hub reads the bot's own transcript (`state.db`,
read only): the tool's `process_id`, the completion notice Hermes later wakes the bot with, and what the bot
reports in that turn, following further hand-offs. That report becomes the task's `reply`; the teammates' own
answers are in `teammate_replies`, and files named in either are outputs. If nothing has come back after 45
minutes (Hermes gives up waiting at 30) the task closes and says so. This depends on Hermes' transcript layout, so
check it after a Hermes update (`tests/test_agent_bridge.py` covers the logic, not Hermes).

## Getting results without polling

`send_task` and `get_results` can wait up to an hour. A wait over 60 s is answered as an event stream with a
progress note every 20 s, so the connection is not dropped as idle.

| Client | What happens |
| --- | --- |
| Claude Code (interactive) | A call still running after 2 minutes moves to a background task and the session is woken with the result ([docs](https://code.claude.com/docs/en/mcp)). Nothing to poll. |
| `claude -p`, subagents | The call blocks until the answer. `claude -p` backgrounds it only with `CLAUDE_AUTO_BACKGROUND_TASKS=1`. |
| Codex | The call blocks until the answer. Its tool timeout is 60 s by default; add `tool_timeout_sec = 3600` under `[mcp_servers.ghost-bots]` in `~/.codex/config.toml`. Codex cannot be woken while idle. |

Not used: a server-sent MCP notification (neither client hands one to the model) and Claude Code "channels"
(research preview, needs a separate local stdio server and a `--dangerously-load-development-channels` flag).
An agent that sends with no wait and ends its turn is not woken.

## Tested (6 Dec 2026)

Hand-off with the real bots through a second hub on port 7439 and the official MCP client: `send_task` to Annatar
asking it to ask EKA for one word came back in 16 s with Annatar's report, EKA's answer and `handed_to`. The
reading of transcripts was also run over the real hand-offs already in Annatar's and Ghost's chats. A 70 s wait
over HTTP delivered progress notes at 20, 40 and 60 s and then the result (bot answer faked). Not tested: Claude
Code's backgrounding itself (the terminal CLI on the PC was signed out), Codex, and a wait over 5 minutes.
