"""KHA-140: Change bot teaches Sauron, everyday questions don't land on the Buyer, and a thread he placed stays put."""
from __future__ import annotations

import asyncio
import json

import pytest

from groove_hub import app, example_router as er, route_learning as rl, team_router as tr
from groove_hub.threads import Threads
from test_example_router import CARDS, fake_embed

ASK = "which soup goes with bread"


@pytest.fixture(autouse=True)
def clean(tmp_path, monkeypatch):
    er._cache["key"] = None
    er._learned_vecs.clear()
    monkeypatch.setattr(rl, "FILE", tmp_path / "learned.json")


def best(text, learned):
    p = er.probabilities(text, list(CARDS), embed=fake_embed, cards=CARDS, learned=learned)
    return max(p, key=p.get)


def test_a_moved_message_goes_to_the_bot_he_chose_next_time():
    said = "move the dinner question"
    before = best(said, [])
    other = next(b for b in CARDS if b != before)
    assert best(said, [{"text": said, "bot": other}]) == other
    assert best("explain the lecture slide", [{"text": said, "bot": other}]) == best("explain the lecture slide", [])


def test_the_last_choice_wins_and_tiny_messages_teach_nothing():
    assert rl.learn(ASK, "chef") and rl.learn(ASK + "?", "mentor") and not rl.learn("do it", "chef")
    assert [(r["text"], r["bot"]) for r in rl.load()] == [(ASK + "?", "mentor")]


def test_a_broken_file_is_no_lesson():
    rl.FILE.write_text("{oops", encoding="utf-8")
    assert rl.load() == []


def test_a_press_counts_once_and_only_for_the_thread_right_after():
    now = [100.0]
    m = rl.Moves(lambda: now[0])
    m.pressed("chef", "coach")
    assert m.opened("mentor") == (False, None)
    assert m.opened("chef") == (True, "coach") and m.opened("chef") == (False, None)
    m.pressed("chef", "coach")
    now[0] += rl.MOVE_WINDOW + 1
    assert m.opened("chef") == (False, None)


def test_only_shopping_talk_can_reach_the_buyer_by_topic():
    cards = [tr.card(p, p.title(), "", f"the job of {p} for him", None, p == "default") for p in ("default", "buyer", "chef")]
    fake = lambda text, pool: {p: (0.9 if p == "buyer" else 0.6 if p == "default" else 0.01) for p in pool}  # noqa: E731
    assert tr.route("how do I renew my passport", cards, examples=fake)["bot"] == "default"
    assert tr.route("where is my parcel right now", cards, examples=fake)["bot"] == "buyer"
    assert tr.other_owner("how do I renew my passport", "chef", cards, examples=fake)["profile"] == "default"


def test_moving_a_task_learns_it_marks_it_and_stops_the_first_bot(tmp_path, monkeypatch):
    calls = []

    class Bot:
        def __init__(self, name): self.name = name

        async def call(self, method, params, timeout=0):
            calls.append((self.name, method))
            return {"session_id": f"s-{self.name}", "stored_session_id": f"s-{self.name}", "running": True}

    class Req:
        client = None
        headers: dict = {}

        def __init__(self, body): self.body = body

        async def json(self): return self.body

    async def yes(*_a, **_k): return True
    monkeypatch.setattr(app, "THREADS", Threads(tmp_path / "threads.json"))
    monkeypatch.setattr(app, "TEAM_LOG", tmp_path / "log.jsonl")
    monkeypatch.setattr(app, "MOVES", rl.Moves())
    monkeypatch.setattr(app, "authorized", lambda _r: True)
    monkeypatch.setattr(app, "_known_profile", yes)
    monkeypatch.setattr(app, "link", Bot)
    monkeypatch.setattr(app.HUB, "send", yes)
    monkeypatch.setattr(app, "_name_later", lambda *a: None)
    raw, new = app.team_feedback, app.threads_new

    async def go():
        await new(Req({"profile": "coach", "title": ASK}))
        assert rl.load() == []  # nothing pressed, nothing learned
        await raw(Req({"kind": "change", "bot": "coach", "to": "chef"}))
        out = json.loads((await new(Req({"profile": "chef", "title": ASK}))).body)
        await asyncio.sleep(0.05)
        return out["thread"]["id"]

    made = asyncio.run(go())
    assert [(r["text"], r["bot"]) for r in rl.load()] == [(ASK, "chef")]
    assert app.THREADS.find("chef", made)["route"]["reason"] == "you moved it"
    assert ("coach", "session.interrupt") in calls and ("chef", "session.interrupt") not in calls
