"""Paying (KHA-133 step 4): one pay card for the owner, money limits and the order history, all held by the hub.

The Buyer calls buyer_pay(button) when the checkout is ready. The hub, not the bot:
  1. reads the total and the item lines from the page (buyer_checkout), and refuses when it can't find a total;
  2. checks the money limits (per purchase, per month, in euros; Settings > Buyer) and refuses anything over them;
  3. checks that the address, email and phone in the form are the saved details the owner picked, and refuses on
     any difference (field names only go back to the bot);
  4. shows the owner one card on every device: a picture of the page, shop, items, total, full address, contact
     and card, with Pay, Change and Deny. The card goes to the owner's apps only, never to the bot;
  5. after Pay: types the Ghost Bot card if the page asks for it, presses the button, and writes the order down.
A second buyer_pay on the same shop within REUSE_S with the same total (card page, then a review page) uses the
same OK. Clicks on a checkout page go through buyer_click, which refuses pay-like buttons (the guard blocks the
bot's own clicks there).
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import secrets
import time
import urllib.request
from urllib.parse import urlsplit
from typing import Awaitable, Callable

from . import buyer, buyer_checkout as bc, buyer_fill, buyer_secrets as bs, buyer_view, takeover
from .config import STATE, STATE_DIR

log = logging.getLogger("groove.buyer")

DEFAULT_LIMITS = {"perPurchase": 50.0, "perMonth": 150.0}  # euros, agreed 20 Dec 2026
ORDERS_FILE = STATE_DIR / "buyer-orders.json"
WAIT_S = 15 * 60       # how long the bot waits for the owner's answer
REUSE_S = 15 * 60      # an OK covers the next step of the same checkout for this long
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
RATE_TTL = 12 * 3600
CHOSEN_S = 3 * 3600    # the delivery details picked for this order count for this long
PAY_WORDS = re.compile(r"\b(pay|place (?:the |your |my )?order|complete (?:order|purchase|payment)|confirm (?:and pay|order|"
                       r"payment|purchase)|buy now|order now|submit order|checkout now|purchase|köp|betala|slutför|"
                       r"bekräfta|apmokėti|užsakyti|patvirtinti|bezahlen|kaufen|jetzt kaufen|zahlungspflichtig|"
                       r"zamawiam|zapłać|kupuję)\b", re.I)

# Set by the hub at start: async (profile, entry) -> {"choice": "once" | "deny" | "change", ...}
ASK: Callable[[str, dict], Awaitable[dict]] | None = None
_approved: dict[str, dict] = {}   # site -> {total, currency, at}
_rates: dict = {"at": 0.0, "rates": {}}


# --------------------------------------------------------------------------- limits, rates, orders

def limits() -> dict:
    saved = STATE.data.get("buyerLimits") or {}
    out = dict(DEFAULT_LIMITS)
    for key in out:
        try:
            value = float(saved.get(key, out[key]))
        except (TypeError, ValueError):
            continue
        if 0 <= value <= 100000:
            out[key] = round(value, 2)
    return out


def set_limits(body: dict) -> dict:
    current = limits()
    for key in DEFAULT_LIMITS:
        if key in body:
            try:
                value = float(body[key])
            except (TypeError, ValueError):
                raise ValueError("Limits are amounts in euros.") from None
            if not 0 <= value <= 100000:
                raise ValueError("Limits are between 0 and 100000 euros.")
            current[key] = round(value, 2)
    STATE.set("buyerLimits", current)
    return current


def orders() -> list[dict]:
    try:
        data = json.loads(ORDERS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return data if isinstance(data, list) else []


def _add_order(order: dict) -> None:
    ORDERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    ORDERS_FILE.write_text(json.dumps([*orders(), order], ensure_ascii=False, indent=1), encoding="utf-8")


def month_spent(now: float | None = None) -> float:
    stamp = time.localtime(now or time.time())
    total = 0.0
    for o in orders():
        when = time.localtime(float(o.get("ts") or 0))
        if (when.tm_year, when.tm_mon) == (stamp.tm_year, stamp.tm_mon) and o.get("status") != "cancelled":
            total += float(o.get("eur") or 0)
    return round(total, 2)


def _fetch_rates() -> dict:
    with urllib.request.urlopen(ECB, timeout=10) as res:  # noqa: S310 - the ECB's public daily feed
        xml = res.read().decode("utf-8", "replace")
    return {m.group(1): float(m.group(2)) for m in re.finditer(r"currency='([A-Z]{3})' rate='([\d.]+)'", xml)}


def to_eur(amount: float, currency: str, fetch=_fetch_rates) -> float | None:
    currency = (currency or "").upper()
    if currency == "EUR":
        return round(amount, 2)
    if time.time() - _rates["at"] > RATE_TTL or currency not in _rates["rates"]:
        try:
            _rates.update(at=time.time(), rates=fetch())
        except Exception:  # noqa: BLE001 - no rate means no purchase, said plainly
            return None
    rate = _rates["rates"].get(currency)
    return round(amount / rate, 2) if rate else None


def check_limits(eur: float) -> str:
    """'' when the purchase fits, else the plain reason."""
    lim = limits()
    if eur > lim["perPurchase"]:
        return f"This is {eur:.2f} €, over the {lim['perPurchase']:.0f} € per-purchase limit. Ask the owner to raise it in Settings > Buyer."
    spent = month_spent()
    if spent + eur > lim["perMonth"]:
        return (f"This {eur:.2f} € would bring this month to {spent + eur:.2f} €, over the {lim['perMonth']:.0f} € "
                "monthly limit. Ask the owner to raise it in Settings > Buyer.")
    return ""


# --------------------------------------------------------------------------- the pay card

def _chosen() -> dict:
    try:
        return (json.loads(buyer.STATE_FILE.read_text(encoding="utf-8")) or {}).get("delivery") or {}
    except (OSError, ValueError):
        return {}


def _details(identity: str, contact: str, bw: bs.Bw | None) -> tuple[dict, dict, list[str]]:
    """(values for the form check, the card's address/contact lines, the saved names for Change). Hub only."""
    with bs.vault(bw) as open_bw:
        items, folder = open_bw.items(), open_bw.folder_id()
        names = bs.identity_names(items, folder)
        if not identity:
            return {}, {}, names
        who = bs.identity_values(bs.pick_identity(items, identity, folder))
        reach = bs.identity_values(bs.pick_identity(items, contact, folder)) if contact else who
    values = {**{k: v for k, v in who.items() if k not in ("email", "phone")},
              **{k: reach[k] for k in ("email", "phone") if reach.get(k)}}
    address = ", ".join(x for x in (values.get("full_name"), values.get("company"), values.get("address1"),
                                    values.get("address2"), " ".join(x for x in (values.get("postal_code"),
                                    values.get("city")) if x), values.get("state"), values.get("country")) if x)
    return values, {"address": address, "email": values.get("email", ""), "phone": values.get("phone", "")}, names


def same_shop(a: str, b: str) -> bool:
    """checkout.shop.com and www.shop.com are one shop (the last two labels, three for co.uk-style names)."""
    def base(host: str) -> str:
        parts = host.lower().removeprefix("www.").split(".")
        keep = 3 if len(parts) > 2 and len(parts[-2]) <= 3 and len(parts[-1]) == 2 else 2
        return ".".join(parts[-keep:])
    return bool(a and b) and base(a) == base(b)


def _money(amount: float, currency: str) -> str:
    return f"{amount:,.2f} {currency}".replace(",", " ")


async def pay(button: str, url_hint: str = "", bw: bs.Bw | None = None) -> dict:
    button = " ".join(str(button or "").split())[:60]
    if not button:
        raise bs.BuyerError("Say which button to press after the card is in, e.g. \"Place order\" or \"Pay now\".")
    async with buyer._lock:
        page = await asyncio.to_thread(buyer._find_page, url_hint)
        site = buyer._host(page["url"])
        seen = await bc.read_page(page["ws"], takeover._connect)
        if buyer_view.looks_paid(seen.get("text") or ""):
            raise bs.BuyerError("This page says the order is already paid. Don't pay again: tell the owner what it says.")
        if seen["total"] is None:
            raise bs.BuyerError("The hub can't find the order total on this page. Open the order summary (or the "
                                "review step) so the total is on screen, then call buyer_pay again.")
        currency = seen["currency"] or "EUR"
        eur = await asyncio.to_thread(to_eur, seen["total"], currency)
        if eur is None:
            raise bs.BuyerError(f"The hub can't turn {currency} into euros right now, so it can't check the limits. Try again later.")
        over = check_limits(eur)
        if over:
            return {"ok": False, "kind": "pay", "site": site, "error": over}
        warning = _paid_in_takeover()
        chosen = _chosen()
        if not chosen.get("identity") or not same_shop(str(chosen.get("site") or ""), site) \
                or time.time() - float(chosen.get("at") or 0) > CHOSEN_S:
            chosen = {}
        if not chosen and await bc.asks_address(page["ws"], takeover._connect):  # credits, tickets: no address needed
            raise bs.BuyerError("Fill the delivery details the owner picked for this order first "
                                "(buyer_fill_delivery on this shop), then call buyer_pay.")
        want, lines, names = await asyncio.to_thread(_details, chosen.get("identity", ""), chosen.get("contact", ""), bw)
        fields = await bc.check_fields(page["ws"], want, takeover._connect) if want else {}
        wrong = [k for k, v in fields.items() if v == "different"]
        if wrong:
            return {"ok": False, "kind": "pay", "site": site, "error": "The form doesn't hold the details the owner "
                    f"picked ({', '.join(wrong)} differ). Fill the delivery details again with buyer_fill_delivery."}
        reuse = _approved.get(site)
        if warning or not (reuse and time.time() - reuse["at"] < REUSE_S and abs(reuse["total"] - seen["total"]) < 0.01
                and reuse["currency"] == currency):
            answer = await _ask_owner(site, button, seen, currency, eur, chosen, lines, names, fields, page, warning)
            if answer.get("choice") == "change":
                return {"ok": False, "kind": "pay", "site": site, "owner": "change",
                        "identity": str(answer.get("identity") or "")[:40], "contact": str(answer.get("contact") or "")[:40],
                        "next": "The owner wants other details: fill the delivery details again with these names, "
                                "then call buyer_pay again."}
            if answer.get("choice") != "once":
                _approved.pop(site, None)
                return {"ok": False, "kind": "pay", "site": site, "owner": "denied",
                        "note": "The owner said no. Don't pay; ask him what to change."}
            _approved[site] = {"total": seen["total"], "currency": currency, "at": time.time()}
        card = await _type_card(page, bw)
        if buyer_fill.FILLED in card.values():
            buyer._write_state({"card": {"site": site, "at": time.time()}})  # the guard asks for every click now
        pressed = await bc.click_text(page["ws"], button, takeover._connect)
        if not pressed:
            return {"ok": False, "kind": "pay", "site": site, "fields": card,
                    "error": f"No button called \"{button}\" is on the page. The owner's OK stays for {REUSE_S // 60} "
                             "minutes for this total: call buyer_pay again with the button's exact text."}
        order = {"id": secrets.token_hex(6), "ts": time.time(), "site": site, "button": pressed,
                 "total": seen["total"], "currency": currency, "eur": eur, "items": seen["items"][:6],
                 "identity": chosen.get("identity", ""), "contact": chosen.get("contact", ""), "status": "pressed"}
        _add_order(order)
        # From here on a code or a click may confirm money, also when the shop had the card saved.
        buyer._write_state({"checkout": {}, "maybePaid": {}, "card": {"site": site, "at": time.time()}})
        said = await buyer_view.wait_outcome(page["ws"], takeover._connect)
        if said in ("paid", "declined"):
            _approved.pop(site, None)  # this OK is used up: another payment always gets its own card
            _set_status(order["id"], "paid" if said == "paid" else "cancelled")
        return {"ok": said != "declined", "kind": "pay", "site": site, "fields": card, "outcome": said,
                "next": AFTER[said].format(button=pressed)}


AFTER = {
    "paid": "Paid. Read the page once and tell the owner the order number and total.",
    "declined": "The card was declined, nothing was bought. Tell the owner; don't try again by yourself.",
    "bank check": "The bank wants the owner's own check for this payment (its app or a code). Tell him in one line and "
                  "end your turn. Never fill that code yourself.",
    "unclear": "Pressed \"{button}\". Read the page: a review step may need buyer_pay with its button; if the bank asks "
               "for a check, tell the owner and wait. Don't press pay again unless the page clearly asks for it.",
}


def _set_status(order_id: str, status: str) -> None:
    rows = [{**o, "status": status} if o.get("id") == order_id else o for o in orders()]
    ORDERS_FILE.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")


# --------------------------------------------------------------------------- a payment the owner made in take-over

TAKEOVER_S = 30 * 60


def _paid_in_takeover() -> str:
    """A line for the pay card when the owner left a payment page during take-over and it isn't sure he paid."""
    left = buyer._read_state().get("maybePaid") or {}
    fresh = time.time() - float(left.get("at") or 0) < TAKEOVER_S
    return f"you may have paid at {left['site']} already in take-over" if fresh and left.get("site") else ""


async def before_takeover() -> None:
    """The owner takes over: remember the payment page that is open, to compare with when he is done."""
    try:
        page = await asyncio.to_thread(buyer._find_page)
        seen = await bc.read_page(page["ws"], takeover._connect)
    except Exception:  # noqa: BLE001 - no page, nothing to remember
        return
    site = buyer._host(page["url"])
    if seen["total"] is not None and buyer_view.PAY_PAGE.search(page["url"]) and not buyer_view.looks_paid(seen["text"]):
        buyer._write_state({"checkout": {"site": site, "total": seen["total"], "currency": seen["currency"] or "EUR",
                                         "items": seen["items"][:6], "at": time.time()}})


async def after_takeover() -> str:
    """He is done: "paid" (written in the order history), "maybe" (he left the payment page) or ''."""
    was = buyer._read_state().get("checkout") or {}
    if not was.get("site") or time.time() - float(was.get("at") or 0) > TAKEOVER_S:
        return ""
    try:
        page = await asyncio.to_thread(buyer._find_page)
        seen = await bc.read_page(page["ws"], takeover._connect)
    except Exception:  # noqa: BLE001 - the page is gone: that may be a finished payment
        seen, page = {"text": "", "total": None}, {"url": ""}
    if buyer_view.looks_paid(seen["text"]):
        await owner_paid(was)
        return "paid"
    if buyer._host(page["url"]) == was["site"] and seen["total"] == was["total"]:
        return ""  # still on the same payment page
    buyer._write_state({"checkout": {}, "maybePaid": {**was, "at": time.time()}})
    return "maybe"


async def owner_paid(was: dict) -> None:
    """Write a payment the owner made himself in the order history, so the monthly limit counts it. The amount is what
    the hub read on the payment page before he took over."""
    eur = await asyncio.to_thread(to_eur, was["total"], was["currency"])
    _add_order({"id": secrets.token_hex(6), "ts": time.time(), "site": was["site"], "button": "", "total": was["total"],
                "currency": was["currency"], "eur": eur or 0, "items": was.get("items") or [], "identity": "",
                "contact": "", "status": "paid by you"})
    buyer._write_state({"checkout": {}, "maybePaid": {}})


async def note_paid() -> dict:
    """The Buyer found the owner's own payment (a receipt, or he said so). Only for a payment page he left in take-over."""
    left = buyer._read_state().get("maybePaid") or {}
    if not left.get("site"):
        return {"ok": False, "kind": "paid", "error": "There is no payment from a take-over to note."}
    await owner_paid(left)
    return {"ok": True, "kind": "paid", "site": left["site"], "note": "Noted in the order history. Don't pay again."}


async def _type_card(page: dict, bw: bs.Bw | None) -> dict:
    """Type the Ghost Bot card if this page has card fields; {} when it has none (card saved at the shop, or a
    review page after the card step)."""
    def fetch():
        with bs.vault(bw) as open_bw:
            return buyer._values_for("card", open_bw, page["url"], "")[0]
    values = await asyncio.to_thread(fetch)
    try:
        fields = await buyer_fill.fill_page(page["ws"], "card", values, takeover._connect)
    finally:
        values.clear()
    return {k: v for k, v in fields.items() if v != buyer_fill.MISSING}


async def _ask_owner(site, button, seen, currency, eur, chosen, lines, names, fields, page, warning="") -> dict:
    if ASK is None:
        raise bs.BuyerError("The pay card isn't available (the hub is starting). Try again in a moment.")
    shot = await bc.screenshot(page["ws"], takeover._connect)
    lim = limits()
    total = _money(seen["total"], currency) + ("" if currency == "EUR" else f" (≈ {eur:.2f} €)")
    checkout = {
        "site": site + (f" ({warning})" if warning else ""), "url": page["url"][:300], "title": seen["title"], "total": total, "items": seen["items"],
        "button": button, "card": bs.CARD_NAME, "shot": shot, "choices": names,
        "identity": chosen.get("identity", ""), "contact": chosen.get("contact", "") or chosen.get("identity", ""),
        "address": lines.get("address", ""), "email": lines.get("email", ""), "phone": lines.get("phone", ""),
        "fieldCheck": fields,
        "limits": f"{eur:.2f} € of {lim['perPurchase']:.0f} € per purchase · {month_spent() + eur:.2f} € of "
                  f"{lim['perMonth']:.0f} € this month",
    }
    entry = {"action": f"pay {total} at {site}", "kind": "buy", "tool": "buyer_pay", "detail": "", "rule": "", "why": warning,
             "step": f"type the Ghost Bot card and press “{button}”. The picture and details are in the app",
             "checkout": checkout}
    try:
        return await asyncio.wait_for(ASK(buyer.BUYER, entry), WAIT_S)
    except asyncio.TimeoutError:
        return {"choice": "deny", "timeout": True}


# "Köp" / "Buy" on a product page only puts the item in the cart. The same word on a checkout page may pay.
CART_ONLY = re.compile(r"^(köp|buy|kaufen|pirkti|add|add to (?:cart|bag|basket)|lägg i (?:varukorg|kundvagn)en?|"
                       r"i varukorgen|į krepšelį|in den warenkorb)$", re.I)
CHECKOUT_URL = re.compile(r"checkout|kassa|cart|varukorg|kundvagn|basket|payment|betal|order|krepsel|warenkorb|/pay\b", re.I)


def may_click(label: str, page_url: str) -> bool:
    """True when buyer_click may press this button: never one that may pay. A cart word passes on a product page."""
    label = " ".join((label or "").split())
    if CART_ONLY.match(label):
        return not CHECKOUT_URL.search(urlsplit(page_url).path or "")
    return not PAY_WORDS.search(label)


async def click(text: str, url_hint: str = "") -> dict:
    """A click on a shop page for the Buyer (add to cart, Continue, a delivery option, Apply). A button that may pay
    or place the order is refused before anything is pressed: that goes through buyer_pay."""
    text = " ".join(str(text or "").split())[:60]
    if not text:
        raise bs.BuyerError("Say the button's text.")
    refusal = {"ok": False, "kind": "click", "error": "That button pays or places the order: use buyer_pay with it instead."}
    page = await asyncio.to_thread(buyer._find_page, url_hint)
    if not may_click(text, page["url"]):
        return refusal
    pressed = await bc.click_text(page["ws"], text, takeover._connect, allow=lambda label: may_click(label, page["url"]))
    if not pressed:
        return {"ok": False, "kind": "click", "site": buyer._host(page["url"]),
                "error": f"No button called \"{text}\" that may be pressed here. If it pays, use buyer_pay."}
    return {"ok": True, "kind": "click", "site": buyer._host(page["url"]), "note": f"Pressed \"{pressed}\"."}
