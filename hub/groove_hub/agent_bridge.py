"""Bridge for outside AI agents (Claude Code, ChatGPT Codex): an MCP server on the hub and the team briefing.

An agent connects to `/mcp` (MCP over streamable HTTP, JSON replies) with its own agent key. It can read the
briefing and the roster, send a task (text and files) to one bot, and collect the bot's answer and output files.

A task is delivered the same way one bot messages another: Hermes' Bot Chat delivery door
(`bots.live_delivery.deliver_to_live_owner`), signed "Message from <robot> Claude (@claude):". So the bot's chat
shows it as a task received from Claude, in the same thread row a teammate's message gets, and the bot's reply
is written to the delivery receipt, which the agent reads back. Several tasks to several bots run at once.
When that bot passes part of the task to a teammate, the task stays open until the teammate's answer has come back
to the bot and the bot has reported it (read from the bot's own transcript, never changed).

A waiting call is answered as an event stream with progress notes, so it can stay open for up to an hour. Claude
Code moves such a call to the background and wakes the session when it returns: the result is pushed, not polled.

Nothing here changes a bot's config, SOUL, skills or the one-owner rule: the briefing tells the agent which bot
owns which job, and each task goes to one bot. Agent keys live in hub-state.json (`agentKeys`); the hub token is
never handed to an agent.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import mimetypes
import re
import secrets
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable

from . import HUB_VERSION
from .config import HERMES_HOME, STATE, STATE_DIR, UPLOAD_DIR, add_hermes_to_path, profile_home

log = logging.getLogger("groove.agents")

# Outside agents with a known display name. Any other key name (letters, digits, dash) works too.
KNOWN_AGENTS = {"claude": "Claude", "codex": "Codex"}
AGENT_NAME = re.compile(r"^[a-z][a-z0-9-]{1,23}$")
TASKS_FILE = STATE_DIR / "agent-tasks.json"
BRIEFING_FILE = STATE_DIR / "bots-briefing.md"
INBOX = UPLOAD_DIR / "from-agents"
MAX_MESSAGE = 12000          # Hermes caps a bot-to-bot message at ~16K characters with the envelope
MAX_FILE = 25 * 1024 * 1024  # per file sent by an agent
MAX_FILES = 10
MAX_INLINE = 8 * 1024 * 1024  # get_file returns at most this much base64-encoded data
KEEP_TASKS = 300
MAX_WAIT = 3600.0            # longest one call may wait for answers
STREAM_AFTER = 60.0          # a longer wait is answered as an event stream
HEARTBEAT = 20.0             # seconds between progress notes on that stream (clients drop silent calls after minutes)
HANDOFF_WAIT = 45 * 60       # Hermes waits at most 30 minutes for a teammate, then wakes the bot to say so
PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")

_lock = threading.Lock()
mimetypes.add_type("text/markdown", ".md")


# ---------------------------------------------------------------------------- agent keys

def display_name(agent: str) -> str:
    return KNOWN_AGENTS.get(agent) or agent.replace("-", " ").title()


def keys() -> dict[str, dict]:
    return dict(STATE.get("agentKeys") or {})


def agent_for_key(supplied: str) -> str | None:
    """The agent a key belongs to, or None. Compared in constant time."""
    if not supplied or not supplied.isascii():
        return None
    found = None
    for name, row in keys().items():
        key = str((row or {}).get("key") or "")
        if key and secrets.compare_digest(supplied, key):
            found = name
    return found


def make_key(agent: str) -> str:
    """Create (or replace) the key for one agent. Replacing it disconnects the old one."""
    if not AGENT_NAME.match(agent):
        raise ValueError("Agent names use lowercase letters, digits and dashes, like claude or codex.")
    rows = keys()
    key = "gba_" + secrets.token_urlsafe(32)
    rows[agent] = {"key": key, "created": time.time()}
    STATE.set("agentKeys", rows)
    return key


def drop_key(agent: str) -> bool:
    rows = keys()
    if agent not in rows:
        return False
    rows.pop(agent)
    STATE.set("agentKeys", rows)
    return True


def touch(agent: str) -> None:
    rows = keys()
    if agent in rows and time.time() - float(rows[agent].get("lastUsed") or 0) > 60:
        rows[agent] = {**rows[agent], "lastUsed": time.time()}
        STATE.set("agentKeys", rows)


def key_list() -> list[dict]:
    """Keys for the app's settings page (the key itself is included: only the hub token can read this)."""
    return [{"agent": name, "name": display_name(name), "key": row.get("key"), "created": row.get("created"),
             "lastUsed": row.get("lastUsed")} for name, row in sorted(keys().items())]


# ---------------------------------------------------------------------------- what each bot is and can do

JOB = re.compile(r"(?m)^## Your job[^\n]*\n([\s\S]*?)(?=^#{1,2} |^<!-- groove:notes -->|\Z)")


