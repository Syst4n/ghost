"""Chat history in pages, so an app opens a long chat without downloading all of it.

Hermes' `session.resume` returns the whole transcript. When an app asks with `tail` (rows to keep), the hub
sends only the newest part, starting at the beginning of a turn (one of the owner's messages), and says how
many rows came before it (`older`). The app asks for those with `hub.history.older` as the reader scrolls up.
The full list stays in memory here for a while, so older pages need no new read from Hermes.

Row positions only grow at the end of a Bot Chat, so `before` (a position in the full list) stays valid.
"""
from __future__ import annotations

import time
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Awaitable, Callable

from .transcript import visible_messages

# How long a chat's full row list is kept for older pages.
KEEP_S = 20 * 60
_CACHE: dict[tuple[str, str], tuple[float, list]] = {}


def turn_start(rows: list, at: int) -> int:
    """The position of the owner's message that starts the turn holding row `at` (0 when there is none).
    Cutting there keeps a tool call with its result and a turn's steps together."""
    at = max(0, min(at, len(rows)))
    for i in range(at, -1, -1):
        if i < len(rows):
            row = rows[i]
            if isinstance(row, dict) and row.get("role") == "user" and not row.get("display_kind"):
                return i
    return 0


def _remember(profile: str, session_ids: list, rows: list) -> None:
    now = time.monotonic()
    for key in [k for k, (at, _) in _CACHE.items() if now - at > KEEP_S]:
        _CACHE.pop(key, None)
    for sid in {s for s in session_ids if isinstance(s, str) and s}:
        _CACHE[(profile, sid)] = (now, rows)


def tail(profile: str, requested: str | None, result: Any, keep: int) -> Any:
    """`session.resume`'s answer with only the newest `keep` rows or so (whole turns), plus `older`."""
    if not isinstance(result, dict) or not isinstance(result.get("messages"), list) or keep <= 0:
        return result
    rows = result["messages"]
    _remember(profile, [requested, result.get("session_id")], rows)
    cut = turn_start(rows, len(rows) - keep) if len(rows) > keep else 0
    return {**result, "messages": rows[cut:], "older": cut}


async def older(profile: str, params: dict, fetch: Callable[[str], Awaitable[list]]) -> dict:
    """Rows before position `before`: about `keep` of them, starting at a turn. `fetch` reads the full list from
    Hermes when this chat is no longer in memory."""
    sid = str(params.get("session_id") or "")
    if not sid:
        raise ValueError("session_id is required")
    before = int(params.get("before") or 0)
    keep = max(1, min(int(params.get("keep") or 80), 2000))
    hit = _CACHE.get((profile, sid))
    if hit:
        rows = hit[1]
        _CACHE[(profile, sid)] = (time.monotonic(), rows)
    else:
        rows = await fetch(sid)
        _remember(profile, [sid], rows)
    before = max(0, min(before, len(rows)))
    start = turn_start(rows, before - keep) if before > keep else 0
    return {"messages": rows[start:before], "older": start}


def preview(home: Path) -> list[dict]:
    """First paint while Hermes opens Bot Chat. Never return tool payloads, reasoning or system rows."""
    try:
        with closing(sqlite3.connect((home / "state.db").resolve().as_uri() + "?mode=ro",
                                     uri=True, timeout=.08)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""
                SELECT role, timestamp, display_kind,
                       CASE WHEN length(content) BETWEEN 1 AND 12000 THEN content END AS content
                FROM messages
                WHERE session_id = (SELECT id FROM sessions WHERE title='Bot Chat' ORDER BY started_at DESC LIMIT 1)
                  AND (role='user' OR (role='assistant' AND COALESCE(display_kind,'')=''
                       AND COALESCE(tool_calls,'') IN ('','[]','null')))
                ORDER BY id DESC LIMIT 48""").fetchall()
            # A hidden relay can have a plain assistant reply. Include only turns beginning
            # with an ordinary user message, even when the page cuts a turn in half.
            visible = []
            owner = False
            for row in reversed(rows):
                content = row["content"]
                if row["role"] == "user":
                    owner = not row["display_kind"] and isinstance(content, str) and not content.startswith("Message from ")
                if owner and isinstance(content, str) and content.strip() and content.strip().upper() != "[SILENT]":
                    visible.append({"role": row["role"], "content": content, "timestamp": row["timestamp"]})
            return visible_messages(visible)[-6:]
    except (sqlite3.Error, OSError):
        return []
