"""Hard checks on what an answer tells the owner to buy (KHA-134): each one passes, fails or stays unknown, with its evidence.

Code does all of it except reading whether a line proves a must-have: there the model names the line, and code checks that
the line exists and that its page is about that exact model."""
from __future__ import annotations

import re

from . import shop, web

PASS, FAIL, UNKNOWN = "pass", "fail", "unknown"
AT_CHECKOUT = re.compile(r"(?:delivery|shipping|postage)[^.|]{0,60}checkout|checkout[^.|]{0,60}(?:delivery|shipping)", re.I)
SIZE = re.compile(r"\b(\d+(?:[.,]\d+)?)\s*(ml|l|litres?|liters?|kg|g|oz|cm|mm|w|inch|in|\")(?![\w])", re.I)
UNITS = {"litre": "l", "litres": "l", "liter": "l", "liters": "l", "inch": "in", '"': "in"}


def codes(model: str) -> set[str]:
    """The parts of a model's name that tell it from its sisters: anything with a digit ("hx3671/14" -> {"hx3671", "14"})."""
    plain = SIZE.sub(" ", model)
    return {w for w in re.findall(r"[a-z0-9]+", plain.lower()) if re.search(r"\d", w)}


def sizes(text: str) -> set[tuple[float, str]]:
    return {(float(n.replace(",", ".")), UNITS.get(u.lower(), u.lower())) for n, u in SIZE.findall(text)}


def squeeze(text: str) -> str:
    """Letters and digits only, so "WH-CH720N", "WH CH720N" and "whch720n" are one."""
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def same_model(name: str, maker: str, model: str) -> bool:
    """A product or page title names this maker and exactly this model, however it is spaced."""
    has, words = set(re.findall(r"[^\W_]+", name.lower())), re.findall(r"[^\W_]+", model.lower())
    flat = squeeze(name)
    if maker and squeeze(maker) not in flat:
        return False
    whole = squeeze(model)
    if whole and re.search(rf"{re.escape(whole)}(?!\d)", flat):
        return not _longer(name, model)
    left = [w for w in words if w not in has]
    return not any(re.search(r"\d", w) for w in left) and len(left) * 3 <= len(words) and bool(words) and not _longer(name, model)


SISTER = ("pro", "plus", "max", "mini", "lite", "ultra", "xl", "xxl", "se", "kids", "junior")


def _longer(name: str, model: str) -> bool:
    """The name continues the model with a word that makes it another one ("Space One" -> "Space One Pro")."""
    end = re.findall(r"[^\W_]+", model.lower())
    has = re.findall(r"[^\W_]+", name.lower())
    if not end:
        return False
    return any(has[i] == end[-1] and i + 1 < len(has) and has[i + 1] in SISTER and has[i + 1] not in end for i in range(len(has)))


def row(name: str, result: str, evidence: str = "", url: str = "") -> dict:
    return {"check": name, "result": result, "evidence": evidence[:300], "url": url}


def confirmed(offer: dict, maker: str, model: str, size: str = "", same: bool = False) -> bool:
    """The shop's own page was read and gives this exact model, in stock, at one clear price."""
    return not offer.get("via") and all(r["result"] == PASS for r in (exact(offer, maker, model, size, same), stock(offer), price(offer)))


def exact(offer: dict, maker: str, model: str, size: str = "", same: bool = False) -> dict:
    """The shop's product is this maker's model, in this size; same = its maker's number already proved the model."""
    names = [offer["name"], *(f"{offer['name']} {v['name']}" for v in offer.get("versions") or [] if v.get("stock") not in shop.GONE)]
    if not same and not same_model(f"{offer.get('brand') or ''} {offer['name']}", maker, model):
        return row("exact model", FAIL, f"the shop sells \"{offer['name']}\"", offer["url"])
    want = sizes(size)
    if want and not any(want <= sizes(n) for n in names):
        other = sizes(offer["name"])
        same_unit = {u for _, u in want} & {u for _, u in other}
        return row("exact model", FAIL if same_unit else UNKNOWN, f"size {size} is not named: \"{offer['name']}\"", offer["url"])
    return row("exact model", PASS, offer["name"], offer["url"])


