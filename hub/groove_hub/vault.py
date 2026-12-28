"""Ghost Bot Vault: the apps' front end to Hermes' own vault (saved logins, cards and contact info).

Hermes already keeps an encrypted vault per bot (profile) and gives bots a fill tool that types the saved value
into the page itself, only on the exact site a login belongs to, and never shows it to the model. Ghost Bot does not
store or encrypt anything itself; it adds:
  * one list for every bot, like Grok Bot: an item is added to each bot you pick (all of them by default) and
    removed from all of them together;
  * a short "hint" per item ("use for work purchases") kept in the hub's state, which bots see in their notes;
  * checks before anything reaches Hermes (card number, expiry, https address).

The apps never get a secret back: Hermes' list carries no secrets and `_public` drops anything that looks like one.
The RPC field names below came from reading Hermes on the PC (2026-11-17); confirm them there after an update.
"""
from __future__ import annotations

import asyncio
import re
from urllib.parse import urlsplit

from . import card_face
from .config import STATE
from .hermes import link

# Ghost Bot kind -> Hermes kind. The apps say Login / Card / Contact info, as Grok Bot does.
KINDS = {"login": "login", "card": "payment", "contact": "address"}
FROM_HERMES = {v: k for k, v in KINDS.items()}
SECRET_KEYS = re.compile(r"pass|card_number|^number$|cvc|cvv|secret|otp|totp|token|key|pin", re.I)
PUBLIC_KEYS = ("username", "identifier", "identifier_type", "email", "last4", "card_last4", "brand", "cardholder_name", "exp_month", "exp_year",
               "city", "country", "postal_code", "created_at", "updated_at", "last_used_at", "source")
MAX_HINT, MAX_FIELD = 200, 200
# Hermes refuses an address without a postcode, and these countries have none: shops there take 00000.
NO_POSTCODES = re.compile(r"(?:ae|uae|(?:the )?united arab emirates|qa|qatar|hk|hong kong)", re.I)
CALL_TIMEOUT = 30


class VaultError(ValueError):
    pass


# --------------------------------------------------------------------------- checks

def _clean(value, limit: int = MAX_FIELD) -> str:
    return re.sub(r"[\r\n\t]+", " ", str(value or "")).strip()[:limit]


def _luhn(number: str) -> bool:
    digits = [int(d) for d in number][::-1]
    return sum(d if i % 2 == 0 else (d * 2 - 9 if d * 2 > 9 else d * 2) for i, d in enumerate(digits)) % 10 == 0


def brand(number: str) -> str:
    return card_face.network(number)


def origin(value: str) -> str:
    """https://host[:port] from what Owner typed ("amazon.co.uk", "https://www.amazon.co.uk/ap/signin?...")."""
    text = _clean(value, 300)
    if not text:
        raise VaultError("Enter the website, for example amazon.co.uk.")
    if "://" not in text:
        text = "https://" + text
    parts = urlsplit(text)
    if parts.scheme != "https" or not parts.hostname or "." not in parts.hostname:
        raise VaultError("Use the website's https address, for example https://www.amazon.co.uk.")
    port = f":{parts.port}" if parts.port and parts.port != 443 else ""
    return f"https://{parts.hostname.lower()}{port}"


