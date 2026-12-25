"""Types saved values into a page of the Buyer's own Chrome over its DevTools port (KHA-133).

The hub finds the fields with a script that receives no values (it only marks the inputs it recognises), then types
each value into its marked input with `Input.insertText`, like a person typing, so the shop's own scripts see normal
input events. A <select> (country, expiry month) gets its value as a DevTools call argument. Values pass between the
hub and Chrome only, on 127.0.0.1. What comes back is per field: "filled", "failed" or "not on page".

Card forms often sit in a payment provider's iframe from another site; those frames are reached through
`Target.setAutoAttach` (flattened sessions), the same way Chrome's own DevTools reaches them.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
from typing import Any

FILLED, FAILED, MISSING = "filled", "failed", "not on page"

# key -> (autocomplete tokens, input types, words in name/id/placeholder/label). Order matters: earlier keys pick first.
FIELDS: dict[str, tuple[tuple[str, ...], tuple[str, ...], str]] = {
    "number": (("cc-number",), (), r"card.?num|cardnumber|cc.?num|credit.?card|\bpan\b"),
    "cvv": (("cc-csc",), (), r"cvv|cvc|csc|security.?code|card.?code|verification"),
    "exp_month": (("cc-exp-month",), (), r"exp\w*.?month|cc.?month|card.?month"),
    "exp_year": (("cc-exp-year",), (), r"exp\w*.?year|cc.?year|card.?year"),
    "exp": (("cc-exp",), (), r"expir|exp.?date|\bexp\b|mm.?/?.?yy|valid.?thru"),
    "cardholder": (("cc-name",), (), r"card.?holder|name.?on.?card|cc.?name|holder"),
    "password": (("current-password",), ("password",), r"pass"),
    "new_password": (("new-password",), ("password",), r"pass"),
    "confirm_password": ((), ("password",), r"confirm|repeat|again|retype|verify|password2|re.?enter"),
    "username": (("username",), (), r"user.?name|login|e-?mail|account|userid"),
    "email": (("email",), ("email",), r"e-?mail"),
    "phone": (("tel", "tel-national"), ("tel",), r"phone|mobile|\btel\b|telephone"),
    "first_name": (("given-name",), (), r"first.?name|given|fname|forename|vorname"),
    "last_name": (("family-name",), (), r"last.?name|surname|family|lname"),
    "full_name": (("name",), (), r"full.?name|^name$|your.?name|recipient"),
    "company": (("organization",), (), r"company|organi[sz]ation|business"),
    "address1": (("address-line1", "street-address"), (), r"address.?1|address.?line.?1|street|^address$|addr1|line1"),
    "address2": (("address-line2",), (), r"address.?2|line.?2|apartment|\bapt\b|suite|flat"),
    "city": (("address-level2",), (), r"city|town|locality|suburb"),
    "state": (("address-level1",), (), r"state|province|region|county"),
    "postal_code": (("postal-code",), (), r"zip|postal|post.?code|plz"),
    "country": (("country", "country-name"), (), r"country"),
}

# What each kind of fill looks for on the page.
KIND_KEYS = {
    "login": ("username", "password"),
    "signup": ("email", "new_password", "confirm_password"),
    "delivery": ("email", "phone", "first_name", "last_name", "full_name", "company", "address1", "address2",
                 "city", "state", "postal_code", "country"),
    "card": ("number", "cvv", "exp_month", "exp_year", "exp", "cardholder"),
}

# Marks the inputs it recognises with data-ghost-fill. Gets the wanted keys and the patterns above, never a value.
MARK_JS = r"""(wanted, fields) => {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  const seen = new Set(); const out = {};
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (el, doc) => { let t = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
      el.getAttribute('data-testid'), el.getAttribute('autocomplete')].join(' ');
    if (el.id) { const l = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t += ' ' + l.textContent; }
    const up = el.closest('label'); if (up) t += ' ' + up.textContent; return t.toLowerCase(); };
  const inputs = [];
  for (const doc of docs) for (const el of doc.querySelectorAll('input,select,textarea')) {
    el.removeAttribute('data-ghost-fill');
    const type = (el.type || '').toLowerCase();
    if (['hidden','submit','button','checkbox','radio','image','file','reset'].includes(type)) continue;
    if (el.disabled || el.readOnly || !visible(el)) continue;
    inputs.push([el, type, label(el, doc), (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/)]);
  }
  const passwords = inputs.filter(([el, type]) => type === 'password');
  for (const key of wanted) {
    const [tokens, types, words] = fields[key]; const re = new RegExp(words, 'i'); let hit = null;
    if (key === 'new_password') hit = passwords.find(([el]) => !seen.has(el));
    else if (key === 'confirm_password') hit = passwords.find(([el]) => !seen.has(el));
    else if (key === 'password') hit = passwords.find(([el, , , ac]) => ac.includes('current-password')) || passwords[0];
    if (!hit) hit = inputs.find(([el, , , ac]) => !seen.has(el) && tokens.some(t => ac.includes(t)));
    if (!hit && key !== 'password' && key !== 'new_password' && key !== 'confirm_password')
      hit = inputs.find(([el, type, text]) => !seen.has(el) && type !== 'password' &&
        ((types.length && types.includes(type)) || re.test(text)));
    if (hit && !seen.has(hit[0])) { seen.add(hit[0]); hit[0].setAttribute('data-ghost-fill', key);
      out[key] = hit[0].tagName.toLowerCase() === 'select' ? 'select' : 'input'; }
  }
  if (out.full_name && (out.first_name || out.last_name)) { for (const d of docs) { const e = d.querySelector('[data-ghost-fill="full_name"]'); if (e) e.removeAttribute('data-ghost-fill'); } delete out.full_name; }
  if (out.exp && (out.exp_month || out.exp_year)) { for (const d of docs) { const e = d.querySelector('[data-ghost-fill="exp"]'); if (e) e.removeAttribute('data-ghost-fill'); } delete out.exp; }
  return out;
}"""

FIND_JS = r"""(key) => { const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  for (const d of docs) { const el = d.querySelector('[data-ghost-fill="' + key + '"]'); if (el) return el; } return null; }"""

# Runs on the element: clears it and focuses it for typing.
PREPARE_JS = r"""function () { this.scrollIntoView({block: 'center'}); this.focus();
  if (this.select) this.select(); return document.activeElement === this || this.ownerDocument.activeElement === this; }"""
# True when the field now holds as many characters as were typed (formatting spaces, dashes and slashes ignored).
CHECK_JS = r"""function (n) { const v = String(this.value || '').replace(/[\s\-\/]/g, ''); return v.length === n; }"""
# Fallback when typing didn't land (some frameworks): the native setter plus the events a framework listens for.
SET_JS = r"""function (v) { const proto = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(this, v);
  this.dispatchEvent(new Event('input', {bubbles: true})); this.dispatchEvent(new Event('change', {bubbles: true}));
  this.dispatchEvent(new Event('blur', {bubbles: true})); return true; }"""
# A <select>: the option whose value or text matches (country codes or names, months as 3, 03 or March).
SELECT_JS = r"""function (v) { const want = String(v).trim().toLowerCase(); const num = parseInt(want, 10);
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const ok = (o) => { const a = String(o.value).trim().toLowerCase(), b = String(o.textContent).trim().toLowerCase();
    if (a === want || b === want) return true;
    if (!isNaN(num) && (parseInt(a, 10) === num || parseInt(b, 10) === num)) return true;
    if (!isNaN(num) && num >= 1 && num <= 12 && (b.startsWith(months[num - 1]))) return true;
    if (want.length === 4 && (a === want.slice(2) || b === want.slice(2))) return true;
    return want.length > 3 && b.startsWith(want); };
  const opt = Array.from(this.options).find(ok); if (!opt) return false;
  this.value = opt.value; this.dispatchEvent(new Event('input', {bubbles: true}));
  this.dispatchEvent(new Event('change', {bubbles: true})); return true; }"""
CLEAR_JS = r"""() => { const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  for (const d of docs) for (const el of d.querySelectorAll('[data-ghost-fill]')) el.removeAttribute('data-ghost-fill'); return true; }"""


class Cdp:
    """A small DevTools client over one page's WebSocket, with flattened child sessions for cross-site iframes."""

    def __init__(self, ws) -> None:
        self.ws = ws
        self.seq = 0
        self.waiting: dict[int, asyncio.Future] = {}
        self.frames: list[str] = []  # session ids of attached cross-site iframes
        self.reader = asyncio.create_task(self._read())

    async def _read(self) -> None:
        with contextlib.suppress(Exception):
            async for raw in self.ws:
                msg = json.loads(raw)
                if "id" in msg and msg["id"] in self.waiting:
                    fut = self.waiting.pop(msg["id"])
                    if not fut.done():
                        fut.set_result(msg)
                elif msg.get("method") == "Target.attachedToTarget":
                    info = (msg.get("params") or {}).get("targetInfo") or {}
                    if info.get("type") == "iframe":
                        self.frames.append(msg["params"]["sessionId"])
        for fut in self.waiting.values():
            if not fut.done():
                fut.set_exception(ConnectionError("The browser closed the page."))

    async def send(self, method: str, params: dict | None = None, session: str | None = None, timeout: float = 10) -> dict:
        self.seq += 1
        fut = asyncio.get_running_loop().create_future()
        self.waiting[self.seq] = fut
        frame: dict[str, Any] = {"id": self.seq, "method": method, "params": params or {}}
        if session:
            frame["sessionId"] = session
        await self.ws.send(json.dumps(frame))
        msg = await asyncio.wait_for(fut, timeout)
        if msg.get("error"):
            raise RuntimeError(str((msg["error"] or {}).get("message") or "DevTools error")[:120])
        return msg.get("result") or {}

    async def close(self) -> None:
        self.reader.cancel()
        with contextlib.suppress(Exception):
            await self.ws.close()


