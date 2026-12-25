"""What a shop's page visibly says about stock and delivery time (KHA-134).

Shops' hidden product data says "in stock" for anything that can be ordered, so only lines a visitor sees count here."""
from __future__ import annotations

import re
from urllib.parse import urljoin

from . import shop, web

ABOVE, BELOW = 16, 40   # lines around the product's name where its own stock and buy button stand
LONGEST = 170
BUY = re.compile(r"add to (?:cart|basket|bag|trolley)|buy now|(?:į|i) krep[sš]el[iį]|\bpirkti\b|in den (?:warenkorb|einkaufswagen)|jetzt kaufen|ajouter au panier|acheter|(?:añadir|agregar) (?:al carrito|a la cesta)|\bcomprar\b|aggiungi al carrello|"
                 r"do koszyka|kup teraz|lägg i varukorg|läg i kurv|tilføj til kurv|lisa (?:ost)?korvi|lisää ostoskoriin|(?:pievienot|ielikt|likt) groz|in winkelwagen|do košíku|do košíka|kosárba", re.I)
OUT = re.compile(r"/(?:out|go|goto|ex|exit|redirect|click|visit|jump)/|[?&](?:url|redirect|target)=http", re.I)  # a comparison's "buy" leads to the shop that sells it
NO_ORDERS = re.compile(r"(?:užsakym\w+|orders?|bestellung\w*|commandes?|pedidos?)\b.{0,60}\b(?:nepriimam|not accepted|not possible|nicht möglich|impossible)|prekių nėra|no longer available|nebeprekiaujam|nicht mehr (?:verfügbar|lieferbar)|n'est plus disponible|ya no está disponible", re.I)
NAV = re.compile(r"peržiūrėti|view|tuščias|yra \d|\(\d*\)|\b0\b", re.I)
HERE = re.compile(r"\bin stock\b|\blow stock\b|\bonly \d+ left\b|\b\d+ left\b|(?:yra|turime|prieinamumas:?) sandėlyje|sandėlyje(?: yra)?:? ?>? ?[1-9]|turime vietoje|^\W*turime\W*$|\b(?:likutis|liko):? ?[1-9]|mažiau nei \d+ prieinam|auf lager|sofort (?:lieferbar|verfügbar)|\ben stock\b|"
                  r"\bin magazzino\b|na stanie|w magazynie|ir noliktavā|laos olemas|varastossa|\bi lager\b|\bpå lager\b|op voorraad|skladem", re.I)
NOT_HERE = re.compile(r"\b(?:not|isn't|no longer|when|once|back|external|supplier'?s?|EU) (?:\w+ )?in stock|nicht (?:mehr )?auf lager|pas en stock|sin stock|ei varastossa|ej i lager|ikke på lager|niet op voorraad|\bif in stock", re.I)
ON_ORDER = re.compile(r"galima užsisakyti|užsakoma prekė|pagal užsakymą|available (?:to|on) order|made to order|back-?order|pre-?order|on request|auf bestellung|vorbestell|sur commande|bajo pedido|na zamówienie", re.I)
DAYS = re.compile(r"(?<![\d.,])(\d{1,3}(?:\s*(?:[-–‑—]|to|iki|bis|à)\s*\d{1,3})?)\s*(d\. ?d\.|w\. ?d\.|(?:business|working) days?|darbo dien\w*|werktag\w*|arbeitstag\w*|jours ouvr\w+|días (?:hábiles|laborables)|dni robocz\w+|days?|dien\w*|tag(?:e|en)?|jours?|días?|dni)(?!\w)", re.I)
WORKING = re.compile(r"d\. ?d|w\. ?d|business|working|darbo|werktag|arbeitstag|ouvr|hábil|laborab|robocz", re.I)
ELSE = re.compile(r"grąžin|return|refund|rückgab|retour|devol|zwrot|garant|warrant|money back|lizing|mėn|kaina per|price|kainos? per|lowest|mažiausia|niedrigst|trial", re.I)
ARRIVES = re.compile(shop.DELIVERY.pattern + r"|paruoš|prieinam|dispatch|ships?\b|išsiun|gauk|siunt|arriv|availab|ready|versand", re.I)


