"""KHA-164: the Routines window. Runs against Hermes' own cron module, in a folder of its own."""
from __future__ import annotations

import asyncio
import json
import os
import tempfile
import time
from datetime import datetime, timedelta

os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

import pytest

from groove_hub import app, config, routines
from bot_world import Req, World

SAVE = app._save_routine  # World puts a stand-in there


@pytest.fixture
def world(tmp_path, monkeypatch):
    w = World(tmp_path, monkeypatch)
    w.add("default", "El Faro", "Lead")
    w.add("recall", "Recall", "Quizzes")
    w.data = {"sections": []}
    monkeypatch.setattr(app, "_save_routine", SAVE)
    monkeypatch.setattr(app, "ROUTINE_CHECK", 0.01)
    monkeypatch.setattr(app, "profile_model", lambda p: {"provider": "openai-codex", "model": "gpt-6-luna"})
    monkeypatch.setattr(app, "_bot_chat_id", lambda p: asyncio.sleep(0, f"chat-{p}"))
    return w


def call(endpoint, body=None, wait=True, **query) -> dict:
    async def go():
        request = Req(body or {})
        request.query_params = query
        out = await endpoint(request)
        if wait:
            while app._BACKGROUND:
                await asyncio.gather(*list(app._BACKGROUND))
        return {**json.loads(bytes(out.body)), "status": out.status_code}
    return asyncio.run(go())


def make(profile="default", when="0 6 * * *", **more) -> dict:
    rows = call(app.routines_save, {"profile": profile, "name": "Morning briefing", "when": when, "prompt": "Brief me", **more})["routines"]
    return rows[-1]


def job(profile, job_id) -> dict:
    with routines.store(profile) as jobs:
        return next((j for j in jobs.list_jobs(include_disabled=True) if j["id"] == job_id), None)


def ran(profile, job_id, ok=True, error=None):
    with routines.store(profile) as jobs:
        jobs.mark_job_run(job_id, ok, error)


def test_every_bots_routines_in_one_list(world):
    make()
    make("recall", when="0 20 * * *")
    out = call(app.routines_all)
    assert [(r["profile"], r["when"], r["running"], r["problem"]) for r in out["routines"]] == [
        ("default", "0 6 * * *", False, None), ("recall", "0 20 * * *", False, None)]
    assert out["failed"] == [] and out["own"]["recall"] == "gpt-6-luna" and isinstance(out["offset"], int)
    assert [m["model"] for m in out["models"]] == ["gpt-6-luna", "gpt-6.1-terra"]


def test_a_bot_that_can_not_be_read_does_not_hide_the_others(world, monkeypatch):
    make()
    real = app._routines
    monkeypatch.setattr(app, "_routines", lambda p, *a: 1 / 0 if p == "recall" else real(p, *a))
    out = call(app.routines_all)
    assert out["failed"] == ["recall"] and len(out["routines"]) == 1


def test_a_failed_run_says_why_until_one_works(world):
    r = make()
    ran("default", r["id"], ok=False, error="httpx.ConnectError: nodename nor servname provided")
    bad = call(app.routines_view, profile="default")["routines"][0]["problem"]
    assert "No connection" in bad["text"] and bad["at"]
    ran("default", r["id"])
    assert call(app.routines_view, profile="default")["routines"][0]["problem"] is None


def test_the_x_clears_this_failure_and_not_the_next(world):
    r = make()
    problem = lambda: call(app.routines_view, profile="default")["routines"][0]["problem"]  # noqa: E731
    ran("default", r["id"], ok=False, error="429 rate limit")
    assert problem()
    out = call(app.routines_dismiss, {"profile": "default", "id": r["id"]})
    assert out["routines"][0]["problem"] is None and problem() is None
    time.sleep(0.01)
    ran("default", r["id"], ok=False, error="429 rate limit")
    assert problem()["text"] == "The usage limit was reached."
    assert call(app.routines_dismiss, {"profile": "default", "id": "gone"})["status"] == 200


def test_a_failed_routine_is_not_the_chats_last_message():
    notice = "\u26a0\ufe0f Cron 'Check open orders' failed: the usage limit was reached. Run log: `hermes cron runs 3acb`."
    app.LAST_SEEN.pop("scout", None)
    app.remember_reply("scout", "Your parcel is on its way.", announce=False)
    app.remember_reply("scout", notice, announce=False)
    assert app.LAST_SEEN["scout"]["preview"] == "Your parcel is on its way."
    assert app._own_reply([{"role": "assistant", "content": "Hi"}, {"role": "assistant", "content": notice}])["content"] == "Hi"
    assert app._latest_preview({"preview": notice, "last_active": 5}, {}, {}) == {"preview": None, "lastActive": 5}
    app.LAST_SEEN.pop("scout", None)