async def _call(cdp: Cdp, session: str | None, fn: str, *args) -> Any:
    """Run fn(...args) in the frame and return its JSON value."""
    expr = f"({fn})(...{json.dumps(list(args))})"
    res = await cdp.send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True}, session)
    return (res.get("result") or {}).get("value")


async def _on(cdp: Cdp, session: str | None, object_id: str, fn: str, *args) -> Any:
    res = await cdp.send("Runtime.callFunctionOn", {"objectId": object_id, "functionDeclaration": fn, "returnByValue": True,
                                                     "arguments": [{"value": a} for a in args]}, session)
    return (res.get("result") or {}).get("value")


async def _type_one(cdp: Cdp, session: str | None, key: str, value: str, tag: str) -> str:
    found = await cdp.send("Runtime.evaluate", {"expression": f"({FIND_JS})({json.dumps(key)})"}, session)
    object_id = (found.get("result") or {}).get("objectId")
    if not object_id:
        return FAILED
    if tag == "select":
        return FILLED if await _on(cdp, session, object_id, SELECT_JS, value) else FAILED
    expected = len("".join(c for c in value if c not in " -/"))
    await _on(cdp, session, object_id, PREPARE_JS)
    for target in dict.fromkeys((session, None)):  # the frame's own session first, then the page's
        with contextlib.suppress(RuntimeError, asyncio.TimeoutError):
            await cdp.send("Input.insertText", {"text": value}, target)
            if await _on(cdp, session, object_id, CHECK_JS, expected):
                return FILLED
            await _on(cdp, session, object_id, PREPARE_JS)
    await _on(cdp, session, object_id, SET_JS, value)
    return FILLED if await _on(cdp, session, object_id, CHECK_JS, expected) else FAILED


