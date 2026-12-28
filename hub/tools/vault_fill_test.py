"""Safe fill test of the Vault (KHA-41): saved logins, cards, addresses and codes typed into local test pages.

Test data only, never a real secret: a throwaway Hermes vault in a temp folder (not any bot's), Stripe's published
test card 4242 4242 4242 4242, a made-up login and address, and a throwaway headless Chrome with its own temp profile
(never the bots' saved browser). The pages are served on 127.0.0.1 and localhost only; nothing leaves the machine.

It drives the hub's real helper (groove_hub/vault_worker.py) the way the hub does, then reads back what landed in each
field and checks it. It also checks the refusals (wrong site, card not allowed here, page moved away) and that the
helper never prints a value.

Run on the Mac (or the PC) from the repo root:
    ~/GhostHermes/hermes-agent/venv/bin/python hub/tools/vault_fill_test.py
Needs Google Chrome (or CHROME=/path/to/chrome) and Hermes' agent (GROOVE_AUX_AGENT, default ~/GhostHermes/hermes-agent).
Prints one line per case, PASS or FAIL, and never a value. Exit code 1 when a case fails.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HUB = Path(__file__).resolve().parents[1]
AGENT = Path(os.environ.get("GROOVE_AUX_AGENT") or Path.home() / "GhostHermes" / "hermes-agent")
CHROMES = [os.environ.get("CHROME", ""), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
           "/opt/pw-browsers/chromium", r"C:\Program Files\Google\Chrome\Application\chrome.exe",
           shutil.which("google-chrome") or "", shutil.which("chromium") or ""]

# Test values only. The card number is Stripe's published test card; nothing here works anywhere real.
TEST = {
    "email": "vault.test@example.test",
    "password": "Test-" + secrets.token_urlsafe(12),
    "otp_seed": "JBSWY3DPEHPK3PXP",  # the RFC 6238 example key used in every TOTP tutorial
    "card": {"card_number": "4242424242424242", "cardholder_name": "Test Card", "exp_month": "12",
             "exp_year": "2030", "cvc": "123", "billing_postal_code": "00000"},
    "address": {"address_line1": "1 Test Street", "city": "Testville", "state": "Test State",
                "postal_code": "00000", "country": "Lithuania"},
    "code": "246810",
}

# ----------------------------------------------------------------------------------------------- the test pages

_REPORT = "<script>window.__ok = (name) => { document.body.dataset.submitted = name; };</script>"

PAGES = {
    "/login": """<form onsubmit="event.preventDefault(); __ok('login')">
      <label>Email <input name="email" type="email" autocomplete="username"></label>
      <label>Password <input name="password" type="password" autocomplete="current-password"></label>
      <button>Sign in</button></form>""",
    # Says "incorrect" to the first password and lets the second one in, on pages that load again (Amazon does this).
    "/login-wrong": """<p id="m"></p><form onsubmit="event.preventDefault(); const n = +(sessionStorage.n || 0) + 1; sessionStorage.n = n;
        location.href = n > 1 ? '/login-in' : '/login-wrong?again'">
      <label>Email <input name="email" type="email" autocomplete="username"></label>
      <label>Password <input name="password" type="password" autocomplete="current-password"></label>
      <button>Sign in</button></form><script>if (location.search) m.textContent = 'There was a problem. Your password is incorrect'</script>""",
    "/login-in": """<h1>Hello, Test</h1><p>Change your password in Settings.</p>""",
    # Email first, then the password on the next screen (Google and Microsoft do this).
    "/login-2step": """<form id="f" onsubmit="event.preventDefault();
        if (!document.getElementById('pw')) { const p = document.createElement('input'); p.id = 'pw'; p.type = 'password';
          p.autocomplete = 'current-password'; p.name = 'password'; document.getElementById('f').append(p); return; }
        __ok('login-2step')">
      <label>Email <input name="identifier" type="email" autocomplete="username"></label><button>Next</button></form>""",
    # Password, then a 6-digit code from the saved authenticator key.
    "/login-otp": """<form id="f" onsubmit="event.preventDefault();
        if (!document.getElementById('otp')) { setTimeout(() => { const c = document.createElement('input'); c.id = 'otp';
          c.autocomplete = 'one-time-code'; c.inputMode = 'numeric'; c.maxLength = 6; c.name = 'otp';
          document.getElementById('f').append(c); c.focus(); }, 400); return; }
        __ok('login-otp')">
      <input name="email" type="email" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button>Sign in</button></form>""",
    # The card in a payment provider's frame on another site (Stripe, Adyen), the billing address on the page.
    "/checkout": """<form onsubmit="event.preventDefault()">
      <iframe id="pay" src="FRAME/card" style="width:420px;height:220px"></iframe>
      <input name="address1" autocomplete="address-line1"><input name="city" autocomplete="address-level2">
      <input name="region" autocomplete="address-level1"><input name="zip" autocomplete="postal-code">
      <input name="country" autocomplete="country-name"></form>
      <script>window.__frame = {}; addEventListener('message', (e) => { if (e.data && e.data.card) window.__frame = e.data.card; });</script>""",
    # Expiry month and year as <select>s with no autocomplete hint (the a payment page case).
    "/checkout-selects": """<form onsubmit="event.preventDefault()">
      <label>Card number <input name="cardNo" autocomplete="cc-number"></label>
      <label>Name on card <input name="holder" autocomplete="cc-name"></label>
      <select name="ddlMonth" id="ddlMonth"><option value="">MM</option>""" +
      "".join(f'<option value="{m:02d}">{m:02d}</option>' for m in range(1, 13)) + """</select>
      <select name="ddlYear" id="ddlYear"><option value="">YYYY</option>""" +
      "".join(f'<option value="{y}">{y}</option>' for y in range(2026, 2036)) + """</select>
      <label>CVV <input name="cvv" autocomplete="cc-csc" maxlength="4"></label></form>""",
    "/code": """<form onsubmit="event.preventDefault(); __ok('code')">
      <label>Enter the code we sent <input name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label></form>""",
}

FRAME_PAGE = """<input name="cardnumber" autocomplete="cc-number"><input name="exp" autocomplete="cc-exp" placeholder="MM / YY">
<input name="cvc" autocomplete="cc-csc"><input name="ccname" autocomplete="cc-name">
<script>const send = () => parent.postMessage({ card: Object.fromEntries([...document.querySelectorAll('input')]
  .map((i) => [i.name, i.value])) }, '*'); document.addEventListener('input', send, true); document.addEventListener('change', send, true);</script>"""


def _free_port() -> int:
    with contextlib.closing(socket.socket()) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _serve(port: int, frame_origin: str, host: str) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 - http.server's name
            path = self.path.split("?")[0]
            if path == "/card":
                body = FRAME_PAGE
            elif path in PAGES:
                body = _REPORT + PAGES[path].replace("FRAME", frame_origin)
            else:
                body = "<p>Not a test page</p>"
            data = f"<!doctype html><meta charset=utf-8><title>Vault test</title><body>{body}</body>".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):  # noqa: ANN002 - quiet
            pass

    server = ThreadingHTTPServer((host, port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# ----------------------------------------------------------------------------------------------- vault and worker

_SEED = """
import json, sys
sys.path.insert(0, sys.argv[1])
from agent.vault_store import get_vault_store
store = get_vault_store()
t = json.load(sys.stdin)
ids = {}
ids["login"] = store.add_item("login", "Test login", {"identifier_type": "email", "identifier": t["email"], "password": t["password"]}, t["site"]).id
ids["login_otp"] = store.add_item("login", "Test login with code", {"identifier_type": "email", "identifier": t["email"], "password": t["password"], "otp_secret": t["otp_seed"]}, t["site"]).id
ids["other_site_login"] = store.add_item("login", "Other site", {"identifier_type": "email", "identifier": t["email"], "password": t["password"]}, "https://example.test").id
ids["card"] = store.add_item("payment", "Test card", t["card"]).id
ids["address"] = store.add_item("address", "Test address", t["address"]).id
print(json.dumps(ids))
"""

_TOTP = ("import sys, time; sys.path.insert(0, sys.argv[1]); from agent.vault_store import totp_now; "
         "print(' '.join(totp_now(sys.argv[2], at=time.time() - d) for d in (0, 30, 60)))")


def _child_env(home: Path) -> dict:
    return {**os.environ, "GROOVE_AUX_AGENT": str(AGENT), "HERMES_HOME": str(home), "HERMES_DISABLE_LAZY_INSTALLS": "1",
            "PYTHONIOENCODING": "utf-8"}


class Worker:
    """The hub's vault helper, run as the hub runs it (groove_hub/hermes.vault_worker), on the throwaway vault."""

    def __init__(self, home: Path):
        self.home = home
        self.printed: list[str] = []

    def __call__(self, args: dict) -> dict:
        proc = subprocess.run([sys.executable, "-m", "groove_hub.vault_worker"], cwd=HUB, env=_child_env(self.home),
                              input=json.dumps(args), capture_output=True, encoding="utf-8", errors="replace", timeout=90)
        self.printed += [proc.stdout, proc.stderr]
        for line in reversed(proc.stdout.splitlines()):
            if line.startswith("GROOVE_VAULT_RESULT "):
                return json.loads(line.removeprefix("GROOVE_VAULT_RESULT "))
        return {"error": f"no result (exit {proc.returncode})"}


