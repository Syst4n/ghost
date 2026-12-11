"""Sends never wait on another bot's link (KHA-99, 11 Dec 2026).

Hermes lists the bots only through the main bot's gateway link (`profiles.list` on "default"). Every send asked for
that list first, with a 40 s budget, so a message to Charles stalled for up to 40 s and then failed when the main
bot's link was down, even with Charles's own link fine. Now a send reads the list live only when the main bot's
link is up and answers quickly, else it uses the last good list. And a send to a bot whose own link isn't up fails
within a few seconds, with the link's reason, instead of after 25 s."""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Awaitable, Callable

log = logging.getLogger("groove.send_ready")

LIVE_ROSTER_TIMEOUT_S = 4.0  # profiles.list answers in ~5 ms when the main bot's link is healthy
ERROR_LINK_WAIT_S = 3.0  # a link in "error" usually reconnects within its 1 s backoff, or not at all
CONNECTING_LINK_WAIT_S = 10.0  # a link still starting (hub start, gateway restart) gets a little longer


class RosterCache:
    """The last good bot list, for sends when the main bot's link can't answer."""

    def __init__(self) -> None:
        self.rows: list[dict] | None = None
        self.at = 0.0

    def remember(self, rows: list[dict]) -> list[dict]:
        self.rows, self.at = list(rows), time.time()
        return rows

    async def for_send(self, fetch: Callable[[float], Awaitable[list[dict]]], main_ready: bool) -> list[dict]:
        """The bot list for one send: live when the main bot's link is up, else (or when that fails) the saved one.
        An empty list when there is neither: the send then goes out on the bot's current model."""
        if main_ready or self.rows is None:
            try:
                return self.remember(await asyncio.wait_for(fetch(LIVE_ROSTER_TIMEOUT_S), LIVE_ROSTER_TIMEOUT_S + 1))
            except Exception as exc:  # noqa: BLE001 - a send must not depend on the main bot's link
                log.warning("bot list unavailable for a send (%s); using the saved one from %s",
                            f"{type(exc).__name__}: {exc}"[:160], time.strftime("%H:%M:%S", time.localtime(self.at)) if self.at else "never")
        return list(self.rows or [])


ROSTER = RosterCache()


async def link_ready(bot, *, error_wait: float = ERROR_LINK_WAIT_S, connecting_wait: float = CONNECTING_LINK_WAIT_S) -> bool:
    """True once the bot's own link is up. Waits only briefly: a short time for a link that reported an error,
    a bit longer for one that is still connecting."""
    if bot.ready.is_set():
        return True
    if getattr(bot, "state", "") == "gone":
        return False
    wait = error_wait if getattr(bot, "state", "") == "error" else connecting_wait
    try:
        await asyncio.wait_for(bot.ready.wait(), timeout=wait)
        return True
    except asyncio.TimeoutError:
        return False


def not_ready_message(name: str, bot) -> str:
    """What the app shows under "Not sent:" when a bot's link isn't up."""
    state = getattr(bot, "state", "")
    detail = str(getattr(bot, "detail", "") or "").strip()
    if state == "gone":
        return f"{name} no longer exists."
    why = f" ({detail})" if detail else ""
    if state == "error":
        return f"{name} isn't connected to Hermes right now{why}. The hub keeps reconnecting; try again in a moment."
    return f"{name} is still connecting to Hermes{why}. Try again in a moment."
