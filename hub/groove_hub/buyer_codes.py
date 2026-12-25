"""Sign-in codes for the Buyer (KHA-133, asked for 23 Dec 2026): found and typed by the hub.

Where a code comes from, in this order:
  1. an authenticator code saved with the login in Bitwarden;
  2. a text message, from the Mac's Messages app (Settings > Buyer, "messageCodes", off until the owner turns it on;
     macOS also asks for Full Disk Access). Only messages from the last minutes, and only one that names the shop;
  3. an email: the Buyer reads it with its own Gmail connection and passes the code (buyer_fill_code code=...).
None of these: the owner gets the "Enter the code" card, as before.

Never a payment check: once the card has been typed, a code confirms money, and that stays with the owner."""
from __future__ import annotations

import contextlib
import re
import sqlite3
import time
from pathlib import Path

from . import buyer_secrets as bs
from .buyer_signin import base_domain

MESSAGES_DB = Path.home() / "Library" / "Messages" / "chat.db"
FRESH_S = 5 * 60
APPLE_EPOCH = 978_307_200  # Messages counts from 2001
CODE = re.compile(r"(?<![\d.,/:+-])(\d{3}[ -]?\d{3}|\d{4,8})(?![\d.,/:-]*\d)")
CODE_WORDS = re.compile(r"\b(code|kod|koden|kodas|verif\w*|one.?time|otp|passcode|login|log in|sign.?in|inlogg\w*|engångs\w*)\b", re.I)
PAY_WORDS = re.compile(r"\b(pay|payment|purchase|köp|betal\w*|transfer|amount|belopp|card ending|kort\w*|bank\w*)\b", re.I)


def clean(code: str) -> str:
    """The code as typed: 4 to 10 letters or digits, no spaces or dashes; '' when it is not one."""
    code = re.sub(r"[\s-]", "", str(code or ""))
    return code if re.fullmatch(r"[A-Za-z0-9]{4,10}", code) else ""


def authenticator(bw: bs.Bw, page_url: str) -> str:
    """The current authenticator code saved with this site's login, or ''. Runs with an unlocked vault."""
    item = bs.pick_login(bw.items(), page_url, bw.folder_id())
    if not item or not (item.get("login") or {}).get("totp"):
        return ""
    return clean(bw.run("get", "totp", str(item.get("id") or "")))


def _body(text, blob) -> str:
    """A message's words: the plain column, else the readable part of the styled one."""
    if text:
        return str(text)
    raw = bytes(blob or b"")
    _, _, rest = raw.partition(b"NSString")
    return re.sub(r"[^\w\s.,:;/#@()'&+-]", " ", rest[:600].decode("utf-8", "ignore"))


def pick(messages: list[str], host: str) -> str:
    """The code in the newest message that is a sign-in code from this shop. Messages about paying never count."""
    name = re.sub(r"[^a-z0-9]", "", base_domain(host).split(".")[0])
    for said in messages:
        if len(name) < 3 or name not in re.sub(r"[^a-z0-9]", "", said.lower()):
            continue
        if not CODE_WORDS.search(said) or PAY_WORDS.search(said):
            continue
        hit = CODE.search(said)
        if hit:
            return clean(hit.group(1))
    return ""


def from_messages(host: str, db: Path | None = None, now: float | None = None) -> tuple[str, str]:
    """(code, why not). Reads only received messages from the last FRESH_S seconds."""
    db = db or MESSAGES_DB
    since = int(((time.time() if now is None else now) - FRESH_S - APPLE_EPOCH) * 1_000_000_000)
    try:
        with contextlib.closing(sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True, timeout=3)) as conn:
            rows = conn.execute("select text, attributedBody from message where is_from_me = 0 and date > ? "
                                "order by date desc limit 20", (since,)).fetchall()
    except (sqlite3.Error, OSError):
        return "", "macOS doesn't let Ghost Bot read Messages (System Settings > Privacy & Security > Full Disk Access)"
    return pick([_body(t, b) for t, b in rows], host), ""


# Where a code goes: one field, or one box per digit. Marks nothing on the page and gets no value.
FIND_JS = r"""() => { const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !e.disabled && !e.readOnly; };
  const all = Array.from(document.querySelectorAll('input')).filter(vis)
    .filter(e => ['text','tel','number','password',''].includes((e.getAttribute('type') || '').toLowerCase()));
  const text = (e) => [e.name, e.id, e.placeholder, e.getAttribute('aria-label'), e.autocomplete,
    ...Array.from(e.labels || []).map(l => l.textContent)].join(' ').toLowerCase();
  const card = /card|cvc|cvv|csc|iban|expir|zip|postal|coupon|promo|discount|gift/;
  const boxes = all.filter(e => e.maxLength === 1 && !card.test(text(e)));
  if (boxes.length >= 4 && boxes.length <= 10) return boxes[0];
  return all.find(e => e.autocomplete === 'one-time-code')
    || all.find(e => /\botp\b|one.?time|verif|\bcode\b|kod|2fa|mfa|totp|passcode/.test(text(e)) && !card.test(text(e))) || null; }"""


async def type_code(ws_url: str, code: str, connect) -> bool:
    """Type the code where the page wants it, key by key (so one-box-per-digit forms move on by themselves)."""
    from . import buyer_fill
    cdp = buyer_fill.Cdp(await connect(ws_url))
    try:
        with contextlib.suppress(Exception):
            await cdp.send("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": False, "flatten": True})
        found = await cdp.send("Runtime.evaluate", {"expression": f"({FIND_JS})()"})
        object_id = (found.get("result") or {}).get("objectId")
        if not object_id:
            return False
        await buyer_fill._on(cdp, None, object_id, buyer_fill.PREPARE_JS)
        for char in code:
            await cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "text": char, "key": char})
            await cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": char})
        return True
    finally:
        await cdp.close()
