"""KHA-133: signed out at a shop with no saved login: the owner's phone does it, as with Grok Bot. Test sites only."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import app, buyer, buyer_secrets, buyer_signin, login_keeper  # noqa: E402

PAGE = {"url": "https://www.shop.test/login", "ws": "ws://x"}


class Ask:
    """A request with a JSON body, already past the hub's own token check."""
    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


@pytest.fixture()
def shop(monkeypatch, tmp_path):
    async def no_login(*a, **k):
        raise buyer_secrets.BuyerError("No login for shop.test")

    async def rows():
        return [{"name": "buyer"}, {"name": "chef"}]

    async def form(page):
        return True

    async def quiet(*a, **k):
        return None
    sent = []
    monkeypatch.setattr(buyer, "_find_page", lambda hint="": PAGE)
    monkeypatch.setattr(buyer, "_tried", {})
    monkeypatch.setattr(buyer, "fill", no_login)
    monkeypatch.setattr(buyer, "_on_sign_in_page", form)
    monkeypatch.setattr(buyer, "_password_page", form)
    monkeypatch.setattr(buyer, "_enter", quiet)
    monkeypatch.setattr(buyer.asyncio, "sleep", quiet)
    monkeypatch.setattr(buyer_signin, "restore", lambda port: False)
    monkeypatch.setattr(buyer_signin, "GOOGLE_MARK", tmp_path / "google")
    monkeypatch.setattr(app, "roster_rows", rows)
    monkeypatch.setattr(app.HUB, "send", quiet)
    monkeypatch.setattr(app, "SIGNINS", [])
    monkeypatch.setattr(app.takeover, "browser_port", lambda p: 1)
    monkeypatch.setattr(app.action_guard, "handoff_pair", lambda *a: ("", ""))
    monkeypatch.setattr(app.action_guard, "audit", lambda *a: None)
    monkeypatch.setattr(app, "authorized", lambda request: True)
    monkeypatch.setattr(app, "_clear_bad_auth", lambda request: None)
    vault = {"items": []}

    def worker(profile, args, timeout=30):
        sent.append((profile, args))
        return {"items": vault["items"]} if args["action"] == "list" else {"filled": ["username", "password"]}
    monkeypatch.setattr(app, "hermes_vault_worker", worker)
    return sent, vault


def signed_out(how=""):
    async def go():
        out = await buyer.sign_in(how=how)
        return await app._buyer_ask(out) if out.get("ask") else out
    return asyncio.run(go())


def answer(body):
    out = asyncio.run(app.vault_login(Ask(body)))
    return out.status_code, json.loads(out.body)


def test_no_login_shows_the_card_on_the_phone(shop):
    out = signed_out()
    assert out["ok"] and out["used"] == "owner's card"
    card = app.SIGNINS[-1]
    assert (card["kind"], card["profile"], card["site"]) == ("login", "buyer", "https://www.shop.test")


def test_the_card_types_the_login_and_saves_it_for_the_buyer_only(shop, monkeypatch):
    sent, _ = shop
    kept = []

    async def save_login(_origin, _user, _password, bots):
        kept.append(bots)
        return {"saved": bots, "failed": [], "label": "shop.test"}
    monkeypatch.setattr(app.vault, "save_login", save_login)
    signed_out()
    status, said = answer({"id": app.SIGNINS[-1]["id"], "username": "test-user", "password": "test-pass", "save": True})
    assert status == 200 and said["ok"] and "test-pass" not in json.dumps([said, app.SIGNINS])
    assert sent[-1][1]["password"] == "test-pass" and sent[-1][1]["origin"] == "https://www.shop.test"
    assert kept == [["buyer"]]


def test_a_saved_login_is_typed_once_then_the_owner_is_asked(shop):
    _, vault = shop
    vault["items"] = [{"id": "i", "kind": "login", "origin": "https://shop.test", "label": "shop"}]
    assert signed_out()["used"] == "saved login" and not app.SIGNINS
    assert signed_out()["used"] == "owner's card"  # still signed out: that login is wrong


def test_a_wrong_bitwarden_login_is_not_typed_again(shop, monkeypatch):
    async def typed(*a, **k):
        return {"ok": True, "fields": {"username": "filled", "password": "filled"}}
    monkeypatch.setattr(buyer, "fill", typed)
    assert signed_out()["used"] == "bitwarden"
    assert signed_out()["used"] == "owner's card"


def test_a_two_step_sign_in_uses_bitwarden_on_both_pages(shop, monkeypatch):
    steps = [{"username": "filled", "password": "not on page"}, {"username": "not on page", "password": "filled"}]

    async def typed(*a, **k):
        return {"ok": True, "fields": steps.pop(0)}
    monkeypatch.setattr(buyer, "fill", typed)
    assert signed_out()["used"] == "bitwarden" and not app.SIGNINS and not steps


def test_no_card_on_a_page_without_a_sign_in_form(shop, monkeypatch):
    seen = {"fields": [{"name": "Search Amazon", "type": "text"}, {"name": "Newsletter email", "type": "email"}]}

    async def read(ws, connect):
        return seen
    monkeypatch.undo()
    monkeypatch.setattr(buyer.buyer_view, "read", read)
    check = lambda url: asyncio.run(buyer._on_sign_in_page({"url": url, "ws": "x"}))  # noqa: E731
    assert not check("https://www.shop.test/")
    assert check("https://www.shop.test/ap/signin")
    seen["fields"] = [{"name": "Password", "type": "password"}]
    assert check("https://www.shop.test/")


def test_the_front_page_asks_for_the_sign_in_page_first(shop, monkeypatch):
    async def none(page):
        return False
    monkeypatch.setattr(buyer, "_on_sign_in_page", none)
    assert signed_out()["error"] == buyer.OPEN_FORM and not app.SIGNINS
    assert signed_out()["used"] == "owner's card"


def test_google_hands_over_the_browser_and_is_signed_out_afterwards(shop, monkeypatch):
    signed_out()
    status, said = answer({"id": app.SIGNINS[-1]["id"], "google": True})
    assert (status, said["done"]) == (200, "google")
    card = app.SIGNINS[-1]
    assert card["kind"] == "takeover" and "Google" in card["reason"] and buyer_signin.GOOGLE_MARK.is_file()
    did = []
    monkeypatch.setattr(buyer_signin, "_drop_identity", lambda port: did.append(port) or 0)
    monkeypatch.setattr(login_keeper, "save", lambda port, folder: did.append("saved"))
    asyncio.run(app.signins_done(Ask({"id": card["id"], "how": "done"})))
    assert did == [1, "saved"] and not buyer_signin.GOOGLE_MARK.exists()


def test_the_buyer_can_ask_for_google_itself(shop):
    assert signed_out("google")["ok"] and app.SIGNINS[-1]["kind"] == "takeover"


def test_only_the_buyers_card_has_the_google_way(shop):
    app.SIGNINS.append({"id": "c", "kind": "login", "profile": "chef", "site": "https://x.test", "at": app.time.time()})
    assert answer({"id": "c", "google": True})[0] == 400
