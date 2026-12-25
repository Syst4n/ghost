"""The Buyer bot's fill tool (KHA-133): logins, the Delivery identity, the Ghost Bot card and new shop accounts,
typed into the Buyer's own Chrome from Bitwarden. The model gets back only which fields were filled.

Who may use it: only the Buyer bot (profile BUYER). The hub checks this on every call with a token only the Buyer's
plugin has (STATE "buyerToken", written into that one bot's ghost-buyer/hub.json), on top of the normal hub token.
Other bots never get the plugin, and the action guard refuses their `buyer_*` calls too.

Safety rules kept here (the guard adds the owner's OK before a card fill and a new account):
  * fills only https pages in the Buyer's own browser profile, never the shared Ghost Bot one;
  * a login is typed only on the site it was saved for (vault_worker.same_site), whatever the model asks;
  * a new account's password is made by Bitwarden and saved there BEFORE it is typed, so it is never lost;
  * the vault is locked after every call, and one call runs at a time.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import secrets
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from . import buyer_codes, buyer_fill, buyer_secrets as bs, buyer_signin, buyer_view, guard, takeover
from .abilities import BUYER_PROFILE, SHARED_DIR
from .config import STATE
from .vault_worker import same_site

log = logging.getLogger("groove.buyer")

BUYER = BUYER_PROFILE  # the Buyer bot's profile name (its job card, step 3, uses this name)
KINDS = ("login", "delivery", "card", "signup")
STATE_FILE = SHARED_DIR / "buyer" / "state.json"  # masked delivery + "card is on the page"; read by guard.py
LOCAL_OK = False  # tests flip this to fill local test pages
_lock = asyncio.Lock()


class Refused(PermissionError):
    pass


def buyer_token() -> str:
    token = STATE.data.get("buyerToken")
    if not token:
        token = secrets.token_urlsafe(32)
        STATE.set("buyerToken", token)
    return token


def check_caller(profile: str, supplied: str) -> None:
    """Only the Buyer, with the Buyer's own token."""
    if str(profile or "") != BUYER:
        raise Refused("Only the Buyer bot can use the fill tool. Hand buying jobs to the Buyer.")
    if not supplied or not supplied.isascii() or not secrets.compare_digest(supplied, buyer_token()):
        raise Refused("This call did not come from the Buyer's own tool.")


def _page_ok(url: str) -> bool:
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.hostname:
        return True
    return LOCAL_OK and parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost")


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").lower()


def _find_page(hint: str = "") -> dict:
    port = takeover.browser_port(BUYER)
    if not port:
        raise bs.BuyerError("The Buyer's browser isn't open. Open the shop page in the browser first.")
    page_id = takeover.pick_page(port, hint)
    page = next((p for p in takeover.pages(port) if p["id"] == page_id), None)
    if not page or not page["ws"]:
        raise bs.BuyerError("No page is open in the Buyer's browser.")
    if not _page_ok(page["url"]):
        raise bs.BuyerError("The fill tool only types on secure (https) shop pages.")
    return page


def _read_state() -> dict:
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _write_state(change: dict) -> None:
    data = _read_state()
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps({**data, **change}), encoding="utf-8")
    with contextlib.suppress(OSError):
        STATE_FILE.chmod(0o600)


def _summary(kind: str, site: str, fields: dict, **extra) -> dict:
    """The only thing the model sees: no values, ever."""
    filled = [k for k, v in fields.items() if v == buyer_fill.FILLED]
    out = {"ok": bool(filled) and all(v != buyer_fill.FAILED for v in fields.values()), "kind": kind, "site": site,
           "fields": fields, **extra}
    if not filled:
        out["note"] = "Nothing was typed. Check that the form is on the screen, then try again."
    return out