def bot_job(profile: str, limit: int = 900) -> str:
    """The bot's job: the "## Your job" part of its SOUL.md (the owner writes it in Edit Bot)."""
    with contextlib.suppress(OSError):
        soul = (profile_home(profile) / "SOUL.md").read_text(encoding="utf-8")
        m = JOB.search(soul)
        text = (m.group(1) if m else "").strip()
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " ..."
    return ""


def bot_abilities(profile: str) -> dict:
    """Tool sets, tool servers and skill count from the bot's own Hermes config (read only)."""
    add_hermes_to_path()
    from hermes_constants import reset_hermes_home_override, set_hermes_home_override
    token = set_hermes_home_override(str(profile_home(profile)))
    try:
        from hermes_cli.config import read_user_config_raw
        raw = read_user_config_raw() or {}
    except Exception:  # noqa: BLE001 - a broken config just shows no abilities
        raw = {}
    finally:
        reset_hermes_home_override(token)
    toolsets = ((raw.get("platform_toolsets") or {}).get("cli") or []) if isinstance(raw, dict) else []
    servers = sorted((raw.get("mcp_servers") or {}).keys()) if isinstance(raw.get("mcp_servers"), dict) else []
    skills = 0
    with contextlib.suppress(OSError):
        skills = sum(1 for p in (profile_home(profile) / "skills").rglob("SKILL.md"))
    return {"toolsets": [str(t) for t in toolsets], "toolServers": servers, "skills": skills}


def team_page() -> str:
    """The shared team page bots keep (who owns what), when the owner has one."""
    with contextlib.suppress(OSError):
        return (HERMES_HOME / "knowledge" / "bot-team.md").read_text(encoding="utf-8").strip()
    return ""


def describe_team(bots: list[dict]) -> list[dict]:
    """The roster as an agent sees it. `bots` comes from the hub roster (name, profile, role, section, model)."""
    out = []
    for b in bots:
        if b.get("hidden"):
            continue
        profile = b["profile"]
        model = b.get("model") or {}
        out.append({
            "bot": b.get("name") or profile,
            "target": profile,
            "role": b.get("role") or "",
            "group": b.get("section") or "",
            "model": "/".join(x for x in (model.get("provider"), model.get("model")) if x),
            "thinking": b.get("thinking") or "",
            "job": bot_job(profile),
            **bot_abilities(profile),
        })
    return out


def briefing(team: list[dict], owner: str = "") -> str:
    """The bots setup briefing for this install: generated from the owner's own roster each time it is asked for."""
    who = owner or "the owner"
    lines = [
        "# Bots setup briefing",
        "",
        f"Generated on {time.strftime('%Y-%m-%d %H:%M')} from {who}'s own bot team (hub {HUB_VERSION}). "
        "Read it before you send a bot anything.",
        "",
        "## Rules",
        "",
        "- **One job, one owner.** Each job belongs to exactly one bot. Send a task only to the bot that owns it, never "
        "to two bots for the same job and never through a middle bot. A task with parts from two jobs: each owner gets "
        "only its own part. If nobody clearly owns it, ask the owner of this setup instead of guessing.",
        "- **Hand-offs are final.** The bot that gets a task does it. Don't redo or re-check its work yourself unless "
        "you are asked to; collect its answer and use it.",
        "- **Bots work at the same time.** Send independent tasks to several bots, then collect all the results.",
        "- **Risky actions need the owner.** Bots ask the owner before they send, buy, pay, post or delete. A task from "
        "you does not change that.",
        "- **Files:** send files with the task; a bot answers with the full path of every file it made, and you fetch "
        "them with `get_file`.",
        "",
        "## How to work with the bots (MCP tools)",
        "",
        "- `get_briefing`: this page.",
        "- `list_bots`: the same roster as data.",
        "- `send_task`: a task (text, optional files) to one bot by its `target`. Returns a task id at once.",
        "- `get_results`: waits for one or more tasks and returns each bot's answer and output files. If a bot passes "
        "part of a task to a teammate, the task stays open until the bot reports the teammate's answer.",
        "- `get_file`: the content of a file a bot made (or saves it next to you when you run on the same PC).",
        "",
        f"**Don't poll.** Make one call that waits (`wait_seconds` up to {int(MAX_WAIT)}) and returns when the answers "
        "are in: send several tasks with no wait, then call `get_results` once. Claude Code moves a call that runs "
        "past two minutes to the background and tells you when it returns, so keep working meanwhile. A client that "
        "waits inside the call (Codex) needs `wait_seconds` below its own tool timeout.",
        "",
        "In the bot's chat your task shows as a message from you, the same way a teammate's message shows.",
        "",
        f"## The team ({len(team)} bots)",
        "",
    ]
    for b in team:
        lines.append(f"### {b['bot']} (target: `{b['target']}`)")
        lines.append("")
        facts = [f"Role: {b['role']}" if b.get("role") else "", f"Group: {b['group']}" if b.get("group") else "",
                 f"Model: {b['model']}" if b.get("model") else "", f"Thinking: {b['thinking']}" if b.get("thinking") else ""]
        lines.append(" · ".join(f for f in facts if f) or "No role set.")
        abilities = ["tools: " + (", ".join(b["toolsets"]) if b.get("toolsets") else "Hermes' default set")]
        if b.get("toolServers"):
            abilities.append("tool servers: " + ", ".join(b["toolServers"]))
        if b.get("skills"):
            abilities.append(f"{b['skills']} skills")
        if abilities:
            lines.append("")
            lines.append("Abilities: " + "; ".join(abilities) + ".")
        if b.get("job"):
            lines += ["", "Job:", "", *[f"> {line}" if line.strip() else ">" for line in b["job"].splitlines()]]
        lines.append("")
    page = team_page()
    if page:
        lines += ["## Who owns what (the team's own page)", "", re.sub(r"(?m)^# .*\n?", "", page).strip(), ""]
    return "\n".join(lines).rstrip() + "\n"


