"""Which chat raised a card (KHA-147). A bot asks for a sign-in, a code, a take-over or a Vault item from its Bot Chat or
from one of its threads. The card carries that chat's key, so the apps show it there and the owner's "done" goes back
there; before, it always went to the Bot Chat and a thread kept waiting.

The key is the apps' own (app/src/lib/threads.ts): the bot's profile for its Bot Chat, "profile~threadId" for a thread.
"""
from __future__ import annotations

import logging
import sqlite3
from pathlib import Path

from . import hand_over

log = logging.getLogger(__name__)


def key_of(profile: str, home: Path, session: str, threads: list[dict]) -> str:
    """The chat key of a Hermes session, or "" when it isn't one of this bot's own chats (a routine, a workflow step, an
    older tool that sends no session): the card then works as it did before."""
    try:
        chat = hand_over.read_chat(home / "state.db", session)
    except sqlite3.Error as exc:
        log.warning("the chat of a card from %s could not be read: %s", profile, exc)
        return ""
    if chat is None:
        return ""
    thread = next((t for t in threads if t["sessionId"] in chat.ids), None)
    if thread:
        return f"{profile}~{thread['id']}"
    return profile if hand_over.is_own_chat(chat, False) else ""


def field(chat: str, profile: str) -> dict:
    """The card's `chat`. A main chat is only named on that bot's own card: one it raised for a teammate's page (KHA-63)
    is still answered to the teammate."""
    return {"chat": chat} if chat and ("~" in chat or chat == profile) else {}
