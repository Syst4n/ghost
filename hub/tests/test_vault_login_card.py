"""A login typed on a bot's sign-in card is kept, or the owner hears why not (27 Dec 2026: an e-mail alone was sent, nothing was
saved and the card said "Signed in"). Gateways, the browser and the sockets are simulated.
python -m pytest hub/tests/test_vault_login_card.py"""
import asyncio
import itertools
import json
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from groove_hub import app, vault  # noqa: E402

SITE, SECRET = "https://www.shop.test", "fixture-password"


@pytest.fixture
def hub(monkeypatch):
    """Two bots with a vault each; `h.type` is what the browser part answers."""
    h = SimpleNamespace(items={"ghost": [], "wren": []}, down=set(), type={"filled": ["username", "password"], "submitted": True}, port=1)

    ids = itertools.count()

    def link(profile):
        async def call(method, params, timeout=0):
            if profile in h.down:
                raise TimeoutError(SECRET)
            rows = h.items[profile]
            if method == "vault.list":
                return {"items": [{k: v for k, v in r.items() if k != "password"} for r in rows]}
            if method == "vault.remove":
                rows[:] = [r for r in rows if r["id"] != params["id"]]
            else:
                rows.append({"id": f"v{next(ids)}", "kind": "login", "label": params["label"], "origin": params["origin"],
                             "identifier": params["secret"]["identifier"], "password": params["secret"]["password"]})
            return {}
        return SimpleNamespace(call=call)

    async def port(_profile):
        return h.port

    h.card = {"id": "c", "kind": "login", "profile": "ghost", "site": SITE, "at": time.time()}
    monkeypatch.setattr(vault, "link", link)
    monkeypatch.setattr(app, "SIGNINS", [h.card])
    monkeypatch.setattr(app, "authorized", lambda _: True)
    monkeypatch.setattr(app, "_vault_bots", AsyncMock(return_value=["ghost", "wren"]))
    monkeypatch.setattr(app, "_login_port", port)
    monkeypatch.setattr(app, "hermes_vault_worker", lambda *_a: h.type)
    monkeypatch.setattr(app.takeover, "no_browser_reason", lambda _p: "The browser is closed.")
    monkeypatch.setattr(app.action_guard, "audit", Mock())
    monkeypatch.setattr(app.HUB, "send", AsyncMock())

    def answer(**body):
        out = asyncio.run(app.vault_login(SimpleNamespace(client=None, json=AsyncMock(return_value={"id": "c", **body}))))
        assert SECRET not in out.body.decode() and SECRET not in json.dumps(h.card)
        return out.status_code, json.loads(out.body)
    h.answer = answer
    return h


def test_a_full_login_is_saved_for_every_bot(hub):
    code, out = hub.answer(username="me@x.test", password=SECRET, save=True)
    assert code == 200 and out["saved"] and all(len(rows) == 1 for rows in hub.items.values())


def test_the_email_alone_is_not_sent_when_it_should_be_saved(hub):
    code, out = hub.answer(username="me@x.test", password="", save=True)
    assert code == 400 and "password too" in out["error"] and not hub.card.get("done")
    assert hub.answer(username="me@x.test", password="", save=False)[0] == 200


def test_the_login_is_kept_when_the_page_does_not_take_it(hub):
    hub.type = {"error": "no sign-in fields on this page"}
    code, out = hub.answer(username="me@x.test", password=SECRET, save=True)
    assert code == 409 and "saved in the Vault" in out["error"] and len(hub.items["ghost"]) == 1
    hub.port = None
    code, out = hub.answer(username="me@x.test", password=SECRET, save=True)
    assert code == 409 and "closed" in out["error"] and len(hub.items["ghost"]) == 1  # not a second copy


def test_a_new_password_takes_the_place_of_the_old_one(hub):
    hub.answer(username="me@x.test", password="old", save=True)
    hub.items["wren"][0]["has_otp"] = True  # its 2-step key would be lost
    hub.answer(username="Me@x.test", password=SECRET, save=True)
    assert [r["password"] for r in hub.items["ghost"]] == [SECRET] and len(hub.items["wren"]) == 2
    hub.answer(username="other@x.test", password=SECRET, save=True)
    assert len(hub.items["ghost"]) == 2


def test_a_failed_save_is_told(hub):
    hub.down = {"ghost", "wren"}
    code, out = hub.answer(username="me@x.test", password=SECRET, save=True)
    assert code == 200 and not out["saved"] and "did not save" in out["notSaved"] and hub.card["notSaved"]


# ---------------------------------------------------------------- the site refuses the saved password (27 Dec 2026, Amazon)

@pytest.fixture
def refusing(hub, monkeypatch):
    """A saved login the site says is wrong. `hub.jobs` is what the browser part was asked to do."""
    hub.jobs, hub.saved = [], [{"id": "v1", "kind": "login", "label": "shop.test", "origin": SITE, "created_at": "2026-12-27T12:19:36+00:00"}]

    def worker(_profile, job, *_a):
        hub.jobs.append(job["action"])
        return {"items": hub.saved} if job["action"] == "list" else {"filled": ["password"], "submitted": True, "refused": True}

    async def route(actor, _rows, browser=True):
        return actor, ""

    monkeypatch.setattr(app, "hermes_vault_worker", worker)
    monkeypatch.setattr(app, "_card_route", route)
    monkeypatch.setattr(app, "REFUSED_LOGINS", {})
    hub.login = lambda actor="ghost": json.loads(asyncio.run(app._botctl_login(actor, SITE, "to order", [{"name": "ghost"}, {"name": "wren"}])).body)
    return hub


def test_a_refused_login_brings_a_card_and_is_not_typed_again(refusing):
    out = refusing.login()
    card = app.SIGNINS[-1]
    assert "refused" in out["note"] and card["kind"] == "login" and "wrong" in card["reason"] and refusing.jobs.count("login") == 1
    refusing.login("wren")  # another bot has its own copy of the same wrong password
    assert refusing.jobs.count("login") == 1
    refusing.saved[0]["created_at"] = "2099-01-01T00:00:00+00:00"  # a new one was saved
    refusing.login()
    assert refusing.jobs.count("login") == 2


def test_asking_to_add_a_login_that_is_saved_gives_the_sign_in_card(refusing):
    rows = [{"name": "ghost"}]
    asyncio.run(app._botctl_vault_ask("ghost", "login", SITE, "the saved one was rejected", rows))
    assert app.SIGNINS[-1]["kind"] == "login" and "login" not in refusing.jobs
    refusing.saved.clear()
    asyncio.run(app._botctl_vault_ask("ghost", "login", SITE, "none yet", rows))
    assert app.SIGNINS[-1]["kind"] == "vault-add"


def test_the_card_stays_open_when_the_typed_password_is_wrong(refusing):
    code, out = refusing.answer(username="a@b.test", password=SECRET, save=False)
    assert code == 409 and "wrong" in out["error"] and not refusing.card.get("done")


def test_the_newest_saved_login_is_the_one_that_is_typed(refusing, monkeypatch):
    refusing.saved.append({**refusing.saved[0], "id": "v2", "created_at": "2026-12-27T17:00:00+00:00"})
    typed, usual = [], app.hermes_vault_worker
    monkeypatch.setattr(app, "hermes_vault_worker", lambda p, job, *a: (typed.append(job.get("id")), usual(p, job, *a))[1])
    refusing.login()
    assert [t for t in typed if t] == ["v2"]