def test_a_missed_run_shows_with_its_planned_time(world):
    r = make()
    from cron import executions
    with routines.store("default"):
        executions.record_missed_occurrences(r["id"], count=1, detail="asleep", first_instant=(datetime.now().astimezone() - timedelta(hours=1)).isoformat())
    bad = call(app.routines_view, profile="default")["routines"][0]["problem"]
    assert bad["missed"] and bad["text"] == "The computer was asleep or off." and bad["at"]
    call(app.routines_run, {"profile": "default", "id": r["id"]})
    assert call(app.routines_view, profile="default")["routines"][0]["problem"] is None  # running now


def test_run_now_keeps_the_planned_time(world):
    r = make()
    planned = job("default", r["id"])["next_run_at"]
    row = call(app.routines_run, {"profile": "default", "id": r["id"]})["routines"][0]
    assert row["running"] and row["enabled"]
    now = job("default", r["id"])
    assert now["manual_run_restore_at"] == planned
    call(app.routines_run, {"profile": "default", "id": r["id"]})  # pressed twice: still one run
    assert job("default", r["id"])["manual_run_at"] == now["manual_run_at"]


def test_an_off_routine_runs_once_and_stays_off(world):
    r = make()
    call(app.routines_toggle, {"profile": "default", "id": r["id"], "enabled": False})
    row = call(app.routines_run, {"profile": "default", "id": r["id"]}, wait=False)["routines"][0]
    assert row["running"] and row["enabled"] is False  # Hermes has it on for the run; the owner sees it off
    assert job("default", r["id"])["enabled"] and list(world.data["routinesOnce"]) == [f"default|{r['id']}"]
    since = time.time()
    assert routines.settle_run("default", r["id"], since, since) is False  # not over yet
    ran("default", r["id"])
    asyncio.run(app._switch_off_after("default", r["id"]))
    assert job("default", r["id"])["state"] == "paused" and world.data["routinesOnce"] == {}


def test_switching_it_on_meanwhile_wins(world):
    r = make()
    call(app.routines_toggle, {"profile": "default", "id": r["id"], "enabled": False})
    call(app.routines_run, {"profile": "default", "id": r["id"]}, wait=False)
    call(app.routines_toggle, {"profile": "default", "id": r["id"], "enabled": True})
    asyncio.run(app._switch_off_after("default", r["id"]))
    assert job("default", r["id"])["enabled"]


def test_editing_changes_only_what_was_changed(world):
    r = make(model={"provider": "openai-codex", "model": "gpt-6.1-terra"})
    assert r["model"]["model"] == "gpt-6.1-terra"
    before = job("default", r["id"])["next_run_at"]
    body = {"profile": "default", "id": r["id"], "name": "Brief", "when": r["when"], "prompt": "Brief me well"}
    row = call(app.routines_save, body)["routines"][0]  # an older app doesn't know about models
    assert row["name"] == "Brief" and row["model"]["model"] == "gpt-6.1-terra" and job("default", r["id"])["next_run_at"] == before
    row = call(app.routines_save, {**body, "model": None, "when": "30 7 * * 1"})["routines"][0]
    assert row["model"] is None and row["when"] == "30 7 * * 1"


def test_moving_keeps_its_settings_and_never_leaves_two(world):
    r = make(model={"provider": "openai-codex", "model": "gpt-6.1-terra"})
    call(app.routines_toggle, {"profile": "default", "id": r["id"], "enabled": False})
    body = {"profile": "default", "id": r["id"], "name": "Brief", "when": "0 7 * * *", "prompt": "Brief me", "to": "recall"}
    assert call(app.routines_save, body)["routines"] == []
    moved = call(app.routines_view, profile="recall")["routines"][0]
    assert (moved["name"], moved["when"], moved["enabled"], moved["model"]["model"]) == ("Brief", "0 7 * * *", False, "gpt-6.1-terra")
    assert job("recall", moved["id"])["origin"] == {"platform": "local", "chat_id": "chat-recall"}