def _values_for(kind: str, bw: bs.Bw, page_url: str, identity: str, contact: str = "") -> tuple[dict, dict]:
    """(values for the page, masked facts for the approval card). Runs with an unlocked vault."""
    folder = bw.folder_id()
    if kind == "login":
        item = bs.pick_login(bw.items(), page_url, folder)
        if not item:
            raise bs.BuyerError(f"No saved login for {_host(page_url)} in Bitwarden. Ask the owner whether to check "
                                "out as a guest, make a new account (buyer_new_account), or save a login himself.")
        return bs.login_values(item), {}
    if kind == "card":
        item = bs.pick_named(bw.items(), bs.CARD, bs.CARD_NAME, folder)
        if not item:
            raise bs.BuyerError(f"No card called \"{bs.CARD_NAME}\" in Bitwarden.")
        return bs.card_values(item), {}
    items = bw.items()
    item = bs.pick_identity(items, identity, folder)
    values = bs.identity_values(item)
    reach = item
    if contact and bs._norm(contact) != bs._norm(identity):
        # Contact email and phone from another saved identity, address from the chosen one (owner, 20 Dec 2026).
        reach = bs.pick_identity(items, contact, folder)
        other = bs.identity_values(reach)
        values = {**{k: v for k, v in values.items() if k not in ("email", "phone")},
                  **{k: other[k] for k in ("email", "phone") if other.get(k)}}
    return values, {"identity": str(item.get("name") or "")[:40], "contact": str(reach.get("name") or "")[:40],
                    "email": bs.mask_email(values.get("email", "")),
                    "phone": bs.mask_phone(values.get("phone", ""))}


async def fill(kind: str, url_hint: str = "", identity: str = "", bw: bs.Bw | None = None, contact: str = "") -> dict:
    """Fill a login, the delivery identity or the card on the Buyer's open page."""
    if kind == "card":
        raise bs.BuyerError("The card is typed by the hub after the owner's OK on the pay card: call buyer_pay with "
                            "the pay button's text when the checkout is ready.")
    if kind not in ("login", "delivery"):
        raise bs.BuyerError("Fill a login or delivery details.")
    async with _lock:
        page = await asyncio.to_thread(_find_page, url_hint)
        site = _host(page["url"])

        def fetch():
            with bs.vault(bw) as open_bw:
                return _values_for(kind, open_bw, page["url"], identity, contact)
        values, facts = await asyncio.to_thread(fetch)
        try:
            fields = await buyer_fill.fill_page(page["ws"], kind, values, takeover._connect)
        finally:
            values.clear()
        if kind == "delivery":
            _write_state({"delivery": {**facts, "site": site, "at": time.time()}})
        extra = {"identity": facts["identity"], "contact": facts["contact"]} if kind == "delivery" else {}
        return _summary(kind, site, fields, **extra)


async def new_account(url_hint: str = "", identity: str = "", bw: bs.Bw | None = None) -> dict:
    """A new shop account: Bitwarden makes the password and saves the login first, then it is typed. The owner's OK
    for this came before the call (guard.py)."""
    async with _lock:
        page = await asyncio.to_thread(_find_page, url_hint)
        site = _host(page["url"])
        origin = f"https://{urlsplit(page['url']).netloc}"

        def make():
            with bs.vault(bw) as open_bw:
                folder = open_bw.folder_id()
                if bs.pick_login(open_bw.items(), page["url"], folder):
                    raise bs.BuyerError(f"A login for {site} is already saved. Use buyer_fill_login instead.")
                who = bs.pick_identity(open_bw.items(), identity, folder)
                email = bs.identity_values(who).get("email", "")
                if not email:
                    raise bs.BuyerError(f"The \"{who.get('name')}\" identity in Bitwarden has no email for the new account.")
                password = open_bw.generate_password()
                item_id = open_bw.create_login(site, origin, email, password, folder)
                if not open_bw.has_item(item_id):
                    raise bs.BuyerError("Bitwarden did not keep the new login, so nothing was typed.")
                return {"email": email, "new_password": password}
        values = await asyncio.to_thread(make)
        try:
            fields = await buyer_fill.fill_page(page["ws"], "signup", values, takeover._connect)
        finally:
            values.clear()
        return _summary("signup", site, fields, saved_to_bitwarden=True,
                        next="Read the shop's terms on the page, then submit the sign-up form. The login is already "
                             "saved in Bitwarden for next time.")


