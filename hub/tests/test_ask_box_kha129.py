"""KHA-129: the Ask box's send is one call. The bot the box shows gets a thread ready while Owner types, and a send
that names the bot Sauron showed is not routed a second time."""
from __future__ import annotations

import asyncio

import pytest

from groove_hub import app


class Bot:
    def __init__(self, calls, name):
        self.calls, self.name = calls, name

    async def call(self, method, params, timeout=0):
        self.calls.append((self.name, method))
        await asyncio.sleep(0)
        n = sum(1 for _, m in self.calls if m == "session.create")
        return {"session_id": f"live-{n}", "stored_session_id": f"stored-{n}"}


@pytest.fixture
def bots(monkeypatch):
    calls: list = []
    monkeypatch.setattr(app, "link", lambda profile: Bot(calls, profile))

    async def known(profile):
        return profile in ("chef", "coach")

    monkeypatch.setattr(app, "_known_profile", known)
    app._READY.clear()
    app._WARMING.clear()
    yield calls
    app._READY.clear()


def test_a_warmed_bot_sends_without_opening_a_session(bots):
    async def run():
        await app._warm("chef")
        before = len(bots)
        got = await app._take_session("chef")
        return before, got

    before, got = asyncio.run(run())
    assert [m for _, m in bots[:before]] == ["session.create", "session.resume"]
    assert got == ("stored-1", "live-1") and len(bots) == before  # nothing more to ask Hermes at send time
    assert "chef" not in app._READY  # used once, never twice


def test_one_spare_per_bot_and_an_old_one_is_resumed_not_replaced(bots, monkeypatch):
    async def run():
        await app._warm("chef")
        await app._warm("chef")  # still fresh: nothing new
        app._READY["chef"]["at"] -= app.READY_FRESH_S + 1
        await app._warm("chef")  # stale: resumed again, same session
        return await app._take_session("chef")

    stored, _live = asyncio.run(run())
    assert [m for _, m in bots].count("session.create") == 1
    assert stored == "stored-1"


def test_no_spare_opens_one_and_unknown_bots_are_never_warmed(bots):
    async def run():
        await app._warm("stranger")
        return await app._take_session("coach")

    assert asyncio.run(run()) == ("stored-1", "live-1")
    assert all(name != "stranger" for name, _ in bots)


def test_a_send_waits_for_the_spare_being_opened_instead_of_opening_a_second(bots):
    async def run():
        warming = asyncio.create_task(app._warm("chef"))
        await asyncio.sleep(0)
        got = await app._take_session("chef")
        await warming
        return got

    assert asyncio.run(run())[0] == "stored-1"
    assert [m for _, m in bots].count("session.create") == 1


def test_two_previews_at_once_open_one_spare_even_while_the_bot_list_loads(bots, monkeypatch):
    async def slow_known(profile):
        await asyncio.sleep(0.01)
        return True

    monkeypatch.setattr(app, "_known_profile", slow_known)

    async def run():
        await asyncio.gather(app._warm("chef"), app._warm("chef"))

    asyncio.run(run())
    assert [m for _, m in bots].count("session.create") == 1
    assert not app._WARMING


def test_an_unknown_bot_does_not_stay_marked_as_warming(bots):
    asyncio.run(app._warm("stranger"))
    assert not app._WARMING
