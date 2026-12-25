"""Puts a checked answer where the bot wrote its id. In the first live test the bot rewrote a checked answer of 7,500
characters into 1,400 with other sources (20 Dec 2026), so in his own chats it only writes [[research R...]] and the hub
shows the stored answer there, letter for letter, in every app and in notifications."""
from __future__ import annotations

import contextlib
import json
import re
from functools import lru_cache
from pathlib import Path

from ..config import HERMES_HOME
from .packs import Store

ROOT_DIR = HERMES_HOME / "expert"
NEWEST = 60
URL = re.compile(r"https?://[^\s)\]>\"']+")
MARK = re.compile(r"[`*]*\[\[\s*research\s+(R\d{6}-[0-9a-f]{6})\s*\]\][`*]*", re.I)


def mark(rid: str) -> str:
    return f"[[research {rid}]]"


@lru_cache(maxsize=64)
def _answer(root: str, rid: str) -> str:
    answer = (Store(Path(root)).load(rid) or {}).get("answer")
    if not answer:
        raise KeyError(rid)  # not cached: it may be there the next time
    return str(answer)


@lru_cache(maxsize=4)
def _links(root: str, _changed: int) -> tuple[str, ...]:
    """Every address in the newest saved answers."""
    rows = sorted((Path(root) / "research").glob("R*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:NEWEST]
    found: dict[str, None] = {}
    for row in rows:
        with contextlib.suppress(OSError, ValueError, AttributeError):
            found.update(dict.fromkeys(URL.findall(str(json.loads(row.read_text(encoding="utf-8")).get("answer") or ""))))
    return tuple(found)


def mend(text: str) -> str:
    """A link the bot cut short while retyping a checked answer, whole again (24 Dec 2026: ".../doz-apotek-bergen" for
    ".../doz-apotek-bergen-main-street" was a page that doesn't exist). Only a cut in the middle of a word counts: a shorter
    address that ends where a part ends can be a page of its own."""
    if "http" not in text:
        return text
    try:
        links = _links(str(ROOT_DIR), (ROOT_DIR / "research").stat().st_mtime_ns)
    except OSError:
        return text

    def whole(m: re.Match) -> str:
        url = m[0]
        if url in links or url.count("/") < 3 or not url[-1].isalnum():
            return url
        longer = [u for u in links if u.startswith(url) and u[len(url)] not in "/?#&"]
        return longer[0] if len(longer) == 1 else url
    return URL.sub(whole, text)


def fill(text: str) -> str:
    def swap(m: re.Match) -> str:
        try:
            return _answer(str(ROOT_DIR), m[1])
        except KeyError:
            return "(This research is no longer saved. Ask me again and I'll redo it.)"
    return MARK.sub(swap, text) if "[[" in text else mend(text)


def filled(value):
    """The same structure with every text filled in; unchanged parts are the same objects."""
    if isinstance(value, str):
        return fill(value)
    if isinstance(value, list):
        new = [filled(v) for v in value]
        return new if any(a is not b for a, b in zip(new, value)) else value
    if isinstance(value, dict):
        new = {k: filled(v) for k, v in value.items()}
        return new if any(new[k] is not value[k] for k in value) else value
    return value


def messages(rows: list) -> list:
    """Chat rows as the apps get them: only what a bot wrote is filled in."""
    return [filled(r) if isinstance(r, dict) and r.get("role") == "assistant" else r for r in rows]


LINK = re.compile(r"(?<!\])\](?:\([^\s)]{0,600})?$")  # a link whose address isn't finished yet
OPEN = re.compile(r"[`*]*\[(?:\[[^\]]{0,40}\]?)?$")  # the start of a mark that isn't finished yet


class Stream:
    """Live events of one bot. An app keeps the words it saw streamed, so a half-written mark is held back until it is whole."""

    def __init__(self) -> None:
        self.held: dict[str, str] = {}

    def events(self, params: dict) -> list[dict]:
        kind, session = params.get("type"), str(params.get("session_id") or "")
        payload = params.get("payload")
        if kind == "message.delta" and isinstance(payload, dict) and isinstance(payload.get("text"), str):
            text = self.held.pop(session, "") + payload["text"]
            if cut := OPEN.search(text) or LINK.search(text):
                self.held[session] = text[cut.start():]
                text = text[:cut.start()]
            return [{**params, "payload": {**payload, "text": fill(text)}}]
        out = [{"type": "message.delta", "session_id": session, "payload": {"text": mend(left)}}] if (left := self.held.pop(session, "")) else []
        return [*out, filled(params) if kind in ("message.complete", "message.interim") else params]