async def identities(bw: bs.Bw | None = None) -> dict:
    """The names of the saved delivery details, so the Buyer can ask the owner which to use. Names only."""
    async with _lock:
        def names():
            with bs.vault(bw) as open_bw:
                return bs.identity_names(open_bw.items(), open_bw.folder_id())
        return {"ok": True, "kind": "identities", "identities": await asyncio.to_thread(names),
                "note": "Ask the owner which one to use for the address and which for the contact email and phone."}


# --------------------------------------------------------------------------- the owner's switches, sign-in and codes

SWITCHES = ("messageCodes",)  # off until the owner turns it on (Settings > Buyer)
TRIED_S = 10 * 60  # a saved login typed this recently and still signed out: it is wrong, so ask the owner instead
_tried: dict[str, float] = {}


OPEN_FORM = "No sign-in form is on this page. Open the shop's sign-in page first, then call buyer_sign_in again."
SIGN_IN_PAGE = re.compile(r"sign-?_?in|log-?_?in|auth|account|session", re.I)
USER_FIELD = re.compile(r"e-?mail|e-?post|user|login|phone|mobil|identifier", re.I)


async def _on_sign_in_page(page: dict) -> bool:
    """A password field, or on a sign-in address the first step that asks only for the email."""
    fields = (await buyer_view.read(page["ws"], takeover._connect)).get("fields") or []
    if any(f.get("type") == "password" for f in fields):
        return True
    where = urlsplit(page["url"])
    return bool(SIGN_IN_PAGE.search(f"{where.hostname or ''}{where.path}")) and any(
        USER_FIELD.search(f"{f.get('name') or ''} {f.get('type') or ''}") for f in fields)


def tried(key: str) -> bool:
    return time.time() - _tried.get(key, 0.0) < TRIED_S


def just_tried(key: str) -> bool:
    """True when this saved login was typed a moment ago. Remembers it for the next call."""
    again = tried(key)
    _tried[key] = time.time()
    return again


def switches() -> dict:
    saved = STATE.data.get("buyerSwitches") or {}
    return {k: saved.get(k) is True for k in SWITCHES}


def set_switches(body: dict) -> dict:
    new = {**switches(), **{k: body[k] for k in SWITCHES if isinstance(body.get(k), bool)}}
    STATE.set("buyerSwitches", new)
    return new


async def _reload(page: dict) -> None:
    cdp = buyer_fill.Cdp(await takeover._connect(page["ws"]))
    try:
        await cdp.send("Page.reload", {})
        await asyncio.sleep(3)
    finally:
        await cdp.close()


async def _enter(page: dict) -> None:
    """Enter in the field just typed, as a person does. Sign-in buttons are often unlabeled, so pressing them failed."""
    cdp = buyer_fill.Cdp(await takeover._connect(page["ws"]))
    try:
        key = {"key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13}
        await cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "text": "\r", **key})
        await cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", **key})
    finally:
        await cdp.close()


async def _password_page(page: dict) -> bool:
    """After the email: wait for the page that asks for the password."""
    for _ in range(10):
        await asyncio.sleep(1)
        with contextlib.suppress(Exception):  # the page is moving on
            seen = await buyer_view.read(page["ws"], takeover._connect)
            if any(f.get("type") == "password" for f in seen.get("fields") or []):
                return True
    return False


