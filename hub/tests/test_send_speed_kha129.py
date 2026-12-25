"""KHA-129, 24 Dec 2026: a send does no avoidable waiting. A new thread opens on the model it will run on, a thread's
send leaves the Bot Chat alone, and a stuck topic server is waited for once."""
from __future__ import annotations

import asyncio
import json
import time

import pytest

from groove_hub import app, example_router, team_router

LUNA = {"provider": "openai-codex", "model": "gpt-6-luna"}
TERRA = {"provider": "openai-codex", "model": "gpt-6.1-terra"}
SOL = {"provider": "openai-codex", "model": "gpt-6.2-sol"}  # what the main bot's profile names


class Hermes:
    """Sessions that open on the profile's model unless one is named, as Hermes does."""

    def __init__(self, refuse_model=False):
        self.calls, self.models, self.refuse_model = [], {"bot-chat": SOL}, refuse_model

    async def call(self, method, params, timeout=0):
        self.calls.append((method, params))
        await asyncio.sleep(0)
        if method == "session.create":
            if params.get("model") and self.refuse_model:
                raise RuntimeError("invalid_params")
            sid = f"s{len(self.models)}"
            self.models[sid] = {k: params[k] for k in ("provider", "model")} if params.get("model") else SOL
            return {"session_id": sid, "stored_session_id": sid}
        if method == "session.resume":
            return {"session_id": params["session_id"], "info": self.models[params["session_id"]], "revision": 1}
        if method == "session.list":
            return {"sessions": [{"id": "bot-chat"}]}
        if method == "session.mutate":
            self.models[params["session_id"]] = {k: params["payload"][k] for k in ("provider", "model")}
        return {}

    def count(self, method):
        return sum(m == method for m, _ in self.calls)

    def stored_id(self, sid):
        return sid


@pytest.fixture
def hermes(monkeypatch):
    bot = Hermes()
    monkeypatch.setattr(app, "link", lambda profile: bot)

    async def known(profile):
        return True

    monkeypatch.setattr(app, "_known_profile", known)
    for kept in (app._READY, app._WARMING, app._MODEL_SEEN):
        kept.clear()
    yield bot
    for kept in (app._READY, app._WARMING, app._MODEL_SEEN):
        kept.clear()


def test_a_thread_opens_on_the_model_it_will_run_on(hermes):
    stored, live = asyncio.run(app._take_session("default", LUNA))
    assert hermes.models[stored] == LUNA and hermes.count("session.mutate") == 0
    assert app._seen_on(live, LUNA)  # Hermes reported it: the send does not ask again
    assert not app._seen_on(live, LUNA)  # and only for one send


def test_a_model_hermes_did_not_take_is_never_assumed(hermes):
    async def go():
        hermes.refuse_model = True
        return await app._take_session("default", LUNA)

    stored, live = asyncio.run(go())
    assert hermes.models[stored] == SOL and not app._seen_on(live, LUNA)  # the send's own check then switches it


def test_a_local_model_keeps_the_careful_switch(hermes):
    asyncio.run(app._take_session("default", {"provider": "ollama", "model": "qwen"}))
    assert all("model" not in p for m, p in hermes.calls if m == "session.create")


def test_an_old_check_does_not_count(hermes, monkeypatch):
    _stored, live = asyncio.run(app._take_session("default", LUNA))
    later = time.time() + app.MODEL_SEEN_S + 1
    monkeypatch.setattr(app.time, "time", lambda: later)
    assert not app._seen_on(live, LUNA)


def test_the_spare_follows_the_words_from_easy_to_hard(hermes):
    async def go():
        await app._warm("default", LUNA)
        await app._warm("default", LUNA)  # nothing to do
        switched = hermes.count("session.mutate")
        await app._warm("default", TERRA)
        return switched, await app._take_session("default", TERRA)

    switched, (stored, live) = asyncio.run(go())
    assert switched == 0 and hermes.count("session.create") == 1 and hermes.count("session.mutate") == 1
    assert hermes.models[stored] == TERRA and app._seen_on(live, TERRA)


