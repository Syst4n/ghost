"""What the checkout page really says, read by the hub itself (KHA-133 step 4), for the owner's pay card.

The Buyer bot can be wrong about an item or a total, so the card never takes those from the bot:
  * read_page: the order total and the item lines, from the page's own text;
  * check_fields: whether the address, email and phone now in the form are the ones the owner picked (field names
    and match / different only, values never leave the hub);
  * screenshot: a picture of the page for the card;
  * click_text: presses a button by its visible text (the hub presses pay, after the owner's OK).
"""
from __future__ import annotations

import base64
import json
import re

from . import buyer_fill

# Visible text lines, only from what a person can see. No values from inputs (innerText leaves those out).
TEXT_JS = r"""() => { const t = (document.body && document.body.innerText) || '';
  return {title: document.title || '', url: location.href, text: t.slice(0, 60000)}; }"""

CURRENCY = r"(?:€|EUR|SEK|NOK|DKK|kr\.?|zł|PLN|£|GBP|\$|USD|CHF|AED)"
NUMBER = r"\d{1,3}(?:[  .,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?"
MONEY = re.compile(rf"(?:{CURRENCY}\s?(?P<a>{NUMBER})|(?P<b>{NUMBER})\s?{CURRENCY})", re.I)
TOTAL_WORDS = re.compile(r"\b(grand total|order total|total|to pay|amount due|you pay|summa|totalt|att betala|totalsumma|"
                         r"iš viso|mokėti|viso|kokku|gesamt|gesamtsumme|insgesamt|razem|do zapłaty|totaal)\b", re.I)
NOT_TOTAL = re.compile(r"sub ?-?total|delsumma|tarpinė|zwischensumme|vahesumma|suma częściowa|items? total|"
                       r"shipping|delivery|frakt|leverans|pristatymas|versand|tax|vat|moms|pvm|discount|rabatt|"
                       r"nuolaida|you save|saved|was\b|before\b", re.I)
SKIP_LINE = re.compile(r"total|summa|shipping|delivery|frakt|leverans|tax|vat|moms|pvm|discount|rabatt|voucher|"
                       r"coupon|gift card|presentkort|free|gratis|fee|avgift", re.I)
TLD_KR = {"se": "SEK", "no": "NOK", "dk": "DKK"}


def parse_amount(text: str) -> float | None:
    """'1 234,56' -> 1234.56, '1,234.56' -> 1234.56, '349' -> 349.0."""
    raw = re.sub(r"[\s ]", "", text or "")
    if not raw:
        return None
    if "," in raw and "." in raw:
        raw = raw.replace(".", "").replace(",", ".") if raw.rfind(",") > raw.rfind(".") else raw.replace(",", "")
    elif "," in raw:
        head, _, tail = raw.rpartition(",")
        raw = f"{head.replace(',', '')}.{tail}" if len(tail) in (1, 2) else raw.replace(",", "")
    elif raw.count(".") == 1 and len(raw.rpartition(".")[2]) == 3:
        raw = raw.replace(".", "")  # 1.234 = one thousand two hundred thirty-four
    try:
        return round(float(raw), 2)
    except ValueError:
        return None


def currency_of(text: str, host: str) -> str:
    found = re.search(CURRENCY, text or "", re.I)
    sign = (found.group(0) if found else "").lower().rstrip(".")
    simple = {"€": "EUR", "eur": "EUR", "sek": "SEK", "nok": "NOK", "dkk": "DKK", "zł": "PLN", "pln": "PLN", "£": "GBP",
              "gbp": "GBP", "$": "USD", "usd": "USD", "chf": "CHF", "aed": "AED"}
    if sign == "kr":
        return TLD_KR.get(host.rsplit(".", 1)[-1], "SEK")
    return simple.get(sign, "")


def _money(line: str) -> list[tuple[float, str]]:
    out = []
    for m in MONEY.finditer(line):
        value = parse_amount(m.group("a") or m.group("b") or "")
        if value is not None:
            out.append((value, m.group(0)))
    return out


