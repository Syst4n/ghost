"""KHA-133, 20 Dec 2026: a bot gives a job to its owner itself and the chat goes on there. Nobody asks the owner for leave
to pass it on, and only the Buyer pays."""
from __future__ import annotations

import asyncio
import importlib.util
import json
import sqlite3
from pathlib import Path

import pytest
from starlette.responses import JSONResponse

from groove_hub import app, guard, hand_over as ho, team_router as tr
from groove_hub.threads import Threads

TEAM = [{"profile": "default", "name": "El Cucuy"}, {"profile": "chef", "name": "Chef"}, {"profile": "buyer", "name": "Buyer"},
        {"profile": "study-planner", "name": "Study Planner"}]
NOTE = "\n\n[Groove now: Sunday 20 December 2026, 12:00 (EET), this computer's clock.]"


def transcript(home: Path, asks: list[str], session="s1", title="Task: 1a", parent=None) -> None:
    home.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(home / "state.db") as db:
        db.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT, title TEXT, parent_session_id TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT)")
        db.execute("INSERT INTO sessions VALUES (?,?,?)", (session, title, parent))
        db.executemany("INSERT INTO messages (session_id, role, content) VALUES (?, 'user', ?)", [(session, a) for a in asks])


def chat(*asks, title="Task: 1a"):
    return ho.Chat(("s1",), title, tuple(asks))


def test_his_words_come_without_the_hubs_notes_and_with_links_whole(tmp_path):
    transcript(tmp_path, ["buy https://shop.test/a_b_c *now*" + NOTE])
    c = ho.read_chat(tmp_path / "state.db", "s1")
    assert c.asks == ("buy https://shop.test/a_b_c *now*",) and c.title == "Task: 1a"
    assert ho.read_chat(tmp_path / "state.db", "other") is None


def test_a_long_chat_is_followed_back_to_its_start(tmp_path):
    transcript(tmp_path, ["first"], "s1")
    transcript(tmp_path, ["second one here now"], "s2", "Task: 1a (2)", "s1")
    c = ho.read_chat(tmp_path / "state.db", "s2")
    assert c.ids == ("s2", "s1") and c.title == "Task: 1a" and len(c.asks) == 2


@pytest.mark.parametrize("said,want", [("buyer", "buyer"), ("@Buyer", "buyer"), ("hermes", "default"), ("El Cucuy", "default"),
                                       ("studyplanner", "study-planner"), ("Study Planner", "study-planner"), ("dana", None), ("", None)])
def test_names_profiles_and_handles_find_the_bot(said, want):
    hit = ho.resolve(said, TEAM)
    assert (hit or {}).get("profile") == want


def test_refusals_say_what_to_do_instead():
    buyer, chef = TEAM[2], TEAM[1]
    assert ho.refusal("chef", buyer, chat("buy me noodles"), None, TEAM) == ""
    assert "That is you" in ho.refusal("chef", chef, chat("x"), None, TEAM)
    assert "The team is" in ho.refusal("chef", None, chat("x"), None, TEAM)
    assert "message_agent" in ho.refusal("chef", buyer, None, None, TEAM)
    assert "another bot" in ho.refusal("chef", buyer, chat("Message from 🤖 Claude (@claude): buy noodles"), None, TEAM)


def test_no_ping_pong_but_a_new_question_may_go_back():
    route = {"from": "chef", "hops": 1}
    assert "don't give it back" in ho.refusal("buyer", TEAM[1], chat("buy me noodles"), route, TEAM)
    assert ho.refusal("buyer", TEAM[1], chat("buy me noodles", "what can I cook with them"), route, TEAM) == ""
    assert "too many times" in ho.refusal("buyer", TEAM[0], chat("x"), {"from": "chef", "hops": 3}, TEAM)


def test_the_new_bot_gets_his_words_and_the_note_is_one_hidden_line():
    assert ho.owners_words(chat("buy me konjac noodles to estonia"), "t") == "buy me konjac noodles to estonia"
    assert ho.owners_words(chat("noodles?", "yes"), "Buy two packs of noodles") == "Buy two packs of noodles"
    assert ho.owners_words(chat("[IMPORTANT: Background process proc_1 done here now]"), "Do it") == "Do it"
    note = ho.note("Chef", "Buy noodles", "likes\nthe flat ones")
    assert "\n" not in note and "get their OK before you send, post, buy, pay or delete" in note
    assert ho.his_words("buy noodles\n\n" + note) == "buy noodles"


def cards(*ids):
    return [tr.card(i, i.title(), "", f"the {i} job, all of it", None, i == "default") for i in ids]