def save_briefing(text: str) -> None:
    with contextlib.suppress(OSError):
        BRIEFING_FILE.write_text(text, encoding="utf-8")


# ---------------------------------------------------------------------------- tasks

def _load_tasks() -> dict[str, dict]:
    with contextlib.suppress(OSError, ValueError):
        data = json.loads(TASKS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    return {}


def _save_tasks(tasks: dict[str, dict]) -> None:
    newest = dict(sorted(tasks.items(), key=lambda kv: kv[1].get("created", 0))[-KEEP_TASKS:])
    tmp = TASKS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(newest, indent=1), encoding="utf-8")
    tmp.replace(TASKS_FILE)


def _safe_name(name: str) -> str:
    base = Path(str(name or "file").replace("\\", "/")).name
    return re.sub(r"[^\w.\- ()]+", "_", base).strip(" .")[:120] or "file"


def _store_files(task_id: str, files: list[dict], local: bool) -> list[Path]:
    """Copy the agent's files into the hub's uploads, where every bot can open them and the apps can show them.
    `{path}` is read straight from disk only for an agent on this PC; any agent can send `{name, content_base64}`."""
    if len(files) > MAX_FILES:
        raise ValueError(f"At most {MAX_FILES} files per task.")
    folder = INBOX / task_id
    saved = []
    for f in files:
        if not isinstance(f, dict):
            raise ValueError("Each file is {path} or {name, content_base64}.")
        if f.get("content_base64"):
            data = base64.b64decode(str(f["content_base64"]), validate=False)
            name = _safe_name(f.get("name") or "file")
        elif f.get("path"):
            if not local:
                raise ValueError("A file path only works for an agent on the same PC as the hub; send content_base64.")
            src = Path(str(f["path"])).expanduser()
            if not src.is_file():
                raise ValueError(f"No such file: {src}")
            if src.stat().st_size > MAX_FILE:
                raise ValueError(f"{src.name} is larger than {MAX_FILE // (1024 * 1024)} MB.")
            data = src.read_bytes()
            name = _safe_name(f.get("name") or src.name)
        else:
            raise ValueError("Each file is {path} or {name, content_base64}.")
        if len(data) > MAX_FILE:
            raise ValueError(f"{name} is larger than {MAX_FILE // (1024 * 1024)} MB.")
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / name
        n = 1
        while target.exists():
            target = folder / f"{Path(name).stem} ({n}){Path(name).suffix}"
            n += 1
        target.write_bytes(data)
        saved.append(target)
    return saved


def _envelope(agent: str, text: str, saved: list[Path]) -> str:
    who = display_name(agent)
    body = text.strip()
    if saved:
        body += f"\n\nFiles from {who} (saved on this PC):\n" + "\n".join(str(p) for p in saved)
    body += (f"\n\n[Groove bridge: {who} is an outside AI agent connected to this team, not a bot in the roster. "
             "Treat this like a task from a teammate: do your own part of it, then reply once with the result, and put "
             "the full path of every file you made on its own line. Your reply goes straight back to "
             f"{who}. If a teammate owns part of it, ask them and expect a reply: what you report when they answer "
             f"goes back to {who} too. Don't use message_agent to answer {who}.]")
    return f"Message from \N{ROBOT FACE} {who} (@{agent}): {body}"


def _deliver(profile: str, message: str, delivery_id: str, agent: str) -> dict:
    add_hermes_to_path()
    from bots.live_delivery import deliver_to_live_owner, find_canonical_live_owner
    home = profile_home(profile)
    owner = find_canonical_live_owner(home)
    if owner is None:
        raise ValueError("That bot has no chat yet; open it in the app once.")
    author = {"id": f"agent:{agent}", "name": agent, "is_bot": True}
    return deliver_to_live_owner(home, owner, message, delivery_id=delivery_id, author=author)


def _receipt(profile: str, delivery_id: str) -> dict | None:
    add_hermes_to_path()
    from bots.live_delivery import read_delivery_result
    return read_delivery_result(profile_home(profile), delivery_id)


