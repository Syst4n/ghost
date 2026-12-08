"""Card fronts and the folding of a card's site copies (card_face.py). Stdlib only; test numbers, never real cards."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import card_face  # noqa: E402

NETWORKS = [("4242424242424242", "Visa"), ("5555555555554444", "Mastercard"), ("2223003122003222", "Mastercard"),
            ("378282246310005", "American Express"), ("6011111111111117", "Discover"), ("3566002020360505", "JCB"),
            ("6200000000000005", "UnionPay"), ("36227206271667", "Diners Club"), ("6759649826438453", "Maestro"),
            ("9999999999999995", "Card")]


def main() -> int:
    bad = [f"{n}: {card_face.network(n)} != {want}" for n, want in NETWORKS if card_face.network(n) != want]
    secret = {"card_number": "4242424242424242", "cvc": "123", "exp_month": "7", "exp_year": "29",
              "cardholder_name": " Test  Person ", "billing_postal_code": "00000"}
    face = card_face.face(secret)
    if face != {"brand": "Visa", "last4": "4242", "exp_month": "07", "exp_year": "2029", "cardholder_name": "Test Person"}:
        bad.append(f"face: {face}")
    text = json.dumps(face)
    if "424242424242" in text or "123" in text or "00000" in text:
        bad.append("face leaks a secret")
    if card_face.style({"bank": "examplebank.com", "color": "aqua"}) != {"bank": "examplebank.com", "color": "aqua"}:
        bad.append("style")
    if card_face.style({"color": "url(javascript:1)"}) != {}:
        bad.append("style accepts any colour")
    rows = [
        {"kind": "card", "label": "Test Person •••• 4242", "origin": "", "key": "card|test person •••• 4242|", "bots": ["a", "b"], "ids": {"a": ["1"], "b": ["2"]}},
        {"kind": "card", "label": "Test Person •••• 4242", "origin": "https://shop.example", "key": "card|test person •••• 4242|https://shop.example", "bots": ["a"], "ids": {"a": ["3"]}},
        {"kind": "card", "label": "Orphan", "origin": "https://pay.example", "key": "card|orphan|https://pay.example", "bots": ["a"], "ids": {"a": ["4"]}},
        {"kind": "login", "label": "example.com", "origin": "https://example.com", "key": "login|example.com|https://example.com", "bots": ["a"], "ids": {"a": ["5"]}},
    ]
    out = card_face.group_cards(rows, {"test person •••• 4242": {"brand": "Visa", "last4": "4242", "color": "aqua"}})
    cards = [r for r in out if r["kind"] == "card"]
    main_card = next(r for r in cards if r["label"].startswith("Test"))
    if len(out) != 3 or len(cards) != 2:
        bad.append(f"grouping: {[r['key'] for r in out]}")
    if [s["origin"] for s in main_card["sites"]] != ["https://shop.example"] or main_card["ids"]["a"] != ["1", "3"]:
        bad.append(f"site copy: {main_card}")
    if main_card.get("last4") != "4242" or main_card.get("color") != "aqua":
        bad.append("face not added")
    for line in bad:
        print("FAIL", line)
    print(f"card_face: {len(NETWORKS) + 6 - len(bad)} ok, {len(bad)} failed")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
