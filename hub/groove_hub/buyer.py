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
import time
from pathlib import Path
from urllib.parse import urlsplit

from . import buyer_fill, buyer_secrets as bs, takeover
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


def _write_state(change: dict) -> None:
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8")) if STATE_FILE.is_file() else {}
    except (OSError, ValueError):
        data = {}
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
