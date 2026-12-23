"""Tells a sleeping iPhone that a bot finished, so its Live Activity can end (22 Dec 2026).

iOS freezes the app a few seconds after you leave it, and a free Apple account can't push to a Live Activity, so the
Dynamic Island went on saying "Working" long after the answer. Before it is frozen, the phone now starts a background
download of `/api/live/wait`; iOS keeps that download going by itself and wakes the app when it ends. The hub holds
the answer back until the bot's turn is over. Stdlib only, so the tests run without Hermes.
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import AsyncIterator

#: Something is sent this often, so no proxy or phone gives the download up as dead.
BEAT_S = 15.0
#: Checked this often.
TICK_S = 1.0
#: A turn may be followed at once by the next one (a message added to the answer): quiet this long means over.
SETTLE_S = 2.0
#: As HAND_OFF_WAIT_S in app/src/lib/tasks.ts: a teammate that never answers doesn't keep the task working forever.
HAND_OFF_S = 10 * 60
#: No phone waits longer than this, and a turn whose end was missed is forgotten after it.
MAX_S = 60 * 60


class Turns:
    """Which chats have a turn running, from Hermes' live events."""

    def __init__(self) -> None:
        self.running: dict[tuple[str, str], float] = {}
        self.handed: dict[tuple[str, str], float] = {}
        self.outcome: dict[tuple[str, str], str] = {}

    def on_event(self, profile: str, event: dict) -> None:
        kind = event.get("type")
        payload = event.get("payload") if isinstance(event.get("payload"), dict) else event
        key = (profile, str(event.get("session_id") or payload.get("session_id") or ""))
        if kind == "message.start":
            self.running[key] = time.time()
            self.handed.pop(key, None)
            self.outcome.pop(key, None)
        elif kind == "tool.start" and _tool(payload) == "message_agent":
            self.handed[key] = time.time()
        elif kind == "tool.complete" and payload.get("is_error") and _tool(payload) == "message_agent":
            self.handed.pop(key, None)
        elif kind in ("message.complete", "error", "gateway.error"):
            self.running.pop(key, None)
            words = {str(payload.get("status") or ""), str(payload.get("outcome") or "")}
            if words & {"interrupted", "cancelled"}:
                self.outcome[key] = "stopped"
            elif kind != "message.complete" or words & {"failed", "error"} or payload.get("error"):
                self.outcome[key] = "failed"
            else:
                self.outcome[key] = "done"
            if self.outcome[key] != "done":
                self.handed.pop(key, None)

    def busy(self, profile: str, session: str, now: float | None = None) -> bool:
        """The chat's turn is running, or it waits for a teammate it asked. A session never seen here (its id changed
        when Hermes attached again) counts as busy while the bot is on any turn."""
        now = time.time() if now is None else now
        key = (profile, session)
        if now - self.handed.get(key, 0) < HAND_OFF_S:
            return True
        live = [k for k, at in self.running.items() if k[0] == profile and now - at < MAX_S]
        return key in live if key in self.outcome or key in self.running else bool(live)

    async def wait(self, profile: str, session: str) -> AsyncIterator[bytes]:
        """Spaces while the bot works, then one JSON object: {"state": "done" | "failed" | "stopped" | "timeout"}."""
        started = beat = time.monotonic()
        quiet: float | None = None
        yield b" "
        while True:
            now = time.monotonic()
            if self.busy(profile, session):
                quiet = None
            elif quiet is None:
                quiet = now
            elif now - quiet >= SETTLE_S:
                state = self.outcome.get((profile, session), "done")
                break
            if now - started > MAX_S:
                state = "timeout"
                break
            if now - beat >= BEAT_S:
                beat = now
                yield b" "
            await asyncio.sleep(TICK_S)
        yield json.dumps({"state": state}).encode()


def _tool(payload: dict) -> str:
    return str(payload.get("tool_name") or payload.get("name") or "")
