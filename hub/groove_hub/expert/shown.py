"""Puts a checked answer where the bot wrote its id. In the first live test the bot rewrote a checked answer of 7,500
characters into 1,400 with other sources (20 Dec 2026), so in his own chats it only writes [[research R...]] and the hub
shows the stored answer there, letter for letter, in every app and in notifications."""
from __future__ import annotations

import re
from functools import lru_cache

from ..config import HERMES_HOME
from .packs import Store

ROOT_DIR = HERMES_HOME / "expert"
MARK = re.compile(r"[`*]*\[\[\s*research\s+(R\d{6}-[0-9a-f]{6})\s*\]\][`*]*", re.I)


def mark(rid: str) -> str:
    return f"[[research {rid}]]"


@lru_cache(maxsize=64)
def _answer(root: str, rid: str) -> str:
    from pathlib import Path
    answer = (Store(Path(root)).load(rid) or {}).get("answer")
    if not answer:
        raise KeyError(rid)  # not cached: it may be there the next time
    return str(answer)


def fill(text: str) -> str:
    def swap(m: re.Match) -> str:
        try:
            return _answer(str(ROOT_DIR), m[1])
        except KeyError:
            return "(This research is no longer saved. Ask me again and I'll redo it.)"
    return MARK.sub(swap, text) if "[[" in text else text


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
            if cut := OPEN.search(text):
                self.held[session] = text[cut.start():]
                text = text[:cut.start()]
            return [{**params, "payload": {**payload, "text": fill(text)}}]
        out = [{"type": "message.delta", "session_id": session, "payload": {"text": left}}] if (left := self.held.pop(session, "")) else []
        return [*out, filled(params) if kind in ("message.complete", "message.interim") else params]