async def sign_in(url_hint: str = "", bw: bs.Bw | None = None, how: str = "") -> dict:
    """Signed out at a shop: first the sign-in this browser had before (login_keeper's backup), then the login saved in
    Bitwarden. Neither: "ask" tells the hub to put a card on the owner's phone (app.py _buyer_ask): a sign-in card he
    fills with Face ID, or for how="google" (Google, Apple, a passkey) this browser to do that step himself."""
    page = await asyncio.to_thread(_find_page, url_hint)
    site = _host(page["url"])
    ask = {"ok": False, "kind": "sign-in", "site": site, "origin": f"https://{urlsplit(page['url']).netloc}"}
    if how == "google":
        return {**ask, "ask": "google"}
    async with _lock:
        try:
            back = await asyncio.to_thread(buyer_signin.restore, takeover.browser_port(BUYER))
        except Exception as exc:  # noqa: BLE001 - Bitwarden can still do it
            log.info("the Buyer's sign-ins were not put back: %s", exc)
            back = False
    if back:
        await _reload(page)
        return {"ok": True, "kind": "sign-in", "site": site, "used": "kept sign-in",
                "next": "Put back the sign-ins this browser had. Read the page. Still signed out? Call buyer_sign_in once more."}
    # On the shop's front page there is nothing to type into: Amazon showed the owner a card although its login was in
    # Bitwarden (23 Dec 2026). Said once; a form this check can't see still gets the card the second time.
    if not await _on_sign_in_page(page) and not just_tried(f"no form {site}"):
        return {"ok": False, "kind": "sign-in", "site": site, "error": OPEN_FORM}
    if tried(f"bitwarden password {site}"):
        return {**ask, "ask": "login"}
    try:
        out = await fill("login", url_hint, bw=bw)
    except bs.BuyerError as exc:
        log.info("no Bitwarden login typed on %s: %s", site, exc)
        return {**ask, "ask": "login"}
    if _typed(out) == ["username"]:  # the email first, the password on the next page (Amazon)
        await _enter(page)
        if not await _password_page(page):
            return {"ok": False, "kind": "sign-in", "site": site, "used": "bitwarden",
                    "next": "The saved user name was sent, but no password was asked. Read the page: for a code call "
                            "buyer_fill_code; if it says the account is unknown, tell the owner."}
        try:
            out = await fill("login", url_hint, bw=bw)
        except bs.BuyerError as exc:
            log.info("the password was not typed on %s: %s", site, exc)
            return {**ask, "ask": "login"}
    if "password" not in _typed(out):
        log.info("the Bitwarden login did not fit the page on %s", site)
        return {**ask, "ask": "login"}
    just_tried(f"bitwarden password {site}")
    await _enter(page)
    await asyncio.sleep(3)
    return {**out, "used": "bitwarden", "next": "The saved login was typed and sent. Read the page. If it asks for a code, call "
                                                "buyer_fill_code. Still on the sign-in page? Call buyer_sign_in again."}


def _typed(out: dict) -> list[str]:
    return [k for k, v in (out.get("fields") or {}).items() if v == buyer_fill.FILLED]


async def fill_code(url_hint: str = "", code: str = "", bw: bs.Bw | None = None) -> dict:
    """Type a sign-in code. Never a payment check: after the card was typed, that is the owner's."""
    if guard.card_on_page(_read_state()):
        raise bs.BuyerError("The card was just used, so this code confirms a payment. Only the owner does that: tell him "
                            "in one line and wait.")
    async with _lock:
        page = await asyncio.to_thread(_find_page, url_hint)
        site = _host(page["url"])
        found, source, why = buyer_codes.clean(code), "email", ""
        if code and not found:
            raise bs.BuyerError("That is not a code. Pass only the digits or letters.")
        if not found:
            def saved() -> str:
                with bs.vault(bw) as open_bw:
                    return buyer_codes.authenticator(open_bw, page["url"])
            source = "authenticator"
            try:
                found = await asyncio.to_thread(saved)
            except bs.BuyerError:
                found = ""  # no authenticator code there: the other ways still count
        if not found and switches()["messageCodes"]:
            source = "messages"
            for _ in range(8):  # a text takes a few seconds to reach the Mac
                found, why = await asyncio.to_thread(buyer_codes.from_messages, site)
                if found or why:
                    break
                await asyncio.sleep(3)
        if not found:
            return {"ok": False, "kind": "code", "site": site, "error": "No code found." + (f" {why}." if why else ""),
                    "next": "If the page says it was emailed, read the newest email from this shop with your Gmail connection "
                            "and call buyer_fill_code with code. Else run botctl code so the owner gets the code card."}
        typed = await buyer_codes.type_code(page["ws"], found, takeover._connect)
        return {"ok": typed, "kind": "code", "site": site, "used": source,
                **({"next": "Typed. If the page hasn't moved on, press its button with buyer_click."} if typed
                   else {"error": "No code field is on the page."})}


