"""Let one bot use a saved card on one more website, after Owner allowed it in the app.

Hermes' vault fills a card only on the exact website it is bound to, and a card saved in Settings > Vault has none,
so bots were refused at every checkout ("no_origin", Ghost on Example Pay, Dec 2026). When Owner taps Allow on the
bot's "Use your card on <site>?" card (or the payment is under his automatic limit), the hub runs this in a child
process with the bot's HERMES_HOME: it adds a copy of that card bound to that site, through Hermes' own vault store.
The card number never leaves this process: it is read from the encrypted store and written back encrypted; only the
new item's id, label and site are printed.

"fill" types that card into the bot's open checkout tab on that site with real key presses, through the browser's
DevTools port. Example Pay rejected the CVV that Hermes' vault sets by script, so the bot looped and asked Owner to
approve every retry (Dec 2026). Only the names of the fields that were filled are printed, never a value.

    stdin: {"action": "bind", "id": "<vault item id>", "origin": "https://site"}
           {"action": "list"}
           {"action": "fill", "id": "<bound item id>", "origin": "https://site", "port": <bot browser DevTools port>,
            "address_id": "<optional saved address item: its fields go into the page's billing address>"}
           {"action": "login", "origin": "https://site", "port": <port>, "identifier": "...", "password": "..."}
                (from Owner's sign-in card: types them into the site's sign-in page and presses Enter)
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import os
import secrets
import sys
import urllib.request


class FillError(Exception):
    """A reason the bot may read. Never carries a card value."""


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.vault_store import get_vault_store, normalize_origin

    args = json.load(sys.stdin)
    store = get_vault_store()
    if args.get("action") == "list":
        out = {"items": [{"id": m.id, "kind": m.kind, "label": m.label, "origin": m.origin} for m in store.list_items()]}
    elif args.get("action") == "login":
        # From Owner's sign-in card: the username and password come in on stdin only, are typed into the page and
        # dropped. Nothing about them is printed.
        # With "id": a login already saved in this bot's vault for that site, read here and never printed.
        origin = normalize_origin(str(args.get("origin") or ""))
        try:
            ident, password = str(args.get("identifier") or ""), str(args.get("password") or "")
            if args.get("id"):
                meta = store.get_meta(str(args["id"]))
                if meta is None or meta.kind != "login" or meta.origin != origin:
                    raise FillError("that saved login is not for this site")
                secret = store.resolve_secret(meta.id)
                ident, password = str(secret.get("identifier") or secret.get("username") or ""), str(secret.get("password") or "")
            out = asyncio.run(fill_login(int(args["port"]), origin, ident, password))
        except FillError as exc:
            out = {"error": str(exc)}
        except Exception as exc:  # noqa: BLE001 - only the type: a message could quote a value
            out = {"error": f"the sign-in stopped ({type(exc).__name__})"}
    elif args.get("action") == "fill":
        meta = store.get_meta(str(args.get("id") or ""))
        origin = normalize_origin(str(args.get("origin") or ""))
        try:
            if meta is None or meta.kind != "payment" or meta.origin != origin:
                raise FillError("that card is not allowed on this site")
            address = None
            if args.get("address_id"):
                addr = store.get_meta(str(args["address_id"]))
                if addr is None or addr.kind != "address":
                    raise FillError("that saved address is gone")
                address = store.resolve_secret(addr.id)
            out = asyncio.run(fill_card(int(args["port"]), origin, store.resolve_secret(meta.id), address))
        except FillError as exc:
            out = {"error": str(exc)}
        except Exception as exc:  # noqa: BLE001 - only the type: a message could quote a value
            out = {"error": f"the fill stopped ({type(exc).__name__}); nothing was submitted"}
    else:
        meta = store.get_meta(str(args.get("id") or ""))
        if meta is None or meta.kind != "payment":
            raise SystemExit("not a saved card")
        origin = normalize_origin(str(args.get("origin") or ""))
        same = next((m for m in store.list_items()
                     if m.kind == "payment" and m.label == meta.label and m.origin == origin), None)
        if same is None:
            same = store.add_item(kind="payment", label=meta.label, secret=store.resolve_secret(meta.id), origin=origin)
        out = {"id": same.id, "label": same.label, "origin": same.origin}
    print("GROOVE_VAULT_RESULT " + json.dumps(out))


def _tab(port: int, origin: str) -> dict:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=3) as resp:
        tabs = json.load(resp)
    for tab in tabs:  # Chrome lists the most recently used tab first
        url = str(tab.get("url") or "")
        if tab.get("type") == "page" and (url == origin or url.startswith(origin + "/")):
            return tab
    raise FillError(f"no open tab on {origin}: open the checkout page in your browser first")


_ROOTS = """const roots = [];
  (function walk(r) { roots.push(r); for (const e of r.querySelectorAll("*")) if (e.shadowRoot) walk(e.shadowRoot); })(document);
  const [NONCE_, INDEX_] = SLOT.split(":");
  // Hermes 0.23 stamps data-hermes-vault-slot-<nonce>="<index>"; older builds stamped data-hermes-vault-slot="<nonce>:<index>".
  const el = roots.flatMap((r) => Array.from(r.querySelectorAll(
    '[data-hermes-vault-slot-' + NONCE_ + '="' + INDEX_ + '"], [data-hermes-vault-slot="' + SLOT + '"]')))[0];"""

# Focus one control found by the inspection, empty it, and leave it focused for the key presses that follow.
# A <select> (expiry month and year) gets its option chosen here: key presses can't pick options reliably.
_PREPARE = """(() => {
  if (window.location.origin !== ORIGIN) return "moved";
  ROOTS
  if (!el) return "gone";
  el.scrollIntoView({ block: "center" });
  if (el.tagName === "SELECT") {
    const norm = (t) => String(t || "").trim().toLowerCase();
    const want = norm(VALUE);
    const opt = Array.from(el.options).find((o) => [o.value, o.textContent].some((t) => {
      const n = norm(t);
      return n === want || n === want.replace(/^0/, "") || (want.length === 4 && n === want.slice(2));
    }));
    if (!opt) return "nooption";
    el.focus();
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    return "select";
  }
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  setter.set.call(el, "");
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


_TAG_EXPIRY = """(() => {
  for (const el of document.querySelectorAll("select:not([autocomplete])")) {
    const key = [el.name, el.id, el.getAttribute("aria-label") || ""].join(" ").toLowerCase();
    if (/month|\bmm\b|exp.?m/.test(key)) el.setAttribute("autocomplete", "cc-exp-month");
    else if (/year|\byy|exp.?y/.test(key)) el.setAttribute("autocomplete", "cc-exp-year");
  }
})()"""


def _js(template: str, slot: str, **values: str) -> str:
    out = template.replace("ROOTS", _ROOTS).replace("SLOT", json.dumps(slot))
    for key, value in values.items():
        out = out.replace(key.upper(), json.dumps(value))
    return out


async def fill_card(port: int, origin: str, secret: dict, address: dict | None = None) -> dict:
    """Type the card into the open tab on ``origin``. Fields are found the way Hermes' vault finds them
    (autocomplete tokens, then name and label), so the same pages work; only the typing differs."""
    from agent.vault_login_classifier import (LoginControl, build_inspection_js, classify_checkout_control,
                                              select_checkout_fills)
    from agent.vault_store import ADDRESS_FIELDS, PAYMENT_FIELDS
    try:
        from websockets.asyncio.client import connect
    except ImportError:  # websockets before 13
        from websockets import connect  # type: ignore[no-redef]

    tab = _tab(port, origin)
    seq = 0
    async with connect(tab["webSocketDebuggerUrl"], max_size=None, open_timeout=5, ping_interval=None) as ws:
        async def call(method: str, params: dict | None = None) -> dict:
            nonlocal seq
            seq += 1
            await ws.send(json.dumps({"id": seq, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
                if msg.get("id") == seq:
                    if "error" in msg:
                        raise FillError(f"the browser refused {method}")
                    return msg.get("result") or {}

        async def evaluate(expr: str):
            res = await call("Runtime.evaluate", {"expression": expr, "returnByValue": True})
            return (res.get("result") or {}).get("value")

        await call("Page.bringToFront")
        # Expiry <select>s named like ddlMonth / ddlYear carry no autocomplete hint, so neither Hermes nor we found
        # them (Example Pay). Tag the obvious ones before looking.
        await evaluate(_TAG_EXPIRY)
        nonce = secrets.token_hex(8)
        controls = [LoginControl.from_dict(c) for c in json.loads(await evaluate(build_inspection_js(nonce)) or "[]")]
        classified = [c for c in (classify_checkout_control(x) for x in controls) if c is not None]
        fills = select_checkout_fills(classified, secret, PAYMENT_FIELDS)
        if not fills:
            raise FillError("no card fields found on this page")
        if address:  # the billing address, into the address controls the card did not take
            taken = {f["index"] for f in fills}
            fills += [f for f in select_checkout_fills(classified, address, ADDRESS_FIELDS) if f["index"] not in taken]
        done, missed = [], []
        for fill in sorted(fills, key=lambda f: f["index"]):
            slot, value = f"{nonce}:{fill['index']}", str(fill["value"])
            kind = await evaluate(_js(_PREPARE, slot, origin=origin, value=value))
            if kind == "moved":
                raise FillError("the page left the checkout site, so nothing more was typed")
            if kind == "input":
                for ch in value:
                    await call("Input.dispatchKeyEvent", {"type": "keyDown", "key": ch, "text": ch, "unmodifiedText": ch})
                    await call("Input.dispatchKeyEvent", {"type": "keyUp", "key": ch})
                    await asyncio.sleep(0.03)
            ok = kind in ("input", "select") and bool(await evaluate(_js(_CHECK, slot)))
            (done if ok else missed).append(fill["token"])
        saved = {token for field, token in PAYMENT_FIELDS.items() if secret.get(field)}
        found = {f["token"] for f in fills} | ({"cc-exp-month", "cc-exp-year"} if any(f["token"] == "cc-exp" for f in fills) else set())
        return {"filled": done, "not_filled": missed, "not_on_page": sorted(saved - found - {"postal-code"}), "origin": origin}


def _login_tab(port: int, origin: str) -> dict:
    """The bot's open tab on the site, or a new one on it."""
    try:
        return _tab(port, origin)
    except FillError:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?{origin}/", method="PUT")
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.load(resp)


async def fill_login(port: int, origin: str, identifier: str, password: str) -> dict:
    """Type a username and password into the sign-in page on ``origin`` and press Enter, the way a person does.

    Grok's "Secure Form" works the same way: you type the login into a form the bot can't read, and it is filled
    into the page for you. Two-step pages (email first, then password on the next screen, as Google and Microsoft
    do) are handled: the identifier is sent, then the password field is waited for."""
    from agent.vault_login_classifier import (LoginControl, build_inspection_js, classify_login_control,
                                              select_password_fill)
    try:
        from websockets.asyncio.client import connect
    except ImportError:  # websockets before 13
        from websockets import connect  # type: ignore[no-redef]

    if not identifier and not password:
        raise FillError("nothing to type")
    tab = _login_tab(port, origin)
    seq = 0
    async with connect(tab["webSocketDebuggerUrl"], max_size=None, open_timeout=5, ping_interval=None) as ws:
        async def call(method: str, params: dict | None = None) -> dict:
            nonlocal seq
            seq += 1
            await ws.send(json.dumps({"id": seq, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
                if msg.get("id") == seq:
                    if "error" in msg:
                        raise FillError(f"the browser refused {method}")
                    return msg.get("result") or {}

        async def evaluate(expr: str):
            res = await call("Runtime.evaluate", {"expression": expr, "returnByValue": True})
            return (res.get("result") or {}).get("value")

        async def find() -> tuple[str, dict | None, dict | None]:
            """(nonce, identifier fill, password fill) on the page as it is now."""
            nonce = secrets.token_hex(8)
            raw = json.loads(await evaluate(build_inspection_js(nonce)) or "[]")
            classified = [c for c in (classify_login_control(LoginControl.from_dict(x)) for x in raw) if c is not None]
            pw = next(iter(select_password_fill(classified, password or "x")), None)
            ids = [c for c in classified if c.token in ("username", "email", "tel")]
            if pw is not None:  # the identifier that belongs to the password's form, before it on the page
                form = next((c.control.form_index for c in classified if c.control.index == pw["index"]), None)
                ids = [c for c in ids if c.control.form_index == form and c.control.index < pw["index"]] or ids
            best = min(ids, key=lambda c: (-c.score, c.control.index), default=None)
            ident = {"index": best.control.index, "token": best.token} if best is not None else None
            return nonce, ident, pw

        async def type_into(nonce: str, index: int, value: str) -> bool:
            slot = f"{nonce}:{index}"
            kind = await evaluate(_js(_PREPARE, slot, origin=origin, value=""))
            if kind == "moved":
                raise FillError("the page left the sign-in site, so nothing more was typed")
            if kind != "input":
                return False
            for ch in value:
                await call("Input.dispatchKeyEvent", {"type": "keyDown", "key": ch, "text": ch, "unmodifiedText": ch})
                await call("Input.dispatchKeyEvent", {"type": "keyUp", "key": ch})
                await asyncio.sleep(0.02)
            return bool(await evaluate(_js(_CHECK, slot)))

        async def enter() -> None:
            # Back into the field just typed (CHECK blurred it), then Enter submits its form.
            await call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter",
                                                  "windowsVirtualKeyCode": 13, "text": "\r"})
            await call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter",
                                                  "windowsVirtualKeyCode": 13})

        async def refocus(nonce: str, index: int) -> None:
            await evaluate(_js(_ROOTS_FOCUS, f"{nonce}:{index}"))

        await call("Page.bringToFront")
        nonce, ident, pw = None, None, None
        for _ in range(20):  # a page that is still loading has no fields yet
            nonce, ident, pw = await find()
            if ident or pw:
                break
            await asyncio.sleep(0.5)
        if not ident and not pw:
            raise FillError("no sign-in fields on this page: open the site's sign-in page first")
        filled: list[str] = []
        if ident and identifier and await type_into(nonce, ident["index"], identifier):
            filled.append("username")
        if pw is None and password:
            # Two-step sign-in: send the identifier, then wait for the password screen.
            if ident:
                await refocus(nonce, ident["index"])
                await enter()
            for _ in range(24):
                await asyncio.sleep(0.5)
                with contextlib.suppress(Exception):
                    nonce, _ident, pw = await find()
                if pw:
                    break
            if not pw:
                return {"filled": filled, "submitted": bool(ident), "origin": origin,
                        "note": "the password field did not appear (the site may want a code or a choice first)"}
        if pw and password and await type_into(nonce, pw["index"], password):
            filled.append("password")
            await refocus(nonce, pw["index"])
            await enter()
            return {"filled": filled, "submitted": True, "origin": origin}
        return {"filled": filled, "submitted": False, "origin": origin}


_ROOTS_FOCUS = """(() => { ROOTS if (el) el.focus(); return !!el; })()"""


if __name__ == "__main__":
    main()
