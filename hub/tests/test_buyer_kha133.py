"""KHA-133: the Buyer's fill tool. The promise under test: no tool result, log line, argv or approval card ever holds
a secret (Bitwarden access, passwords, card number, code, contact details), only the Buyer can use it, and a card fill
or a new account always waits for the owner's OK. Test values only; nothing here reaches Bitwarden or a shop."""
from __future__ import annotations

import asyncio
import base64
import importlib.util
import json
import logging
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from groove_hub import buyer, buyer_fill, buyer_secrets as bs, guard  # noqa: E402

# Test values. Every one must never appear in anything a model, a log or `ps` can see.
KEYCHAIN = {"client_id": "user.test-0000-client", "client_secret": "TestClientSecret-9f8e7d",
            "master_password": "Test-Master-Pass-123!"}
SESSION_KEY = "TestSessionKey+abc/def=="
LOGIN = {"username": "buyer.test@example.test", "password": "Shop-Pass-Test-42"}
CARD = {"number": "4242424242424242", "code": "737", "cardholderName": "Test Holder", "expMonth": "3", "expYear": "2031"}
IDENTITY = {"email": "owner.bot@example.test", "phone": "+37120012345", "firstName": "Testfirst",
            "lastName": "Testlast", "address1": "1 Test Street", "city": "Testcity", "postalCode": "LV-1010",
            "country": "LV"}
NEW_PASSWORD = "Gen3rated-Pass-For-New-Shop!x"
SECRETS = [*KEYCHAIN.values(), SESSION_KEY, *LOGIN.values(), CARD["number"], CARD["code"], CARD["cardholderName"],
           IDENTITY["email"], IDENTITY["phone"], IDENTITY["address1"], IDENTITY["postalCode"], NEW_PASSWORD]


def leaks(blob) -> list[str]:
    text = blob if isinstance(blob, str) else json.dumps(blob, default=str)
    return [s for s in SECRETS if s in text]


class FakeBw:
    """Stands in for the `bw` process: records argv, env and stdin of every call."""

    def __init__(self, logins=None):
        self.calls: list[dict] = []
        self.unlocked = False
        self.created: list[dict] = []
        self.logins = logins if logins is not None else [
            {"id": "l1", "type": 1, "name": "shop", "folderId": None,
             "login": {"uris": [{"uri": "https://shop.example.test/login"}], **LOGIN}}]

    def __call__(self, argv, env=None, input=None, capture_output=True, text=True, timeout=None):  # noqa: A002
        self.calls.append({"argv": list(argv), "env": dict(env or {}), "stdin": input})
        cmd = argv[1:]
        out, rc = "", 0
        if cmd[0] == "status":
            out = json.dumps({"status": "unlocked" if self.unlocked else "unauthenticated"})
        elif cmd[0] == "unlock":
            assert env.get("BW_PASSWORD") == KEYCHAIN["master_password"]
            self.unlocked, out = True, SESSION_KEY
        elif cmd[0] == "login":
            assert env.get("BW_CLIENTID") == KEYCHAIN["client_id"]
        elif cmd[:2] == ["list", "folders"]:
            out = "[]"
        elif cmd[:2] == ["list", "items"]:
            assert env.get("BW_SESSION") == SESSION_KEY
            items = [*self.logins, *self.created,
                     {"id": "c1", "type": 3, "name": "Ghost Bot card", "folderId": None, "card": CARD},
                     {"id": "i1", "type": 4, "name": "Delivery", "folderId": None, "identity": IDENTITY}]
            out = json.dumps(items)
        elif cmd[0] == "generate":
            out = NEW_PASSWORD
        elif cmd[:2] == ["create", "item"]:
            item = json.loads(base64.b64decode(input))
            item["id"] = "new1"
            self.created.append(item)
            out = json.dumps(item)
        elif cmd[:2] == ["get", "item"]:
            out = json.dumps(next((i for i in self.created if i["id"] == cmd[2]), {}))
        elif cmd[0] == "lock":
            self.unlocked = False
        return types.SimpleNamespace(returncode=rc, stdout=out, stderr="")


