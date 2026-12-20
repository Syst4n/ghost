"""A bot gives a job to its owner itself, and the thread goes on there (KHA-133, khalil 20 Dec 2026: Chef asked him for
permission to tell the Buyer, then answered for it; "make sure that's the same with all the other things").

`message_agent` asks a teammate and brings the answer back to the asking bot. The `hand_over` tool (hermes_plugins/
ghost-threads) is for a job that isn't the bot's at all: the hub opens a thread with the right bot, sends it khalil's
own words plus what this bot knows, ends this thread when it held nothing else, and tells the apps to follow.
Nothing is sent outside the team, so it needs no OK. The new bot still asks before it sends, posts, buys, pays or
deletes. This file decides and writes the message; app._hand_over does the opening and sending.
"""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import NamedTuple

from .chat_search import ATTACHED, BATCH, BOT_CHAT, BRIDGE, NOTE_BLOCK, NOTE_LINE

TASK_MAX, CONTEXT_MAX = 600, 3000
MAX_HOPS = 3  # the same request passed on this many times: stop and do it, or ask
SHORT_ASK = 3  # "yes" or "buy it" says too little on its own: the thread's title is the bot's task line instead
TARGETS = {"hermes": "default"}  # the main bot's message_agent name
FROM_BOT = re.compile(r"^\s*Message from\s")  # a teammate, an outside agent or a workflow step
SYSTEM_TURN = re.compile(r"^\s*\[(?:IMPORTANT|SYSTEM|Groove routine)")


class Chat(NamedTuple):
    ids: tuple[str, ...]   # this session and the ones it continues (a long chat is split when summarized)
    title: str             # the first session's title
    asks: tuple[str, ...]  # what came in as user messages, as the apps show them, oldest first


def his_words(content: str) -> str:
    """A stored user message without the hub's notes, links and marks untouched (they may be what he wants bought)."""
    text = str(content or "")
    if text.startswith(BATCH):
        first = text[len(BATCH):].split("\n", 1)[0]
        try:
            return "\n".join(str(m) for m in json.loads(first)).strip()
        except (ValueError, TypeError):
            return first.strip()
    return BRIDGE.sub("", NOTE_LINE.sub("", NOTE_BLOCK.sub("", ATTACHED.sub("", text)))).strip()


def read_chat(db_path: Path, session: str) -> Chat | None:
    """The chat a session belongs to, read from the bot's own Hermes transcript; None when it isn't this bot's."""
    if not session or not db_path.is_file():
        return None
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        ids, title, at = [], "", session
        while at and at not in ids and len(ids) < 50:
            row = db.execute("SELECT title, parent_session_id FROM sessions WHERE id = ?", (at,)).fetchone()
            if row is None:
                break
            ids.append(at)
            title, at = str(row[0] or ""), row[1]
        if not ids:
            return None
        marks = ",".join("?" * len(ids))
        rows = db.execute(f"SELECT content FROM messages WHERE session_id IN ({marks}) AND role = 'user' "  # noqa: S608
                          "AND content NOT LIKE '[CONTEXT COMPACTION%' ORDER BY id", ids).fetchall()
    said = [his_words(r[0]) for r in rows]
    return Chat(tuple(ids), title, tuple(t for t in dict.fromkeys(said) if t))


def resolve(wanted: str, team: list[dict]) -> dict | None:
    """The bot a name, profile or @handle means. team: [{profile, name}]."""
    key = re.sub(r"[\s_-]+", "", str(wanted or "").strip().lstrip("@").casefold())
    key = TARGETS.get(key, key)
    for b in team:
        names = {re.sub(r"[\s_-]+", "", str(b.get(k) or "").casefold()) for k in ("profile", "name")}
        if key and key in names:
            return b
    return None


def refusal(actor: str, to: dict | None, chat: Chat | None, route: dict | None, team: list[dict]) -> str:
    """Why this job can't be handed over, with what to do instead; "" when it can."""
    if chat is None:
        return "This chat was not found, so nothing was handed over. Use message_agent instead."
    if to is None:
        return "No such teammate. The team is: " + ", ".join(f"{b['name']} ({b['profile']})" for b in team) + "."
    if to["profile"] == actor:
        return "That is you. Do the job yourself."
    last = chat.asks[-1] if chat.asks else ""
    if FROM_BOT.match(last):
        return (f"This request came from another bot, not from khalil. Reply to it that {to['name']} owns this, or ask "
                f"{to['name']} with message_agent and report back.")
    route = route or {}
    if len(chat.asks) <= 1:  # nothing new was said since this thread was handed to this bot
        if route.get("from") == to["profile"]:
            return (f"{to['name']} just gave you this job, so don't give it back. Do your part here; for something only "
                    f"{to['name']} knows, ask with message_agent.")
        if int(route.get("hops") or 0) >= MAX_HOPS:
            return "This has been passed on too many times. Do what you can of it here and say plainly what is missing."
    return ""


def khalils_words(chat: Chat, task: str) -> str:
    """The message the new bot gets: his own last message, or the bot's task line when that says too little alone."""
    last = chat.asks[-1] if chat.asks else ""
    if not last or SYSTEM_TURN.match(last) or len(last.split()) <= SHORT_ASK:
        return task
    return last


def _one_line(text: str, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def note(sender: str, task: str, context: str) -> str:
    """What the new bot is told besides his words. One line, so the apps hide it like every other hub note."""
    known = _one_line(context, CONTEXT_MAX)
    return (f"[Groove hand over: {sender} passed this job to you because it is yours, and khalil's chat goes on here with "
            f"you. What to do: {_one_line(task, TASK_MAX)} "
            + (f"What {sender} knows: {known} " if known else "")
            + "Take it from here and answer khalil yourself; don't hand it back and don't ask him to repeat any of this. "
              "As always, get his OK before you send, post, buy, pay or delete.]")


def hint(owner: dict, buying: bool) -> str:
    """Goes with a message that looks like a teammate's job, so the bot passes it on instead of doing or fetching it."""
    target = owner["profile"]
    if buying and target != "buyer":
        return (f"[Groove hand over: this asks to buy something {owner['name']} knows best. Call hand_over now with to={target}, the item and "
                f"anything useful you know (amounts, size, links). {owner['name']} picks the right one and passes it to the Buyer. Don't ask "
                "khalil first and don't search shops yourself.]")
    if buying:
        return ("[Groove hand over: this asks to buy something, and only the Buyer can buy. Call hand_over now with "
                f"to={target}, the item, and anything useful you know (your pick, amounts, size, links). Don't ask khalil "
                "first, don't search shops yourself and don't tell him to ask the Buyer.]")
    return (f"[Groove hand over: this looks like {owner['name']}'s job, not yours. Call hand_over now with to={target}, the "
            "task and what you know; not message_agent, and don't look it up yourself or ask khalil first. Only if it goes on "
            "with what you two were just doing, or is plainly your own job, answer it yourself.]")


def route(sender: str, actor: str, chat: Chat, old: dict | None, reason: str, tier: str, model: str) -> dict:
    """The new thread's hand-off line ("Chef passed this to Buyer"), and who it came from."""
    hops = int((old or {}).get("hops") or 0) if len(chat.asks) <= 1 else 0
    return {"by": sender[:80], "reason": _one_line(reason, 80), "tier": tier, "model": model[:80], "from": actor, "hops": hops + 1}


def is_own_chat(chat: Chat, in_thread: bool) -> bool:
    """Threads and the Bot Chat are khalil's chats; a workflow step, a routine or a helper session is not."""
    return in_thread or chat.title == BOT_CHAT