async def fill_page(ws_url: str, kind: str, values: dict[str, str], connect) -> dict[str, str]:
    """Type `values` into the page at ws_url. Returns {field: filled | failed | not on page} for the kind's fields
    that have a saved value. `connect` opens the WebSocket (takeover._connect)."""
    keys = [k for k in KIND_KEYS[kind] if values.get(k)]
    if kind == "signup" and values.get("new_password"):
        values = {**values, "confirm_password": values["new_password"]}
        keys = [*keys, "confirm_password"] if "confirm_password" not in keys else keys
    result = {k: MISSING for k in keys}
    if not keys:
        return result
    cdp = Cdp(await connect(ws_url))
    patterns = {k: [list(FIELDS[k][0]), list(FIELDS[k][1]), FIELDS[k][2]] for k in keys}
    try:
        with contextlib.suppress(RuntimeError, asyncio.TimeoutError):
            await cdp.send("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": False, "flatten": True})
            await asyncio.sleep(0.4)  # let cross-site frames attach
        for session in (None, *cdp.frames):
            todo = [k for k in keys if result[k] == MISSING]
            if not todo:
                break
            try:
                marked = await _call(cdp, session, MARK_JS, todo, patterns) or {}
            except (RuntimeError, asyncio.TimeoutError):
                continue
            for key in todo:
                if key in marked:
                    try:
                        result[key] = await _type_one(cdp, session, key, str(values[key]), marked[key])
                    except (RuntimeError, asyncio.TimeoutError, ConnectionError):
                        result[key] = FAILED
            with contextlib.suppress(Exception):
                await _call(cdp, session, CLEAR_JS)
    finally:
        await cdp.close()
    if kind == "card" and result.get("exp") == MISSING and result.get("exp_month") in (FILLED, FAILED):
        result.pop("exp")  # split month/year fields were used instead
    if kind == "card" and result.get("exp") in (FILLED, FAILED):
        for k in ("exp_month", "exp_year"):
            if result.get(k) == MISSING:
                result.pop(k)
    if kind == "delivery" and result.get("full_name") == MISSING and FILLED in (result.get("first_name"), result.get("last_name")):
        result.pop("full_name")
    if kind == "delivery" and result.get("full_name") == FILLED:
        for k in ("first_name", "last_name"):
            if result.get(k) == MISSING:
                result.pop(k)
    return result