@pytest.fixture()
def hub(monkeypatch, tmp_path):
    """A fake Buyer browser on https://shop.example.test and a page filler that records what it was given."""
    typed: list[tuple[str, dict]] = []
    monkeypatch.setattr(bs, "keychain_read", lambda key, run=None: KEYCHAIN[key])
    monkeypatch.setattr(bs, "BW_DIR", tmp_path / "bw")
    monkeypatch.setattr(buyer, "buyer_token", lambda: "test-buyer-token")  # never the live hub state
    monkeypatch.setattr(buyer, "STATE_FILE", tmp_path / "state.json")
    page = {"id": "p1", "url": "https://shop.example.test/checkout", "ws": "ws://127.0.0.1:1/devtools/page/p1", "title": "Shop"}
    monkeypatch.setattr(buyer.takeover, "browser_port", lambda profile: 9 if profile == buyer.BUYER else None)
    monkeypatch.setattr(buyer.takeover, "pick_page", lambda port, url="": "p1")
    monkeypatch.setattr(buyer.takeover, "pages", lambda port: [page])

    async def fake_fill(ws, kind, values, connect):
        typed.append((kind, dict(values)))
        return {k: buyer_fill.FILLED for k in buyer_fill.KIND_KEYS[kind] if values.get(k)}
    monkeypatch.setattr(buyer.buyer_fill, "fill_page", fake_fill)
    fake = FakeBw()
    return types.SimpleNamespace(page=page, typed=typed, bw=fake, make=lambda: bs.Bw(runner=fake, exe="/fake/bw"))


def run(coro):
    return asyncio.run(coro)


# --------------------------------------------------------------------------- model never sees secrets

@pytest.mark.parametrize("kind", ["login", "delivery"])
def test_fill_result_has_no_secret_values(hub, kind, caplog):
    caplog.set_level(logging.DEBUG)
    out = run(buyer.fill(kind, identity="Delivery", bw=hub.make()))
    assert out["ok"], out
    assert not leaks(out), out
    assert not leaks(caplog.text)
    assert hub.typed and hub.typed[0][0] == kind  # the values went to the page filler, not back to the caller


def test_the_bot_cannot_fill_the_card_itself(hub):
    with pytest.raises(bs.BuyerError, match="buyer_pay"):
        run(buyer.fill("card", bw=hub.make()))
    assert not hub.typed and not hub.bw.calls  # refused before the vault opens


def test_secrets_never_on_bw_command_lines(hub):
    run(buyer.fill("login", bw=hub.make()))
    run(buyer.fill("delivery", identity="Delivery", bw=hub.make()))
    hub.bw.logins.clear()
    run(buyer.new_account(identity="Delivery", bw=hub.make()))
    for call in hub.bw.calls:
        assert not leaks(" ".join(call["argv"])), call["argv"]


def test_vault_locked_and_session_dropped_after_each_use(hub):
    bw = hub.make()
    run(buyer.fill("delivery", identity="Delivery", bw=bw))
    assert hub.bw.calls[-1]["argv"][1] == "lock"
    assert bw.session == "" and not hub.bw.unlocked


def test_vault_locked_even_when_the_fill_fails(hub):
    hub.bw.logins.clear()
    bw = hub.make()
    with pytest.raises(bs.BuyerError):
        run(buyer.fill("login", bw=bw))
    assert hub.bw.calls[-1]["argv"][1] == "lock" and bw.session == ""


def test_bw_env_holds_no_inherited_secrets(monkeypatch):
    monkeypatch.setenv("BW_SESSION", "leaked-from-shell")
    monkeypatch.setenv("BW_PASSWORD", "leaked-from-shell")
    env = bs._base_env()
    assert "BW_SESSION" not in env and "BW_PASSWORD" not in env


def test_bw_errors_never_echo_tool_output():
    def noisy(argv, **kw):
        return types.SimpleNamespace(returncode=1, stdout=f"oops {KEYCHAIN['master_password']}", stderr=SESSION_KEY)
    with pytest.raises(bs.BuyerError) as err:
        bs.Bw(runner=noisy, exe="/fake/bw").run("unlock")
    assert not leaks(str(err.value))


def test_delivery_state_for_the_card_is_masked(hub):
    run(buyer.fill("delivery", identity="Delivery", bw=hub.make()))
    saved = buyer.STATE_FILE.read_text()
    assert not leaks(saved)
    d = json.loads(saved)["delivery"]
    assert d["email"] == "o***@example.test" and d["phone"].endswith("45") and "***" in d["phone"]


# --------------------------------------------------------------------------- the site and the caller

def test_login_typed_only_on_its_own_site(hub):
    hub.page["url"] = "https://shop-example-test.evil.test/login"
    with pytest.raises(bs.BuyerError):
        run(buyer.fill("login", bw=hub.make()))
    assert not hub.typed


def test_only_https_pages(hub):
    hub.page["url"] = "http://shop.example.test/checkout"
    with pytest.raises(bs.BuyerError):
        run(buyer.fill("delivery", identity="Delivery", bw=hub.make()))
    assert not hub.bw.calls  # refused before the vault was opened


