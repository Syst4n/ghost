"""Type saved logins, cards, addresses and codes into a bot's browser page, without the bot ever seeing them.

The hub runs this in a child process with the bot's HERMES_HOME, so secrets are read from Hermes' own encrypted vault
store here and typed into the page with real key presses through the browser's DevTools port. Only field names,
labels and sites are printed, never a value.

Why it exists (Dec 2026):
  * Hermes' vault fills a card only on the exact website it is bound to, and a card saved in Settings > Vault has
    none, so bots were refused at every checkout ("no_origin"). "bind" adds a copy of the card bound to one site
    after Owner allowed it.
  * a payment page rejected the CVV that Hermes' vault sets by script, so cards are typed key by key here.
  * Most shops take the card in a payment provider's frame (Stripe, Checkout.com, Adyen, Amazon). Hermes and the
    first version of this file only looked at the top page, so those checkouts found no card fields. Every frame of
    the tab is searched now, as long as the tab itself is on the allowed site.
  * A saved login typed only the password: Hermes keeps the user name in the item's metadata, not in the secret.
  * Saved logins only matched the exact address ("amazon.co.uk" never matched "www.amazon.co.uk").
  * 2-step codes had no path but a take-over: a saved authenticator key now types its code by itself, and the
    owner can type a texted code into a card ("code").

    stdin: {"action": "list"}
           {"action": "faces"}   (each saved card's network, last 4, expiry and name on card; nothing secret)
           {"action": "bind", "id": "<vault item id>", "origin": "https://site"}
           {"action": "fill", "id": "<bound item id>", "origin": "https://site", "port": <DevTools port>,
            "address_id": "<optional saved address item for the billing address>"}
           {"action": "address", "id": "<saved address item>", "origin": "https://site", "port": <port>}
           {"action": "login", "origin": "https://site", "port": <port>, "id": "<saved login>"}
           {"action": "login", "origin": "https://site", "port": <port>, "identifier": "...", "password": "..."}
                (from Owner's sign-in card: typed into the site's sign-in page, then Enter)
           {"action": "code", "origin": "https://site", "port": <port>, "code": "123456"}
                (from Owner's code card: typed into the page's code field(s), then Enter)
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import secrets
import sys
import urllib.request
from urllib.parse import urlsplit


class FillError(Exception):
    """A reason the bot may read. Never carries a value."""


# --------------------------------------------------------------------------- which saved login fits a site

_SHARED_SUFFIX = re.compile(r"^(?:co|com|net|org|gov|ac|edu|ne|or|go)\.[a-z]{2}$")


def same_site(saved: str, page: str) -> bool:
    """True when a login saved for ``saved`` may be typed on ``page`` (both https://host[:port]).

    Owner types "amazon.co.uk" when he saves a login and the bot is on "https://www.amazon.co.uk"; Hermes only matches the
    exact address, so the saved login was never used. Same scheme and port, and one host is the other or a
    subdomain of it ("www." ignored). A bare shared suffix such as "co.uk" never counts as a site."""
    a, b = urlsplit(saved or ""), urlsplit(page or "")
    if not a.hostname or not b.hostname or a.scheme != b.scheme or a.port != b.port:
        return False
    ha, hb = a.hostname.lower().removeprefix("www."), b.hostname.lower().removeprefix("www.")
    if ha == hb:
        return True
    short, long_ = sorted((ha, hb), key=len)
    if short.count(".") < 1 or _SHARED_SUFFIX.match(short):
        return False
    return long_.endswith("." + short)


# --------------------------------------------------------------------------- main


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.vault_store import get_vault_store, normalize_origin

    args = json.load(sys.stdin)
    store = get_vault_store()
    action = args.get("action")
    try:
        if action == "list":
            out = {"items": [{"id": m.id, "kind": m.kind, "label": m.label, "origin": m.origin, "created_at": str(getattr(m, "created_at", "") or ""),
                              **({"has_otp": True} if getattr(m, "has_otp", False) else {})}
                             for m in store.list_items()]}
        elif action == "faces":
            # What each saved card's front shows (network, last 4, expiry, name on card) for the Vault's card view:
            # Hermes lists payment items with only a label. The number and security code never leave here.
            from .card_face import face
            out = {"items": [{"id": m.id, "label": m.label, "origin": m.origin, **face(store.resolve_secret(m.id))}
                             for m in store.list_items() if m.kind == "payment"]}
        elif action == "login":
            origin = normalize_origin(str(args.get("origin") or ""))
            ident, password, otp = str(args.get("identifier") or ""), str(args.get("password") or ""), ""
            if args.get("id"):
                meta = store.get_meta(str(args["id"]))
                if meta is None or meta.kind != "login" or not same_site(meta.origin or "", origin):
                    raise FillError("that saved login is not for this site")
                secret = store.resolve_secret(meta.id)
                # Hermes keeps the user name in the item's metadata; the secret holds the password (and the
                # authenticator key, when one was saved). Older items kept it in the secret.
                ident = str(getattr(meta, "identifier", None) or secret.get("identifier") or secret.get("username") or "")
                password = str(secret.get("password") or "")
                otp = str(secret.get("otp_secret") or "")
            out = asyncio.run(fill_login(int(args["port"]), origin, ident, password, otp))
        elif action == "code":
            origin = normalize_origin(str(args.get("origin") or ""))
            code = re.sub(r"\s+", "", str(args.get("code") or ""))
            if not code or len(code) > 12:
                raise FillError("type the code as it was sent")
            out = asyncio.run(fill_code(int(args["port"]), origin, code))
        elif action in ("fill", "address"):
            origin = normalize_origin(str(args.get("origin") or ""))
            card, address = None, None
            if action == "fill":
                meta = store.get_meta(str(args.get("id") or ""))
                if meta is None or meta.kind != "payment" or meta.origin != origin:
                    raise FillError("that card is not allowed on this site")
                card = store.resolve_secret(meta.id)
            address_id = str(args.get("address_id") or (args.get("id") if action == "address" else "") or "")
            if address_id:
                addr = store.get_meta(address_id)
                if addr is None or addr.kind != "address":
                    raise FillError("that saved address is gone")
                address = store.resolve_secret(addr.id)
            out = asyncio.run(fill_checkout(int(args["port"]), origin, card, address))
        elif action == "bind":
            meta = store.get_meta(str(args.get("id") or ""))
            if meta is None or meta.kind != "payment":
                raise SystemExit("not a saved card")
            origin = normalize_origin(str(args.get("origin") or ""))
            same = next((m for m in store.list_items()
                         if m.kind == "payment" and m.label == meta.label and m.origin == origin), None)
            if same is None:
                same = store.add_item(kind="payment", label=meta.label, secret=store.resolve_secret(meta.id), origin=origin)
            out = {"id": same.id, "label": same.label, "origin": same.origin}
        else:
            out = {"error": "unknown action"}
    except FillError as exc:
        out = {"error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - only the type: a message could quote a value
        out = {"error": f"it stopped ({type(exc).__name__}); nothing was submitted"}
    print("GROOVE_VAULT_RESULT " + json.dumps(out))


# --------------------------------------------------------------------------- the browser tab and its frames


def _tabs(port: int) -> list[dict]:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=3) as resp:
        return [t for t in json.load(resp) if t.get("type") == "page"]


def _on(url: str, origin: str) -> bool:
    return url == origin or url.startswith(origin + "/") or url.startswith(origin + "?") or url.startswith(origin + "#")


def _tab(port: int, origin: str) -> dict:
    for tab in _tabs(port):  # Chrome lists the most recently used tab first
        if _on(str(tab.get("url") or ""), origin):
            return tab
    raise FillError(f"no open tab on {origin}: open that page in your browser first")


def _site_tab(port: int, origin: str) -> dict:
    """The tab on the site, or on another part of the same site (a sign-in page on a subdomain)."""
    tabs = _tabs(port)
    for tab in tabs:
        if _on(str(tab.get("url") or ""), origin):
            return tab
    for tab in tabs:
        parts = urlsplit(str(tab.get("url") or ""))
        if parts.scheme in ("http", "https") and same_site(origin, f"{parts.scheme}://{parts.netloc}"):
            return tab
    raise FillError(f"no open tab on {origin}")


_ROOTS = """const roots = [];
  (function walk(r) { roots.push(r); for (const e of r.querySelectorAll("*")) if (e.shadowRoot) walk(e.shadowRoot); })(document);
  const [NONCE_, INDEX_] = SLOT.split(":");
  // Hermes 0.23 stamps data-hermes-vault-slot-<nonce>="<index>"; older builds stamped data-hermes-vault-slot="<nonce>:<index>".
  const el = roots.flatMap((r) => Array.from(r.querySelectorAll(
    '[data-hermes-vault-slot-' + NONCE_ + '="' + INDEX_ + '"], [data-hermes-vault-slot="' + SLOT + '"]')))[0];
  // The site the tab is on: this frame's own address for the page itself, the top page's for a payment frame.
  const TOP_ = location.ancestorOrigins && location.ancestorOrigins.length
    ? location.ancestorOrigins[location.ancestorOrigins.length - 1] : location.origin;"""

# Focus one control found by the inspection, empty it, and leave it focused for the key presses that follow.
# A <select> (expiry month and year, country) gets its option chosen here: key presses can't pick options reliably.
# "nofocus" when the field did not take the focus: then no key is pressed, so nothing goes anywhere else.
_PREPARE = """(() => {
  ROOTS
  if (TOP_ !== ORIGIN) return "moved";
  if (!el) return "gone";
  el.scrollIntoView({ block: "center" });
  if (el.tagName === "SELECT") {
    const norm = (t) => String(t || "").trim().toLowerCase();
    const want = norm(VALUE);
    const opts = Array.from(el.options);
    const opt = opts.find((o) => [o.value, o.textContent].some((t) => {
      const n = norm(t);
      return n === want || n === want.replace(/^0/, "") || (want.length === 4 && n === want.slice(2));
    })) || (want.length > 3 ? opts.find((o) => norm(o.textContent).startsWith(want)) : undefined);
    if (!opt) return "nooption";
    el.focus();
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    return "select";
  }
  el.focus();
  if (!el.matches(":focus")) return "nofocus";
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return "input";
})()"""

# After typing: leave the field the way a person does (change + blur, which is when many pages validate it)
# and report only whether it now holds something.
_CHECK = """(() => {
  ROOTS
  if (!el) return false;
  if (el.tagName !== "SELECT") { el.dispatchEvent(new Event("change", { bubbles: true })); el.blur(); }
  return String(el.value || "").length > 0;
})()"""

_FOCUS = """(() => { ROOTS if (TOP_ !== ORIGIN || !el) return false; el.focus(); return el.matches(":focus"); })()"""

_TAG_EXPIRY = """(() => {
  for (const el of document.querySelectorAll("select:not([autocomplete])")) {
    const key = [el.name, el.id, el.getAttribute("aria-label") || ""].join(" ").toLowerCase();
    if (/month|\\bmm\\b|exp.?m/.test(key)) el.setAttribute("autocomplete", "cc-exp-month");
    else if (/year|\\byy|exp.?y/.test(key)) el.setAttribute("autocomplete", "cc-exp-year");
  }
  return true;
})()"""


def _js(template: str, slot: str, **values: str) -> str:
    out = template.replace("ROOTS", _ROOTS).replace("SLOT", json.dumps(slot))
    for key, value in values.items():
        out = out.replace(key.upper(), json.dumps(value))
    return out


class Tab:
    """One DevTools connection to a tab, with every frame in it.

    A frame from the same process is reached through an isolated world of its own; a frame from another site
    (a payment provider's card box) runs in its own process and is reached through the session Chrome attaches for
    it. Key presses always go to the tab: Chrome sends them to the field that has the focus, in whichever frame."""

    def __init__(self, ws):
        self.ws = ws
        self.seq = 0
        self.sessions: list[str] = []
        self.contexts: list[tuple[str | None, int | None]] = [(None, None)]

    async def call(self, method: str, params: dict | None = None, session: str | None = None) -> dict:
        self.seq += 1
        msg = {"id": self.seq, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        await self.ws.send(json.dumps(msg))
        while True:
            got = json.loads(await asyncio.wait_for(self.ws.recv(), timeout=15))
            if got.get("method") == "Target.attachedToTarget":
                sid = got["params"]["sessionId"]
                if sid not in self.sessions:
                    self.sessions.append(sid)
            if got.get("id") == self.seq and got.get("sessionId") == msg.get("sessionId"):
                if "error" in got:
                    raise FillError(f"the browser refused {method}")
                return got.get("result") or {}

    async def evaluate(self, expr: str, ctx: tuple[str | None, int | None] = (None, None)):
        session, context = ctx
        params = {"expression": expr, "returnByValue": True}
        if context is not None:
            params["contextId"] = context
        res = await self.call("Runtime.evaluate", params, session)
        return (res.get("result") or {}).get("value")

    async def find_frames(self) -> None:
        """Every frame of the tab, as (session, context): the page itself first."""
        self.contexts = [(None, None)]
        with contextlib.suppress(FillError, asyncio.TimeoutError):
            await self.call("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": False, "flatten": True})
            await asyncio.sleep(0.3)  # the attach events for frames already on the page arrive now
            await self.call("Runtime.evaluate", {"expression": "1"})
        for session in [None, *self.sessions]:
            if session:
                self.contexts.append((session, None))
                with contextlib.suppress(FillError, asyncio.TimeoutError):  # frames inside that frame
                    await self.call("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": False,
                                                             "flatten": True}, session)
            try:
                tree = (await self.call("Page.getFrameTree", {}, session))["frameTree"]
            except (FillError, KeyError, asyncio.TimeoutError):
                continue
            stack = list(tree.get("childFrames") or [])
            while stack:
                node = stack.pop(0)
                stack.extend(node.get("childFrames") or [])
                with contextlib.suppress(FillError, KeyError, asyncio.TimeoutError):
                    world = await self.call("Page.createIsolatedWorld",
                                            {"frameId": node["frame"]["id"], "worldName": "ghost-vault"}, session)
                    self.contexts.append((session, world["executionContextId"]))
        # Sessions attached while reading the frames above.
        for session in self.sessions:
            if (session, None) not in self.contexts:
                self.contexts.append((session, None))

    async def press(self, text: str, delay: float = 0.03) -> None:
        for ch in text:
            await self.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": ch, "text": ch, "unmodifiedText": ch})
            await self.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": ch})
            await asyncio.sleep(delay)

    async def enter(self) -> None:
        await self.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter",
                                                   "windowsVirtualKeyCode": 13, "text": "\r"})
        await self.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter",
                                                   "windowsVirtualKeyCode": 13})


class Slot:
    """Where one field is: which frame, and the stamp the inspection gave it there."""

    def __init__(self, ctx, nonce: str, index: int):
        self.ctx, self.nonce, self.index = ctx, nonce, index

    @property
    def stamp(self) -> str:
        return f"{self.nonce}:{self.index}"


async def _inspect(tab: Tab, pre: str = "") -> tuple[list, dict[int, Slot]]:
    """Every visible field in every frame, as Hermes' LoginControl, with indexes made unique across frames."""
    from agent.vault_login_classifier import LoginControl, build_inspection_js

    controls, slots = [], {}
    for n, ctx in enumerate(tab.contexts):
        nonce = secrets.token_hex(8)
        try:
            if pre:
                await tab.evaluate(pre, ctx)
            raw = json.loads(await tab.evaluate(build_inspection_js(nonce), ctx) or "[]")
        except (FillError, ValueError, TypeError, asyncio.TimeoutError):
            continue
        for item in raw:
            index = n * 100_000 + int(item.get("index") or 0)
            slots[index] = Slot(ctx, nonce, int(item.get("index") or 0))
            form = item.get("formIndex", item.get("form_index"))
            controls.append(LoginControl.from_dict({**item, "index": index,
                                                    "formIndex": None if form is None else n * 1000 + int(form)}))
    return controls, slots


async def _type(tab: Tab, origin: str, slot: Slot, value: str, delay: float = 0.03) -> bool:
    kind = await tab.evaluate(_js(_PREPARE, slot.stamp, origin=origin, value=value), slot.ctx)
    if kind == "moved":
        raise FillError("the page left the site, so nothing more was typed")
    if kind == "input":
        await tab.press(value, delay)
    return kind in ("input", "select") and bool(await tab.evaluate(_js(_CHECK, slot.stamp), slot.ctx))


@contextlib.asynccontextmanager
async def _open(tab_info: dict):
    try:
        from websockets.asyncio.client import connect
    except ImportError:  # websockets before 13
        from websockets import connect  # type: ignore[no-redef]
    async with connect(tab_info["webSocketDebuggerUrl"], max_size=None, open_timeout=5, ping_interval=None) as ws:
        tab = Tab(ws)
        await tab.call("Page.bringToFront")
        yield tab


# --------------------------------------------------------------------------- cards and addresses


async def fill_checkout(port: int, origin: str, card: dict | None, address: dict | None) -> dict:
    """Type the card and/or the saved address into the open tab on ``origin``, in whichever frame each field is.
    Fields are found the way Hermes' vault finds them (autocomplete tokens, then name and label)."""
    from agent.vault_login_classifier import classify_checkout_control, select_checkout_fills
    from agent.vault_store import ADDRESS_FIELDS, PAYMENT_FIELDS

    async with _open(_tab(port, origin)) as tab:
        await tab.find_frames()
        # Expiry <select>s named like ddlMonth / ddlYear carry no autocomplete hint (a payment page): tag them first.
        controls, slots = await _inspect(tab, pre=_TAG_EXPIRY)
        classified = [c for c in (classify_checkout_control(x) for x in controls) if c is not None]
        fills = select_checkout_fills(classified, card, PAYMENT_FIELDS) if card else []
        if card and not fills:
            raise FillError("no card fields found on this page or in its payment frames")
        if address:  # into the address controls the card did not take
            taken = {f["index"] for f in fills}
            fills += [f for f in select_checkout_fills(classified, address, ADDRESS_FIELDS) if f["index"] not in taken]
        if not fills:
            raise FillError("no address fields found on this page")
        done, missed = [], []
        for fill in sorted(fills, key=lambda f: f["index"]):
            ok = await _type(tab, origin, slots[fill["index"]], str(fill["value"]))
            (done if ok else missed).append(fill["token"])
        out = {"filled": done, "not_filled": missed, "origin": origin,
               "frames": len({slots[f["index"]].ctx for f in fills})}
        if card:
            saved = {token for field, token in PAYMENT_FIELDS.items() if card.get(field)}
            found = {f["token"] for f in fills} | ({"cc-exp-month", "cc-exp-year"} if any(f["token"] == "cc-exp" for f in fills) else set())
            out["not_on_page"] = sorted(saved - found - {"postal-code"})
        return out


# --------------------------------------------------------------------------- sign-ins and codes


async def _code_slots(tab: Tab, code: str) -> tuple[list[dict], dict[int, Slot]]:
    from agent.vault_login_classifier import build_otp_fills, classify_otp_controls

    controls, slots = await _inspect(tab)
    found = classify_otp_controls(controls)
    if not found:
        # A lone short text/number box is the code field on many bank pages that label it only with a picture.
        lone = [c for c in controls if c.type in ("text", "tel", "number", "password", "") and
                (c.max_length or 99) <= 10]
        if len(lone) == 1:
            from agent.vault_login_classifier import ClassifiedLoginControl
            found = [ClassifiedLoginControl(lone[0], 50, "one-time-code")]
    return (build_otp_fills(found, code) if found else []), slots


async def _type_code(tab: Tab, origin: str, code: str, wait: float = 0) -> bool:
    """Type a 2-step code into the page's code field(s) and press Enter. False when no code field showed up."""
    fills, slots = [], {}
    for _ in range(max(1, int(wait / 0.5))):
        with contextlib.suppress(FillError, asyncio.TimeoutError):
            await tab.find_frames()
            fills, slots = await _code_slots(tab, code)
        if fills:
            break
        await asyncio.sleep(0.5)
    if not fills:
        return False
    for fill in fills:
        if not await _type(tab, origin, slots[fill["index"]], str(fill["value"]), 0.05):
            return False
    last = slots[fills[-1]["index"]]
    if await tab.evaluate(_js(_FOCUS, last.stamp, origin=origin), last.ctx):
        await tab.enter()
    return True


async def fill_code(port: int, origin: str, code: str) -> dict:
    """Owner's code card: type the code he was sent into the page (or its bank frame) and press Enter."""
    async with _open(_site_tab(port, origin)) as tab:
        if not await _type_code(tab, origin, code, wait=4):
            raise FillError("no code field on the page: the page may still be loading or want something else first")
        return {"filled": ["code"], "submitted": True, "origin": origin}


# What a site says when it doesn't take the password (Amazon: "Your password is incorrect").
REFUSED = (r"(?:password|passcode|credentials|log-?in details)[^.\n]{0,40}(?:incorrect|wrong|invalid|not correct|not valid|not recogni[sz]ed|n.t match|not match)"
           r"|(?:incorrect|wrong|invalid)[^.\n]{0,30}(?:password|passcode|credentials|log-?in details)")
_REFUSED_JS = f"(() => {{ const m = ((document.body || {{}}).innerText || '').slice(0, 20000).match(/{REFUSED}/i); return !!m }})()"
REFUSED_WAIT_S = 6


async def _refused(tab: Tab, before: bool) -> bool:
    """True when the page answers the sent password with "incorrect". before: it already said so when we typed (an earlier
    try), so that text counts only on a page that has loaded again since (the mark on window is gone)."""
    moved_on = 0
    for _ in range(int(REFUSED_WAIT_S / 0.5)):
        await asyncio.sleep(0.5)
        with contextlib.suppress(Exception):  # the page is loading
            same_page = bool(await tab.evaluate("!!window.__ghostSent"))
            if await tab.evaluate(_REFUSED_JS) and not (before and same_page):
                return True
            moved_on += not same_page and await tab.evaluate("document.readyState") == "complete"
        if moved_on >= 3:  # another page, loaded, with no complaint
            break
    return False


async def fill_login(port: int, origin: str, identifier: str, password: str, otp_secret: str = "") -> dict:
    """Type a user name and password into the sign-in page on ``origin`` and press Enter, the way a person does.

    Grok's "Secure Form" works the same way: you type the login into a form the bot can't read, and it is filled
    into the page for you. Two-step pages (email first, then password on the next screen, as Google and Microsoft
    do) are handled. With a saved authenticator key, the 6-digit code is typed too when the page asks for it."""
    from agent.vault_login_classifier import classify_login_control, select_password_fill

    if not identifier and not password:
        raise FillError("nothing to type")
    try:
        info = _site_tab(port, origin)
    except FillError:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?{origin}/", method="PUT")
        with urllib.request.urlopen(req, timeout=5) as resp:
            info = json.load(resp)
    page_origin = origin
    with contextlib.suppress(Exception):
        parts = urlsplit(str(info.get("url") or ""))
        if parts.scheme == "https" and parts.netloc:
            page_origin = f"https://{parts.netloc}"
    async with _open(info) as tab:
        async def find() -> tuple[Slot | None, Slot | None, str, str]:
            """(identifier field, password field, their tokens) on the page as it is now."""
            await tab.find_frames()
            controls, slots = await _inspect(tab)
            classified = [c for c in (classify_login_control(x) for x in controls) if c is not None]
            pw = next(iter(select_password_fill(classified, password or "x")), None)
            ids = [c for c in classified if c.token in ("username", "email", "tel")]
            if pw is not None:  # the identifier that belongs to the password's form, before it on the page
                form = next((c.control.form_index for c in classified if c.control.index == pw["index"]), None)
                ids = [c for c in ids if c.control.form_index == form and c.control.index < pw["index"]] or ids
            best = min(ids, key=lambda c: (-c.score, c.control.index), default=None)
            return (slots[best.control.index] if best else None, slots[pw["index"]] if pw else None,
                    best.token if best else "", "current-password" if pw else "")

        async def here() -> str:
            """The site the tab is on now (sign-ins move between subdomains: amazon.co.uk to www.amazon.co.uk/ap)."""
            url = str(await tab.evaluate("location.href") or "")
            parts = urlsplit(url)
            return f"{parts.scheme}://{parts.netloc}" if parts.netloc else page_origin

        ident = pw = None
        for _ in range(20):  # a page that is still loading has no fields yet
            with contextlib.suppress(FillError, asyncio.TimeoutError):
                ident, pw, _t1, _t2 = await find()
            if ident or pw:
                break
            await asyncio.sleep(0.5)
        if not ident and not pw:
            raise FillError("no sign-in fields on this page: open the site's sign-in page first")
        site = await here()
        if not same_site(origin, site):
            raise FillError(f"the tab is on {site}, not {origin}, so nothing was typed")
        filled: list[str] = []
        if ident and identifier and await _type(tab, site, ident, identifier, 0.02):
            filled.append("username")
        if pw is None and not password:  # only the user name was given: send it, so the page goes on
            sent = bool(filled and await tab.evaluate(_js(_FOCUS, ident.stamp, origin=site), ident.ctx))
            if sent:
                await tab.enter()
            return {"filled": filled, "submitted": sent, "origin": origin, "note": "only the user name was given, no password"}
        if pw is None and password:
            # Two-step sign-in: send the identifier, then wait for the password screen.
            if ident and await tab.evaluate(_js(_FOCUS, ident.stamp, origin=site), ident.ctx):
                await tab.enter()
            for _ in range(24):
                await asyncio.sleep(0.5)
                with contextlib.suppress(Exception):
                    _ident, pw, _t1, _t2 = await find()
                if pw:
                    break
            if not pw:
                return {"filled": filled, "submitted": bool(ident), "origin": origin,
                        "note": "the password field did not appear (the site may want a code or a choice first)"}
            site = await here()
            if not same_site(origin, site):
                raise FillError(f"the sign-in moved to {site}, so the password was not typed")
        if not (pw and password and await _type(tab, site, pw, password, 0.02)):
            return {"filled": filled, "submitted": False, "origin": origin, "note": "the password was not typed"}
        filled.append("password")
        before = False
        with contextlib.suppress(Exception):
            before = bool(await tab.evaluate(_REFUSED_JS))
            await tab.evaluate("window.__ghostSent = true")
        if await tab.evaluate(_js(_FOCUS, pw.stamp, origin=site), pw.ctx):
            await tab.enter()
        out = {"filled": filled, "submitted": True, "origin": origin}
        if not otp_secret and await _refused(tab, before):
            out["refused"] = True
        if otp_secret:
            # The saved authenticator key: wait for a code screen and type the current code, like a person
            # reading it off their authenticator app.
            from agent.vault_store import totp_now
            await asyncio.sleep(1.5)
            site = await here()
            if same_site(origin, site) and await _type_code(tab, site, totp_now(otp_secret), wait=8):
                filled.append("code")
        return out


if __name__ == "__main__":
    main()