async def read_page(url_hint: str = "") -> dict:
    page = await asyncio.to_thread(_find_page, url_hint)
    out = await buyer_view.read(page["ws"], takeover._connect)
    left = _read_state().get("maybePaid") or {}
    note = ""
    if out["paid"]:
        if left.get("site"):
            from . import buyer_pay
            await buyer_pay.owner_paid(left)
        note = "This page says it is paid. Don't pay again."
    elif time.time() - float(left.get("at") or 0) < 30 * 60:
        note = ("The owner left the payment page while he had the browser, so he may have paid. Check the shop's orders or "
                "receipts, or ask him, before buyer_pay. If he did, call buyer_note_paid.")
    return {"ok": True, "kind": "page", "site": _host(page["url"]), "page": out, **({"note": note} if note else {})}


async def type_field(field: str, text: str, url_hint: str = "") -> dict:
    if not field or not text:
        raise bs.BuyerError("Say the field's name and what to type.")
    page = await asyncio.to_thread(_find_page, url_hint)
    said = await buyer_view.type_text(page["ws"], field[:80], text[:200], takeover._connect)
    out = {"ok": said == buyer_fill.FILLED, "kind": "type", "site": _host(page["url"])}
    errors = {"refused": "That field holds a secret: use buyer_sign_in, buyer_fill_code or buyer_pay.",
              buyer_fill.MISSING: "No field with that name is on the page. buyer_read_page lists them.",
              buyer_fill.FAILED: "The page did not keep the text."}
    return {**out, **({"error": errors[said]} if said in errors else {"note": "Typed. Nothing was submitted."})}


def status() -> dict:
    ready = bs.setup_status()
    port = takeover.browser_port(BUYER)
    return {**ready, "browser_open": bool(port), "profile": BUYER}


async def handle(profile: str, token: str, body: dict) -> dict:
    """The /api/buyer/fill entry point. Raises Refused for anyone but the Buyer."""
    check_caller(profile, token)
    action = str(body.get("action") or "")
    hint = str(body.get("url") or "")[:500]
    identity = str(body.get("identity") or "")[:80]
    contact = str(body.get("contact") or "")[:80]
    try:
        if action == "status":
            return status()
        if action == "identities":
            return await identities()
        if action == "sign_in":
            return await sign_in(hint, how=str(body.get("how") or "")[:10])
        if action == "code":
            return await fill_code(hint, str(body.get("code") or "")[:40])
        if action == "note_paid":
            from . import buyer_pay
            return await buyer_pay.note_paid()
        if action == "read":
            return await read_page(hint)
        if action == "type":
            return await type_field(str(body.get("field") or ""), str(body.get("text") or ""), hint)
        if action == "new_account":
            return await new_account(hint, identity)
        if action == "pay":
            from . import buyer_pay
            return await buyer_pay.pay(str(body.get("button") or ""), hint)
        if action == "click":
            from . import buyer_pay
            return await buyer_pay.click(str(body.get("button") or ""), hint)
        return await fill(action, hint, identity, contact=contact)
    except bs.BuyerError as exc:
        return {"ok": False, "kind": action, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - the model gets a plain reason, the log gets the type only
        log.warning("buyer %s failed: %s", action, type(exc).__name__)
        return {"ok": False, "kind": action, "error": f"The fill tool hit a problem ({type(exc).__name__})."}
