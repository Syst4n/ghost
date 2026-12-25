"""KHA-166, 25 Dec 2026: a bot uses the app connection that works, and never waits on a card nobody can see."""
from __future__ import annotations

import asyncio
import json
import time

import pytest

from groove_hub import abilities, app, app_words, connection_cards, runaway
from groove_hub.connection_cards import ConnectionCards


def frame(event, seq=1, sid="s1", **target):
    row = {"name": "googlecalendar", "kind": "connector", "action": "reconnect", "state": "initiated", "resolved": False, **target}
    return {"type": event, "session_id": sid, "payload": {
        "op_id": "op1", "seq": seq, "deadline_at": time.time() + 600, "targets": [row]}}


class Desk:
    """Records what the hub answers Hermes and shows Owner. Answering a card settles it, as Hermes does."""

    def __init__(self, on_wake=None):
        self.calls, self.shown, self.closed, self.told, self.on_wake = [], [], [], [], on_wake
        self.cards = ConnectionCards(self.call, self.show, self.close, self.tell)

    async def call(self, profile, method, params):
        self.calls.append((method, params))
        if method == "connectors.operation.wake" and self.on_wake:
            self.cards.on_event(profile, self.on_wake)
        if method == "connection.respond":
            done = frame("connection.update", 9, state="skipped", resolved=True)
            done["payload"]["settled"] = True
            self.cards.on_event(profile, done)
        return {"status": "ok"}

    async def show(self, profile, session, card):
        self.shown.append((profile, session, card))

    async def close(self, token, connected):
        self.closed.append((token, connected))

    async def tell(self, profile, session, text):
        self.told.append(text)

    def answers(self):
        return [p for m, p in self.calls if m == "connection.respond"]


async def settle():
    for _ in range(10):
        await asyncio.sleep(0)


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(connection_cards, "URL_WAIT_S", 0.05)
    monkeypatch.setattr(connection_cards, "CHECK_WAIT_S", 0.05)


# ---------------------------------------------------------------- the card
def test_a_sign_in_page_becomes_a_card_and_the_bot_goes_on_once_connected():
    async def run():
        connected = frame("connection.update", 3, state="connected", resolved=True)
        connected["payload"]["settled"] = True
        desk = Desk(on_wake=connected)
        desk.cards.on_event("planner", frame("connection.request", connect_url="https://sign.in/x"))
        await settle()
        (profile, session, card), = desk.shown
        assert (profile, session, card["slug"], card["url"]) == ("planner", "s1", "googlecalendar", "https://sign.in/x")
        assert desk.cards.waiting("planner", "s1") and not desk.cards.waiting("coach", None)
        assert (await desk.cards.status(card["operation"]))["state"] == "connected"
        await settle()
        assert desk.closed == [(card["operation"], True)] and not desk.answers()
        assert not desk.cards.waiting("planner", "s1")
        assert (await desk.cards.status(card["operation"]))["state"] == "connected"  # asked again later
    asyncio.run(run())


def test_the_page_may_follow_the_card():
    async def run():
        desk = Desk()
        desk.cards.on_event("planner", frame("connection.request", state="pending"))
        await settle()
        assert not desk.shown
        desk.cards.on_event("planner", frame("connection.update", 2, connect_url="https://sign.in/x"))
        await settle()
        assert len(desk.shown) == 1 and not desk.answers()
    asyncio.run(run())


@pytest.mark.parametrize("target", [
    {"state": "pending"},                                # no page ever comes
    {"kind": "mcp", "state": "pending"},                 # an approval the apps have no card for
    {"kind": "plugin", "state": "pending"},
    {"state": "failed", "connect_url": "https://x"},
])
def test_a_card_that_can_not_be_shown_is_answered_at_once(target):
    async def run():
        desk = Desk()
        desk.cards.on_event("planner", frame("connection.request", **target))
        await asyncio.sleep(0.12)
        assert not desk.shown
        assert desk.answers() == [{"owner": {"type": "session", "session_id": "s1"}, "op_id": "op1",
                                   "result": {"targets": [{"name": "googlecalendar", "status": "skipped"}]}}]
        assert "Connectors" in desk.told[0] and not desk.cards.waiting("planner")
    asyncio.run(run())


def test_a_sign_in_that_fails_later_does_not_keep_the_bot():
    async def run():
        desk = Desk()
        desk.cards.on_event("planner", frame("connection.request", connect_url="https://x"))
        await settle()
        desk.cards.on_event("planner", frame("connection.update", 2, state="expired", connect_url="https://x"))
        await settle()
        assert len(desk.answers()) == 1 and desk.closed[0][1] is False
    asyncio.run(run())


