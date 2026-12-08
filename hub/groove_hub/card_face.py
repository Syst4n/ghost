"""What a saved card looks like in the Vault, without its secrets (stdlib only, used by vault.py and vault_worker.py).

Hermes keeps a payment item fully encrypted: its list gives only id, label and site, so the Vault showed three rows
called by the cardholder's name with nothing to tell them apart (Owner, 8 Dec 2026). A card's "face" is what any wallet
prints on the front: the network (Visa, Mastercard...), the last 4 digits, the expiry and the name on the card, plus
the bank and colour the owner picks. Never the number, the security code or the postcode.

`bot pay` also adds a copy of the card bound to each checkout it was allowed on (vault_worker "bind"). Those copies
were listed as cards of their own; `group_cards` folds them under the card they came from as "used on" sites.
"""
from __future__ import annotations

import re

# Issuer number ranges (public, ISO/IEC 7812). Longest match wins; unknown numbers are just "Card".
_NETWORKS = (
    ("American Express", r"3[47]"),
    ("Diners Club", r"3(?:0[0-5]|[689])"),
    ("JCB", r"35(?:2[89]|[3-8])"),
    ("UnionPay", r"62"),
    ("Discover", r"6(?:011|4[4-9]|5)"),
    ("Maestro", r"(?:5[06-8]|6[37])"),
    ("Mastercard", r"(?:5[1-5]|2(?:2[2-9]|[3-6]|7[01]|720))"),
    ("Visa", r"4"),
)
# The colours a card can have in the Vault (name -> hex). The apps show the same list.
COLORS = {"graphite": "#2b2b30", "black": "#0b0b0c", "blue": "#1f4fd1", "navy": "#14274e", "green": "#0f6b4b",
          "aqua": "#0e9fb0", "purple": "#5b3fd6", "red": "#b3261e", "gold": "#a9822f", "silver": "#8d9299",
          "pink": "#c2417f", "orange": "#d4691c"}
FACE_KEYS = ("brand", "last4", "exp_month", "exp_year", "cardholder_name")
STYLE_KEYS = ("bank", "color")


def network(number: str) -> str:
    n = re.sub(r"\D", "", str(number or ""))
    for name, pattern in _NETWORKS:
        if re.match(pattern, n):
            return name
    return "Card"


def face(secret: dict) -> dict:
    """The printable front of a card from its saved values. Only these keys ever leave: FACE_KEYS."""
    number = re.sub(r"\D", "", str((secret or {}).get("card_number") or ""))
    out: dict = {}
    if len(number) >= 12:
        out["brand"], out["last4"] = network(number), number[-4:]
    month = re.sub(r"\D", "", str(secret.get("exp_month") or ""))
    year = re.sub(r"\D", "", str(secret.get("exp_year") or ""))
    if month and 1 <= int(month) <= 12:
        out["exp_month"] = f"{int(month):02d}"
    if len(year) in (2, 4):
        out["exp_year"] = year if len(year) == 4 else f"20{year}"
    name = re.sub(r"\s+", " ", str(secret.get("cardholder_name") or "")).strip()[:80]
    if name:
        out["cardholder_name"] = name
    return out


def style(body: dict) -> dict:
    """The owner's own touches: the bank (a name or its website, for the logo) and a colour from COLORS."""
    out = {}
    bank = re.sub(r"[\r\n\t]+", " ", str((body or {}).get("bank") or "")).strip()[:60]
    if bank:
        out["bank"] = bank
    color = str((body or {}).get("color") or "").strip().lower()
    if color in COLORS:
        out["color"] = color
    return out


def label_key(label: str) -> str:
    return str(label or "").strip().lower()


def group_cards(items: list[dict], faces: dict) -> list[dict]:
    """Fold the site-bound copies of a card into the card itself and add each card's face.

    ``items`` are the merged Vault rows (kind, label, origin, key, bots, ids). A card row with an origin whose label
    matches a card without one is a copy `bot pay` made for that checkout: it moves to the main card's ``sites``
    (with its own key and ids, so it can be removed alone) and its ids join the card's, so removing the card removes
    every copy. A copy whose main card is gone stays a card of its own. ``faces`` maps label_key -> face/style."""
    cards = [r for r in items if r.get("kind") == "card"]
    mains = {label_key(r["label"]): r for r in cards if not r.get("origin")}
    out = []
    for row in items:
        if row.get("kind") != "card":
            out.append(row)
            continue
        main = mains.get(label_key(row["label"]))
        if row.get("origin") and main is not None:
            main.setdefault("sites", []).append({"origin": row["origin"], "key": row["key"], "bots": row.get("bots", []),
                                                 "ids": row.get("ids") or {}})
            for profile, ids in (row.get("ids") or {}).items():
                main.setdefault("ids", {}).setdefault(profile, [])
                main["ids"][profile] = main["ids"][profile] + [i for i in ids if i not in main["ids"][profile]]
            continue
        out.append(row)
    for row in out:
        if row.get("kind") == "card":
            saved = faces.get(label_key(row["label"])) or {}
            for k in FACE_KEYS + STYLE_KEYS:
                if saved.get(k) and not row.get(k):
                    row[k] = saved[k]
            row.setdefault("sites", [])
            row["sites"].sort(key=lambda s: s["origin"])
    return out
