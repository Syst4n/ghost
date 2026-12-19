"""Search every bot's chat and threads on the hub (KHA-102, 11 Dec 2026).

The apps used to search only the messages they had loaded, paging in every bot's whole history first. Hermes already
keeps a full-text index of each bot's messages (state.db, `messages_fts`), so the hub asks that index for each bot,
reads the matching messages, and returns a snippet of what the apps actually show (no hub notes, no compaction
summaries, no tool calls). Only the bot's current "Bot Chat" and its threads count, since those are what the apps open."""
from __future__ import annotations

import contextlib
import logging
import re
import sqlite3
from pathlib import Path
from typing import Callable, Iterable

from .transcript import without_summary

log = logging.getLogger("groove.chat_search")

MAX_QUERY = 200
PER_BOT = 60
MAX_HITS = 60
SNIPPET = 140
ROLES = ("user", "assistant")
BOT_CHAT = "Bot Chat"
SPACE = re.compile(r"\s+")
# What the apps take out of a stored message before showing it (app/src/lib/chat.ts, userItem and plain()).
ATTACHED = re.compile(r"(?:^|\n)\s*--- Attached Context ---[\s\S]*$")
NOTE_BLOCK = re.compile(r"(?:^|\n\n)\[Groove memory: saved lines[\s\S]*?\](?=\s*(?:\n\n|$))")
NOTE_LINE = re.compile(r"(?:^|\n\n)\[Groove [A-Za-z ]{2,40}: [^\n]*\]")
BRIDGE = re.compile(r"\s*\[Groove bridge: [\s\S]*\]\s*$")
BATCH = "[Groove message batch JSON]\n"
LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")
CODE = re.compile(r"```[\s\S]*?(?:```|$)")
MARKS = re.compile(r"[#*_`>~|]")
WORD = re.compile(r"\w{2,}", re.U)


def clean_query(raw: str) -> str:
    """The words to look for: printable text only, at most MAX_QUERY characters."""
    text = SPACE.sub(" ", "".join(ch for ch in str(raw or "") if ch.isprintable())).strip()
    return text[:MAX_QUERY]


def visible_text(row: dict) -> str:
    """The part of a stored message an app shows, as plain text ('' when it shows none)."""
    if row.get("display_kind") == "hidden":
        return ""
    text = row.get("content")
    if not isinstance(text, str):
        return ""
    text = without_summary(text)
    if row.get("role") == "user":
        if text.startswith(BATCH):
            text = text[len(BATCH):].split("\n", 1)[0]
        text = BRIDGE.sub("", NOTE_LINE.sub("", NOTE_BLOCK.sub("", ATTACHED.sub("", text))))
    elif text.lstrip().startswith('[{"'):  # tool-call items stored as the reply's content
        return ""
    text = MARKS.sub("", LINK.sub(r"\1", CODE.sub(" code ", text)))
    return SPACE.sub(" ", text).strip()


def snippet_for(text: str, query: str) -> str | None:
    """A short piece of `text` around the first query word it contains, or None when it contains none."""
    lowered = text.lower()
    found = [lowered.find(w.lower()) for w in WORD.findall(query)]
    found = [at for at in found if at >= 0]
    if not found:
        return None
    at = min(found)
    start = max(0, at - 40)
    piece = text[start:start + SNIPPET].strip()
    return ("…" if start else "") + piece + ("…" if start + SNIPPET < len(text) else "")


def pick_hits(rows: Iterable[dict], sessions: dict[str, str], threads: dict[str, dict], profile: str,
              query: str) -> list[dict]:
    """The hits the apps can open: shown text that contains a query word, in the current Bot Chat or a thread, one
    per message, newest first. `sessions` maps a stored session id to its title; `threads` maps a thread's stored
    session id to the thread."""
    out: list[dict] = []
    seen: set[tuple] = set()
    for row in rows:
        sid = str(row.get("session_id") or "")
        thread = threads.get(sid)
        if row.get("role") not in ROLES or (thread is None and sessions.get(sid) != BOT_CHAT):
            continue
        snippet = snippet_for(visible_text(row), query)
        if not snippet:
            continue
        key = (sid, row.get("role"), snippet)
        if key in seen:  # a message carried into a compaction is stored twice
            continue
        seen.add(key)
        hit = {"profile": profile, "sessionId": sid, "role": row["role"], "ts": float(row.get("timestamp") or 0),
               "snippet": snippet}
        if thread:
            hit.update({"threadId": thread.get("id"), "threadTitle": thread.get("title") or ""})
        out.append(hit)
    out.sort(key=lambda r: r["ts"], reverse=True)
    return out


def merge(groups: Iterable[list[dict]], limit: int = MAX_HITS) -> list[dict]:
    rows = [row for group in groups for row in group]
    rows.sort(key=lambda r: r["ts"], reverse=True)
    return rows[:limit]


def hermes_search(home: Path, query: str, limit: int = PER_BOT) -> list[int]:
    """Ids of the messages Hermes' own full-text index matches in one bot, newest first. Compacted messages count:
    the apps still show them after a quiet-gap refresh (KHA-96)."""
    from persistence_assembly import open_persistence, profile_scope
    from persistence.conversation.search import SearchSort

    store = open_persistence(profile_scope(home=Path(home)))
    try:
        hits = store.search.search_messages(query, role_filter=list(ROLES), limit=limit, sort=SearchSort.NEWEST,
                                            include_inactive=True, fields=["id"])
    finally:
        store.close()
    return [int(h.message_id) for h in hits]


def read_rows(home: Path, ids: Iterable[int]) -> tuple[list[dict], dict[str, str]]:
    """The matched messages and their sessions' titles, read-only from the bot's state.db. (Hermes marks the hub's
    Bot Chat hidden, so the hidden flag can't be used to filter.)"""
    wanted = sorted({int(i) for i in ids})
    if not wanted:
        return [], {}
    marks = ",".join("?" * len(wanted))
    db = Path(home) / "state.db"
    with contextlib.closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as conn:
        conn.row_factory = sqlite3.Row
        rows = [dict(r) for r in conn.execute(
            f"SELECT id, session_id, role, content, display_kind, timestamp FROM messages WHERE id IN ({marks})", wanted)]
        sids = sorted({r["session_id"] for r in rows})
        smarks = ",".join("?" * len(sids))
        titles = {str(i): str(t or "") for i, t in conn.execute(
            f"SELECT id, title FROM sessions WHERE id IN ({smarks})", sids)} if sids else {}
    return rows, titles


def search_bot(profile: str, home: Path, query: str, threads: list[dict],
               search: Callable[[Path, str, int], list[int]] = hermes_search,
               read: Callable[[Path, Iterable[int]], tuple[list[dict], dict[str, str]]] = read_rows) -> list[dict]:
    """One bot's hits. A bot whose index can't be read gives none (logged), so one bot never breaks the search."""
    try:
        rows, titles = read(home, search(home, query, PER_BOT))
    except Exception as exc:  # noqa: BLE001
        log.warning("search in %s failed: %s", profile, f"{type(exc).__name__}: {exc}"[:200])
        return []
    by_session = {str(t.get("sessionId")): t for t in threads if t.get("sessionId")}
    return pick_hits(rows, titles, by_session, profile, query)