def build(body: dict) -> tuple[str, dict]:
    """Check what the app sent and turn it into Hermes' vault.add params. Raises VaultError with a plain reason."""
    kind = body.get("kind")
    if kind not in KINDS:
        raise VaultError("Choose Login, Card or Contact info.")
    given = body.get("secret") if isinstance(body.get("secret"), dict) else {}
    label = _clean(body.get("label"), 80)
    params: dict = {"kind": KINDS[kind]}
    if kind == "login":
        params["origin"] = origin(body.get("origin"))
        username, password = _clean(given.get("username"), 200), str(given.get("password") or "")
        if not username or not password.strip():
            raise VaultError("Enter the user name and the password.")
        # Hermes stores the sign-in name as an identifier with its type (checked on the PC, vault_store.add_item).
        kind_of = "email" if "@" in username else "phone" if re.fullmatch(r"\+?[\d\s()-]{6,}", username) else "username"
        params["secret"] = {"identifier_type": kind_of, "identifier": username, "password": password[:500]}
        # Optional authenticator key (the text under the QR code, or the otpauth:// link): bots then type the 2-step
        # code themselves when the site asks for it. Hermes checks and normalizes it.
        otp = re.sub(r"\s+", "", str(given.get("otp_secret") or ""))
        if otp:
            if not (otp.lower().startswith("otpauth://totp/") or re.fullmatch(r"[A-Za-z2-7=-]{16,128}", otp)):
                raise VaultError("The authenticator key is the code shown under the QR code (letters A-Z and digits 2-7).")
            params["secret"]["otp_secret"] = otp[:500]
        label = label or urlsplit(params["origin"]).hostname.removeprefix("www.")
    elif kind == "card":
        number = re.sub(r"[\s-]", "", str(given.get("card_number") or ""))
        if not re.fullmatch(r"\d{12,19}", number) or not _luhn(number):
            raise VaultError("That card number doesn't look right.")
        m = re.fullmatch(r"\s*(\d{1,2})\s*/\s*(\d{2}|\d{4})\s*", str(given.get("expiry") or ""))
        if not m or not 1 <= int(m.group(1)) <= 12:
            raise VaultError("Enter the expiry as MM/YY.")
        cvc = str(given.get("cvc") or "").strip()
        if not re.fullmatch(r"\d{3,4}", cvc):
            raise VaultError("The security code is 3 or 4 digits.")
        year = m.group(2) if len(m.group(2)) == 4 else f"20{m.group(2)}"
        params["secret"] = {"card_number": number, "cardholder_name": _clean(given.get("cardholder_name"), 80),
                            "exp_month": f"{int(m.group(1)):02d}", "exp_year": year, "cvc": cvc}
        postal = _clean(given.get("billing_postal_code"), 20)
        if postal:
            params["secret"]["billing_postal_code"] = postal
        # The last 4 digits go in the name, so two cards (or a card named after its holder) are told apart.
        label = label if number[-4:] in label else f"{label} •••• {number[-4:]}" if label else f"{brand(number)} •••• {number[-4:]}"
    else:
        fields = ("address_line1", "address_line2", "city", "state", "postal_code", "country")
        params["secret"] = {f: _clean(given.get(f)) for f in fields if _clean(given.get(f))}
        if not params["secret"].get("address_line1") or not params["secret"].get("country"):
            raise VaultError("Enter at least the street and the country.")
        if not params["secret"].get("city"):
            raise VaultError("Enter the city.")
        if not params["secret"].get("postal_code"):
            if not NO_POSTCODES.fullmatch(params["secret"]["country"]):
                raise VaultError("Enter the postcode.")
            params["secret"]["postal_code"] = "00000"
        label = label or "Home address"
    params["label"] = label
    return kind, params


# --------------------------------------------------------------------------- what the apps see

def _key(kind: str, label: str, site: str) -> str:
    return f"{kind}|{label.strip().lower()}|{site.strip().lower()}"


def _entries(listed) -> list[dict]:
    if isinstance(listed, dict):
        listed = next((listed[k] for k in ("items", "entries", "vault") if isinstance(listed.get(k), list)), [])
    return [e for e in listed if isinstance(e, dict)] if isinstance(listed, list) else []


def _public(entry: dict) -> dict:
    """One Hermes entry without anything secret: id, kind, label, site and harmless details (user name, last 4)."""
    flat = dict(entry)
    for nest in ("public", "meta", "metadata", "preview", "fields"):
        if isinstance(entry.get(nest), dict):
            flat = {**entry[nest], **flat}
    kind = FROM_HERMES.get(str(flat.get("kind") or flat.get("type") or ""), str(flat.get("kind") or ""))
    out = {"id": str(flat.get("id") or flat.get("item_id") or ""), "kind": kind,
           "label": _clean(flat.get("label") or flat.get("name"), 80),
           "origin": _clean(flat.get("origin") or flat.get("url") or flat.get("site"), 300)}
    for field in PUBLIC_KEYS:
        value = flat.get(field)
        if value not in (None, "") and not isinstance(value, (dict, list)) and not SECRET_KEYS.search(field):
            out[field] = value if isinstance(value, (int, float)) else _clean(value)
    if flat.get("has_otp") is True:  # only that a key is saved, never the key
        out["two_step"] = True
    if "last4" not in out and out.get("card_last4"):
        out["last4"] = out.pop("card_last4")
    if out.get("identifier") and not out.get("username"):
        out["username"] = out["identifier"]
    return out