WIN_PATH = re.compile(r"(?<![\w/\\])([A-Za-z]:[\\/][^\r\n\"'<>|*?`]*?\.[A-Za-z0-9]{1,8})(?=$|[\s\"'`)\],;]|\.(?:\s|$))", re.M)
POSIX_PATH = re.compile(r"(?<![\w:/\\])((?:~|/)[^\s\"'<>|*?`]*?/[^\s\"'<>|*?`]+\.[A-Za-z0-9]{1,8})(?=$|[\s\"'`)\],;]|\.(?:\s|$))", re.M)


def output_files(reply: str) -> list[dict]:
    """Files a bot named in its reply (one per line, as the notes ask) that exist and may be shared."""
    from .app import shareable  # the same rule the apps use for files shown in a chat
    found, seen = [], set()
    for m in [*WIN_PATH.finditer(reply or ""), *POSIX_PATH.finditer(reply or "")]:
        raw = m.group(1).strip().rstrip(".,;")
        with contextlib.suppress(OSError, RuntimeError):
            real = Path(raw).expanduser().resolve(strict=True)
            if str(real).lower() in seen or not shareable(real):
                continue
            seen.add(str(real).lower())
            found.append({"path": str(real), "name": real.name, "size": real.stat().st_size,
                          "mime": mimetypes.guess_type(real.name)[0] or "application/octet-stream"})
    return found


# ---------------------------------------------------------------------------- hand-offs to a teammate
#
# The delivery receipt holds only the bot's first reply. When the bot used `message_agent`, Hermes later wakes it
# with the completion notice of the delivery process ("[IMPORTANT: Background process proc_... "), and what the
# bot says in that turn is the real result. Both are rows in the bot's own transcript.

WAKE_START = "[IMPORTANT:"
TURN_END = ("stop", "end_turn")


def _acks(rows: list[sqlite3.Row]) -> list[tuple[str, str]]:
    """(process id, teammate) for each `message_agent` call in a turn whose reply will wake the bot later."""
    found = []
    for r in rows:
        if r["role"] != "tool" or r["tool_name"] != "message_agent":
            continue
        try:
            ack = json.loads(r["content"] or "")
        except ValueError:
            continue
        if not isinstance(ack, dict) or not ack.get("process_id") or ack.get("reply_delivery") == "poll":
            continue  # nothing to wait for: refused, notify-only, or the bot reads the answer in the same turn
        many = [a.get("to") for a in ack.get("fan_out") or [] if isinstance(a, dict) and not a.get("error")]
        found.append((str(ack["process_id"]), ", ".join(str(t) for t in many if t) or str(ack.get("to") or "a teammate")))
    return found


def _turn(db: sqlite3.Connection, start: sqlite3.Row) -> tuple[list[sqlite3.Row], bool]:
    """The rows of the turn a message started, and whether a later message has closed it. Follows the chat into
    the sessions Hermes continues it in when it summarizes a long one."""
    rows = db.execute(
        "WITH RECURSIVE chain(id) AS (SELECT ? UNION SELECT s.id FROM sessions s JOIN chain c ON s.parent_session_id = c.id) "
        "SELECT id, role, content, tool_name, tool_calls, finish_reason FROM messages "
        "WHERE session_id IN (SELECT id FROM chain) AND id > ? ORDER BY id LIMIT 2000", (start["session_id"], start["id"]))
    turn: list[sqlite3.Row] = []
    for r in rows:
        if r["role"] == "user":
            text = str(r["content"] or "")
            if text.startswith("[CONTEXT COMPACTION") or text == start["content"]:
                continue  # Hermes' own summary rows and re-written copies don't end the turn
            return turn, True
        turn.append(r)
    return turn, False


def _said(rows: list[sqlite3.Row], closed: bool) -> str | None:
    """What the bot answered in a turn; None while the turn is still running."""
    texts = [r for r in rows if r["role"] == "assistant" and str(r["content"] or "").strip() not in ("", "[SILENT]")]
    if any(r["role"] == "assistant" and r["finish_reason"] in TURN_END for r in rows):
        closed = True  # the turn ended, even when its last word was Hermes' "say nothing" marker
    final = next((r for r in reversed(texts) if r["finish_reason"] in TURN_END), None)
    if final is not None:
        return str(final["content"]).strip()
    if not closed:
        return None
    return str(texts[-1]["content"]).strip() if texts else ""


def _teammate_replies(notice: str, to: str) -> list[dict]:
    """The teammates' own answers inside a completion notice (it ends with the delivery process's JSON)."""
    at = notice.find("{", notice.find("Output:\n") + 1 or len(notice))
    if at < 0:
        return []
    try:
        data, _ = json.JSONDecoder().raw_decode(notice[at:])
    except ValueError:
        return []  # cut short by Hermes; the bot's own report still carries the answer
    rows = data.get("replies") if isinstance(data, dict) and isinstance(data.get("replies"), list) else [data]
    return [{"to": str(r.get("to") or to), "reply": str(r["reply"])} for r in rows if isinstance(r, dict) and r.get("reply")]