def _places(page: shop.Page) -> list[int]:
    """The lines with the product's name: its heading, and a repeat of it in a bar with the buy button."""
    names = {shop._once(" ".join(page.h1.split())), " ".join(page.h1.split())} - {""}
    at = [i for i, (t, _) in enumerate(page.rows) if t in names and i not in page.unseen]
    if not at and page.h1:  # a heading in several pieces: the place of its last piece
        piece = " ".join(page.h1.split())
        at = [i for i, (t, _) in enumerate(page.rows) if len(t) >= 8 and piece.endswith(t) and i not in page.unseen]
    if not any(_button(page, k) for i in at for k in range(i, min(i + BELOW, len(page.rows)))):
        at += [i for i in range(len(page.rows)) if _button(page, i)][:1]
    return at


def _next(text: str) -> bool:
    """A heading over other products; "recommended retail price" is none."""
    return len(text) < 60 and bool(shop.OTHERS.search(text)) and not re.search(r"kaina|price|preis|prix|precio|dyd[iį]|\bsize|größe|taille|talla|\d", text, re.I)


def _button(page: shop.Page, i: int) -> bool:
    text = page.rows[i][0]
    return len(text) < 45 and i not in page.unseen and i not in page.off and bool(BUY.search(text)) and not NAV.search(text)


def _lines(page: shop.Page) -> list[int]:
    """The product's own lines: those after its name first, then the few above it, never the next products'."""
    after, before = [], []
    for at in _places(page):
        for i in range(at, min(at + BELOW, len(page.rows))):
            if i > at + 1 and _next(page.rows[i][0]):
                break
            after.append(i)
        for i in range(at - 1, max(at - ABOVE, 0) - 1, -1):
            if _next(page.rows[i][0]):
                break
            before.insert(0, i)
    return [i for i in dict.fromkeys((*after, *before)) if i not in page.unseen]


def _lead(rows: list[str]) -> tuple[str, bool] | None:
    for text in rows:
        for m in DAYS.finditer(text):
            if ARRIVES.search(text) and not ELSE.search(text):
                return re.sub(r"\s*(?:[-–‑—]|to|iki|bis|à)\s*", "–", m[1]), bool(WORKING.search(m[2]))
    return None


def leads_out(raw: str, url: str) -> bool:
    """A comparison or deals page: its buy buttons go to other sites."""
    page = shop.Page(raw)
    to = [urljoin(url, page.rows[i][1]) for i in _lines(page) if page.rows[i][1] and _button(page, i)]
    return any(OUT.search(t) or t.startswith("http") and web.site(t) != web.site(url) for t in to)


def stock(raw: str) -> dict:
    """{shown: "in" | "order" | "sold" | "", lead: ("3–10", working days?) or None}, from the lines a visitor sees."""
    page = shop.Page(raw)
    at = _lines(page)
    rows = [page.rows[i][0][:LONGEST] for i in at]
    here = any(HERE.search(r) and not NOT_HERE.search(r) for r in rows)
    closed = any(NO_ORDERS.search(r) for r in rows)
    none = closed or any(shop.NONE_LEFT.search(r) and not re.search(r"personali[sz]", r, re.I) for r in rows)
    order = any(ON_ORDER.search(r) for r in rows)
    buy = any(_button(page, i) for i in at)
    lead = _lead(rows)
    if closed or none and not buy:
        shown = "sold"
    elif none:  # it says both: a line kept ready for later, or a button that does nothing
        shown = ""
    elif here and buy and not order:
        shown = "in"
    elif buy or lead:
        shown = "order"
    else:
        shown = ""
    return {"shown": shown, "lead": lead if shown in ("in", "order") else None}