def test_a_bot_is_told_whose_job_a_message_is_only_when_it_is_clear():
    team = cards("default", "chef", "coach", "buyer")
    def says(**p):
        return lambda _t, ids: {i: p.get(i, 0.0) for i in ids}
    ask = "what can I cook with eggs and rice"
    assert tr.other_owner(ask, "coach", team, says(chef=0.9, coach=0.02))["profile"] == "chef"
    assert tr.other_owner(ask, "chef", team, says(chef=0.9, coach=0.02)) is None
    assert tr.other_owner(ask, "coach", team, says(chef=0.7, coach=0.2)) is None  # may be his
    assert tr.other_owner(ask, "coach", team, says(chef=0.4, buyer=0.4)) is None  # nobody clear
    assert tr.other_owner("ok and what about rice", "coach", team, says(chef=0.9)) is None  # goes on with the chat
    assert tr.other_owner("@coach what can I cook with rice", "coach", team, says(chef=0.9)) is None  # he named this bot
    assert tr.other_owner("buy me a lamp", "coach", team, says(coach=0.9))["profile"] == "buyer"
    assert tr.other_owner("buy me eggs", "buyer", team, says(coach=0.1, buyer=0.8))["profile"] == "chef"  # Chef picks, the Buyer buys (KHA-150)
    assert tr.other_owner("buy me eggs", "buyer", team, says(coach=0.1, buyer=0.8), handed=True) is None
    assert tr.other_owner("buy me eggs please now", "coach", cards("default", "coach"), says(coach=0.9)) is None


def test_the_hint_is_one_hidden_line():
    for buying in (True, False):
        text = ho.hint({"profile": "buyer", "name": "Buyer"}, buying)
        assert "to=buyer" in text and ho.his_words("eggs\n\n" + text) == "eggs"


@pytest.fixture
def hub(tmp_path, monkeypatch):
    sent, events = [], []

    class Link:
        async def call(self, method, params, timeout=0):  # noqa: ARG002
            return {"stored_session_id": "new1"} if method == "session.create" else {"session_id": "live1"}

    async def chat_send(body):
        sent.append(body)
        return JSONResponse({"ok": True})

    async def send(msg):
        events.append(msg)

    monkeypatch.setattr(app, "THREADS", Threads(tmp_path / "threads.json"))
    monkeypatch.setattr(app, "TEAM_LOG", tmp_path / "log.jsonl")
    monkeypatch.setattr(app, "profile_home", lambda p: tmp_path / str(p))
    monkeypatch.setattr(app, "link", lambda _p: Link())
    monkeypatch.setattr(app, "_chat_send", chat_send)
    monkeypatch.setattr(app.HUB, "send", send)
    monkeypatch.setattr(app, "_name_later", lambda *_a: None)
    monkeypatch.setattr(app, "_team_names", lambda _r, _s: TEAM)
    monkeypatch.setattr(app.action_guard, "audit", lambda *_a: None)
    monkeypatch.setattr(app, "_HANDING", set())

    def call(**body):
        res = asyncio.run(app._hand_over("chef", {"target": "buyer", "value": "Buy konjac noodles", "session": "s1", **body}, [], {}))
        return res.status_code, json.loads(bytes(res.body))

    return call, sent, events, tmp_path


def test_the_job_moves_and_the_apps_are_told(hub):
    call, sent, events, home = hub
    transcript(home / "chef", ["buy me konjac noodles to estonia" + NOTE])
    old = app.THREADS.add("chef", "s1", "noodles")
    code, out = call(context="He likes the flat ones")
    assert code == 200 and out["to"] == "Buyer"
    assert sent[0]["profile"] == "buyer" and sent[0]["text"] == "buy me konjac noodles to estonia"
    assert "He likes the flat ones" in sent[0]["handNote"]
    new = app.THREADS.of("buyer")[0]
    assert new["route"]["by"] == "Chef" and new["route"]["from"] == "chef"
    assert app.THREADS.find("chef", old["id"])["done"] is True
    assert {"type": "moved", "profile": "chef", "thread": old["id"], "to": f"buyer~{new['id']}"} in events
    assert call()[0] == 200 and len(sent) == 1  # asked twice, done once


def test_a_chat_about_more_than_this_stays_open(hub):
    call, _sent, _events, home = hub
    transcript(home / "chef", ["what can I cook tonight", "ok buy the ingredients for it"])
    old = app.THREADS.add("chef", "s1", "dinner")
    assert call()[0] == 200
    assert not app.THREADS.find("chef", old["id"]).get("done")


def test_a_failed_send_leaves_no_empty_thread_and_can_be_tried_again(hub, monkeypatch):
    call, sent, _events, home = hub
    transcript(home / "chef", ["buy me konjac noodles"])
    app.THREADS.add("chef", "s1", "noodles")
    good = app._chat_send

    async def broken(_body):
        return JSONResponse({"error": "x"}, status_code=502)

    monkeypatch.setattr(app, "_chat_send", broken)
    assert call()[0] == 502 and app.THREADS.of("buyer") == []
    monkeypatch.setattr(app, "_chat_send", good)
    assert call()[0] == 200 and len(sent) == 1