# ----------------------------------------------------------------------------------------------- the browser

class Chrome:
    def __init__(self, profile: Path):
        exe = next((c for c in CHROMES if c and Path(c).is_file()), None)
        if exe is None:
            raise SystemExit("No Chrome found: set CHROME=/path/to/chrome")
        self.port = _free_port()
        self.proc = subprocess.Popen([exe, "--headless=new", f"--remote-debugging-port={self.port}",
                                      f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
                                      "--site-per-process", "--disable-extensions", "about:blank"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            with contextlib.suppress(OSError):
                self._get("/json/version")
                return
            time.sleep(0.1)
        raise SystemExit("Chrome did not start")

    def _get(self, path: str, method: str = "GET"):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method)
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.load(resp)

    def close_tabs(self) -> None:
        for tab in self._get("/json/list"):
            if tab.get("type") == "page":
                with contextlib.suppress(OSError):
                    urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/close/{tab['id']}", timeout=5).read()

    def open(self, url: str) -> dict:
        tab = self._get(f"/json/new?{url}", "PUT")
        time.sleep(0.8)
        return tab

    def read(self, tab: dict, expression: str):
        async def go():
            try:
                from websockets.asyncio.client import connect
            except ImportError:
                from websockets import connect  # type: ignore[no-redef]
            async with connect(tab["webSocketDebuggerUrl"], max_size=None, open_timeout=5) as ws:
                await ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                          "params": {"expression": expression, "returnByValue": True}}))
                while True:
                    got = json.loads(await asyncio.wait_for(ws.recv(), 10))
                    if got.get("id") == 1:
                        return ((got.get("result") or {}).get("result") or {}).get("value")
        return asyncio.run(go())

    def quit(self) -> None:
        self.proc.terminate()
        with contextlib.suppress(subprocess.TimeoutExpired):
            self.proc.wait(5)