async def _list_one(profile: str) -> list[dict]:
    return [_public(e) for e in _entries(await link(profile).call("vault.list", {}, timeout=CALL_TIMEOUT))]


def hints() -> dict:
    saved = STATE.get("vaultHints", {})
    return saved if isinstance(saved, dict) else {}


async def overview(profiles: list[str]) -> dict:
    """Every bot's vault merged into one list. An item saved on several bots shows once, with the bots that have it."""
    results = await asyncio.gather(*(_list_one(p) for p in profiles), return_exceptions=True)
    merged: dict[str, dict] = {}
    unreachable = []
    for profile, result in zip(profiles, results):
        if isinstance(result, Exception):
            unreachable.append({"profile": profile, "reason": f"{type(result).__name__}: {result}"[:200]})
            continue
        for entry in result:
            key = _key(entry["kind"], entry["label"], entry["origin"])
            row = merged.setdefault(key, {**entry, "key": key, "bots": [], "ids": {}})
            if profile not in row["bots"]:
                row["bots"].append(profile)
            row["ids"].setdefault(profile, []).append(entry["id"])  # the same item saved twice on one bot
    saved = hints()
    items = []
    for row in merged.values():
        row["hint"] = saved.get(row["key"], "")
        row.pop("id", None)
        items.append(row)
    items.sort(key=lambda r: (r["kind"], r["label"].lower(), r["origin"]))
    return {"items": card_face.group_cards(items, faces()), "unreachable": unreachable}


def faces() -> dict:
    """label_key -> what the card's front shows (network, last 4, expiry, name; bank and colour). Never a secret."""
    saved = STATE.get("vaultFaces", {})
    return saved if isinstance(saved, dict) else {}


def save_face(label: str, face: dict | None = None, style: dict | None = None) -> dict:
    """Keep a card's face (from the values when it is added, or read once by vault_worker "faces") and the bank
    and colour the owner picked. Only card_face.FACE_KEYS/STYLE_KEYS are kept."""
    key = card_face.label_key(label)
    if not key:
        return {}
    all_faces = dict(faces())
    row = dict(all_faces.get(key) or {})
    for k, v in (face or {}).items():
        if k in card_face.FACE_KEYS and v:
            row[k] = str(v)[:80]
    for k in card_face.STYLE_KEYS:
        if style is not None and k in style:
            if style[k]:
                row[k] = style[k]
            else:
                row.pop(k, None)
    all_faces[key] = row
    STATE.set("vaultFaces", all_faces)
    return row


def missing_faces(items: list[dict]) -> dict[str, str]:
    """Cards whose front isn't known yet (added before 8 Dec 2026 or by a bot): label_key -> a bot that has it."""
    return {card_face.label_key(r["label"]): r["bots"][0] for r in items
            if r.get("kind") == "card" and not r.get("last4") and r.get("bots")}


