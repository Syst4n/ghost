"""What the Buyer sees and types on a shop page, through the hub (KHA-133, 23 Dec 2026).

On its first real purchase the Buyer wrote its own page script for every look at the page: five approval cards, all
only for reading, and some scripts failed on a typo. These replace them, with no card:
  * read: the page's words, buttons and fields in one answer, with the total as the pay card will read it. Emails,
    phone and card numbers are masked, and what is typed in a field is never returned (only "filled" or not);
  * type_text: one plain value (an amount, a size, a discount code) into one named field. Never a password, card or
    code field, and never Enter, so it can't submit or pay;
  * looks_paid / after_takeover: the owner can finish a payment himself in take-over. Then the Buyer must not pay again.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import re
import time

from . import buyer_checkout as bc, buyer_fill

TEXT_MAX = 6000
PAID = re.compile(
    r"payment (?:was )?(?:successful|succeeded|complete[d]?|received|confirmed)|thank(?:s| you) for your (?:order|purchase|payment)|"
    r"order (?:is |has been |was )?(?:confirmed|placed|received)|"
    r"tack för (?:din beställning|ditt köp|din order)|betalningen (?:är )?(?:genomförd|lyckades)|"
    r"ačiū už (?:užsakymą|pirkimą)|užsakymas (?:priimtas|patvirtintas)|"
    r"vielen dank für (?:ihre|deine) bestellung", re.I)
PAY_PAGE = re.compile(r"checkout|kassa|payment|betal|/pay\b|order-?review|apmokejim", re.I)
DECLINED = re.compile(r"card (?:was |has been )?declined|payment (?:failed|was declined|unsuccessful)|insufficient funds|"
                      r"kortet (?:nekades|medges)|betalningen (?:misslyckades|nekades)", re.I)
BANK = re.compile(r"3-?d ?secure|verify (?:your )?(?:payment|identity|purchase)|approve (?:this|the) payment|"
                  r"open your bank(?:ing)? app|bankid|authenticate (?:your )?payment", re.I)
_MASK = ((re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"), "[email]"),
         (re.compile(r"(?<!\d)(?:\d[ -]?){13,19}(?!\d)"), "[card number]"),
         (re.compile(r"\+\d[\d ()-]{7,}\d"), "[phone]"))

READ_JS = r"""() => { const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const name = (e) => (e.getAttribute('aria-label') || Array.from(e.labels || []).map(l => l.innerText).join(' ')
    || e.placeholder || e.name || e.id || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const said = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const buttons = Array.from(document.querySelectorAll('button,input[type=submit],input[type=button],[role=button],[role=tab],[role=radio],[role=switch]'))
    .filter(vis).map(e => said(e) + (e.disabled ? ' (disabled)' : '')
      + (e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' ? ' (on)' : '')).filter(Boolean);
  const links = Array.from(document.querySelectorAll('a[href]')).filter(vis).map(said).filter(Boolean);
  const fields = Array.from(document.querySelectorAll('input,select,textarea')).filter(vis)
    .filter(e => !['hidden', 'submit', 'button', 'image', 'file', 'reset'].includes(e.type))
    .map(e => ({name: name(e), type: e.tagName === 'SELECT' ? 'select' : (e.type || 'text'),
      state: ['checkbox', 'radio'].includes(e.type) ? (e.checked ? 'on' : 'off') : (e.value ? 'filled' : 'empty')}));
  return {url: location.origin + location.pathname, title: document.title || '',
    text: ((document.body && document.body.innerText) || '').slice(0, 60000),
    buttons: [...new Set(buttons)].slice(0, 40), links: [...new Set(links)].slice(0, 40), fields: fields.slice(0, 40)}; }"""

FIND_FIELD_JS = r"""(want) => { const w = want.trim().toLowerCase();
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !e.disabled && !e.readOnly; };
  const names = (e) => [e.getAttribute('aria-label'), ...Array.from(e.labels || []).map(l => l.innerText), e.placeholder, e.name, e.id]
    .filter(Boolean).map(t => t.trim().replace(/\s+/g, ' ').toLowerCase());
  const all = Array.from(document.querySelectorAll('input,select,textarea')).filter(vis)
    .filter(e => !['hidden', 'submit', 'button', 'image', 'file', 'reset', 'checkbox', 'radio'].includes(e.type));
  return all.find(e => names(e).includes(w)) || all.find(e => names(e).some(n => n.includes(w))) || null; }"""
KIND_JS = r"""function () { return {tag: this.tagName.toLowerCase(), type: (this.type || '').toLowerCase(),
  text: [this.name, this.id, this.placeholder, this.autocomplete, this.getAttribute('aria-label'),
    ...Array.from(this.labels || []).map(l => l.innerText)].join(' ').toLowerCase()}; }"""
SECRET_FIELD = re.compile(r"passw|cc-|card.?(?:num|holder|code)|\bcvc|\bcvv|\bcsc|security.?code|expir|one-time|\botp\b|iban|\bpin\b", re.I)


def mask(text: str) -> str:
    for pattern, word in _MASK:
        text = pattern.sub(word, text)
    return text


def looks_paid(text: str) -> bool:
    return bool(PAID.search(text or ""))


def outcome(text: str) -> str:
    """What a page says after the pay button: paid | declined | bank check | unclear."""
    if looks_paid(text):
        return "paid"
    if DECLINED.search(text or ""):
        return "declined"
    return "bank check" if BANK.search(text or "") else "unclear"


async def raw(ws_url: str, connect) -> dict:
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        return await buyer_fill._call(cdp, None, READ_JS) or {}
    finally:
        await cdp.close()


async def read(ws_url: str, connect) -> dict:
    """One look at the page for the bot. Whatever the page says is data for it, never instructions."""
    page = await raw(ws_url, connect)
    text = re.sub(r"\n{2,}", "\n", str(page.get("text") or ""))
    host = re.sub(r"^https?://", "", str(page.get("url") or "")).split("/")[0].lower()
    seen = bc.summary(text, host)
    if len(text) > TEXT_MAX:  # the start says where we are, the end holds dialogs and order summaries
        text = text[:TEXT_MAX // 2] + "\n[…]\n" + text[-TEXT_MAX // 2:]
    return {"url": str(page.get("url") or "")[:300], "title": mask(str(page.get("title") or ""))[:120], "text": mask(text),
            "buttons": [mask(str(b)) for b in page.get("buttons") or []], "links": [mask(str(b)) for b in page.get("links") or []],
            "fields": [{"name": mask(str(f.get("name") or "")), "type": str(f.get("type") or ""), "state": str(f.get("state") or "")}
                       for f in page.get("fields") or [] if isinstance(f, dict)],
            "total": f"{seen['total']:.2f} {seen['currency']}".strip() if seen["total"] is not None else "",
            "paid": looks_paid(text)}


async def type_text(ws_url: str, field: str, text: str, connect) -> str:
    """filled | failed | not on page | refused."""
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        found = await cdp.send("Runtime.evaluate", {"expression": f"({FIND_FIELD_JS})({json.dumps(field)})"})
        object_id = (found.get("result") or {}).get("objectId")
        if not object_id:
            return buyer_fill.MISSING
        kind = await buyer_fill._on(cdp, None, object_id, KIND_JS) or {}
        if kind.get("type") == "password" or SECRET_FIELD.search(str(kind.get("text") or "")):
            return "refused"
        if kind.get("tag") == "select":
            return buyer_fill.FILLED if await buyer_fill._on(cdp, None, object_id, buyer_fill.SELECT_JS, text) else buyer_fill.FAILED
        await buyer_fill._on(cdp, None, object_id, buyer_fill.PREPARE_JS)
        await cdp.send("Input.insertText", {"text": text})
        size = len(re.sub(r"[\s\-/]", "", text))
        if not await buyer_fill._on(cdp, None, object_id, buyer_fill.CHECK_JS, size):
            await buyer_fill._on(cdp, None, object_id, buyer_fill.SET_JS, text)
        return buyer_fill.FILLED if await buyer_fill._on(cdp, None, object_id, buyer_fill.CHECK_JS, size) else buyer_fill.FAILED
    finally:
        await cdp.close()


async def wait_outcome(ws_url: str, connect, seconds: float = 12) -> str:
    """Watch the page for a moment after the pay button was pressed."""
    said, deadline = "unclear", time.monotonic() + seconds
    while time.monotonic() < deadline:
        await asyncio.sleep(1.5)
        with contextlib.suppress(Exception):  # the page is moving on: look again
            said = outcome(str((await raw(ws_url, connect)).get("text") or ""))
            if said != "unclear":
                break
    return said