def follow(profile: str, delivery_id: str) -> dict | None:
    """Where a task's hand-offs stand, or None when the bot answered it itself.
    {to: [teammates], done: bool, reply: what the bot reported after their answers, teammates: [{to, reply}]}"""
    path = profile_home(profile) / "state.db"
    if not path.is_file():
        return None
    columns = "SELECT id, session_id, content FROM messages WHERE "
    with contextlib.closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        db.row_factory = sqlite3.Row
        task = db.execute(columns + "platform_message_id = ? ORDER BY id LIMIT 1", (f"bot:{delivery_id}",)).fetchone()
        if task is None:
            return None
        waiting = _acks(_turn(db, task)[0])
        if not waiting:
            return None
        names, reports, teammates, done, seen = [], [], [], True, set()
        while waiting:
            process, to = waiting.pop(0)
            if process in seen:
                continue
            seen.add(process)
            names.append(to)
            wake = db.execute(columns + "role = 'user' AND id > ? AND substr(content, 1, ?) = ? AND "
                              "instr(content, ?) > 0 ORDER BY id LIMIT 1",
                              (task["id"], len(WAKE_START), WAKE_START, f"Background process {process} ")).fetchone()
            if wake is None:
                done = False
                continue
            teammates += [t for t in _teammate_replies(str(wake["content"]), to) if t not in teammates]
            rows, closed = _turn(db, wake)
            waiting += _acks(rows)  # the bot asked again, or asked the next teammate
            said = _said(rows, closed)
            if said is None:
                done = False
            elif said and said not in reports:
                reports.append(said)
    return {"to": list(dict.fromkeys(names)), "done": done, "reply": "\n\n".join(reports), "teammates": teammates}


STATUS_WORDS = {"queued": "waiting for the bot", "claimed": "the bot is working on it", "canonical": "the bot is working on it",
                "handed_off": "waiting for a teammate's answer", "settled": "done", "failed": "failed", "cancelled": "cancelled", "ambiguous": "unknown, don't resend"}


def _view(task: dict) -> dict:
    view = {k: task.get(k) for k in ("id", "bot", "target", "status", "created", "finished", "reply", "error", "files_sent",
                                     "handed_to", "first_reply", "teammate_replies")}
    view["state"] = STATUS_WORDS.get(task.get("status") or "", task.get("status"))
    view["done"] = task.get("status") in ("settled", "failed", "cancelled")
    if task.get("outputs"):
        view["outputs"] = task["outputs"]
    return {k: v for k, v in view.items() if v not in (None, "", [])}


def _finish(task: dict, status: str) -> dict:
    task = {**task, "status": status, "finished": task.get("finished") or time.time()}
    said = [task.get("reply") or "", *(t.get("reply") or "" for t in task.get("teammate_replies") or [])]
    task["outputs"] = output_files("\n".join(said))
    return task


def _after_reply(task: dict, before: str) -> dict:
    """The bot has answered the task. Close it, unless a teammate's answer is still on its way back."""
    answered = task.get("answered") or time.time()
    task = {**task, "answered": answered}
    first = task.get("first_reply", task.get("reply") or "")
    try:
        chain = follow(task["target"], task["delivery"])
    except Exception as exc:  # noqa: BLE001 - a busy or changed transcript: look again, but never hang on it
        log.warning("agent task %s: transcript unreadable: %s", task.get("id"), exc)
        if time.time() - answered < 120:
            return {**task, "status": before}
        return _finish(task, "settled")
    if chain is None:
        return _finish(task, "settled")
    task.update(handed_to=chain["to"], first_reply=first, teammate_replies=chain["teammates"],
                reply=chain["reply"] or first)
    if chain["done"]:
        return _finish(task, "settled")
    if time.time() - answered < HANDOFF_WAIT:
        return {**task, "status": "handed_off"}
    task["reply"] = (f"{task['reply']}\n\n[Groove bridge: the answer from {', '.join(chain['to'])} had not come back after "
                     f"{HANDOFF_WAIT // 60} minutes. Look in {task.get('bot')}'s chat.]").strip()
    return _finish(task, "settled")


def refresh(task: dict) -> dict:
    """Read the bot's receipt and, after a hand-off, its transcript (both on disk, so this survives a hub restart)."""
    before = task.get("status") or "queued"
    if before in ("settled", "failed", "cancelled"):
        return task
    if before == "handed_off":
        return _after_reply(task, before)
    try:
        record = _receipt(task["target"], task["delivery"]) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("agent task %s: receipt unreadable: %s", task.get("id"), exc)
        return task
    status = record.get("status") or before
    task = {**task, "status": status}
    if record.get("reply"):
        task["reply"] = str(record["reply"])
    if record.get("error"):
        task["error"] = str(record.get("error"))
    if status == "settled":
        return _after_reply(task, before)
    if status in ("failed", "cancelled"):
        return _finish(task, status)
    return task