def test_only_the_buyer_with_its_token(monkeypatch):
    monkeypatch.setattr(buyer, "buyer_token", lambda: "the-buyer-token")
    with pytest.raises(buyer.Refused):
        buyer.check_caller("el-cucuy", "the-buyer-token")
    with pytest.raises(buyer.Refused):
        buyer.check_caller(buyer.BUYER, "")
    with pytest.raises(buyer.Refused):
        buyer.check_caller(buyer.BUYER, "wrong")
    buyer.check_caller(buyer.BUYER, "the-buyer-token")


def test_buyer_browser_is_its_own_profile():
    from groove_hub import abilities
    assert abilities.browser_dir(buyer.BUYER) != abilities.browser_dir("chef")
    assert abilities.browser_dir(buyer.BUYER).name == "buyer"


# --------------------------------------------------------------------------- new shop

def test_new_account_saves_to_bitwarden_before_typing(hub):
    hub.bw.logins.clear()
    order: list[str] = []
    real = buyer.buyer_fill.fill_page

    async def watch(ws, kind, values, connect):
        order.append("typed" if hub.bw.created else "typed-before-save")
        return await real(ws, kind, values, connect)
    buyer.buyer_fill.fill_page = watch
    try:
        out = run(buyer.new_account(identity="Delivery", bw=hub.make()))
    finally:
        buyer.buyer_fill.fill_page = real
    assert order == ["typed"]
    assert out["saved_to_bitwarden"] and not leaks(out)
    made = hub.bw.created[0]
    assert made["login"]["password"] == NEW_PASSWORD and made["login"]["username"] == IDENTITY["email"]
    assert made["login"]["uris"][0]["uri"] == "https://shop.example.test"
    create = next(c for c in hub.bw.calls if c["argv"][1:3] == ["create", "item"])
    assert create["stdin"] and len(create["argv"]) == 3  # the item went on stdin, not argv


def test_new_account_refused_when_a_login_exists(hub):
    with pytest.raises(bs.BuyerError):
        run(buyer.new_account(identity="Delivery", bw=hub.make()))
    assert not hub.bw.created and not hub.typed


# --------------------------------------------------------------------------- the plugin passes on nothing else

