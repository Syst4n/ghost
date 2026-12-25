"""Which amounts of money on a shop page are what the product costs, and which are something else (KHA-134).

A page is full of amounts: the minimum spend of a promotion, the old price, a monthly rate, the price for club members,
the free delivery limit. Each line is judged by the words around its amount, in the languages shops use."""
from __future__ import annotations

import re

MONEY = re.compile(r"(?P<a>[€$£]|\b(?:eur|usd|gbp|pln|kr)\b)\s*(?P<n1>\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?!\d)"
                   r"|(?<![\d.,])(?P<n2>\d{1,3}(?:[ .]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?P<b>[€$£]|zł|\b(?:eur|usd|gbp|pln|kr|sek)\b)", re.I)
SIGNS = {"€": "EUR", "$": "USD", "£": "GBP", "zł": "PLN", "kr": "SEK"}
SPLIT_CENTS = re.compile(r"(?<![\d.,])(\d{1,4}) (\d{2})(?=\s*(?:[€$£]|zł|eur\b|usd\b|gbp\b|pln\b))", re.I)  # "119 99 €": cents in small print

# spending, saving and delivery conditions: the amount belongs to an offer, not to the product
CONDITION = re.compile(r"^\s*\+|krepšeli(?:ui|o)|(?:cart|basket)s? (?:over|above|from|of)|protection|\bfee\b|perkant|bent už|apsipirk|užsakym|sutaup|taupo|dovan|kod[aąu]|nemokam|pristat|"
                       r"\bspend|\bsave|\bsaving|orders? (?:over|above|from)|purchases? (?:over|above|from)|minimum|\bfree\b|deliver|shipping|gift|cashback|voucher|coupon|\bcode\b|"
                       r"mindest|einkauf|sparen|gespart|versand|liefer|gutschein|gratis|kostenlos|livraison|dès|achat|économi|envío|compra|ahorr|spedizion|risparmi|"
                       r"zakup|dostaw|wysył|oszczęd|darmow|piegād|pirkum|ietaup|tarne|toimit|leverans|verzend|bespaar", re.I)
OLD = re.compile(r"įprasta|ankstesn|sena(?:oji)? kaina|be nuolaidos|mažiausia|žemiausia|per 30|\bwas\b|\brrp\b|\bmsrp\b|\bpvp[rc]?\b|list price|regular price|lowest price|30[- ]day|"
                 r"\bbuvo\b|\buvp\b|statt|bisher|niedrigster|ancien|barré|precio anterior|prezzo precedente|regularna|najniższa|poprzedni", re.I)
RATE = re.compile(r"/\s*(?:m[eėo]n|mo\b|month|mies|kg|g\b|l\b|100|vnt|pc|unit|st(?:ück|k)?\b|m²)|\bper (?:month|kg|100|litre|unit)|monatlich|mėnes|išsimokėtin|lizing|"
                  r"už (?:1 )?(?:kg|vnt|100|l\b)|\b\d{1,2}\s*[x×]\s*(?=[€$£]?\s*\d)|rat[ay]\b|installment|klarna", re.I)
NO_TAX = re.compile(r"be pvm|(?:ex(?:cl)?|without|before)\.?\s*(?:vat|tax|btw|tva|gst)|(?:zzgl|ohne|exkl)\.?\s*(?:mwst|ust)|\bnetto\b|sin iva|hors taxe|\bht\b|senza iva|iva esclusa|bez (?:vat|pvn)|km-ta", re.I)
CURRENT = re.compile(r"(?:current price is|dabartinė kaina(?: yra)?|aktueller preis ist|precio actual es|prix actuel est|aktualna cena wynosi|prezzo attuale è)\s*:?", re.I)  # read aloud next to the old price
CLOSE = 0.02  # data and page may differ by rounding
MEMBER = re.compile(r"lojal|\bklub|\bnariams|\bnarių|su kortele|\bmembers?\b|\bclub\b|loyalty|with (?:a )?card|\bprime\b|kundenkarte|mitglied|fidélité|\bsocio|\bsocios|\bz kartą|klubow|kliendi|klienta karte", re.I)
LONGEST = 90  # a longer line is a sentence, not a price tag
OTHER_WORDS = 8