async def add(body: dict, profiles: list[str]) -> dict:
    """Save one item on each chosen bot (all of them when none are named). Returns which bots took it."""
    kind, params = build(body)
    requested = body.get("bots") or profiles
    if not isinstance(requested, list) or any(p not in profiles for p in requested):
        raise VaultError("A selected bot is no longer available. Reopen the Vault and choose again.")
    chosen = list(dict.fromkeys(requested))
    results = await asyncio.gather(*(link(p).call("vault.add", params, timeout=CALL_TIMEOUT) for p in chosen),
                                   return_exceptions=True)
    saved = [p for p, r in zip(chosen, results) if not isinstance(r, Exception)]
    # Gateway exceptions can quote their input. Only report the class on a write carrying secrets.
    failed = [{"profile": p, "reason": type(r).__name__} for p, r in zip(chosen, results) if isinstance(r, Exception)]
    if not saved:
        raise VaultError(f"Hermes did not save it: {failed[0]['reason'] if failed else 'no bots'}")
    key = _key(kind, params["label"], params.get("origin", ""))
    if kind == "card":
        save_face(params["label"], card_face.face(params["secret"]), card_face.style(body))
    if _clean(body.get("hint"), MAX_HINT):
        set_hint(key, body.get("hint"))  # adding a copy without a hint keeps the one already there
    return {"key": key, "label": params["label"], "kind": kind, "saved": saved, "failed": failed}


async def save_login(origin: str, username: str, password: str, profiles: list[str]) -> dict:
    """Save a login typed on a sign-in card. The same user on the same site takes the place of the copy that was there, or a
    bot would go on using the old password. A copy with a 2-step key stays, because the card has no field for that key."""
    before = await asyncio.gather(*(_list_one(p) for p in profiles), return_exceptions=True)
    out = await add({"kind": "login", "origin": origin, "secret": {"username": username, "password": password}}, profiles)
    old = [(p, e["id"]) for p, rows in zip(profiles, before) if p in out["saved"] and not isinstance(rows, Exception) for e in rows
           if e["kind"] == "login" and e["origin"] == origin and e.get("username", "").casefold() == username.casefold() and not e.get("two_step")]
    await asyncio.gather(*(link(p).call("vault.remove", {"id": i}, timeout=CALL_TIMEOUT) for p, i in old), return_exceptions=True)
    return out


def set_hint(key: str, hint) -> str:
    text = _clean(hint, MAX_HINT)
    saved = dict(hints())
    if text:
        saved[key] = text
    else:
        saved.pop(key, None)
    STATE.set("vaultHints", saved)
    return text


async def remove(key: str, profiles: list[str]) -> dict:
    """Remove the item from every bot that has it."""
    view = await overview(profiles)
    row = next((r for r in view["items"] if r["key"] == key), None)
    site = None
    if row is None:  # one checkout a card was allowed on (card_face.group_cards)
        main = next((r for r in view["items"] for s in r.get("sites") or [] if s["key"] == key), None)
        site = next((s for s in (main or {}).get("sites") or [] if s["key"] == key), None)
        if site is None:
            raise KeyError(key)
        row = {**main, "ids": site.get("ids") or {}, "label": f"{main['label']} on {site['origin']}"}
    pairs = [(p, i) for p, ids in row["ids"].items() for i in ids]
    results = await asyncio.gather(*(link(p).call("vault.remove", {"id": i}, timeout=CALL_TIMEOUT) for p, i in pairs),
                                   return_exceptions=True)
    failed = [{"profile": p, "reason": str(r)[:200]} for (p, _), r in zip(pairs, results) if isinstance(r, Exception)]
    if not failed and site is None:
        set_hint(key, "")  # keep the hint while any copy is left
        if row["kind"] == "card":
            all_faces = dict(faces())
            if all_faces.pop(card_face.label_key(row["label"]), None) is not None:
                STATE.set("vaultFaces", all_faces)
    removed = sorted({p for (p, _), r in zip(pairs, results) if not isinstance(r, Exception)})
    return {"label": row["label"], "kind": row["kind"], "removed": len(removed), "failed": failed}


def notes_text(items: list[dict]) -> str:
    """What bots read in their notes: names, sites and hints only, never a secret."""
    if not items:
        return "Nothing is saved in the vault yet."
    lines = []
    for row in items[:40]:
        where = f" ({row['origin']})" if row.get("origin") else ""
        card = f" [{row.get('brand') or 'card'} ending {row['last4']}]" if row.get("last4") else ""
        hint = f": {row['hint']}" if row.get("hint") else ""
        lines.append(f"- {row['kind']} \"{row['label']}\"{card}{where}{hint}")
    return "\n".join(lines)
