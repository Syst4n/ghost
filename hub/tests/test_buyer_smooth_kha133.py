"""KHA-133, 23 Dec 2026, after the first real purchase: reading never asks, the owner's Chrome sign-in for one shop only,
sign-in codes, and plain typing that can't reach a secret field. Test pages, test cookies and test messages only."""
from __future__ import annotations

import asyncio
import contextlib
import importlib.util
import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))

from groove_hub import buyer, buyer_codes, buyer_pay, buyer_signin, buyer_view, guard, login_keeper, takeover  # noqa: E402
from test_buyer_kha133 import CHROME  # noqa: E402


# --------------------------------------------------------------------------- the guard

@pytest.fixture()
def quiet(monkeypatch, tmp_path):
    monkeypatch.setattr(guard, "audit", lambda *a, **k: None)
    monkeypatch.setattr(guard, "owner_ask", lambda *a, **k: "")
    monkeypatch.setattr(guard, "BUYER_STATE", tmp_path / "state.json")
    monkeypatch.setattr(guard, "_load_state", lambda: {})


READS = [  # the shape of the scripts that each put up a card on 23 Dec
    """goto_url('https://shop.test/checkout')\nwait_for_load()\nprint(js('({t:document.body.innerText.slice(0,3400),c:[...document.querySelectorAll("button,[role=switch]")].filter(e=>e.getClientRects().length).map(e=>[e.innerText,e.getAttribute("aria-label")])})'))""",
    """print(js('({i:[...document.querySelectorAll("button,input")].map(e=>[e.tagName,e.type==="number"?e.value:null]), pay:"payment"})'))""",
    """import time\ntime.sleep(1)\nprint(js('document.body.innerText.split("\\\\n").filter(l=>!/purchase/.test(l)).join("\\\\n")'))"""]
ACTS = [
    "js('document.querySelector(\"#checkout\").click()')",
    "js('document.forms[0].submit() /* order now */')",
    "js('const b=document.querySelector(\"#pay\"); b[\"cli\"+\"ck\"]()')",
    "js('document.querySelector(\"#payment\").value = 5')",
    "js('fetch(\"/checkout\", {method: \"POST\"})')",
    "js('location = \"/pay/confirm\"')",
    "js('location.href=\"/pay/confirm\"')",
    "press_key('Enter')  # place order",
    "click_at_xy(10, 20)  # Pay now",
    "cdp('Input.dispatchMouseEvent', type='mousePressed')  # checkout",
    "exec('cl' + 'ick()')  # purchase",
    "getattr(page, 'cl' + 'ick')()  # purchase",
    "js('\\\\x63lick /* buy */')",
    "js('[...document.querySelectorAll(\"button\")].find(b=>b.innerText===\"Köp\").click()')",
]


@pytest.mark.parametrize("code", READS)
def test_reading_a_checkout_page_never_asks(quiet, code):
    assert guard.decide("buyer", "browser_exec", {"code": code}) is None


@pytest.mark.parametrize("code", ACTS)
def test_acting_on_a_shop_page_by_script_is_refused(quiet, code):
    assert guard.decide("buyer", "browser_exec", {"code": code})["action"] == "block"


def test_other_bots_still_ask(quiet):
    assert guard.decide("chef", "browser_exec", {"code": ACTS[0]})["action"] == "approve"


def test_new_tools_are_the_buyers_only(quiet):
    for tool in ("buyer_read_page", "buyer_type", "buyer_sign_in", "buyer_fill_code", "buyer_note_paid"):
        assert guard.decide("buyer", tool, {}) is None
        assert guard.decide("chef", tool, {})["action"] == "block"


# --------------------------------------------------------------------------- shop sign-ins

def test_switches_are_off_until_turned_on(monkeypatch):
    kept = {}
    monkeypatch.setattr(buyer, "STATE", type("S", (), {"data": kept, "set": staticmethod(kept.__setitem__)}))
    assert buyer.switches() == {"messageCodes": False}
    assert buyer.set_switches({"messageCodes": "yes"}) == {"messageCodes": False}
    assert buyer.set_switches({"messageCodes": True}) == {"messageCodes": True}


