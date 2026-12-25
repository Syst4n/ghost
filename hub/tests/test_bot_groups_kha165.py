"""KHA-165: groups are added, renamed and deleted from the bot list, and the bots in them go along."""
from __future__ import annotations

import asyncio
import json
import os
import tempfile

os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

import pytest

from groove_hub import app
from bot_world import Req, World


@pytest.fixture
def world(tmp_path, monkeypatch):
    w = World(tmp_path, monkeypatch)
    w.add("default", "El Cucuy", "Lead", None, "# El Cucuy\n\n## Your job\n- reminders\n")
    w.add("chef", "Chef", "Recipes", "Training", "# Chef\n\n## Your job\n- recipes\n")
    w.add("recall", "Recall", "Quizzes", "Home", "# Recall\n\n## Your job\n- quiz questions\n")
    app.STATE.set("sections", ["Training", "Home"])
    return w


def edit(**body):
    async def all_of_it():
        out = await app.edit_section(Req(body))
        while app._BACKGROUND:
            await asyncio.gather(*list(app._BACKGROUND))
        return out
    app._SETTLE_LOCK, app._TEAM_LOCK = asyncio.Lock(), asyncio.Lock()
    answer = asyncio.run(all_of_it())
    return answer.status_code, json.loads(answer.body)


def group_of(profile: str):
    rows = asyncio.run(app.roster_rows())
    return app._meta_for(next(r for r in rows if r["name"] == profile), app.load_seed()).get("section")


def test_add_puts_an_empty_group_last_and_moves_nobody(world):
    assert edit(action="add", name="  Travel ") == (200, {"ok": True, "sections": ["Training", "Home", "Travel"]})
    assert app.STATE.get("sections") == ["Training", "Home", "Travel"]
    assert (group_of("chef"), group_of("recall")) == ("Training", "Home")


@pytest.mark.parametrize("name, status", [("", 400), ("   ", 400), ("training", 409), ("Unassigned", 409)])
def test_a_name_that_cannot_be_used_is_refused(world, name, status):
    assert edit(action="add", name=name)[0] == status
    assert app.STATE.get("sections") == ["Training", "Home"]


def test_rename_takes_the_bots_along(world):
    assert edit(action="rename", name="Training", to="Fitness")[0] == 200
    assert app.STATE.get("sections") == ["Fitness", "Home"]
    assert (group_of("chef"), group_of("recall")) == ("Fitness", "Home")


def test_rename_may_change_only_the_capitals_but_not_take_another_groups_name(world):
    assert edit(action="rename", name="Training", to="home")[0] == 409
    assert edit(action="rename", name="Training", to="TRAINING")[0] == 200
    assert group_of("chef") == "TRAINING"


def test_delete_keeps_the_bots_without_a_group(world):
    assert edit(action="delete", name="Training")[0] == 200
    assert app.STATE.get("sections") == ["Home"]
    assert group_of("chef") is None
    assert edit(action="delete", name="Training")[0] == 409
