"""KHA-159: the bots and routines lists answer quickly while Hermes is busy, and never show something that was changed."""
from __future__ import annotations

import asyncio
import json
import os
import tempfile
import time

os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

import pytest

from groove_hub import app, config, hermes, phone_updates
from bot_world import Req, World


@pytest.fixture
def world(tmp_path, monkeypatch):
    w = World(tmp_path, monkeypatch)
    w.add("default", "El Cucuy", "Lead")
    w.add("recall", "Recall", "Quizzes")
    monkeypatch.setattr(app, "profile_model", lambda p: {"provider": "openai-codex", "model": "gpt-6-luna"})
    w.gate = None

    real = w.call

    async def call(profile, method, args):
        if method == "profiles.list" and w.gate is not None:
            rows = await real(profile, method, args)  # what Hermes knew when it was asked
            await w.gate.wait()
            return rows
        return await real(profile, method, args)
    w.call = call
    return w


async def names() -> list[str]:
    out = json.loads((await app.roster_view(Req())).body)
    return [b["name"] for b in out["bots"]]


@pytest.fixture(autouse=True)
def open_door(monkeypatch):
    monkeypatch.setattr(app, "authorized", lambda _r: True)
    monkeypatch.setattr(app, "_clear_bad_auth", lambda _r: None)


def test_both_lists_answer_while_hermes_is_stuck(world):
    async def go():
        assert await names() == ["El Cucuy", "Recall"]
        world.gate = asyncio.Event()
        at = time.monotonic()
        assert await names() == ["El Cucuy", "Recall"]
        assert (await app.routines_all(Req())).status_code == 200
        assert time.monotonic() - at < 2
        world.gate.set()
        await app.BOTS._task
    asyncio.run(go())


def test_last_known_bots_are_there_right_after_a_restart(world):
    async def go():
        await names()
        world.gate = asyncio.Event()
        app.BOTS.__init__(app.BOTS.fetch, app.BOTS.file, app.BOTS.tell)  # a new hub, same folder
        assert await names() == ["El Cucuy", "Recall"]
        app.BOTS._task.cancel()
    asyncio.run(go())
    assert (world.state / "last-bots.json").stat().st_mode & 0o077 == 0


def test_a_hermes_that_fails_leaves_the_last_known_bots(world):
    async def go():
        await names()
        world.fail["profiles.list"] = "gateway down"
        assert await names() == ["El Cucuy", "Recall"]
    asyncio.run(go())


def test_without_any_known_bots_the_reason_is_passed_on(world):
    world.fail["profiles.list"] = "gateway down"
    out = asyncio.run(app.roster_view(Req()))
    assert out.status_code == 503 and "gateway down" in json.loads(out.body)["error"]


def test_a_rename_shows_at_once_and_an_older_answer_does_not_undo_it(world):
    async def go():
        await names()
        gate = world.gate = asyncio.Event()
        await names()  # Hermes is asked now and will answer with the old name
        old = app.roster_rows
        app.roster_rows = lambda **_k: asyncio.sleep(0, list(world.rows.values()))  # only the rename's own check is quick
        try:
            await app._save_meta("recall", {"name": "Quizzer"})
        finally:
            app.roster_rows = old
        assert await names() == ["El Cucuy", "Quizzer"]
        gate.set()
        await app.BOTS._task
        assert await names() == ["El Cucuy", "Quizzer"]
    asyncio.run(go())


def test_a_deleted_bot_is_gone_at_once(world):
    async def go():
        await names()
        world.gate = asyncio.Event()
        app.BOTS.drop("recall")
        assert await names() == ["El Cucuy"]
        app.BOTS._task.cancel()
    asyncio.run(go())


def test_a_bot_whose_folder_is_gone_is_not_listed(world):
    async def go():
        await names()
        world.gate = asyncio.Event()
        config.profile_home("recall").rename(world.home / "moved")
        assert await names() == ["El Cucuy"]
        app.BOTS._task.cancel()
    asyncio.run(go())


def test_the_apps_are_told_when_the_late_answer_is_different_and_only_then(world):
    async def go():
        await names()
        for add in (False, True):
            if add:
                world.add("chef", "Chef")
            world.sent.clear()
            world.gate = asyncio.Event()
            await names()
            world.gate.set()
            await app.BOTS._task
            assert [m["type"] for m in world.sent if m["type"] == "roster"] == (["roster"] if add else [])
        world.gate = None
        assert await names() == ["El Cucuy", "Recall", "Chef"]
    asyncio.run(go())


def test_changed_routines_and_finished_runs_show_while_hermes_is_stuck(world, monkeypatch):
    rows = [{"id": "a", "name": "Quiz", "enabled": True, "running": True}]
    monkeypatch.setattr(app, "_routines", lambda p, *_a: list(rows) if p == "recall" else [])
    monkeypatch.setattr(app, "_routine_clock", lambda *_a: 60)

    async def listed():
        return json.loads((await app.routines_all(Req())).body)["routines"]

    async def go():
        await listed()
        world.gate = asyncio.Event()
        rows[0] = {"id": "a", "name": "Evening quiz", "enabled": False, "running": False}
        assert await listed() == [{**rows[0], "profile": "recall"}]
        rows.clear()
        assert await listed() == []
        app.BOTS._task.cancel()
    asyncio.run(go())


def test_a_bots_model_is_read_again_only_when_its_file_changed(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HERMES_HOME", tmp_path)
    monkeypatch.setattr(hermes, "profile_home", lambda _p: tmp_path)
    reads = []
    monkeypatch.setattr(hermes, "_read_profile_model", lambda p: reads.append(p) or {"model": str(len(reads))})
    hermes._MODELS.clear()
    (tmp_path / "config.yaml").write_text("a: 1")
    assert [hermes.profile_model("x")["model"] for _ in range(3)] == ["1", "1", "1"]
    (tmp_path / "config.yaml").write_text("a: 22")
    assert hermes.profile_model("x")["model"] == "2"


def test_phone_builds_wait_for_a_quiet_computer_and_run_gently(monkeypatch):
    monkeypatch.setattr(phone_updates.os, "cpu_count", lambda: 8)
    monkeypatch.setattr(phone_updates.os, "getloadavg", lambda: (240.0, 1, 1), raising=False)
    assert not phone_updates.computer_quiet()
    monkeypatch.setattr(phone_updates.os, "getloadavg", lambda: (3.0, 1, 1), raising=False)
    assert phone_updates.computer_quiet()
    if phone_updates.sys.platform == "darwin":
        assert phone_updates._gently(["npx"]) == ["/usr/sbin/taskpolicy", "-b", "npx"]
