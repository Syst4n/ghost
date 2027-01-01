"""Changes that count without a restart, and the restart that waits (live_changes.py, 1 Jan 2027)."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import live_changes  # noqa: E402


def skill(folder: Path, name: str, about: str, body: str = "steps") -> None:
    (folder / name).mkdir(parents=True, exist_ok=True)
    (folder / name / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {about}\n---\n{body}\n", encoding="utf-8")


def test_only_what_stands_in_the_prompt_tells_a_bot_again(tmp_path):
    shared, home = tmp_path / "shared", tmp_path / "ann"
    skill(shared, "maps", "find places")
    skill(home / "skills", "own", "my steps")
    (home / "SOUL.md").write_text("job one", encoding="utf-8")
    watch, homes = live_changes.Watch(shared), {"ann": home}
    assert watch.changed(homes) == []                       # the first look is the start
    (home / "SOUL.md").write_text("job two", encoding="utf-8")
    assert watch.changed(homes) == [] and watch.changed(homes) == ["ann"] and watch.changed(homes) == []
    skill(home / "skills", "own", "my steps", body="other steps")
    assert watch.changed(homes) == [] and watch.changed(homes) == []   # the bot reads a skill's steps when it uses it
    skill(shared, "maps", "find places and routes")
    watch.changed(homes)
    assert watch.changed(homes) == ["ann"]
    (home / "SOUL.md").write_text("job three", encoding="utf-8")
    watch.told("ann", home)                                 # the app saved it and told Hermes itself
    assert watch.changed(homes) == [] and watch.changed(homes) == []


def test_a_broken_guard_file_is_not_handed_out(tmp_path):
    f = tmp_path / "guard.py"
    f.write_text("def a(:\n", encoding="utf-8")
    assert not live_changes.compiles(f)
    f.write_text("x = 1\n", encoding="utf-8")
    assert live_changes.compiles(f)


def run_restart(waits: list[str], do=None, cancel_after: int = 0):
    async def go():
        said, done = [], []
        box = SimpleNamespace()

        def busy():
            if cancel_after and len(said) >= cancel_after:
                box.restart.cancel()
            return waits.pop(0) if waits else ""

        async def act():
            done.append(1)
            return "ok"

        async def tell():
            said.append((box.restart.status["state"], box.restart.status["message"]))
        box.restart = live_changes.Restart(busy, {"hub": do or act, "bots": do or act}, tell)
        await box.restart.run("bots", step=0)
        return said, done, box.restart
    return asyncio.run(go())


def test_a_restart_waits_until_nobody_replies_twice_in_a_row():
    said, done, _ = run_restart(["Ann to finish", "", "Bob to finish", ""])
    assert done == [1]
    assert [m for s, m in said if s == "waiting"] == ["Waiting for Ann to finish", "Waiting for Bob to finish"]
    assert said[-1] == ("done", "ok")


def test_a_restart_can_be_called_off_and_a_failure_is_said():
    said, done, _ = run_restart(["Ann to finish"] * 50, cancel_after=1)
    assert not done and said[-1] == ("done", "Not restarted.")

    async def no():
        raise RuntimeError("live work")
    said, _done, restart = run_restart([], do=no)
    assert said[-1] == ("failed", "Not restarted: live work") and not restart.running
