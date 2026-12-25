"""What each bot learned about the owner from its own chats (KHA-134: "learned automatically, no form").

One knowledge page per bot, bot-<profile>.md: the owner can read and edit it like every other page. That bot always has
its lines in its notes (notes_text, KHA-141); another bot's research sees them labelled. The few things every bot needs
(home, work or studies, languages, allergies, diet, budget style, brands to avoid) go to the shared facts instead.

A model picks what is worth keeping, code decides what may be written: the words must be his own, a number must be in
them, and codes, passwords and cards never pass.
"""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Callable

from .. import hand_over, memory_keeper
from .verify import norm, numbers

PREFIX = "bot-"
KINDS = ("likes", "rejected", "picked", "bought", "rating", "about him", "goal")
MAX_LINES = 150      # a page stays short enough to read whole
MAX_TEXT = 200
MAX_CHARS = 6000     # his new words per pass; the rest waits for the next one
ROUTINE = "Cronjob Response:"  # a routine's report is put in the chat as if he sent it
ASKED = re.compile(r'\[Groove follow up: you asked him "([^"]*)"')
NOTES_LINES, NOTES_CHARS = 40, 4000  # what always goes into a bot's notes; older lines are still found by words
NOTHING_YET = ("- Nothing yet. You learn it from your chats by itself, so never ask Owner to fill in a profile. Do the task; ask one "
               "short question only when the answer would change what you do, and never assume where they live, what they do "
               "or what they like.")
CONTEXT = 240        # of the bot's own message before his, so "the second one" means something

PROMPT = """You keep the notes of {bot}, one of {name}'s assistants. Its job: {job}.
You get {name}'s new messages (with the start of the bot's message before each, as context only) and the notes so far.
Find what will help {bot} choose better for {name} later: what {name} likes, what they turned down and why, what they picked or bought, how something they had turned out, lasting facts about them, goals.
Answer with JSON only:
{{"add": [{{"kind": "likes|rejected|picked|bought|rating|about him|goal", "text": "one short line that makes sense on its own a month from now", "quote": "{name}'s own words that show it, copied exactly", "everyone": false}}],
 "replace": [{{"line": 3, "kind": "...", "text": "...", "quote": "..."}}],
 "conflict": [{{"line": 3, "quote": "...", "ask": "one short question to {name} that settles it"}}]}}
Rules:
- Only what {name} said themselves and what will still be true in a month. Not questions, one-off tasks, moods, today's plans, logged workouts or study progress, nor what the bot said.
- "everyone": true only for what every assistant needs: where they live and their time zone, their work or studies, the languages they use, allergies, diet, budget style or brands they avoid. How they like things done in this job is not for everyone.
- "Known by every bot" lines are numbered F1, F2... When {name} clearly says one is no longer true (moved, changed job, finished their studies), use replace with "line": "F1".
- replace: {name} clearly says an old line changed. conflict: the new words don't fit an old line and it isn't clear which holds now.
- Nothing already in the notes. Most chats give nothing: {{"add": [], "replace": [], "conflict": []}}."""


def page(folder: Path, profile: str) -> Path:
    return folder / f"{PREFIX}{profile}.md"


def _bullets(text: str) -> list[str]:
    return [m[1].strip() for m in re.finditer(r"(?m)^\s*[-*]\s+(\S.*)$", text)]


def lines(folder: Path, profile: str) -> list[str]:
    path = page(folder, profile)
    return _bullets(path.read_text(encoding="utf-8", errors="replace")) if path.is_file() else []


def stamps(folder: Path) -> dict[str, float]:
    """When each learned page last changed, so the hub knows when a bot's notes are behind."""
    return {p.name: p.stat().st_mtime for p in folder.glob(f"{PREFIX}*.md")} if folder.is_dir() else {}


def notes_text(folder: Path, profile: str) -> str:
    """This bot's learned lines for its notes, oldest first; the newest are kept when there are too many."""
    rows, size = [], 0
    for r in reversed(lines(folder, profile)[-NOTES_LINES:]):
        size += len(r)
        if rows and size > NOTES_CHARS:
            break
        rows.insert(0, f"- {r}")
    return "\n".join(rows) or NOTHING_YET


def new_words(db_path: Path, after: int) -> tuple[int, list[dict]]:
    """(the last message looked at, [{his, before}]) from this bot's own chats, oldest first. Work other bots, routines
    and workflows sent it is not him talking."""
    if not db_path.is_file():
        return after, []
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        rows = db.execute("SELECT m.id, m.session_id, m.role, m.content FROM messages m JOIN sessions s ON s.id = m.session_id "
                          "WHERE m.id > ? AND m.role IN ('user', 'assistant') AND (s.title = ? OR s.title LIKE 'Task: %') "
                          "ORDER BY m.id", (after, hand_over.BOT_CHAT)).fetchall()
    out, said, size, seen = [], {}, 0, after
    for mid, session, role, content in rows:
        if role == "assistant":
            if str(content or "").strip():
                said[session] = " ".join(str(content).split())[-CONTEXT:]
            seen = mid
            continue
        raw = str(content or "")
        his = hand_over.his_words(raw)
        skip = (not his or raw.startswith(("[CONTEXT", ROUTINE)) or his.startswith(("/", "[test]")) or hand_over.FROM_BOT.match(raw)
                or hand_over.SYSTEM_TURN.match(raw) or "[Groove hand over: " in raw)  # already his words in the first bot's chat
        if not skip:
            if size and size + len(his) > MAX_CHARS:
                break
            asked = ASKED.search(raw)  # the hub asked him something outside the transcript (desk.ask_him)
            out.append({"his": his[:MAX_CHARS], "before": asked[1] if asked else said.get(session, "")})
            size += len(his)
        seen = mid
    return seen, out