def test_a_message_sent_meanwhile_closes_the_card_unless_the_sign_in_just_worked():
    async def run():
        desk = Desk()
        desk.cards.on_event("planner", frame("connection.request", connect_url="https://x"))
        await settle()
        await desk.cards.message_sent("planner", "other")  # another chat's message
        assert not desk.answers()
        await desk.cards.message_sent("planner", "s1")
        assert len(desk.answers()) == 1
        await desk.cards.message_sent("planner", "s1")
        assert len(desk.answers()) == 1

        connected = frame("connection.update", 3, state="connected", resolved=True)
        connected["payload"]["settled"] = True
        lucky = Desk(on_wake=connected)
        lucky.cards.on_event("planner", frame("connection.request", connect_url="https://x"))
        await settle()
        await lucky.cards.message_sent("planner", "s1")
        assert not lucky.answers()
    asyncio.run(run())


def test_a_stopped_turn_and_a_late_frame_leave_no_card_open():
    async def run():
        desk = Desk()
        desk.cards.on_event("planner", frame("connection.request", 5, connect_url="https://x"))
        await settle()
        desk.cards.on_event("planner", frame("connection.update", 2, state="failed"))  # older than what we hold
        await settle()
        assert not desk.answers()
        desk.cards.on_event("planner", {"type": "message.complete", "session_id": "s1", "payload": {}})
        await settle()
        assert not desk.cards.open and desk.closed[0][1] is False
        token = desk.shown[0][2]["operation"]
        assert (await desk.cards.status(token))["state"] == "failed"  # never "not_connected": the apps read that as connected
    asyncio.run(run())


# ---------------------------------------------------------------- the hint
def test_typos_and_follow_ups_are_about_the_app_too():
    for text in ("Is my google calender filled with my school calender?", "whats on my calander", "open spotfy", "my calendar",
                 "check gmail"):
        assert app_words.names_app(text), text
    for text in ("But it should be in my main character", "a cylinder and a colander", "in motion", "how are you"):
        assert not app_words.names_app(text), text
    chats = app_words.AppChats()
    assert not chats.wants("planner", "s1", "But it should be in my main one", 0)
    assert chats.wants("planner", "s1", "Is my google calender filled?", 10)
    assert chats.wants("planner", "s1", "But it should be in my main one", 20)
    assert not chats.wants("planner", "s2", "But it should be in my main one", 20)
    assert not chats.wants("planner", "s1", "hello", 10 + app_words.FOLLOW_S + 1)


# ---------------------------------------------------------------- one way to each app
@pytest.fixture
def team(monkeypatch):
    configs = {p: {"agent": {"disabled_toolsets": ["delegation"]}} for p in ("default", "planner", "coach")}
    signed, hosted, state = {"default", "planner"}, [{"slug": "googlecalendar", "connected": False}], {}

    async def rows():
        return [{"name": "default"}, {"name": "planner"}, {"name": "coach"}]

    async def listed():
        return hosted, None

    monkeypatch.setattr(app, "roster_rows", rows)
    monkeypatch.setattr(app, "_hosted_connectors", listed)
    monkeypatch.setattr(app, "_mcp_config", lambda p: {"composio": {"url": "x"}})
    monkeypatch.setattr(app, "mcp_signed_in", lambda p, n: p in signed)
    monkeypatch.setattr(app, "composio_command", lambda p: False)
    monkeypatch.setattr(abilities, "_edit_config", lambda p, change: change(configs[p]))
    monkeypatch.setattr(app.STATE, "get", lambda k, d=None: state.get(k, d))
    monkeypatch.setattr(app.STATE, "set", state.__setitem__)
    return configs, signed, hosted


def off(configs):
    return {p for p, c in configs.items() if "connections" in c["agent"]["disabled_toolsets"]}


def test_every_bot_on_composio_loses_the_second_way_and_gets_it_back(team):
    configs, signed, hosted = team
    asyncio.run(app.one_way_to_each_app())
    assert off(configs) == {"default", "planner"}
    assert configs["planner"]["agent"]["disabled_toolsets"] == ["delegation", "connections"]
    assert asyncio.run(app.one_way_to_each_app()) == {}
    configs["planner"]["agent"]["disabled_toolsets"] = ["delegation"]  # Owner switched it back on
    asyncio.run(app.one_way_to_each_app())
    assert off(configs) == {"default"}
    signed.clear()
    asyncio.run(app.one_way_to_each_app())
    assert off(configs) == set()


def test_a_bot_that_uses_the_composio_command_counts_too(team, monkeypatch):
    configs, signed, _hosted = team
    signed.clear()
    monkeypatch.setattr(app, "composio_command", lambda p: p == "default")
    asyncio.run(app.one_way_to_each_app())
    assert off(configs) == {"default"}


def test_the_command_needs_its_skill(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "profile_home", lambda p: tmp_path / p)
    monkeypatch.setattr(app.shutil, "which", lambda name: "/bin/composio")
    skill = tmp_path / "default" / "skills" / "productivity" / "composio"
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text("use the command")
    assert app.composio_command("default") and not app.composio_command("chef")


def test_apps_connected_in_hermes_keep_working(team):
    configs, _signed, hosted = team
    hosted.append({"slug": "slack", "connected": True})
    asyncio.run(app.one_way_to_each_app())
    assert off(configs) == set()