@pytest.fixture
def sending(hermes, monkeypatch):
    """Everything around _chat_send that is not about speed, kept still."""
    async def nothing(*_a, **_k):
        return None

    async def no_notes(*_a, **_k):
        return []

    rows = [{"name": "default"}]

    async def roster(*_a, **_k):
        return rows

    monkeypatch.setattr(app.send_ready, "link_ready", lambda bot: roster())
    monkeypatch.setattr(app.send_ready.ROSTER, "for_send", roster)
    hermes.ready = asyncio.Event()
    monkeypatch.setattr(app, "_meta_for", lambda row, seed: {"models": {"mode": "auto", "fast": LUNA, "deep": TERRA}})
    for name in ("_used_up_until", "_apply_thinking"):
        monkeypatch.setattr(app, name, nothing)
    monkeypatch.setattr(app, "_turn_notes", no_notes)
    monkeypatch.setattr(app.HUB, "send", nothing)
    monkeypatch.setattr(app.EXPERT, "note", lambda *a: "")
    monkeypatch.setattr(app.EXPERT, "follow_up", lambda *a: "")
    monkeypatch.setattr(app.EXPERT, "head_start", lambda *a: False)
    monkeypatch.setattr(app, "thread_of_session", lambda p, sid: {"id": "t", "sessionId": sid} if sid != "bot-chat" else None)
    monkeypatch.setattr(app, "remember_reply", lambda *a: None)
    monkeypatch.setattr(app, "STATE", type("S", (dict,), {"set": dict.__setitem__})())
    monkeypatch.setattr(app.team_router, "other_owner", lambda *a, **k: None)
    return hermes


def send(sid, tier):
    async def go():
        return await app._chat_send({"profile": "default", "sessionId": sid, "text": "what is 15% of 240", "tier": tier})
    return json.loads(bytes(asyncio.run(go()).body))


def test_a_threads_send_never_touches_the_bot_chat(sending):
    async def opened():
        return await app._take_session("default", LUNA)

    _stored, live = asyncio.run(opened())
    sending.calls.clear()
    out = send(live, "fast")
    assert out["runningModel"] == LUNA and sending.models["bot-chat"] == SOL
    assert [m for m, _ in sending.calls] == ["prompt.submit"]  # it was opened on this model a moment ago


def test_a_thread_on_another_model_is_still_switched(sending):
    async def opened():
        return await app._take_session("default", LUNA)

    _stored, live = asyncio.run(opened())
    out = send(live, "deep")
    assert out["runningModel"] == TERRA and sending.models[live] == TERRA and sending.models["bot-chat"] == SOL


def test_the_bot_chats_own_send_still_checks_and_switches_it(sending):
    out = send("bot-chat", "fast")
    assert out["runningModel"] == LUNA and sending.models["bot-chat"] == LUNA


def test_the_same_words_are_measured_once(monkeypatch):
    asked = []
    monkeypatch.setattr(example_router, "_said_vecs", {})
    monkeypatch.setattr(example_router, "http_embed", lambda texts, timeout: asked.append(texts) or [[1.0]])
    for _ in range(3):
        assert example_router.embed_message("what time is it", 1) == [[1.0]]
    assert len(asked) == 1
    for i in range(example_router.KEEP_VECS + 5):
        example_router.embed_message(f"message {i}", 1)
    assert len(example_router._said_vecs) == example_router.KEEP_VECS


def test_a_failed_measure_is_tried_again(monkeypatch):
    monkeypatch.setattr(example_router, "_said_vecs", {})
    answers = [None, [[1.0]]]
    monkeypatch.setattr(example_router, "http_embed", lambda texts, timeout: answers.pop(0))
    assert example_router.embed_message("hello there", 1) is None
    assert example_router.embed_message("hello there", 1) == [[1.0]]


@pytest.mark.parametrize(("error", "stuck"), [(TimeoutError(), True), (ConnectionRefusedError(), False)])
def test_a_stuck_server_is_waited_for_once(monkeypatch, error, stuck):
    asked = []

    def fail(req, timeout):
        asked.append(req.full_url)
        raise error

    monkeypatch.setattr(example_router, "_stalled", {"until": 0.0})
    monkeypatch.setattr(example_router.urllib.request, "urlopen", fail)
    assert example_router.http_embed(["hi"], 1) is None
    assert example_router.stalled() is stuck
    assert team_router.laya("hi", {}) is None
    assert len(asked) == (1 if stuck else 2)  # not stuck, only off: Laya is still asked