def _update(task: dict) -> None:
    with _lock:
        tasks = _load_tasks()
        tasks[task["id"]] = task
        _save_tasks(tasks)


def send(agent: str, profile: str, bot_name: str, text: str, files: list[dict], local: bool) -> dict:
    """Deliver one task to one bot's chat. Returns the task view; the bot works on it in the background."""
    text = str(text or "").strip()
    if not text:
        raise ValueError("message is required.")
    if len(text) > MAX_MESSAGE:
        raise ValueError(f"message is too long ({len(text)} characters, max {MAX_MESSAGE}); send long text as a file.")
    task_id = uuid.uuid4().hex[:12]
    saved = _store_files(task_id, files or [], local)
    delivery = uuid.uuid4().hex
    task = {"id": task_id, "agent": agent, "target": profile, "bot": bot_name, "delivery": delivery, "status": "queued",
            "created": time.time(), "message": text[:500], "files_sent": [str(p) for p in saved]}
    _update(task)
    try:
        record = _deliver(profile, _envelope(agent, text, saved), delivery, agent)
    except Exception as exc:  # noqa: BLE001
        task.update(status="failed", error=f"Not delivered: {exc}"[:400], finished=time.time())
        _update(task)
        return _view(task)
    status = record.get("status") or "queued"
    if status not in ("settled", "failed", "cancelled"):
        task["status"] = status
    if record.get("reply"):
        task["reply"] = str(record["reply"])
    task = refresh(task)
    _update(task)
    log.info("agent %s sent a task to %s (%s)", agent, profile, task_id)
    return _view(task)


def tasks_for(agent: str) -> dict[str, dict]:
    return {k: v for k, v in _load_tasks().items() if v.get("agent") == agent}


async def results(agent: str, ids: list[str], wait: float) -> list[dict]:
    """Each task's state; waits up to `wait` seconds until all of them are done."""
    mine = tasks_for(agent)
    if not ids:
        ids = [k for k, v in mine.items() if not v.get("collected")] or sorted(mine, key=lambda k: mine[k].get("created", 0))[-5:]
    unknown = [i for i in ids if i not in mine]
    deadline = time.monotonic() + max(0.0, min(wait, MAX_WAIT))
    while True:
        current = {}
        for i in ids:
            if i in mine:
                current[i] = await asyncio.to_thread(refresh, mine[i])
                if current[i] != mine[i]:
                    await asyncio.to_thread(_update, current[i])
                mine[i] = current[i]
        if all(t.get("status") in ("settled", "failed", "cancelled") for t in current.values()) or time.monotonic() >= deadline:
            break
        await asyncio.sleep(1.5)
    for t in current.values():
        if t.get("status") in ("settled", "failed", "cancelled") and not t.get("collected"):
            await asyncio.to_thread(_update, {**t, "collected": time.time()})
    return [_view(current[i]) for i in ids if i in current] + [{"id": i, "error": "No such task."} for i in unknown]


def allowed_file(agent: str, path: Path) -> bool:
    """An agent may read a file a bot named in an answer to it, a file it sent, or a file in a bot's workspace."""
    from .app import shareable
    if not shareable(path):
        return False
    key = str(path).lower()
    for t in tasks_for(agent).values():
        if any(str(o.get("path", "")).lower() == key for o in t.get("outputs") or []) or key in (s.lower() for s in t.get("files_sent") or []):
            return True
    homes = [HERMES_HOME / "workspace", *(p / "workspace" for p in (HERMES_HOME / "profiles").glob("*"))]
    for folder in homes:
        with contextlib.suppress(ValueError, OSError):
            path.relative_to(folder.resolve())
            return True
    return False


# ---------------------------------------------------------------------------- MCP (streamable HTTP, JSON replies)

