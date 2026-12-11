"""KHA-84 (10 Dec 2026): a step's own model, Run from this step, and locked steps kept on save.
Run: python -m pytest tests/test_workflow_board_kha84.py"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

from groove_hub import workflow_engine as engine  # noqa: E402


def node(nid: str, kind: str, **fields: str) -> dict:
    return {"id": nid, "kind": kind, "x": 0, "y": 0, "fields": fields}


def edge(a: str, b: str) -> dict:
    return {"id": f"{a}-{b}", "from": a, "to": b}


class Fakes:
    def __init__(self) -> None:
        self.asked: list[tuple[str, str, dict | None]] = []
        self.thought: list[tuple[str, dict | None]] = []

    async def ask_bot(self, profile: str, task: str, lead: str = "default", model: dict | None = None) -> str:
        self.asked.append((profile, task, model))
        return f"{profile}: {task}"

    async def think(self, prompt: str, model: dict | None = None) -> str:
        self.thought.append((prompt, model))
        return "thought"

    async def notify(self, title: str, body: str) -> None:
        return None

    def deps(self) -> engine.Deps:
        return engine.Deps(ask_bot=self.ask_bot, think=self.think, notify=self.notify, changed=lambda run: None)


def flow(nodes: list[dict], edges: list[dict]) -> dict:
    return {"id": "wf", "name": "Brief", "active": False, "nodes": nodes, "edges": edges}


def test_a_step_with_its_own_model_passes_it_and_one_without_passes_none():
    fakes = Fakes()
    wf = flow([node("t", "trigger"), node("a", "agent", bot="atlas", task="go", provider="anthropic", model="claude-x"),
               node("b", "agent", bot="atlas", task="again", provider="", model=""),
               node("l", "llm", prompt="sum", provider="openrouter", model="openai/gpt-5")],
              [edge("t", "a"), edge("a", "b"), edge("b", "l")])
    run = asyncio.run(engine.Runner(fakes.deps()).run(wf))
    assert run["state"] == "done"
    assert fakes.asked[0][2] == {"provider": "anthropic", "model": "claude-x"}
    assert fakes.asked[1][2] is None
    assert fakes.thought[0][1] == {"provider": "openrouter", "model": "openai/gpt-5"}


def test_old_stand_ins_without_a_model_argument_still_work():
    async def ask(profile: str, task: str, lead: str = "default") -> str:
        return "ok"

    async def think(prompt: str) -> str:
        return "ok"

    async def notify(title: str, body: str) -> None:
        return None

    deps = engine.Deps(ask_bot=ask, think=think, notify=notify, changed=lambda r: None)
    wf = flow([node("t", "trigger"), node("a", "agent", bot="x", task="go"), node("l", "llm", prompt="p")],
              [edge("t", "a"), edge("a", "l")])
    assert asyncio.run(engine.Runner(deps).run(wf))["state"] == "done"


def test_run_from_a_step_reruns_it_and_what_follows_and_keeps_what_came_before():
    fakes = Fakes()
    wf = flow([node("t", "trigger"), node("p", "prompt", text="news"), node("a", "agent", bot="atlas", task="{{input}}"),
               node("b", "agent", bot="iris", task="check {{input}}"), node("side", "agent", bot="zed", task="other")],
              [edge("t", "p"), edge("p", "a"), edge("a", "b"), edge("t", "side")])
    previous = {"steps": {"t": {"state": "done", "output": ""}, "p": {"state": "done", "output": "old news"},
                          "a": {"state": "done", "output": "old"}}}
    run = asyncio.run(engine.Runner(fakes.deps()).run(wf, start="a", previous=previous))
    assert run["state"] == "done"
    assert [who for who, _, _ in fakes.asked] == ["atlas", "iris"]  # "side" is not after "a": it doesn't run
    assert fakes.asked[0][1] == "old news"  # the step before it gives what it gave last time
    assert run["steps"]["p"]["output"] == "old news"
    assert run["steps"]["side"]["state"] == "skipped"
    assert "resumed" not in run and run["from"] == "a"


def test_run_from_a_step_whose_inputs_never_ran_still_runs_it():
    fakes = Fakes()
    wf = flow([node("t", "trigger"), node("a", "agent", bot="atlas", task="go"), node("b", "agent", bot="iris", task="{{input}}")],
              [edge("t", "a"), edge("a", "b")])
    run = asyncio.run(engine.Runner(fakes.deps()).run(wf, start="a", previous=None))
    assert run["steps"]["a"]["state"] == "done"
    assert run["steps"]["b"]["state"] == "done"


def test_a_locked_step_stays_locked_when_saved_and_junk_is_dropped():
    wf = flow([{**node("t", "trigger"), "locked": True}, {**node("a", "agent"), "locked": "yes"}], [])
    kept = engine.clean(wf)
    assert kept["nodes"][0]["locked"] is True
    assert "locked" not in kept["nodes"][1]


def test_a_step_model_hands_the_chat_back_to_the_model_it_was_on(monkeypatch):
    from groove_hub import app as hub_app, workflows
    moves = []

    async def fake_set(profile, provider, model, save=True):
        assert save is False
        moves.append(model)

    async def chat_now(profile):
        return {"provider": "openai-codex", "model": "deep-one"}

    async def own(profile):
        return {"provider": "openai-codex", "model": "fast-one"}

    async def ask(profile, task, lead):
        return "ok"

    monkeypatch.setattr(hub_app, "set_bot_model", fake_set)
    monkeypatch.setattr(workflows, "_chat_now", chat_now)
    monkeypatch.setattr(workflows, "_own_model", own)
    monkeypatch.setattr(workflows, "_ask_bot", ask)
    out = asyncio.run(workflows.ask_bot("bot", "t", "bot", model={"provider": "openai-codex", "model": "step-one"}))
    assert out == "ok" and moves == ["step-one", "deep-one"]