def stock(offer: dict) -> dict:
    said, note = offer.get("stock") or "", offer.get("note") or ""
    if note:
        return row("in stock", FAIL, f"the page says \"{note}\"", offer["url"])
    if said.startswith("in stock"):
        return row("in stock", PASS, said, offer["url"])
    return row("in stock", FAIL if said else UNKNOWN, said or "the shop does not state it", offer["url"])


def total(offer: dict, budget: float | None, delivery: float | None, answer: str = "") -> dict:
    """The price with delivery is within the budget. An unknown delivery cost is fine only when the answer says so."""
    price = offer.get("price")
    if price is None:
        return row("delivered total", UNKNOWN, offer.get("unsure") or "no price", offer["url"])
    if not budget:
        return row("delivered total", PASS, f"{price:.2f}, no budget given", offer["url"])
    if price > budget:
        return row("delivered total", FAIL, f"{price:.2f} is over {budget:g}", offer["url"])
    if delivery is not None:
        whole = price + delivery
        return row("delivered total", PASS if whole <= budget else FAIL, f"{price:.2f} + {delivery:.2f} = {whole:.2f} of {budget:g}", offer["url"])
    told = bool(AT_CHECKOUT.search(answer))
    return row("delivered total", PASS if told else UNKNOWN, f"{price:.2f} of {budget:g}, delivery cost not found" + (", the answer says it shows at checkout" if told else ""), offer["url"])


def price(offer: dict, stated: float | None = None) -> dict:
    """The shop's data, the shop's page and the answer give one price."""
    now = offer.get("price")
    if offer.get("agrees") is False or now is None:
        return row("price", FAIL, offer.get("unsure") or "no price on the page", offer["url"])
    if stated is not None and abs(stated - now) > 0.02 * now:
        club = offer.get("member")
        return row("price", FAIL, f"the answer says {stated:.2f}, the shop {now:.2f}" + (f" ({club:.2f} only for members)" if club else ""), offer["url"])
    return row("price", PASS if offer.get("agrees") else UNKNOWN, f"{now:.2f}" + ("" if offer.get("agrees") else ", only one source for it"), offer["url"])


def tested(facts: list[dict], maker: str, model: str) -> dict:
    """Somebody who doesn't sell it has tested this exact model."""
    for f in facts:
        if f.get("source") in ("test", "owners") and same_model(f"{f.get('about', '')} {f['quote']}", maker, model):
            if f["source"] == "test":
                return row("independent test", PASS, f["quote"], f["url"])
    return row("independent test", UNKNOWN, "no independent test of this exact model found")


def must(name: str, verdict: str, fact: dict | None, maker: str, model: str) -> dict:
    """What the model read about a must-have, kept only when its line is from a page about this exact model."""
    label = f"must-have: {name}"
    if verdict not in ("yes", "no") or not fact:
        return row(label, UNKNOWN, "no line settles it")
    if not same_model(f"{fact.get('about', '')} {fact['quote']} {web.site(fact['url'])}", maker, model):
        return row(label, UNKNOWN, f"the line is about \"{fact.get('about', '')[:80]}\"", fact["url"])
    return row(label, PASS if verdict == "yes" else FAIL, fact["quote"], fact["url"])


def refills(needed: bool, found: list[dict]) -> dict | None:
    """The part it keeps needing, that fits it, with a price."""
    if not needed:
        return None
    priced = [c for c in found if c.get("price") and c.get("agrees") is not False]
    return row("refills", PASS, shop.line(priced[0]), priced[0]["url"]) if priced else row("refills", UNKNOWN, "no refill with a price found")


def worst(rows: list[dict]) -> str:
    got = {r["result"] for r in rows}
    return FAIL if FAIL in got else UNKNOWN if UNKNOWN in got else PASS


def table(rows: list[dict]) -> str:
    return "\n".join(f"- {r['check']}: {r['result']}" + (f" ({r['evidence'][:160]})" if r["evidence"] else "") for r in rows)