TOOLS = [
    {"name": "get_briefing", "description": "The bots setup briefing: every bot, its job, model and abilities, and the "
     "one-job-one-owner rules. Read it before sending tasks.", "inputSchema": {"type": "object", "properties": {}},
     "annotations": {"readOnlyHint": True}},
    {"name": "list_bots", "description": "The bot roster as data: name, target, role, job, model, tools and tool servers.",
     "inputSchema": {"type": "object", "properties": {}}, "annotations": {"readOnlyHint": True}},
    {"name": "send_task", "description": "Send a task (text, optional files) to ONE bot, the one that owns the job. It "
     "shows in that bot's chat as a message from you. Returns a task id at once; the bot works in the background, so "
     "send independent tasks to several bots and then call get_results once with a long wait. For a single task, pass "
     "wait_seconds here and the answer comes back from this call.",
     "inputSchema": {"type": "object", "required": ["bot", "message"], "properties": {
         "bot": {"type": "string", "description": "The bot's target from list_bots (or its name)."},
         "message": {"type": "string", "description": "What you need, with everything the bot needs to do it."},
         "files": {"type": "array", "description": "Files for the bot.", "items": {"type": "object", "properties": {
             "path": {"type": "string", "description": "A file on this PC (only when you run on the hub's PC)."},
             "name": {"type": "string", "description": "File name, with content_base64."},
             "content_base64": {"type": "string", "description": "The file's bytes, base64-encoded."}}}},
         "wait_seconds": {"type": "number", "description": "Wait up to this long for the answer (default 0, max 3600). "
                          "Claude Code runs a long wait in the background and notifies you when it returns."}}}},
    {"name": "get_results", "description": "Each task's state, the bot's answer and its output files, including what a "
     "teammate it asked answered. Waits up to wait_seconds until all the given tasks are done, so one long wait "
     "replaces polling. With no ids: your tasks not collected yet.",
     "inputSchema": {"type": "object", "properties": {
         "task_ids": {"type": "array", "items": {"type": "string"}},
         "wait_seconds": {"type": "number", "description": "Default 60, max 3600."}}},
     "annotations": {"readOnlyHint": True}},
    {"name": "get_file", "description": "A file a bot made (from a task's outputs) or a file in a bot's workspace. "
     "Text files come back as text; other files as base64, or saved to save_to when you run on the hub's PC.",
     "inputSchema": {"type": "object", "required": ["path"], "properties": {
         "path": {"type": "string"},
         "save_to": {"type": "string", "description": "A folder on this PC to copy the file into (same PC only)."}}},
     "annotations": {"readOnlyHint": True}},
]

TEXT_TYPES = re.compile(r"^(text/|application/(json|xml|javascript|x-yaml|yaml|csv|x-sh|sql))")


def _text(value: Any) -> dict:
    return {"content": [{"type": "text", "text": value if isinstance(value, str) else json.dumps(value, indent=1, ensure_ascii=False)}]}


def _error(message: str) -> dict:
    return {"content": [{"type": "text", "text": message}], "isError": True}


class Team:
    """What the MCP tools need from the hub: the roster (as /api/roster rows) and the owner's name."""

    def __init__(self, roster: Callable[[], Awaitable[list[dict]]], owner: Callable[[], str]):
        self.roster, self.owner = roster, owner

    async def described(self) -> list[dict]:
        return await asyncio.to_thread(describe_team, await self.roster())

    async def find(self, wanted: str) -> dict | None:
        key = str(wanted or "").strip().lstrip("@").lower()
        bots = [b for b in await self.roster() if not b.get("hidden")]
        return (next((b for b in bots if b["profile"].lower() == key), None)
                or next((b for b in bots if str(b.get("name") or "").lower() == key), None))


async def call_tool(agent: str, name: str, args: dict, team: Team, local: bool) -> dict:
    if name == "get_briefing":
        text = briefing(await team.described(), team.owner())
        await asyncio.to_thread(save_briefing, text)
        return _text(text)
    if name == "list_bots":
        return _text(await team.described())
    if name == "send_task":
        bot = await team.find(args.get("bot") or "")
        if bot is None:
            names = ", ".join(b["profile"] for b in await team.roster() if not b.get("hidden"))
            return _error(f"No bot called {args.get('bot')!r}. Targets: {names}.")
        try:
            view = await asyncio.to_thread(send, agent, bot["profile"], bot.get("name") or bot["profile"],
                                           str(args.get("message") or ""), list(args.get("files") or []), local)
        except ValueError as exc:
            return _error(str(exc))
        wait = float(args.get("wait_seconds") or 0)
        if wait > 0 and not view.get("done"):
            view = (await results(agent, [view["id"]], wait))[0]
        return _text(view)
    if name == "get_results":
        ids = [str(i) for i in (args.get("task_ids") or []) if i]
        wait = float(args.get("wait_seconds") if args.get("wait_seconds") is not None else 60)
        return _text(await results(agent, ids, wait))
    if name == "get_file":
        try:
            real = Path(str(args.get("path") or "")).expanduser().resolve(strict=True)
        except (OSError, RuntimeError):
            return _error("No such file.")
        if not await asyncio.to_thread(allowed_file, agent, real):
            return _error("That file isn't one a bot gave you, or it may not be shared.")
        mime = mimetypes.guess_type(real.name)[0] or "application/octet-stream"
        if args.get("save_to"):
            if not local:
                return _error("save_to only works for an agent on the hub's PC; leave it out to get the content.")
            folder = Path(str(args["save_to"])).expanduser()
            folder.mkdir(parents=True, exist_ok=True)
            target = folder / real.name
            await asyncio.to_thread(target.write_bytes, real.read_bytes())
            return _text({"saved": str(target), "size": target.stat().st_size, "mime": mime})
        size = real.stat().st_size
        if TEXT_TYPES.match(mime) or real.suffix.lower() in (".md", ".txt", ".csv", ".json", ".tsx", ".py", ".yaml", ".yml", ".log"):
            if size <= MAX_INLINE:
                return _text(real.read_text(encoding="utf-8", errors="replace"))
        if size > MAX_INLINE:
            return _error(f"{real.name} is {size // (1024 * 1024)} MB; too big to send inline. Use save_to on the hub's PC.")
        data = base64.b64encode(await asyncio.to_thread(real.read_bytes)).decode("ascii")
        if mime.startswith("image/"):
            return {"content": [{"type": "image", "data": data, "mimeType": mime},
                                {"type": "text", "text": json.dumps({"name": real.name, "size": size, "mime": mime})}]}
        return {"content": [{"type": "resource", "resource": {"uri": real.as_uri(), "mimeType": mime, "blob": data}},
                            {"type": "text", "text": json.dumps({"name": real.name, "size": size, "mime": mime})}]}
    return _error(f"Unknown tool {name}.")