@contextlib.contextmanager
def chrome(folder: str, *extra: str):
    proc = subprocess.Popen([CHROME, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={folder}", "--no-first-run",
                             "--no-default-browser-check", *extra], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(80):
            port = takeover._port_for(Path(folder) / "DevToolsActivePort")
            if port:
                break
            time.sleep(0.25)
        assert port, "Chrome did not start"
        yield port
    finally:
        with contextlib.suppress(Exception):
            login_keeper._browser_call(port, "Browser.close")
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()


def set_cookies(port, *cookies):
    login_keeper._browser_call(port, "Storage.setCookies", {"cookies": [{"path": "/", "secure": True, **c} for c in cookies]})
    time.sleep(1)


def cookies_on(port):
    return {(c["domain"], c["name"], c["value"]) for c in login_keeper._browser_call(port, "Storage.getCookies")["cookies"]}


@pytest.mark.skipif(sys.platform != "darwin" or not CHROME, reason="needs Chrome on a Mac")
def test_a_sign_in_from_the_window_reaches_the_buyer_without_google(monkeypatch):
    """The real window code on a throwaway folder; the window runs hidden here and gets test cookies."""
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "buyer"
        monkeypatch.setattr(buyer_signin, "_folder", lambda: folder)
        monkeypatch.setattr(buyer_signin, "BACKUP_DIR", Path(tmp) / "backup")
        monkeypatch.setattr(buyer_signin, "MARK", Path(tmp) / "mark.json")
        monkeypatch.setattr(login_keeper, "_protect", lambda data, protect: data)  # not the real Keychain key
        monkeypatch.setattr(guard, "audit", lambda *a, **k: None)
        monkeypatch.setattr(guard, "card_on_page", lambda *a, **k: "")
        held = []
        monkeypatch.setattr(takeover, "held", lambda p: False)
        monkeypatch.setattr(takeover, "hold", lambda *a, **k: held.append("hold"))
        monkeypatch.setattr(takeover, "release", lambda p: held.append("release"))
        monkeypatch.setattr(takeover, "browser_port", lambda p: takeover._port_for(folder / "DevToolsActivePort"))
        real = buyer_signin._start
        windows = []

        def start(*args):
            windows.append(args)
            hidden = () if "--headless=new" in args else ("--headless=new", "--remote-debugging-port=0")
            return real(*hidden, *args)
        monkeypatch.setattr(buyer_signin, "_start", start)
        soon = time.time() + 86400

        with chrome(str(folder)) as port:  # the Buyer was signed in at an older shop, its browser still open
            set_cookies(port, {"name": "old", "value": "o", "domain": ".old.test", "expires": soon})
            assert buyer_signin.open_window("https://shop.test/")["open"]
        assert buyer_signin.is_open() and not any("remote-debugging" in a for a in windows[-1])
        assert json.loads((folder / "Default" / "Preferences").read_text())["signin"]["allowed"] is False
        for _ in range(80):
            port = takeover._port_for(folder / "DevToolsActivePort")
            if port:
                break
            time.sleep(0.25)
        assert (".old.test", "old", "o") in cookies_on(port)  # the window has what the Buyer had
        set_cookies(port, {"name": "session", "value": "shop", "domain": ".shop.test", "expires": soon},
                    {"name": "tab", "value": "t", "domain": ".shop.test"},  # ends with the browser
                    {"name": "SID", "value": "g", "domain": ".google.com", "expires": soon},
                    {"name": "__Host-GAPS", "value": "g", "domain": "accounts.google.com", "expires": soon})
        assert buyer_signin.finish()["open"] is False and not buyer_signin.is_open()
        assert held == ["hold", "release"]
        kept = {(c["domain"], c["name"], c["value"]) for c in login_keeper.load(Path(tmp) / "backup" / "cookies.bin")}
        assert kept == {(".old.test", "old", "o"), (".shop.test", "session", "shop"), (".shop.test", "tab", "t")}
        with chrome(str(folder)) as port:  # the Buyer opens its browser again
            login_keeper._browser_call(port, "Storage.clearCookies")  # as Hermes' own start: it can't read the saved ones
            set_cookies(port, {"name": "old", "value": "signed-out", "domain": ".old.test", "expires": soon})  # a page was faster
            assert buyer_signin.restore(port)
            assert cookies_on(port) == kept


def test_the_window_waits_for_a_payment_and_a_take_over(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(buyer_signin, "MARK", tmp_path / "mark.json")
    monkeypatch.setattr(buyer_signin, "_close_browser", lambda: pytest.fail("must not close the browser"))
    monkeypatch.setattr(takeover, "held", lambda p: True)
    with pytest.raises(buyer_signin.BuyerError, match="take-over"):
        buyer_signin.open_window()
    monkeypatch.setattr(takeover, "held", lambda p: False)
    monkeypatch.setattr(guard, "card_on_page", lambda *a, **k: "shop.test")
    with pytest.raises(buyer_signin.BuyerError, match="payment"):
        buyer_signin.open_window()


def test_a_window_he_quit_himself_or_forgot_is_finished(monkeypatch, tmp_path):
    monkeypatch.setattr(buyer_signin, "MARK", tmp_path / "mark.json")
    did = []
    monkeypatch.setattr(buyer_signin, "finish", lambda: did.append("finish"))
    monkeypatch.setattr(takeover, "hold", lambda *a, **k: did.append("hold"))
    buyer_signin.tick()
    for alive, age in ((True, 5), (True, buyer_signin.OPEN_S + 5), (False, 5)):
        buyer_signin.MARK.write_text(json.dumps({"pid": 1, "at": time.time() - age}))
        monkeypatch.setattr(buyer_signin, "_alive", lambda pid, a=alive: a)
        buyer_signin.tick()
    assert did == ["hold", "finish", "finish"]

    def fails():
        raise buyer_signin.BuyerError("Chrome did not open")
    monkeypatch.setattr(buyer_signin, "finish", fails)
    monkeypatch.setattr(takeover, "release", lambda p: did.append("release"))
    buyer_signin.tick()
    assert did[-1] == "release" and not buyer_signin.is_open()  # the Buyer isn't stuck, and Chrome isn't started over and over


@pytest.mark.parametrize("host,drop", [("accounts.google.com", True), ("www.google.se", True), ("appleid.apple.com", True),
                                       ("openrouter.ai", False), ("notgoogle.com", False), ("www.zalando.se", False)])
def test_only_account_sites_are_dropped(host, drop):
    assert bool(buyer_signin.IDENTITY.search(host)) is drop


# --------------------------------------------------------------------------- codes

@pytest.mark.parametrize("messages,code", [
    (["Your Shoply verification code is 482913"], "482913"),
    (["Shoply: 482 913 är din kod"], "482913"),
    (["Your Other code is 111222", "Shoply code: 4821"], "4821"),
    (["Your code is 482913"], ""),                                        # doesn't say who it is from
    (["Shoply: confirm the payment of 482913 SEK with code 5521"], ""),   # confirms money
    (["Shoply sale ends 20261224!"], "")])
def test_the_code_is_from_this_shop_and_not_about_money(messages, code):
    assert buyer_codes.pick(messages, "www.shoply.test") == code


def test_messages_only_recent_and_received(tmp_path):
    db = tmp_path / "chat.db"
    now = time.time()
    stamp = lambda ago: int((now - ago - buyer_codes.APPLE_EPOCH) * 1e9)  # noqa: E731
    with contextlib.closing(sqlite3.connect(db)) as conn:
        conn.execute("create table message(text text, attributedBody blob, is_from_me int, date int)")
        conn.executemany("insert into message values (?, ?, ?, ?)", [
            ("Shoply code 111111", None, 0, stamp(3600)), ("Shoply code 222222", None, 1, stamp(5)),
            (None, b"\x04\x0bstreamtyped NSString\x01\x94\x84\x01+\x20Shoply code: 333333\x86\x84", 0, stamp(10))])
        conn.commit()
    assert buyer_codes.from_messages("shoply.test", db) == ("333333", "")
    code, why = buyer_codes.from_messages("shoply.test", tmp_path / "none.db")
    assert not code and "Full Disk Access" in why


def test_no_code_is_filled_once_the_card_was_used(monkeypatch, tmp_path):
    monkeypatch.setattr(buyer, "STATE_FILE", tmp_path / "state.json")
    buyer._write_state({"card": {"site": "shop.test", "at": time.time()}})
    with pytest.raises(buyer.bs.BuyerError, match="payment"):
        asyncio.run(buyer.fill_code(code="123456"))


# --------------------------------------------------------------------------- a whole purchase on a local test shop

SHOP = """<!doctype html><meta charset=utf-8><title>Credits</title><h1>Shoply credits</h1><p>Signed in as test.person@example.test</p>
<label>Amount <input id=amt type=number></label><label>Password <input type=password></label><label>Code <input name=otp></label>
<button onclick="document.getElementById('sum').innerText='Total due\\n$'+(Number(amt.value)+2.25).toFixed(2)">Update</button>
<div id=sum></div><button onclick="document.body.innerText='Payment successful. Order 1234'">Pay</button>"""


class Shop(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        body = SHOP.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.mark.skipif(not CHROME, reason="needs Chrome on this machine")
def test_a_top_up_from_start_to_paid_with_one_card(monkeypatch, tmp_path):
    asked = []

    async def ask(profile, entry):
        asked.append(entry)
        return {"choice": "once"}
    kept = {}
    fake = type("S", (), {"data": kept, "set": staticmethod(kept.__setitem__)})
    monkeypatch.setattr(buyer, "LOCAL_OK", True)
    monkeypatch.setattr(buyer, "STATE_FILE", tmp_path / "state.json")
    monkeypatch.setattr(buyer, "STATE", fake)
    monkeypatch.setattr(buyer_pay, "STATE", fake)
    monkeypatch.setattr(buyer_pay, "ORDERS_FILE", tmp_path / "orders.json")
    monkeypatch.setattr(buyer_pay, "_approved", {})
    monkeypatch.setattr(buyer_pay, "_rates", {"at": time.time(), "rates": {"USD": 1.0}})
    monkeypatch.setattr(buyer_pay, "_details", lambda *a: ({}, {}, ["Delivery"]))
    monkeypatch.setattr(buyer, "_values_for", lambda *a, **k: ({"number": "4242424242424242"}, {}))
    monkeypatch.setattr(buyer.bs, "vault", lambda bw=None: contextlib.nullcontext(None))
    monkeypatch.setattr(buyer_pay, "ASK", ask)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Shop)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as folder, \
                chrome(folder, f"http://127.0.0.1:{server.server_port}/checkout") as port:
            monkeypatch.setattr(takeover, "browser_port", lambda profile: port)
            for _ in range(40):
                if any("127.0.0.1" in p["url"] for p in takeover.pages(port)):
                    break
                time.sleep(0.25)
            time.sleep(0.5)

            async def run():
                page = (await buyer.read_page())["page"]
                assert "[email]" in page["text"] and "example.test" not in json.dumps(page)
                assert "Update" in page["buttons"] and not page["paid"]
                assert (await buyer.type_field("Amount", "5"))["ok"]
                assert "secret" in (await buyer.type_field("Password", "x"))["error"]
                assert (await buyer.fill_code(code="123 456"))["ok"]
                assert not (await buyer_pay.click("Pay"))["ok"]
                assert (await buyer_pay.click("Update"))["ok"]
                assert (await buyer.read_page())["page"]["total"] == "7.25 USD"
                assert not asked
                out = await buyer_pay.pay("Pay")
                assert out["ok"] and out["outcome"] == "paid", out
                assert (await buyer.read_page())["page"]["paid"]
            asyncio.run(run())
    finally:
        server.shutdown()
    assert len(asked) == 1 and "7.25 USD" in asked[0]["checkout"]["total"]
    assert buyer_pay.orders()[0]["status"] == "paid" and buyer_pay.orders()[0]["total"] == 7.25


def test_plugin_passes_the_page_and_drops_the_rest():
    spec = importlib.util.spec_from_file_location("gb", ROOT.parent / "hermes_plugins" / "ghost-buyer" / "__init__.py")
    plugin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(plugin)
    out = plugin.clean({"ok": True, "used": "chrome", "cookies": ["x"], "page": {"text": "Hi", "secret": "y", "fields": [{"name": "A", "value": "z"}]}})
    assert "cookies" not in out and "secret" not in out["page"] and out["page"]["fields"] == [{"name": "A", "type": "", "state": ""}]


@pytest.mark.parametrize("text,want", [
    ("Payment successful", "paid"), ("Tack för din beställning", "paid"), ("Your card was declined.", "declined"),
    ("Open your banking app to approve", "bank check"), ("We send an order confirmation by email", "unclear")])
def test_what_a_page_says_after_paying(text, want):
    assert buyer_view.outcome(text) == want