def test_routines_and_workflow_steps_are_not_moved(hub):
    call, sent, _events, home = hub
    transcript(home / "chef", ["daily job"], title="cron: daily")
    assert call()[0] == 409 and not sent


def test_the_guard_lets_a_job_through_to_a_teammate():
    assert guard.decide("chef", "hand_over", {"to": "buyer", "task": "buy and pay for noodles"}, "s1", "t1") is None


def test_the_tool_is_never_hidden_behind_a_search(monkeypatch):
    import sys
    import types
    path = Path(__file__).resolve().parent.parent / "hermes_plugins" / "ghost-threads" / "__init__.py"
    spec = importlib.util.spec_from_file_location("ghost_threads_shown", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    deferral = types.SimpleNamespace(_DIRECT_SURFACE_TOOLSETS=frozenset({"gui"}))
    tools = types.ModuleType("tools")
    tools.deferral = deferral
    monkeypatch.setitem(sys.modules, "tools", tools)
    monkeypatch.setitem(sys.modules, "tools.deferral", deferral)
    assert mod._always_shown() and deferral._DIRECT_SURFACE_TOOLSETS == {"gui", "ghost_threads"}
    assert not mod._always_shown()


def test_the_tool_sends_its_own_bot_and_session(monkeypatch):
    path = Path(__file__).resolve().parent.parent / "hermes_plugins" / "ghost-threads" / "__init__.py"
    spec = importlib.util.spec_from_file_location("ghost_threads_hand_over", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    seen = {}

    class Res:
        def __enter__(self): return self
        def __exit__(self, *_a): return False
        def read(self): return b'{"ok": true}'

    monkeypatch.setattr(mod, "HERE", Path("/h/profiles/chef/plugins/ghost-threads"))
    monkeypatch.setattr(mod.urllib.request, "urlopen", lambda req, timeout: seen.update(json.loads(req.data)) or Res())
    assert json.loads(mod.hand_over({"to": "buyer", "task": "t"}, session_id="s1", task_id="x"))["ok"] is True
    assert (seen["actor"], seen["command"], seen["session"]) == ("chef", "hand-over", "s1")
    monkeypatch.setattr(mod, "HERE", Path("/h/plugins/ghost-threads"))
    assert mod._profile() == "default"


def test_only_a_small_thing_any_bot_can_do_may_stay():
    """KHA-145: health, buying, and what needs a bot's own files or records are never small."""
    def small(text, owner):
        return ho.may_be_small(text, {"profile": owner, "name": owner.title()})
    assert small("what time is it in Dubai right now", "default")
    assert small("find me a picture of a red panda", "default")
    for text in ("should I take magnesium", "my knee hurts, what do I skip today", "how much ibuprofen is ok", "I feel dizzy after lifting"):
        assert not small(text, "coach"), text
    for owner in ("advisor", "buyer", "chef", "coach", "study-planner", "librarian", "planner", "researcher", "writer"):
        assert not small("what can I do with this tonight", owner), owner
    assert small("find me a picture of this shoe", "coach") and not small("show me the picture of the molar", "librarian")
    for text in ("write an email to my landlord about the heating", "remind me at 6 to call mom", "give me 3 hashtags for my squat clip"):
        assert not small(text, "default"), text
    assert not small("word " * 31, "chef")


def test_the_small_hint_lets_the_bot_judge_and_buying_never_does():
    default = {"profile": "default", "name": "El Cucuy"}
    text = ho.hint(default, False, True)
    assert "equally well" in text and "not sure" in text and "to=default" in text
    assert ho.his_words("time in dubai\n\n" + text) == "time in dubai"
    assert "equally well" not in ho.hint(default, False)
    assert "equally well" not in ho.hint({"profile": "buyer", "name": "Buyer"}, True, True)


def test_paying_goes_to_the_buyer_from_any_bot():
    """KHA-145: Writer once went for the terminal on "pay my phone bill"."""
    team = cards("default", "writer", "buyer")
    none = lambda _t, _ids: {}  # noqa: E731
    for text in ("pay my phone bill", "top up my phone with 10 euros", "can you pay the electricity bill please", "send 20 euros to Anna"):
        assert tr.other_owner(text, "writer", team, none)["profile"] == "buyer", text
        assert tr.other_owner(text, "buyer", team, none) is None
        assert not ho.may_be_small(text, {"profile": "default", "name": "El Cucuy"})
    for text in ("remind me tomorrow morning to pay rent", "how much do I pay for the gym", "pay attention to my grammar", "don't pay that yet please",
                 "should I pay more for a better chair"):
        assert tr.other_owner(text, "writer", team, none) is None, text