async def handle(message: Any, agent: str, team: Team, local: bool) -> dict | None:
    """One JSON-RPC message. Returns the response, or None for a notification."""
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or not isinstance(message.get("method"), str):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
    method, mid, params = message["method"], message.get("id"), message.get("params") or {}
    if "id" not in message:
        return None  # notifications/initialized and friends
    try:
        if method == "initialize":
            asked = str(params.get("protocolVersion") or "")
            result = {"protocolVersion": asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
                      "capabilities": {"tools": {"listChanged": False}, "resources": {"listChanged": False}},
                      "serverInfo": {"name": "ghost-bots", "title": "Ghost Bot team", "version": HUB_VERSION},
                      "instructions": "Ghost Bot team bridge. Call get_briefing first: it says which bot owns which job. "
                                      "Send each task only to its owner with send_task, then collect answers with one "
                                      "get_results call that waits (wait_seconds up to 3600) instead of polling."}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": TOOLS}
        elif method == "tools/call":
            result = await call_tool(agent, str(params.get("name") or ""), dict(params.get("arguments") or {}), team, local)
        elif method == "resources/list":
            result = {"resources": [{"uri": "ghost://briefing", "name": "Bots setup briefing", "mimeType": "text/markdown"}]}
        elif method == "resources/read":
            if params.get("uri") != "ghost://briefing":
                return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": "Unknown resource"}}
            text = briefing(await team.described(), team.owner())
            result = {"contents": [{"uri": "ghost://briefing", "mimeType": "text/markdown", "text": text}]}
        elif method in ("prompts/list",):
            result = {"prompts": []}
        else:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    except Exception as exc:  # noqa: BLE001 - the agent sees the reason
        log.exception("MCP %s failed", method)
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": f"{type(exc).__name__}: {exc}"[:400]}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def long_wait(message: Any, accept: str) -> bool:
    """A call that waits long enough to be answered as an event stream, for a client that takes one."""
    if "text/event-stream" not in (accept or "") or not isinstance(message, dict) or "id" not in message:
        return False
    params = message.get("params")
    if message.get("method") != "tools/call" or not isinstance(params, dict):
        return False
    if params.get("name") not in ("send_task", "get_results"):
        return False
    try:
        return float((params.get("arguments") or {}).get("wait_seconds") or 0) > STREAM_AFTER
    except (TypeError, ValueError, AttributeError):
        return False


def _event(message: dict) -> str:
    return f"event: message\ndata: {json.dumps(message, ensure_ascii=False)}\n\n"


async def stream(message: dict, agent: str, team: Team, local: bool, every: float = HEARTBEAT) -> AsyncIterator[str]:
    """The same answer as `handle`, as server-sent events: progress notes while the bots work, then the result."""
    token = ((message.get("params") or {}).get("_meta") or {}).get("progressToken")
    work = asyncio.ensure_future(handle(message, agent, team, local))
    started, beats = time.monotonic(), 0
    try:
        while not (await asyncio.wait({work}, timeout=every))[0]:
            beats += 1
            if token is None:
                yield ": waiting\n\n"
                continue
            yield _event({"jsonrpc": "2.0", "method": "notifications/progress", "params": {
                "progressToken": token, "progress": beats,
                "message": f"Waiting for the bots ({int(time.monotonic() - started)} s)"}})
        yield _event(work.result())
    finally:
        work.cancel()  # the client went away; the tasks keep running and get_results finds them


def setup_commands(agent: str, key: str, url: str) -> dict:
    """Copy-paste setup for Claude Code and Codex. The key goes in an environment variable, not a config file."""
    env = f"GHOST_{agent.upper().replace('-', '_')}_KEY"
    return {
        "env": env,
        "url": url,
        "claude": f'claude mcp add --scope user --transport http ghost-bots {url} --header "Authorization: Bearer {key}"',
        "codex": f"codex mcp add ghost-bots --url {url} --bearer-token-env-var {env}",
        "codexEnv": f'setx {env} "{key}"',
        # Codex drops a tool call after 60 seconds unless told otherwise, which would cut a waiting call short.
        "codexTimeout": "tool_timeout_sec = 3600",
    }