FIELDS = "Object.fromEntries([...document.querySelectorAll('input,select')].map((e) => [e.name || e.id, e.value]))"


# ----------------------------------------------------------------------------------------------- the cases

def run() -> list[tuple[str, bool, str]]:
    results: list[tuple[str, bool, str]] = []

    def case(name: str, ok: bool, why: str = "") -> None:
        results.append((name, bool(ok), "" if ok else why))

    with tempfile.TemporaryDirectory(prefix="ghost-vault-test-") as tmp:
        tmp_path = Path(tmp)
        home = tmp_path / "hermes"
        home.mkdir()
        port, frame_port = _free_port(), _free_port()
        site, frame_site = f"http://127.0.0.1:{port}", f"http://localhost:{frame_port}"
        servers = [_serve(port, frame_site, "127.0.0.1"), _serve(frame_port, frame_site, "127.0.0.1")]
        seeded = subprocess.run([sys.executable, "-c", _SEED, str(AGENT)], env=_child_env(home), capture_output=True,
                                input=json.dumps({**TEST, "site": site}), encoding="utf-8", timeout=60)
        if seeded.returncode:
            raise SystemExit("Could not make the test vault (exit %d)" % seeded.returncode)
        ids = json.loads(seeded.stdout.strip().splitlines()[-1])
        worker = Worker(home)
        chrome = Chrome(tmp_path / "chrome")
        try:
            listed = worker({"action": "list"}).get("items") or []
            case("list shows the saved items without values", len(listed) == 5 and all("secret" not in i for i in listed),
                 f"{len(listed)} items")
            faces = worker({"action": "faces"}).get("items") or []
            face = faces[0] if faces else {}
            case("card face shows last 4 and expiry only", face.get("last4") == "4242" and "4242424242424242" not in json.dumps(face),
                 json.dumps(sorted(face)))

            # Sign-ins
            chrome.close_tabs()
            tab = chrome.open(f"{site}/login")
            out = worker({"action": "login", "origin": site, "port": chrome.port, "id": ids["login"]})
            got = chrome.read(tab, FIELDS) or {}
            case("login: email and password typed, then Enter", out.get("submitted") and got.get("email") == TEST["email"]
                 and got.get("password") == TEST["password"] and chrome.read(tab, "document.body.dataset.submitted") == "login",
                 json.dumps({k: v for k, v in out.items() if k != "origin"}))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/login-2step")
            out = worker({"action": "login", "origin": site, "port": chrome.port, "id": ids["login"]})
            got = chrome.read(tab, FIELDS) or {}
            case("two-step login: email, Enter, then password", out.get("submitted") and got.get("identifier") == TEST["email"]
                 and got.get("password") == TEST["password"] and chrome.read(tab, "document.body.dataset.submitted") == "login-2step",
                 json.dumps({**{k: v for k, v in out.items() if k != "origin"}, "fields": _shape(got),
                             "sent": chrome.read(tab, "document.body.dataset.submitted")}))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/login-2step")
            out = worker({"action": "login", "origin": site, "port": chrome.port, "identifier": TEST["email"], "password": ""})
            got = chrome.read(tab, FIELDS) or {}
            case("user name alone: typed and sent, and said so", out.get("submitted") and out.get("filled") == ["username"] and out.get("note")
                 and "password" in got, json.dumps({**{k: v for k, v in out.items() if k != "origin"}, "fields": _shape(got)}))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/login-wrong")
            job = {"action": "login", "origin": site, "port": chrome.port, "id": ids["login"]}
            first, second = worker(job), worker(job)
            case("a refused password is noticed, and the next try that works is not called refused", first.get("refused") is True
                 and second.get("submitted") and not second.get("refused") and chrome.read(tab, "location.pathname") == "/login-in",
                 json.dumps({"first": first.get("refused"), "second": second, "at": chrome.read(tab, "location.href")}))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/login-otp")
            out = worker({"action": "login", "origin": site, "port": chrome.port, "id": ids["login_otp"]})
            got = chrome.read(tab, FIELDS) or {}
            # The code of this 30 s window or the one or two before it (the sign-in took a few seconds).
            want = subprocess.run([sys.executable, "-c", _TOTP, str(AGENT), TEST["otp_seed"]], capture_output=True,
                                  text=True, env=_child_env(home), timeout=30).stdout.split()
            case("login with authenticator code", "code" in (out.get("filled") or []) and got.get("password") == TEST["password"]
                 and got.get("otp") in want,
                 json.dumps({**{k: v for k, v in out.items() if k != "origin"}, "fields": _shape(got)}))

            out = worker({"action": "login", "origin": site, "port": chrome.port, "id": ids["other_site_login"]})
            case("a login saved for another site is refused", "not for this site" in str(out.get("error")), json.dumps(out))

            # Cards
            out = worker({"action": "fill", "id": ids["card"], "origin": site, "port": chrome.port})
            case("an unbound card is refused until the owner allows the site", "not allowed" in str(out.get("error")), json.dumps(out))
            bound = worker({"action": "bind", "id": ids["card"], "origin": site})
            case("bind makes a copy for this site only", bound.get("origin") == site and bound.get("id") != ids["card"], json.dumps(bound))
            again = worker({"action": "bind", "id": ids["card"], "origin": site})
            case("binding twice reuses the copy", again.get("id") == bound.get("id"), json.dumps(again))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/checkout")
            time.sleep(0.7)  # the payment frame loads
            out = worker({"action": "fill", "id": bound.get("id"), "origin": site, "port": chrome.port, "address_id": ids["address"]})
            got, frame = chrome.read(tab, FIELDS) or {}, chrome.read(tab, "window.__frame") or {}
            case("card typed into the payment frame on another site", frame.get("cardnumber", "").replace(" ", "") == TEST["card"]["card_number"]
                 and frame.get("cvc") == TEST["card"]["cvc"] and frame.get("exp", "").replace(" ", "") == "12/30"
                 and frame.get("ccname") == TEST["card"]["cardholder_name"] and (out.get("frames") or 0) >= 2,
                 json.dumps({k: v for k, v in out.items() if k != "origin"}))
            case("billing address typed on the page", got.get("address1") == TEST["address"]["address_line1"]
                 and got.get("city") == TEST["address"]["city"] and got.get("zip") == TEST["address"]["postal_code"]
                 and got.get("country") == TEST["address"]["country"], json.dumps(out.get("not_filled")))

            chrome.close_tabs()
            tab = chrome.open(f"{site}/checkout-selects")
            out = worker({"action": "fill", "id": bound.get("id"), "origin": site, "port": chrome.port})
            got = chrome.read(tab, FIELDS) or {}
            case("expiry dropdowns with no hints (a payment page case)", got.get("ddlMonth") == "12" and got.get("ddlYear") == "2030"
                 and got.get("cardNo") == TEST["card"]["card_number"] and got.get("cvv") == TEST["card"]["cvc"],
                 json.dumps({k: v for k, v in out.items() if k != "origin"}))

            chrome.close_tabs()
            chrome.open(f"{frame_site}/checkout-selects")
            out = worker({"action": "fill", "id": bound.get("id"), "origin": site, "port": chrome.port})
            case("no card typed when no tab is on the allowed site", "no open tab" in str(out.get("error")), json.dumps(out))
            out = worker({"action": "fill", "id": bound.get("id"), "origin": frame_site, "port": chrome.port})
            case("a card allowed on one site is refused on another", "not allowed" in str(out.get("error")), json.dumps(out))

            # Codes
            chrome.close_tabs()
            tab = chrome.open(f"{site}/code")
            out = worker({"action": "code", "origin": site, "port": chrome.port, "code": TEST["code"]})
            case("texted code typed, then Enter", out.get("submitted") and (chrome.read(tab, FIELDS) or {}).get("code") == TEST["code"]
                 and chrome.read(tab, "document.body.dataset.submitted") == "code", json.dumps(out))

            printed = "\n".join(worker.printed)
            leaks = [k for k, v in (("password", TEST["password"]), ("card number", TEST["card"]["card_number"]),
                                    ("security code", f'"{TEST["card"]["cvc"]}"'), ("address", TEST["address"]["address_line1"]))
                     if v in printed]
            case("the helper never printed a value", not leaks, ", ".join(leaks))
        finally:
            chrome.quit()
            for s in servers:
                s.shutdown()
    return results


def _shape(values: dict) -> dict:
    """What a set of fields holds, without the values: name -> length."""
    return {k: len(str(v or "")) for k, v in (values or {}).items()}


def main() -> int:
    results = run()
    for name, ok, why in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  ({why})" if why else ""))
    failed = sum(1 for _, ok, _ in results if not ok)
    print(f"{len(results) - failed}/{len(results)} vault fill cases pass")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