def last_id(db_path: Path) -> int:
    if not db_path.is_file():
        return 0
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        return int(db.execute("SELECT COALESCE(MAX(id), 0) FROM messages").fetchone()[0])


def _allowed(item: dict, his: str) -> dict | None:
    """The item when its quote is his and nothing in it is made up or secret."""
    text = " ".join(str(item.get("text") or "").split())[:MAX_TEXT]
    quote = norm(item.get("quote"))
    if len(text) < 6 or len(quote) < 3 or quote not in his or numbers(text) - numbers(quote):
        return None
    both = f"{text} {quote}"
    if memory_keeper.SECRET.search(both) or memory_keeper._has_card(both) or memory_keeper.PATHLIKE.search(both):
        return None
    return {"kind": item.get("kind") if item.get("kind") in KINDS else "about him", "text": text, "everyone": item.get("everyone") is True}


def _write(path: Path, name: str, rows: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    head = f"# What {name} has learned\n\nAdded from your chats with {name}. Change or delete any line.\n\n"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(head + "".join(f"- {r}\n" for r in rows), encoding="utf-8")
    tmp.replace(path)


def save(folder: Path, profile: str, name: str, items: list[dict], replace: dict[int, dict] | None = None, today: str | None = None) -> list[str]:
    """Write new lines and swap changed ones (1-based numbers of lines()). Returns what was written."""
    today = today or date.today().isoformat()
    rows, changed = lines(folder, profile), []
    have = {norm(re.sub(r"^\d{4}-\d{2}-\d{2}: \[[^\]]*\] ", "", r)) for r in rows}

    def row(item: dict) -> str:
        return f"{today}: [{item['kind']}] {item['text']}"

    for at, item in (replace or {}).items():
        if 0 < at <= len(rows):
            rows[at - 1] = row(item)
            changed.append(rows[at - 1])
    for item in items:
        if norm(item["text"]) not in have:
            have.add(norm(item["text"]))
            rows.append(row(item))
            changed.append(rows[-1])
    if changed:
        _write(page(folder, profile), name, rows[-MAX_LINES:])
    return changed


def learn(ask: Callable[[str, str], str], folder: Path, profile: str, name: str, job: str, owner: str, words: list[dict],
          shared: list[str]) -> dict:
    """{saved: [lines], shared: [facts for everyone], outdated: {old shared fact: new one}, ask: a question or ""}"""
    old = lines(folder, profile)
    user = ("Notes so far:\n" + ("\n".join(f"{i}. {r}" for i, r in enumerate(old, 1)) or "none")
            + "\n\nKnown by every bot:\n" + ("\n".join(f"F{i}. {f}" for i, f in enumerate(shared, 1)) or "none")
            + "\n\nNew messages:\n" + "\n\n".join((f"(bot before: ...{w['before']})\n" if w["before"] else "") + f"{owner}: {w['his']}" for w in words))
    reply = re.search(r"\{.*\}", ask(PROMPT.format(bot=name, name=owner, job=job[:300] or "general help"), user) or "", re.S)
    try:
        data = json.loads(reply.group(0)) if reply else {}
    except ValueError:
        data = {}
    his = " \n ".join(norm(w["his"]) for w in words)

    def rows(key: str) -> list[dict]:
        return [i for i in data.get(key) or [] if isinstance(i, dict)] if isinstance(data, dict) else []

    good = [g for i in rows("add")[:8] if (g := _allowed(i, his))]
    swap = {i["line"]: g for i in rows("replace")[:4] if isinstance(i.get("line"), int) and (g := _allowed(i, his))}
    outdated = {}
    for i in rows("replace")[:4]:
        at = re.fullmatch(r"F(\d+)", str(i.get("line") or ""))
        if at and 0 < int(at[1]) <= len(shared) and (g := _allowed(i, his)):
            outdated[shared[int(at[1]) - 1]] = g["text"]
    clash = next((str(c.get("ask") or "").strip()[:200] for c in rows("conflict")
                  if isinstance(c.get("line"), int) and 0 < c["line"] <= len(old) and len(norm(c.get("quote"))) > 2 and norm(c.get("quote")) in his), "")
    known = {norm(f) for f in shared}
    return {"saved": save(folder, profile, name, [g for g in good if not g["everyone"]], swap),
            "shared": [g["text"] for g in good if g["everyone"] and norm(g["text"]) not in known], "outdated": outdated, "ask": clash}


def known_text(folder: Path, profile: str, question: str, shared: list[str], names: dict[str, str]) -> str:
    """What a research may use about him: shared facts, this bot's notes, and the lines of other pages that fit the question."""
    rows = [*(f"- {f}" for f in shared), *(f"- {r}" for r in lines(folder, profile)[-60:])]
    for hit in memory_keeper.recall(folder, question, limit=12, every_bot=True):
        where, _, line = hit.partition(": ")
        who = where.removesuffix(".md").removeprefix(PREFIX)
        if where != page(folder, profile).name:
            rows.append(f"- {line} (from {names.get(who, who)})" if where.startswith(PREFIX) else f"- {line}")
    return "\n".join(dict.fromkeys(rows))