def test_a_move_that_can_not_finish_leaves_the_old_one(world, monkeypatch):
    r = make()
    from cron import jobs
    real = jobs.remove_job
    monkeypatch.setattr(jobs, "remove_job", lambda i: 1 / 0 if i == r["id"] else real(i))
    out = call(app.routines_save, {"profile": "default", "id": r["id"], "name": "x", "when": "0 7 * * *", "prompt": "y", "to": "recall"})
    assert out["status"] == 400 and job("default", r["id"]) and call(app.routines_view, profile="recall")["routines"] == []


def test_only_to_a_bot_that_exists_and_not_with_files_of_its_own(world):
    r = make()
    body = {"profile": "default", "id": r["id"], "name": "x", "when": "0 7 * * *", "prompt": "y"}
    assert call(app.routines_save, {**body, "to": "ghost"})["status"] == 400
    with routines.store("default") as jobs:
        jobs.update_job(r["id"], {"context_from": ["other"]})
    out = call(app.routines_save, {**body, "to": "recall"})
    assert out["status"] == 400 and "can't move" in out["error"] and job("default", r["id"])


def suggest(monkeypatch, reply: dict, covered=None, text="quiz me every friday at 5"):
    seen = {}
    monkeypatch.setattr(app.bot_maker, "covered", lambda *_a: covered)
    monkeypatch.setattr(app, "complete", lambda _p, _s, user, *_a: seen.update(json.loads(user)) or json.dumps(reply))
    return call(app.routines_suggest, {"text": text, "now": "2026-12-25T07:20"}), seen


GOOD = {"title": "Friday quiz", "what": "Quiz the owner on five weak topics.", "when": "0 17 * * 5", "bot": "recall", "why": "Recall does quizzes", "same_as": None}


def test_one_sentence_becomes_a_routine_and_nothing_is_made(world, monkeypatch):
    r = make()
    out, seen = suggest(monkeypatch, {**GOOD, "same_as": r["id"]})
    made = out["routine"]
    assert (made["name"], made["when"], made["profile"], made["why"], made["model"]) == ("Friday quiz", "0 17 * * 5", "recall", "Recall does quizzes", None)
    assert made["same"] == {"id": r["id"], "name": "Morning briefing", "profile": "default"}
    assert seen["now"] == "Friday 2026-12-25T07:20" and [t["id"] for t in seen["team"]] == ["default", "recall"]
    assert call(app.routines_view, profile="recall")["routines"] == []


def test_the_bot_picker_wins_over_the_model(world, monkeypatch):
    out, seen = suggest(monkeypatch, {**GOOD, "bot": "ghost"}, covered="default")
    assert out["routine"]["profile"] == "default" and seen["bot"] == "default"


def test_hard_work_suggests_the_strong_model(world, monkeypatch):
    monkeypatch.setattr(app.team_router, "tier_for", lambda *_a: ("deep", "careful work"))
    assert suggest(monkeypatch, GOOD)[0]["routine"]["model"]["model"] == "gpt-6.1-terra"


@pytest.mark.parametrize("change,status", [({"what": "Buy whey every month"}, 422), ({"bot": "ghost"}, 422), ({"what": ""}, 422)])
def test_what_a_suggestion_may_not_be(world, monkeypatch, change, status):
    out, _ = suggest(monkeypatch, {**GOOD, **change})
    assert out["status"] == status and out["error"]


@pytest.mark.parametrize("when,ok", [("*/5 * * * *", False), ("0 9 * * *", True), ("2026-12-26T09:00", True), ("2026-12-24T09:00", False),
                                     ("tomorrow", False), ("2026-13-40T09:00", False)])
def test_a_time_that_can_not_be_used_is_left_for_the_owner(when, ok):
    assert routines.good_when(when, datetime(2026, 12, 25, 7, 20)) is ok


@pytest.mark.parametrize("status,error,words", [("error", "HTTP 429: usage limit reached", "usage limit"), ("error", "token expired", "sign-in"),
    ("missed", "", "asleep"), ("delivery_failed", "x", "could not be posted"), ("error", "Boom\nTraceback", "Boom"), ("error", "ValueError: Boom", "Boom"),
    ("error", "RuntimeError: Operation interrupted: waiting for model response (1006.7s elapsed).", "did not answer"), ("error", "", "did not finish")])
def test_plain_words_for_what_went_wrong(status, error, words):
    said = routines.plain_error(status, error)
    assert words in said and "Error:" not in said