def test_nothing_changes_when_hermes_can_not_say(team, monkeypatch):
    async def broken():
        return [{"slug": "slack", "connected": False}], "timeout"
    monkeypatch.setattr(app, "_hosted_connectors", broken)
    assert asyncio.run(app.one_way_to_each_app()) == {} and off(team[0]) == set()


# ---------------------------------------------------------------- the guard against stuck bots
class Kept(dict):
    def set(self, key, value):
        self[key] = value


def make_guard(waiting=lambda p, s: False):
    stopped = []

    async def stop(profile, session, generation):
        stopped.append(profile)

    async def nothing(*_a):
        return None

    return runaway.RunawayGuard(Kept(), stop, nothing, nothing, waiting=waiting), stopped


def tick(guard, monkeypatch, start, minutes):
    for i in range(int(minutes * 3) + 1):
        monkeypatch.setattr(runaway.time, "time", lambda now=start + i * 20: now)
        asyncio.run(guard.check())


@pytest.mark.parametrize("how", ["card", "question event", "question request"])
def test_waiting_for_owner_is_not_stuck(monkeypatch, how):
    start = time.time()
    held = {"on": how == "card"}
    guard, stopped = make_guard(lambda p, s: held["on"])
    guard.on_event("chef", {"type": "message.start", "session_id": "s1"})
    if how == "question event":
        guard.on_event("chef", {"type": "clarify.request", "session_id": "s1", "payload": {}})
    if how == "question request":
        assert guard.on_request("chef", {"id": "q1", "method": "clarify"}) is False  # the apps still get it
    tick(guard, monkeypatch, start, 40)
    assert not stopped
    held["on"] = False
    guard.on_event("chef", {"type": "tool.complete", "session_id": "s1", "payload": {}})
    tick(guard, monkeypatch, start + 40 * 60, 5)
    assert not stopped
    tick(guard, monkeypatch, start + 45 * 60, 3)
    assert stopped == ["chef"]


def test_a_really_stuck_bot_and_an_endless_wait_are_still_stopped(monkeypatch):
    start = time.time()
    guard, stopped = make_guard()
    guard.on_event("chef", {"type": "message.start", "session_id": "s1"})
    tick(guard, monkeypatch, start, 7)
    assert stopped == ["chef"]
    guard, stopped = make_guard(lambda p, s: True)
    guard.on_event("chef", {"type": "message.start", "session_id": "s1"})
    tick(guard, monkeypatch, start, 75)
    assert stopped == ["chef"]


# ---------------------------------------------------------------- a message sent to a bot that was then stopped
class Bot:
    moved: dict = {}

    def __init__(self, last):
        self.last, self.calls = last, []

    async def call(self, method, params, timeout=0):
        self.calls.append(method)
        return {"messages": [{"role": "user", "content": "hello"}, {"role": "user", "content": self.last}, {"role": "assistant", "content": "stopped"}]}


@pytest.mark.parametrize("last,again", [("[OUT-OF-BAND USER MESSAGE]\nuse my other account\n[/OUT-OF-BAND]", True), ("hello", False)])
def test_the_waiting_message_is_answered_after_a_stop(monkeypatch, last, again):
    bot, sent = Bot(last), []

    async def send(body):
        sent.append(body)

    monkeypatch.setattr(app, "link", lambda p: bot)
    monkeypatch.setattr(app, "_chat_send", send)
    monkeypatch.setattr(app, "QUEUED_SETTLE_S", 0)

    async def run():
        app.QUEUED[("planner", "s1")] = "use my other account"
        await app._runaway_stop("planner", "s1", 3)
        for _ in range(10):
            await asyncio.sleep(0)
    asyncio.run(run())
    assert bot.calls[0] == "session.interrupt"
    assert sent == ([{"profile": "planner", "sessionId": "s1", "text": "use my other account"}] if again else [])
    assert not app.QUEUED


def test_a_message_the_bot_went_on_with_is_not_sent_again():
    app.QUEUED[("planner", "s1")] = "x"
    app._watch_queued("planner", {"type": "message.delta", "session_id": "s2", "payload": {}})
    assert app.QUEUED
    app._watch_queued("planner", {"type": "message.delta", "session_id": "s1", "payload": {"text": "ok"}})
    assert not app.QUEUED


# ---------------------------------------------------------------- the hub's own wiring
def test_the_card_goes_through_the_apps_own_routes(monkeypatch):
    sent = []

    async def send(message):
        sent.append(message)

    monkeypatch.setattr(app.HUB, "send", send)
    monkeypatch.setattr(app, "thread_of_session", lambda p, s: {"id": "t9"} if s == "s1" else None)
    monkeypatch.setattr(app, "SIGNINS", [])

    async def run():
        await app._connection_show("planner", "s1", {"slug": "slack", "url": "https://x", "operation": "card-1"})
        await app._connection_close("card-1", False)
    asyncio.run(run())
    assert [m["type"] for m in sent] == ["signin", "signin"]
    assert sent[0]["chat"] == "planner~t9" and sent[0]["operation"] == "card-1" and "done" not in sent[0]
    assert sent[1]["done"] == "skipped" and json.dumps(sent)
