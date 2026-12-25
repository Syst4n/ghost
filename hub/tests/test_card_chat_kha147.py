"""KHA-147: a card a bot raises inside a thread names that thread, so the owner's answer goes back there.
Test sites and made-up logins only; Hermes, the vault and the browser are stand-ins."""
from __future__ import annotations

import asyncio
import importlib.util
import json
import sqlite3
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from groove_hub import app, buyer, buyer_signin  # noqa: E402
from groove_hub.threads import Threads  # noqa: E402

SITE = "https://shop.test"
CARDS = {
    "takeover": {"command": "takeover", "url": SITE, "value": "Solve the check"},
    "login": {"command": "login", "url": SITE, "value": "To see your orders"},
    "code": {"command": "code", "url": SITE, "value": "Sent by text"},
    "vault login": {"command": "ask-login", "url": SITE, "value": "To sign in"},
    "vault card": {"command": "ask-card", "value": "To pay"},
    "connector": {"command": "signin", "target": "gmail", "value": "To read the receipt"},
}


class Ask:
    """A request with a JSON body, already past the hub's own checks."""
    client = None

    def __init__(self, body, headers=None):
        self.data, self.headers = body, {"content-type": "application/json", **(headers or {})}

    async def json(self):
        return self.data

    async def body(self):
        return json.dumps(self.data).encode()


def database(home: Path, rows: list[tuple]) -> None:
    home.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(home / "state.db") as db:
        db.execute("CREATE TABLE sessions (id TEXT, title TEXT, parent_session_id TEXT)")
        db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT)")
        db.executemany("INSERT INTO sessions VALUES (?, ?, ?)", rows)


@pytest.fixture()
def hub(monkeypatch, tmp_path):
    sent = []

    async def rows():
        return [{"name": "default"}, {"name": "chef"}, {"name": "buyer"}]

    async def send(message):
        sent.append(message)

    class Hermes:
        async def call(self, method, params, timeout=0):
            return {"op_id": "op", "targets": [{"connect_url": "https://connect.test"}]}

    for name in ("default", "chef", "buyer"):
        database(tmp_path / name, [("main", "Bot Chat", None), ("s1", "Task: a", None), ("s1-later", "", "s1"),
                                   ("routine", "Routine: news", None)])
    threads = Threads(tmp_path / "threads.json")
    monkeypatch.setattr(app, "THREADS", threads)
    monkeypatch.setattr(app, "profile_home", lambda profile: tmp_path / profile)
    monkeypatch.setattr(app, "roster_rows", rows)
    monkeypatch.setattr(app, "link", lambda profile: Hermes())
    monkeypatch.setattr(app, "SIGNINS", [])
    monkeypatch.setattr(app, "direct_loopback", lambda request: True)
    monkeypatch.setattr(app, "authorized", lambda request: True)
    monkeypatch.setattr(app, "_clear_bad_auth", lambda request: None)
    monkeypatch.setattr(app, "hermes_vault_worker", lambda *a, **k: {"items": []})
    monkeypatch.setattr(app.HUB, "send", send)
    monkeypatch.setattr(app.takeover, "browser_port", lambda profile: 1)
    monkeypatch.setattr(app.action_guard, "handoff_pair", lambda *a: ("", ""))
    monkeypatch.setattr(app.action_guard, "audit", lambda *a: None)
    monkeypatch.setattr(buyer_signin, "GOOGLE_MARK", tmp_path / "google")
    return threads, sent


def raise_card(kind: str, session: str | None, actor: str = "chef") -> dict:
    body = {"actor": actor, **CARDS[kind], **({} if session is None else {"session": session})}
    out = asyncio.run(app.botctl(Ask(body)))
    assert out.status_code == 200, out.body
    return app.SIGNINS[-1]


@pytest.mark.parametrize("kind", CARDS)
def test_a_card_raised_in_a_thread_names_that_thread(hub, kind):
    threads, sent = hub
    key = f"chef~{threads.add('chef', 's1', 'a')['id']}"
    assert raise_card(kind, "s1")["chat"] == key
    assert sent[-1]["type"] == "signin" and sent[-1]["chat"] == key  # the open apps get it with the card
    seen = json.loads(asyncio.run(app.signins_view(type("R", (Ask,), {"query_params": {"profile": "chef"}})({}))).body)
    assert seen["signins"][-1]["chat"] == key  # and so does an app opened later


@pytest.mark.parametrize("kind", CARDS)
def test_a_card_from_the_main_chat_names_the_main_chat(hub, kind):
    hub[0].add("chef", "s1", "a")
    assert raise_card(kind, "main")["chat"] == "chef"


@pytest.mark.parametrize("session", [None, "", "gone", "routine"])
def test_an_unknown_chat_is_left_out(hub, session):
    hub[0].add("chef", "s1", "a")
    assert "chat" not in raise_card("login", session)