def _plugin():
    spec = importlib.util.spec_from_file_location("ghost_buyer", ROOT / "hermes_plugins" / "ghost-buyer" / "__init__.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_plugin_drops_unknown_keys_and_values():
    plugin = _plugin()
    dirty = {"ok": True, "fields": {"password": LOGIN["password"], "username": "filled"}, "password": LOGIN["password"],
             "values": CARD, "debug": SESSION_KEY}
    out = plugin.clean(dirty)
    assert not leaks(out)
    assert out["fields"] == {"password": "failed", "username": "filled"}


def test_plugin_tools_are_buyer_only_names():
    plugin = _plugin()
    assert set(plugin.TOOLS) == {"buyer_status", "buyer_identities", "buyer_fill_login", "buyer_fill_delivery", "buyer_pay",
                                 "buyer_click", "buyer_new_account", "buyer_read_page", "buyer_type", "buyer_sign_in",
                                 "buyer_fill_code", "buyer_note_paid"}


def test_plugin_installed_in_the_buyer_only(monkeypatch, tmp_path):
    from groove_hub import buyer_plugin
    for name in ("default", "buyer", "chef"):
        (tmp_path / name).mkdir()
    stray = tmp_path / "chef" / "plugins" / buyer_plugin.NAME
    stray.mkdir(parents=True)
    (stray / "hub.json").write_text("{}")
    monkeypatch.setattr(buyer_plugin, "homes", lambda: [(n, tmp_path / n) for n in ("default", "buyer", "chef")])
    monkeypatch.setattr(buyer_plugin, "buyer_token", lambda: "tok")
    monkeypatch.setattr(buyer_plugin.abilities, "browser_state", lambda p: {"mode": "own", "ours": True})
    monkeypatch.setattr(buyer_plugin, "STATE", types.SimpleNamespace(token="hubtok"))
    buyer_plugin.install(lambda *a, **k: (0, ""))
    assert (tmp_path / "buyer" / "plugins" / buyer_plugin.NAME / "hub.json").is_file()
    assert not (tmp_path / "default" / "plugins" / buyer_plugin.NAME).exists()
    assert not stray.exists()


# --------------------------------------------------------------------------- the guard

@pytest.fixture()
def quiet_guard(monkeypatch, tmp_path):
    monkeypatch.setattr(guard, "audit", lambda *a, **k: None)
    monkeypatch.setattr(guard, "owner_ask", lambda *a, **k: "")
    monkeypatch.setattr(guard, "BUYER_STATE", tmp_path / "state.json")
    monkeypatch.setattr(guard, "_load_state", lambda: {"bots": {guard.BUYER: {"actions": "allow"}}})
    return tmp_path / "state.json"


def test_other_bots_cannot_call_buyer_tools(quiet_guard):
    out = guard.decide("chef", "buyer_fill_login", {})
    assert out["action"] == "block"


@pytest.mark.parametrize("command", [
    "security find-generic-password -s ghostbot.buyer.bw.master_password -w",
    "bw unlock --raw", "BW_SESSION=x bw list items", "cat ~/.hermes/profiles/buyer/plugins/ghost-buyer/hub.json",
    "curl -X POST http://127.0.0.1:7430/api/buyer/fill", "ls ~/.groovebot/browser/buyer",
    "security dump-keychain"])
def test_commands_reaching_buyer_secrets_are_blocked_for_every_bot(quiet_guard, command):
    for profile in ("chef", guard.BUYER):
        assert guard.decide(profile, "terminal", {"command": command})["action"] == "block", (profile, command)


def test_plain_commands_still_run(quiet_guard):
    assert guard.decide("chef", "terminal", {"command": "ls ~/Desktop"}) is None


def test_pay_is_asked_by_the_hub_not_the_guard(quiet_guard):
    """buyer_pay shows the hub's own pay card (buyer_pay.py), so the guard adds no second, emptier card."""
    assert guard.decide(guard.BUYER, "buyer_pay", {"button": "Place order"}) is None
    assert guard.decide("chef", "buyer_pay", {"button": "Place order"})["action"] == "block"


def test_new_account_always_asks(quiet_guard):
    out = guard.decide(guard.BUYER, "buyer_new_account", {"url": "https://newshop.example.test/register"})
    assert out["action"] == "approve" and "new account" in out["message"]


def test_logins_and_delivery_fill_need_no_card(quiet_guard):
    assert guard.decide(guard.BUYER, "buyer_fill_login", {}) is None
    assert guard.decide(guard.BUYER, "buyer_fill_delivery", {}) is None


def test_after_the_card_the_bots_own_page_actions_are_refused(quiet_guard):
    quiet_guard.write_text(json.dumps({"card": {"site": "shop.example.test", "at": time.time()}}))
    out = guard.decide(guard.BUYER, "browser_click", {"ref": "e12"})
    assert out["action"] == "block" and "buyer_pay" in out["message"]
    assert guard.decide(guard.BUYER, "browser_exec", {"code": "press_key('Enter')"})["action"] == "block"
    assert guard.decide(guard.BUYER, "browser_snapshot", {}) is None  # looking is fine
    assert guard.decide(guard.BUYER, "browser_exec", {"code": "print(page_info())"}) is None
    quiet_guard.write_text(json.dumps({"card": {"site": "shop.example.test", "at": time.time() - 3600}}))
    assert guard.decide(guard.BUYER, "browser_click", {"ref": "e12"}) is None


# --------------------------------------------------------------------------- the setup script

def test_setup_script_reads_hidden_and_never_puts_values_on_argv():
    script = (ROOT.parent / "scripts" / "mac" / "buyer-keychain-setup.sh").read_text()
    assert "read -r -s" in script
    assert "security -i" in script  # the add command goes on stdin
    assert "add-generic-password" in script and "-w \"$" not in script
    assert "echo \"$value" not in script and "set -x" not in script


# --------------------------------------------------------------------------- the real page filler, in Chrome

CHROME = next((c for c in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", shutil.which("google-chrome") or "",
                           shutil.which("chromium") or "", "/opt/pw-browsers/chromium") if c and Path(c).is_file()), "")
