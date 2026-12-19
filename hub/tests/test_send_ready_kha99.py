"""KHA-99: a send never waits on the main bot's link, and a bot whose link is down fails fast with the reason."""
from __future__ import annotations

import asyncio
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub.send_ready import RosterCache, link_ready, not_ready_message  # noqa: E402

ROWS = [{"name": "default"}, {"name": "charles-oliveira"}]


class FakeLink:
    def __init__(self, state="connected", detail=""):
        self.state, self.detail = state, detail
        self.ready = asyncio.Event()
        if state == "connected":
            self.ready.set()


def run(coro):
    return asyncio.run(coro)


def test_live_list_when_main_link_is_up():
    cache = RosterCache()

    async def fetch(timeout):
        return ROWS

    assert run(cache.for_send(fetch, main_ready=True)) == ROWS
    assert cache.rows == ROWS


def test_saved_list_without_calling_when_main_link_is_down():
    cache = RosterCache()
    cache.remember(ROWS)
    calls = []

    async def fetch(timeout):
        calls.append(timeout)
        return []

    started = time.monotonic()
    assert run(cache.for_send(fetch, main_ready=False)) == ROWS
    assert calls == [] and time.monotonic() - started < 0.5


def test_saved_list_when_live_call_fails():
    cache = RosterCache()
    cache.remember(ROWS)

    async def fetch(timeout):
        raise RuntimeError("request_failed")

    assert run(cache.for_send(fetch, main_ready=True)) == ROWS


def test_empty_list_when_nothing_saved_and_call_fails():
    async def fetch(timeout):
        raise asyncio.TimeoutError()

    assert run(RosterCache().for_send(fetch, main_ready=False)) == []


def test_ready_link_returns_at_once():
    async def go():
        return await link_ready(FakeLink())

    assert run(go()) is True


def test_errored_link_fails_fast():
    async def go():
        started = time.monotonic()
        ok = await link_ready(FakeLink("error", "ConnectionRefusedError"), error_wait=0.2, connecting_wait=5)
        return ok, time.monotonic() - started

    ok, took = run(go())
    assert ok is False and took < 1


def test_connecting_link_that_comes_up_is_ready():
    async def go():
        bot = FakeLink("connecting")
        asyncio.get_running_loop().call_later(0.1, bot.ready.set)
        return await link_ready(bot, error_wait=0.05, connecting_wait=2)

    assert run(go()) is True


def test_gone_link_is_not_ready_without_waiting():
    async def go():
        return await link_ready(FakeLink("gone"), error_wait=5, connecting_wait=5)

    assert run(go()) is False


def test_message_names_the_bot_and_the_reason():
    text = not_ready_message("Charles", FakeLink("error", "ConnectionRefusedError: [Errno 61]"))
    assert "Charles" in text and "ConnectionRefusedError" in text
    assert "still connecting" in not_ready_message("Connor", FakeLink("connecting"))
    assert not_ready_message("Old bot", FakeLink("gone")) == "Old bot no longer exists."