def test_a_long_thread_that_was_summarized_is_still_that_thread(hub):
    row = hub[0].add("chef", "s1", "a")
    assert raise_card("code", "s1-later")["chat"] == f"chef~{row['id']}"


def test_another_bots_thread_is_never_named(hub):
    hub[0].add("default", "s1", "a")
    assert "chat" not in raise_card("login", "s1")


def test_a_card_on_a_teammates_page_answers_the_thread_that_raised_it(hub, monkeypatch):
    """The main bot asks for its teammate during a hand-off (KHA-63)."""
    monkeypatch.setattr(app.action_guard, "handoff_pair", lambda *a: ("default", "chef"))
    row = hub[0].add("default", "s1", "a")
    card = raise_card("login", "s1", actor="default")
    assert (card["profile"], card["shownIn"], card["chat"]) == ("chef", "default", f"default~{row['id']}")
    assert "chat" not in raise_card("login", "main", actor="default")  # from its main chat: as before, to the teammate


def test_the_offer_to_save_a_login_stays_with_the_thread(hub):
    row = hub[0].add("chef", "s1", "a")
    card = raise_card("takeover", "s1")
    asyncio.run(app.signins_done(Ask({"id": card["id"], "how": "done"})))
    assert app.SIGNINS[-1]["kind"] == "save-login" and app.SIGNINS[-1]["chat"] == f"chef~{row['id']}"


def test_the_buyers_sign_in_and_google_cards_name_its_thread(hub, monkeypatch):
    async def handle(profile, token, body):
        return {"ask": "login", "site": "shop.test", "origin": SITE}
    monkeypatch.setattr(buyer, "handle", handle)
    key = f"buyer~{hub[0].add('buyer', 's1', 'a')['id']}"
    out = json.loads(asyncio.run(app.buyer_fill_api(Ask({"profile": "buyer", "action": "sign_in", "session": "s1"}))).body)
    assert out["ok"] and app.SIGNINS[-1]["kind"] == "login" and app.SIGNINS[-1]["chat"] == key
    asyncio.run(app.vault_login(Ask({"id": app.SIGNINS[-1]["id"], "google": True})))
    assert app.SIGNINS[-1]["kind"] == "takeover" and app.SIGNINS[-1]["chat"] == key


def test_no_typed_value_ends_up_on_the_card(hub, monkeypatch):
    hub[0].add("chef", "s1", "a")
    card = raise_card("login", "s1")
    monkeypatch.setattr(app, "hermes_vault_worker", lambda *a, **k: {"filled": ["username", "password"]})
    asyncio.run(app.vault_login(Ask({"id": card["id"], "username": "made-up", "password": "made-up-secret"})))
    assert "made-up-secret" not in json.dumps([app.SIGNINS, hub[1]])


def module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


class Answer:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return b'{"ok": true}'


def test_the_bots_command_tells_the_hub_its_session(monkeypatch, tmp_path):
    botctl = module("botctl_kha147", ROOT / "tools" / "botctl.py")
    (tmp_path / "hub.json").write_text('{"port": 1}')
    bodies = []
    monkeypatch.setattr(botctl, "SHARED_DIR", tmp_path)
    monkeypatch.setattr(botctl.urllib.request, "urlopen", lambda r, timeout=0: bodies.append(json.loads(r.data)) or Answer())
    monkeypatch.setenv("HERMES_SESSION_ID", "s1")
    assert botctl.main(["code", "--site", SITE, "by", "text"]) == 0
    monkeypatch.delenv("HERMES_SESSION_ID")
    assert botctl.main(["code", "--site", SITE, "by", "text"]) == 0
    assert [b.get("session") for b in bodies] == ["s1", ""]


def test_the_buyers_sign_in_tool_tells_the_hub_its_session_and_pay_is_unchanged(monkeypatch):
    plugin = module("ghost_buyer_kha147", ROOT / "hermes_plugins" / "ghost-buyer" / "__init__.py")
    bodies = []
    monkeypatch.setattr(plugin, "_hub", lambda: {"url": "http://hub.test", "token": "t", "buyer_token": "b", "profile": "buyer"})
    monkeypatch.setattr(plugin.urllib.request, "urlopen", lambda r, timeout=0: bodies.append(json.loads(r.data)) or Answer())
    plugin.buyer_sign_in({"url": SITE, "session": "made up by the model"}, session_id="s1")
    plugin.buyer_pay({"url": SITE, "button": "Pay"}, session_id="s1")
    assert bodies == [{"action": "sign_in", "profile": "buyer", "url": SITE, "session": "s1"},
                      {"action": "pay", "profile": "buyer", "url": SITE, "button": "Pay"}]