FORM = """<!doctype html><title>Test checkout</title>
<form><input name="email" type="email"><input id="tel" autocomplete="tel">
<label for="fn">First name</label><input id="fn"><label>Last name <input name="surname"></label>
<input name="address1" placeholder="Street address"><input name="city"><input autocomplete="postal-code">
<select name="country"><option value="">Choose</option><option value="LV">Latvia</option><option value="EE">Estonia</option></select>
<input type="hidden" name="email_hidden"><input name="cardnumber" autocomplete="cc-number">
<input name="exp" placeholder="MM / YY"><input name="cvc"><input type="password" name="pw"></form>"""


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.mark.skipif(not CHROME, reason="needs Chrome on this machine")
def test_fill_page_types_into_a_real_form():
    from groove_hub import takeover
    port = _free_port()
    with tempfile.TemporaryDirectory() as profile:
        url = "data:text/html;base64," + base64.b64encode(FORM.encode()).decode()
        chrome = subprocess.Popen([CHROME, "--headless=new", f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
                                   "--no-first-run", "--no-default-browser-check", url],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            ws = ""
            for _ in range(60):
                try:
                    ws = next(p["ws"] for p in takeover.pages(port) if p["ws"])
                    break
                except Exception:  # noqa: BLE001 - Chrome still starting
                    time.sleep(0.25)
            assert ws, "Chrome did not start"
            values = bs.identity_values({"identity": IDENTITY})
            out = asyncio.run(buyer_fill.fill_page(ws, "delivery", values, takeover._connect))
            assert not leaks(out)
            for key in ("email", "phone", "first_name", "last_name", "address1", "city", "postal_code", "country"):
                assert out.get(key) == buyer_fill.FILLED, (key, out)
            card = asyncio.run(buyer_fill.fill_page(ws, "card", bs.card_values({"card": CARD}), takeover._connect))
            assert card.get("number") == card.get("cvv") == card.get("exp") == buyer_fill.FILLED, card

            async def read():
                cdp = buyer_fill.Cdp(await takeover._connect(ws))
                try:
                    return await buyer_fill._call(cdp, None, """() => Object.fromEntries(Array.from(
                        document.querySelectorAll('input,select')).map(e => [e.name || e.id, e.value]))""")
                finally:
                    await cdp.close()
            page = asyncio.run(read())
            assert page["email"] == IDENTITY["email"] and page["country"] == "LV" and page["fn"] == "Testfirst"
            assert page["cardnumber"] == CARD["number"] and page["cvc"] == CARD["code"]
            assert page["email_hidden"] == "" and page["pw"] == ""  # hidden and unrelated fields untouched
            assert "data-ghost-fill" not in json.dumps(page)
        finally:
            chrome.terminate()
            chrome.wait(10)


def test_names_match_loosely_and_identity_is_asked_every_order():
    items = [{"type": 3, "name": "ghostbot card"}, {"type": 4, "name": "home address"}, {"type": 4, "name": "work address"}]
    assert bs.pick_named(items, bs.CARD, "Ghost Bot card")
    assert bs.pick_identity(items, "Home address")["name"] == "home address"
    with pytest.raises(bs.BuyerError) as err:
        bs.pick_identity(items)
    assert "work address" in str(err.value) and "Ask the owner" in str(err.value)
    with pytest.raises(bs.BuyerError):
        bs.pick_identity(items[:2])  # no default even with one saved


def test_delivery_without_a_choice_types_nothing(hub):
    with pytest.raises(bs.BuyerError) as err:
        run(buyer.fill("delivery", bw=hub.make()))
    assert "Ask the owner" in str(err.value) and '"Delivery"' in str(err.value) and not hub.typed


def test_contact_can_come_from_other_saved_details(hub, monkeypatch):
    other = {"email": "other.contact@example.test", "phone": "+46700000099", "address1": "Other Street 9"}
    SECRETS.extend(other.values())
    real = hub.bw.__call__

    def with_second(argv, **kw):
        res = real(argv, **kw)
        if argv[1:3] == ["list", "items"]:
            items = json.loads(res.stdout) + [{"id": "i2", "type": 4, "name": "work address", "folderId": None, "identity": other}]
            res.stdout = json.dumps(items)
        return res
    bw = bs.Bw(runner=with_second, exe="/fake/bw")
    out = run(buyer.fill("delivery", identity="Delivery", contact="work address", bw=bw))
    assert out["identity"] == "Delivery" and out["contact"] == "work address" and not leaks(out)
    typed = hub.typed[0][1]
    assert typed["email"] == other["email"] and typed["address1"] == IDENTITY["address1"]
    card = json.loads(buyer.STATE_FILE.read_text())["delivery"]
    assert card["email"] == "o***@example.test" and not leaks(card)
    for v in other.values():
        SECRETS.remove(v)


def test_identities_gives_names_only(hub):
    out = run(buyer.identities(bw=hub.make()))
    assert out["identities"] == ["Delivery"] and not leaks(out)


def test_login_saved_on_www_counts_on_the_shops_account_host():
    items = [{"type": 1, "name": "acme", "login": {"uris": [{"uri": "https://www.acme.com/se/"}]}}]
    assert bs.pick_login(items, "https://account.acme.com/login")
    assert not bs.pick_login(items, "https://acme.com.evil.test/login")
    assert not bs.pick_login(items, "https://notacme.com/login")
    imported = [{"type": 1, "name": "acme", "login": {"uris": [{"uri": "http://www.acme.com"}]}}]
    assert bs.pick_login(imported, "https://account.acme.com/login")
    assert not bs.pick_login(imported, "http://www.acme.com/login")  # never typed on a plain http page