def summary(text: str, host: str) -> dict:
    """{total, currency, total_text, items} from the page's visible text. total is None when no total line is found."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    totals: list[tuple[float, str]] = []
    for i, line in enumerate(lines):
        if not TOTAL_WORDS.search(line) or NOT_TOTAL.search(line) or len(line) > 80:
            continue
        found = _money(line) or (_money(lines[i + 1]) if i + 1 < len(lines) and len(lines[i + 1]) <= 40 else [])
        totals += found
    items: list[str] = []
    for i, line in enumerate(lines):
        if not _money(line) or SKIP_LINE.search(line) or len(line) > 140:
            continue
        name = line
        if MONEY.fullmatch(line.strip()) and i > 0 and not _money(lines[i - 1]) and not SKIP_LINE.search(lines[i - 1]):
            name = f"{lines[i - 1][:100]} · {line}"
        if name not in items:
            items.append(name)
    if not totals:
        return {"total": None, "currency": "", "total_text": "", "items": items[:8]}
    value, said = max(totals, key=lambda t: t[0])  # a grand total is never smaller than the other totals
    return {"total": value, "currency": currency_of(said, host), "total_text": said.strip(), "items": items[:8]}


async def read_page(ws_url: str, connect) -> dict:
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        page = await buyer_fill._call(cdp, None, TEXT_JS) or {}
    finally:
        await cdp.close()
    host = re.sub(r"^https?://", "", str(page.get("url") or "")).split("/")[0].lower()
    return {"title": str(page.get("title") or "")[:120], "url": str(page.get("url") or ""), "text": str(page.get("text") or ""),
            **summary(str(page.get("text") or ""), host)}


# --------------------------------------------------------------------------- form check

READ_JS = r"""function () { if (this.tagName === 'SELECT') { const o = this.options[this.selectedIndex];
  return {value: String(this.value || ''), text: o ? String(o.textContent || '') : ''}; }
  return {value: String(this.value || ''), text: ''}; }"""


def _norm(v: str) -> str:
    return re.sub(r"[^a-z0-9@]", "", (v or "").lower())


def same(key: str, want: str, value: str, text: str = "") -> bool:
    if not value and not text:
        return False
    if key == "phone":
        a, b = re.sub(r"\D", "", want), re.sub(r"\D", "", value)
        return bool(a and b) and (a[-8:] == b[-8:])
    w = _norm(want)
    got = {_norm(value), _norm(text)}
    if w in got:
        return True
    if key == "country":
        return any(g.startswith(w) or w.startswith(g) for g in got if g) or (len(w) == 2 and _norm(value)[:2] == w)
    return False


async def asks_address(ws_url: str, connect) -> bool:
    """True when the page has a street, city or postcode field: then the owner picks which saved address goes in."""
    keys = ["address1", "city", "postal_code"]
    cdp = buyer_fill.Cdp(await connect(ws_url))
    patterns = {k: [list(buyer_fill.FIELDS[k][0]), list(buyer_fill.FIELDS[k][1]), buyer_fill.FIELDS[k][2]] for k in keys}
    try:
        marked = await buyer_fill._call(cdp, None, buyer_fill.MARK_JS, keys, patterns) or {}
        await buyer_fill._call(cdp, None, buyer_fill.CLEAR_JS)
    finally:
        await cdp.close()
    return bool(marked)


async def check_fields(ws_url: str, want: dict, connect) -> dict:
    """{field: 'match' | 'different' | 'empty'} for the delivery fields on the page that have a chosen value."""
    keys = [k for k in buyer_fill.KIND_KEYS["delivery"] if want.get(k)]
    out: dict[str, str] = {}
    if not keys:
        return out
    cdp = buyer_fill.Cdp(await connect(ws_url))
    patterns = {k: [list(buyer_fill.FIELDS[k][0]), list(buyer_fill.FIELDS[k][1]), buyer_fill.FIELDS[k][2]] for k in keys}
    try:
        marked = await buyer_fill._call(cdp, None, buyer_fill.MARK_JS, keys, patterns) or {}
        for key in marked:
            found = await cdp.send("Runtime.evaluate", {"expression": f"({buyer_fill.FIND_JS})({json.dumps(key)})"})
            object_id = (found.get("result") or {}).get("objectId")
            if not object_id:
                continue
            got = await buyer_fill._on(cdp, None, object_id, READ_JS) or {}
            value, text = str(got.get("value") or ""), str(got.get("text") or "")
            out[key] = "empty" if not value.strip() else "match" if same(key, str(want[key]), value, text) else "different"
        await buyer_fill._call(cdp, None, buyer_fill.CLEAR_JS)
    finally:
        await cdp.close()
    return out


# --------------------------------------------------------------------------- picture and the pay click

async def screenshot(ws_url: str, connect, quality: int = 55) -> str:
    """A JPEG of what is on screen, as a data URL for the card (the card goes to the owner's apps only)."""
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        shot = await cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": quality}, timeout=20)
    finally:
        await cdp.close()
    data = shot.get("data") or ""
    base64.b64decode(data[:64] + "=" * (-len(data[:64]) % 4))  # a broken picture fails here, not in the app
    return f"data:image/jpeg;base64,{data}" if data else ""


FIND_BUTTON_JS = r"""(want) => { const w = want.trim().toLowerCase(); const seen = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && !el.disabled; };
  const label = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
  const all = Array.from(document.querySelectorAll('button,input[type=submit],input[type=button],a,[role=button],[role=tab],[role=radio],[role=switch]')).filter(vis);
  const more = Array.from(document.querySelectorAll('label,summary')).filter(vis);  // delivery options, card or invoice
  const same = (el) => label(el).toLowerCase() === w; const has = (el) => label(el).toLowerCase().includes(w);
  const hit = all.find(same) || more.find(same) || all.find(has) || more.find(has);
  if (!hit) return null; hit.scrollIntoView({block: 'center'}); const r = hit.getBoundingClientRect();
  return {x: r.left + r.width / 2, y: r.top + r.height / 2, label: label(hit).slice(0, 60)}; }"""


async def click_text(ws_url: str, text: str, connect, allow=None) -> str:
    """Press the visible button with this text with a real mouse click. Returns its label, or '' when not found.
    `allow(label)` is asked with the button's real label before the click; False presses nothing and returns ''."""
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        at = await buyer_fill._call(cdp, None, FIND_BUTTON_JS, text)
        if not at or (allow is not None and not allow(str(at.get("label") or ""))):
            return ""
        for kind in ("mouseMoved", "mousePressed", "mouseReleased"):
            await cdp.send("Input.dispatchMouseEvent", {"type": kind, "x": at["x"], "y": at["y"], "button": "left",
                                                         "clickCount": 1 if kind != "mouseMoved" else 0})
        return str(at.get("label") or text)
    finally:
        await cdp.close()