def amount(value) -> float | None:
    raw = re.sub(r"[^\d.,]", "", str(value if value is not None else ""))
    if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", raw) and not re.fullmatch(r"\d{1,3}\.\d{3}", raw):
        raw = re.sub(r"[.,]", "", raw)
    head, sep, tail = raw.replace(",", ".").rpartition(".")
    try:
        return round(float(f"{head.replace('.', '')}.{tail}" if sep else raw), 2)
    except ValueError:
        return None


def money(text: str) -> list[tuple[float, str]]:
    """Every amount in a text, whatever it is for."""
    out = []
    for m in MONEY.finditer(SPLIT_CENTS.sub(r"\1,\2", text.replace("\u00a0", " ").replace("\u202f", " "))):
        n, sign = amount(m["n1"] or m["n2"]), (m["a"] or m["b"]).lower()
        if n:
            out.append((n, SIGNS.get(sign, sign.upper())))
    return out


def _tag(text: str) -> bool:
    return len(text) <= LONGEST and len(re.findall(r"[^\W\d_]{2,}", MONEY.sub(" ", text))) <= OTHER_WORDS


def normal(text: str) -> list[tuple[float, str]]:
    """The amounts of a line that can be the price anyone pays for the product."""
    if said := CURRENT.search(text):
        return money(text[said.end():])[:1]
    if not _tag(text) or NO_TAX.search(text) or CONDITION.search(text) or OLD.search(text) or RATE.search(text) or MEMBER.search(text):
        return []
    return money(text)


def member(text: str) -> list[tuple[float, str]]:
    """The amounts of a line that only members, card holders or subscribers pay."""
    return money(text) if len(text) <= LONGEST and MEMBER.search(text) and not CONDITION.search(text) else []


def judge(data: list[float], rows: list[str]) -> dict:
    """What the price is, from the shop's data (one amount per version, the main one first) and the lines right after the product's name.

    {price, member, agrees, unsure}: agrees True = both say it, None = only one of them could be read. On a conflict price is None."""
    shown = [n for r in rows for n, _ in normal(r)]
    clubs = [n for r in rows for n, _ in member(r)]
    club = min(clubs) if clubs else None
    main = data[0] if data else None
    if main is None:
        return {"price": _current(shown), "member": club, "agrees": None, "unsure": ""}
    if not shown:
        return {"price": main, "member": club, "agrees": None, "unsure": ""}
    if shows(main, rows):
        return {"price": main, "member": club if club and club < main else None, "agrees": True, "unsure": ""}
    now = _current(shown)
    if now in data:  # the page shows another version than the data starts with
        return {"price": now, "member": club, "agrees": True, "unsure": ""}
    if abs(main - now) <= CLOSE * now:
        return {"price": max(main, now), "member": club, "agrees": True, "unsure": ""}
    if main < now and (main == club or any(MEMBER.search(r) for r in rows if len(r) <= LONGEST)):
        return {"price": now, "member": main, "agrees": True, "unsure": ""}
    return {"price": None, "member": None, "agrees": False, "unsure": f"the shop's data says {main:.2f} and its page shows {now:.2f}"}


def _current(shown: list[float]) -> float | None:
    """The first price, or the lower one right after it when that is its sale price."""
    if not shown:
        return None
    pair = shown[:2]
    return min(pair) if min(pair) > max(pair) * 0.4 else pair[0]


def shows(value: float, rows: list[str]) -> bool:
    """True when a line gives this as a price. Whole and cents may run together ("3999 €", "39 . 99 €") because the page sets them in separate elements."""
    if any(value == n for r in rows for n, _ in normal(r)):
        return True
    whole, cents = f"{value:.2f}".split(".")
    look = re.compile(rf"(?<!\d){whole}\s*[.,]?\s*{cents}(?!\d)")
    return any(look.search(r) for r in rows if _tag(r) and not CONDITION.search(r) and not MEMBER.search(r) and not OLD.search(r))
