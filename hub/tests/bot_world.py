"""A small stand-in for Hermes (KHA-156 tests): profiles are folders in a temp home, no process and no network."""
from __future__ import annotations

import asyncio
import json
import types
import shutil
from types import SimpleNamespace

from groove_hub import app, bot_cards, config, example_router as er, route_learning as rl, send_ready
from test_example_router import fake_embed


class Req:
    """What the hub's endpoints read from a request."""

    def __init__(self, body: dict | None = None, method: str = "POST") -> None:
        self._body, self.method, self.query_params, self.headers = body or {}, method, {}, {}

    async def json(self) -> dict:
        return self._body

    url = types.SimpleNamespace(path="/test")

    async def body(self) -> bytes:
        return json.dumps(self._body).encode()


class World:
    def __init__(self, tmp_path, monkeypatch) -> None:
        self.home, self.rows, self.sent, self.cli, self.fail = tmp_path / "hermes", {}, [], [], {}
        self.jobs: dict[str, list] = {}
        self.state = tmp_path / "state"
        (self.home / "profiles").mkdir(parents=True)
        self.state.mkdir()
        self.data: dict = {"sections": ["Training", "Home"], "user": {"name": "Robin Doe"}}
        monkeypatch.setattr(config, "HERMES_HOME", self.home)
        monkeypatch.setattr(app, "HERMES_HOME", self.home)
        monkeypatch.setattr(app, "STATE_DIR", self.state)
        monkeypatch.setattr(app, "AVATAR_DIR", self.state / "avatars")
        monkeypatch.setattr(app, "KNOWLEDGE", self.home / "knowledge")
        monkeypatch.setattr(app, "LEAN_CALLS_MARK", self.state / "lean.json")
        monkeypatch.setattr(app, "STATE", SimpleNamespace(get=lambda k, d=None: self.data.get(k, d),
                                                          set=lambda k, v: self.data.__setitem__(k, v)))
        monkeypatch.setattr(app, "load_seed", lambda: {"bots": {}})
        monkeypatch.setattr(app, "link", lambda p: SimpleNamespace(call=lambda m, a=None, timeout=0: self.call(p, m, a or {}),
                                                                   ready=asyncio.Event(), task=None))
        monkeypatch.setattr(app, "BOTS", app.last_lists.KeptRows(lambda: app.roster_rows(), lambda: self.state / "last-bots.json",
                                                                 lambda: app.HUB.send({"type": "roster"})))
        monkeypatch.setattr(app, "run_hermes", self.run)
        monkeypatch.setattr(app, "with_notes", lambda soul, _p: soul if app.NOTES_START in soul
                            else f"{soul.rstrip()}\n\n{app.NOTES_START}\nnotes\n{app.NOTES_END}\n")
        monkeypatch.setattr(app.HUB, "send", self.hear)
        monkeypatch.setattr(app, "write_guides", lambda _p: None)
        monkeypatch.setattr(app, "install_bot_plugins", lambda: [])
        monkeypatch.setattr(app, "trim_new_bot", lambda _p: [])
        monkeypatch.setattr(app, "hand_on_signins", lambda p: self.cli.append(("hand_on", p)) or "")
        monkeypatch.setattr(app, "THREADS", app.THREADS.__class__(self.state / "threads.json"))
        monkeypatch.setattr(app.knowledge_index, "rebuild", lambda *_a: None)
        monkeypatch.setattr(app.abilities, "set_browser", lambda *_a: None)
        monkeypatch.setattr(app.abilities, "ensure_web_search", lambda *_a: False)
        monkeypatch.setattr(app.abilities, "set_guard", lambda *_a: {"installed": self.fail.get("guard") is None})

        async def access(_p):
            return None
        monkeypatch.setattr(app, "provision_bot_access", access)
        monkeypatch.setattr(app, "_save_routine", self.routine)
        monkeypatch.setattr(send_ready, "ROSTER", send_ready.RosterCache())
        monkeypatch.setattr(app, "authorized", lambda _r: True)
        monkeypatch.setattr(app, "_clear_bad_auth", lambda _r: None)
        monkeypatch.setattr(bot_cards, "FOLDER", self.state / "bot-cards")
        monkeypatch.setattr(rl, "FILE", self.state / "router-learned.json")
        monkeypatch.setattr(er, "http_embed", lambda texts, _t: fake_embed(texts))
        er._cache["key"] = None
        er._example_vecs.clear()
        er._learned_vecs.clear()
        er._said_vecs.clear()

    async def hear(self, msg: dict) -> None:
        self.sent.append(msg)

    def add(self, profile: str, name: str, role: str = "", section: str | None = None, soul: str = "", order: int = 0) -> None:
        folder = config.profile_home(profile)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "SOUL.md").write_text(soul, encoding="utf-8")
        self.rows[profile] = {"name": profile, "description": "", "ui_meta": {"groove": {"name": name, "role": role, "section": section, "order": order}}}

    def soul(self, profile: str) -> str:
        return (config.profile_home(profile) / "SOUL.md").read_text(encoding="utf-8")

    async def call(self, profile: str, method: str, args: dict):
        if method in self.fail:
            raise RuntimeError(self.fail[method])
        if method == "profiles.list":
            return {"profiles": json.loads(json.dumps(list(self.rows.values())))}
        if method == "profiles.create":
            self.add(args["name"], args["name"], soul=args["soul"])
            self.rows[args["name"]]["ui_meta"] = {}
            self.rows[args["name"]]["description"] = args["description"]
            if "create-late" in self.fail:
                raise RuntimeError("timed out")
            return {}
        if method == "profiles.describe":
            return {"soul": self.soul(args["name"])}
        if method == "profiles.configure":
            row = self.rows[args["name"]]
            if "ui_meta" in args:
                row["ui_meta"] = {**row["ui_meta"], **args["ui_meta"]}
            if "description" in args:
                row["description"] = args["description"]
            if "soul" in args:
                (config.profile_home(args["name"]) / "SOUL.md").write_text(args["soul"], encoding="utf-8")
            return {"applied": {"soul": "soul" in args}}
        return {}

    def run(self, *args, timeout: float = 0):
        self.cli.append(args)
        if args[:2] == ("profile", "export"):
            open(args[-1], "w").close()
        if args[:2] == ("profile", "delete"):
            if "delete" in self.fail:
                return 1, "busy"
            self.rows.pop(args[-1], None)
            self.jobs.pop(args[-1], None)
            if "leaves-folder" not in self.fail:
                shutil.rmtree(config.profile_home(args[-1]), ignore_errors=True)
        return 0, ""

    def routine(self, profile, _id, name, when, prompt, chat_id):
        if "routine" in self.fail:
            raise ValueError("bad time")
        self.jobs.setdefault(profile, []).append({"name": name, "when": when, "prompt": prompt})
        return self.jobs[profile]
