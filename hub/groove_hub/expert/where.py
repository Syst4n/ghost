"""A "Where to buy" block under a finished purchase answer (KHA-134): code only, no model.

The answer is written and checked as always. Then code reads its pick and alternatives from the text, looks each up in shops
and adds what the shops' pages say now. Not one word of the answer changes, and when anything fails the answer goes out alone."""
from __future__ import annotations

import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from urllib.parse import unquote, urlsplit

from . import checks, countries, finder, on_page, prices, shop, web, where_words

MOST = 3            # the pick and two alternatives
SECONDS = 42        # then no new page is opened and the block is written with what was found
GRACE = 8           # for the pages still loading then
LONGEST = 60        # after this the answer goes out without the block
COMPARED = 4        # shops of one product whose delivery cost is looked up
SEARCHES = 6        # web searches for the whole block
KNOWN_PAGES = 6     # pages the research already knew, opened for one product
SITES = 6           # shops whose own search is asked
SHORT_NAME = 6      # "F6" is also a grappling glove: a name this short counts only on the pages the answer links
RETRY_AFTER = 1.0
PAGES_AT_ONCE = 6   # for the whole block: a home router drops new connections when too many open
VERSION = re.compile(r"^(?:g\d|v\d+|mk\d|gen\d?|ii|iii|iv|pro|plus|max|mini|ultra|lite|se|xl|xxl|\d\.0)$", re.I)  # "Nitro 440 G2" is not the Nitro 440
VARIES = re.compile(r"\bkg\b|\bcm\b|svor|weight|gewicht|gabarit|bulky|oversi[sz]e|sperrgut|\biki \d|\bup to\b|\bunder\b|\bbelow\b|\bless than\b|mažiau|\bbis (?:zu )?\d|jusqu|hasta|regi[oj]", re.I)  # a cost that depends on something
LARGE = re.compile(r"gabarit|bulky|oversi[sz]e|large items?|sperrgut|volumineu|voluminos", re.I)
PICKUP = re.compile(r"pick[- ]?up|collect|atsii|atsiėm|abhol|retrait|recogida|ritiro|odbi[oó]r|izņem|järele|nouto|hämta|afhalen", re.I)
TOGETHER = re.compile(r"\bx [A-Z][A-Za-z]{2,}")  # "PUMA x HYROX": an edition with its own price
SHIP_UNKNOWN = 5.0  # only for sorting: a delivery cost nobody states is not free
COLOURS = re.compile(r"^(?:black|white|blue|red|green|grey|gray|pink|silver|gold|cream|latte|standard|edition|the|and|for|with)$", re.I)
CART = re.compile(r"add to (?:cart|basket|bag)|buy now|krepšel|pirkti|warenkorb|in den korb|koszyk|panier|carrito|cesta|carrello|winkelwagen|varukorg|handlekurv|ostoskori|ostukorv|grozā|grozs|košík|kosár|addtocart|add-to-cart", re.I)
LINK = re.compile(r"\[([^\]]*)\]\((https?://[^)\s]+)\)")
CITED = re.compile(r"\s*\((?:\s*\[[^\]]*\]\([^)]*\)\s*,?)+\)")
NUMBERED = re.compile(r"^(?:rank|#|no\.?|nr\.?|place|\d+)$", re.I)
CALLED = re.compile(r"\b(?:(?i:buy|get|try|choose|order|pick)(?: is| for [^,.:]{3,40}? is)?:?)\s+(?:the\s+)?(?:\d+(?:[.,]\d+)?\s?(?:oz|g|kg|l|ml|cm)\s+)?(?P<name>[A-ZÀ-Ž0-9].+?)(?=\s*(?:[,:(\[]|\.\s|\.?$| if | first\b| from | at | for |\*\*))")
NUMBER = r"\d{1,3}(?:[ .,]\d{3})+(?!\d)|\d+(?:[.,]\d{1,2})?"
BUDGET = re.compile(rf"(?:€|\$|£|\b(?:eur|usd|gbp|pln|chf|sek)\b)\s?({NUMBER})|(?<![\d.,])({NUMBER})\s*(?:€|\$|£|zł|kč|(?:eur(?!op)\w{{0,4}}|eiro|dollars?|usd|bucks|pounds?|gbp|quid|kr|sek|kronor|pln|zlot\w+|chf|franken|francs?)\b)", re.I)
LIMIT = re.compile(rf"\b(?:under|below|up to|less than|at most|max(?:imum|imal|imalus)?\.?|budget(?:o|as|et)?(?: of| is|:| yra| von)?|biudžetas(?: yra|:)?|iki|ne daugiau kaip|unter|bis(?: zu)?|höchstens|moins de|jusqu'à|menos de|hasta|máximo)\s+({NUMBER})(?![\d.,]*\s?(?:[^\W\d_]|[%°\"″]))", re.I)
MONEY_NAMES = (("EUR", r"€|\beur(?!op)\w{0,4}\b|\beiro\b"), ("USD", r"\$|\bdollars?\b|\busd\b|\bbucks\b"), ("GBP", r"£|\bpounds?\b|\bgbp\b|\bquid\b"), ("PLN", r"zł|\bpln\b|\bzlot\w+"), ("SEK", r"\bsek\b|\bkr\b|\bkronor\b"))
SHOP_NUMBER = re.compile(r"^B0[A-Z0-9]{8}$")  # one shop's own article number says nothing elsewhere


class Once:
    """The shop module, opening each page only once for one block: the same page is read for its price, delivery and words."""

    def __init__(self, shops) -> None:
        self._shops, self._pages, self._locks, self._guard = shops, {}, {}, threading.Lock()
        self._room = threading.Semaphore(PAGES_AT_ONCE)

    def __getattr__(self, name: str):
        return getattr(self._shops, name)

    def get(self, url: str, live: bool = True, once: bool = True) -> str:
        with self._guard:
            lock = self._locks.setdefault(url, threading.Lock())
        with lock:
            if url not in self._pages:
                with self._room:
                    page = self._shops.get(url, True, once=once)
                if not page and shop.LOST.get(web.site(url)) == "no answer":  # a dropped line, not a refusal
                    time.sleep(RETRY_AFTER)
                    page = self._shops.get(url, True, once=True)
                self._pages[url] = page
            return self._pages[url]

    def text_of(self, url: str, live: bool = True) -> str:
        raw = self.get(url)
        return shop.Page(raw).text() if raw else ""


@dataclass
class Item:
    """One product the answer names, and what shops say about it."""
    model: dict
    said: list[float] = field(default_factory=list)  # prices the answer gives for it
    pages: list[str] = field(default_factory=list)   # pages the answer links next to it
    cards: list[dict] = field(default_factory=list)
    offer: dict | None = None
    delivery: float | None = None
    confirmed: bool = False
    gone: str = ""             # "sold" or "over"
    sold: list[str] = field(default_factory=list)  # shops where it is sold out
    like: dict | None = None   # another version of it, when only that was found
    compared: int = 0          # shops with a confirmed total
    done: bool = False

    @property
    def name(self) -> str:
        return " ".join(f"{self.model['label']} {'' if self.model['size'].lower() in self.model['label'].lower() else self.model['size']}".split())


# ---------------------------------------------------------------- what the answer names
def _plain(text: str) -> str:
    return " ".join(LINK.sub(r"\1", CITED.sub("", text)).replace("**", "").replace("*", "").replace("’", "'").split())


def _model(label: str, size: str = "", also: str = "") -> dict | None:
    """{label, maker, model, codes, size} of a product's name as an answer writes it: "Philips Sonicare 3100 HX3671/14, black"."""
    main, *rest = re.split(r"\s*[,(]\s*", label.replace(")", ""))
    words = main.split()
    if len(words) < 2 or not re.search(r"[^\W\d_]{2,}", words[0]):
        return None
    own = checks.SIZE.search(label)
    codes = [w for part in (*words[1:], *rest) for w in part.split() if len(w) >= 5 and re.search(r"\d", w) and re.search(r"[A-Z]|\d{5}", w) and not checks.SIZE.fullmatch(w) and not SHOP_NUMBER.match(w)]
    name = " ".join(checks.SIZE.sub(" ", " ".join(words[1:])).split())
    kinds = " ".join(p for p in rest if p not in codes and not checks.SIZE.search(p) and not SHOP_NUMBER.match(p))
    other = re.sub(rf"^{re.escape(words[0])}(?:'s)?\s+", "", also)
    names = [*dict.fromkeys(codes), *([other] if other and other != name else [])]
    return {"label": main, "maker": words[0], "model": name or words[0], "codes": names, "size": own[0] if own else size, "variant": kinds} if name or codes else None


def _table(answer: str) -> list[tuple[str, str]]:
    """[(name, whole row)] of the first table whose rows name products."""
    rows = [[c.strip() for c in r.strip().strip("|").split("|")] for r in answer.splitlines() if r.lstrip().startswith("|")]
    rows = [r for r in rows if not all(re.fullmatch(r":?-+:?", c) for c in r)]
    out = []
    for r in rows[1:]:
        cells = [c for c in r if not NUMBERED.match(_plain(c))]
        if cells:
            out.append((_plain(cells[0]), " | ".join(cells)))
    return out


def _amounts(text: str) -> list[float]:
    return [n for n, _ in prices.money(_plain(text).replace("\u00a0", " "))]


def products(answer: str) -> list[Item]:
    """The pick first, then the alternatives, as the finished answer names them; [] when its pick isn't clear."""
    lead = next((r for r in answer.splitlines() if r.startswith("**") and len(_plain(r)) > 15), "")
    first = re.split(r"(?<=[\w)%]{2})[.!] (?=[A-Z])", _plain(lead))[0]
    called = CALLED.search(first)
    size = checks.SIZE.search(called[0][:called.start("name") - called.start()]) if called else None  # "the 16 oz RDX F6": he needs that size of any of them
    rows = [(m, row) for name, row in _table(answer) if (m := _model(name, size[0] if size else ""))]

    def shared(m: dict) -> float:
        words = set(re.findall(r"[^\W_]+", f"{m['maker']} {m['model']} {' '.join(m['codes'])}".lower()))
        return len(words & set(re.findall(r"[^\W_]+", first.lower()))) / len(words) if checks.squeeze(m["maker"]) in checks.squeeze(first) else 0.0
    rows.sort(key=lambda r: -shared(r[0]))
    out = [Item(m, _amounts(row), [u for _, u in LINK.findall(row)]) for m, row in rows]
    if out and shared(out[0].model) >= 0.5 and (len(out) < 2 or shared(out[0].model) > shared(out[1].model)):
        out[0].model = _model(rows[0][0]["label"] + ", " + ", ".join([*rows[0][0]["codes"], rows[0][0]["variant"]]), rows[0][0]["size"], called["name"] if called else "") or rows[0][0]
    elif called and (pick := _model(called["name"], size[0] if size else "")):
        out.insert(0, Item(pick))
    else:
        return []
    out[0].said += _amounts(first)
    out[0].pages += [u for _, u in LINK.findall(lead)]
    for i in out:
        i.model["price"] = i.said[0] if i.said else None
    return out[:MOST]


def budget(question: str) -> float | None:
    said = [a or b for a, b in BUDGET.findall(question)] or LIMIT.findall(question)[:1]  # "under 200" without a currency
    found = [prices.amount(re.sub(r"(?<=\d) (?=\d)", "", n)) for n in said]
    return max((n for n in found if n), default=None)


def currency(question: str, facts: list[dict]) -> str:
    asked = next((code for code, said in MONEY_NAMES if re.search(said, question, re.I)), "")
    paid = Counter(c for f in facts if f["kind"] == "price" for _, c in prices.money(f["quote"]) if c)
    return asked or (paid.most_common(1)[0][0] if paid else "")


def country(known: str, question: str, urls: list[str]) -> str:
    """Where he orders to: a country he named, else the one most shops of the research are in."""
    if said := countries.named(question) or countries.named(known):
        return said
    ends = Counter(web.site(u).rsplit(".", 1)[-1] for u in urls)
    near = [(n, e) for e, n in ends.items() if e in countries.NAMES]
    return max(near)[1] if near else ""


# ---------------------------------------------------------------- looking it up
class Where:
    def __init__(self, question: str, known: str, answer: str, facts: list[dict], titles: dict[str, str], search, shops=shop) -> None:
        shops = Once(shops)
        self.shops, self.search, self.titles = shops, search, titles
        self.items = products(answer)
        self.say = where_words.WORDS[where_words.language(answer)]
        self.max, self.money = budget(question), currency(question, facts)
        self.about: dict[str, str] = {}
        for f in facts:
            if f["kind"] in ("price", "stock") and f["about"] not in self.about.get(f["url"], " "):
                self.about[f["url"]] = f"{self.about.get(f['url'], '')} {f['about']}".strip()
        self.about |= {f["url"]: "" for f in facts if f["kind"] in ("price", "stock") and f["url"] not in self.about}
        self.country = country(known, question, [*self.about, *(u for _, u in LINK.findall(answer))])
        self.look = finder.Finder(shops)
        self.look.used_too = bool(finder.USED.search(question))
        self.left, self.guard = SEARCHES, threading.Lock()
        self.reach: dict[str, bool] = {}

    # -- may he order there
    def _local(self, url: str) -> bool:
        return not self.country or web.site(url).endswith(f".{self.country}") or f"/{self.country}/" in f"{urlsplit(url).path}/".lower()

    def _delivers(self, card: dict) -> bool:
        """A shop of his country, or one abroad, a maker's own too, whose delivery page names his country."""
        site = card["site"]
        if self._local(card["url"]) or card.get("via") and site.endswith(f".{self.country}"):
            return True
        if card.get("via"):
            return False
        if site not in self.reach:
            raw = self.shops.get(card["url"])
            page = self.shops.delivery_page(card["url"], raw) if raw else ""
            self.reach[site] = countries.delivers(self.shops.text_of(page) if page else "", self.country)
        return self.reach[site]

    def _sells(self, card: dict) -> bool:
        """A shop he can pay: a review site or deals page with a price in its data is none."""
        paid = not self.money or card.get("currency") in ("", None, self.money)
        return paid and (bool(card.get("via")) or bool(CART.search(self.shops.get(card["url"], True)))) and (bool(card.get("via")) or not on_page.leads_out(self.shops.get(card["url"], True), card["url"])) and self._delivers(card)

    # -- judging what was found
    def _good(self, card: dict, m: dict) -> bool:
        """The shop's own page has this model and size in stock at a price that nothing on the page contradicts."""
        rows = (checks.exact(card, m["maker"], m["model"], m["size"], True),)
        return not card.get("via") and card.get("shown") in ("in", "order") and all(r["result"] == checks.PASS for r in rows) and checks.price(card)["result"] != checks.FAIL

    def _right(self, item: Item, card: dict) -> bool:
        """Every word of the model is on the card ("GEL-VENTURE 11" is no "GEL-EXCITE 11"), its number is, or the answer links that very page."""
        if card["url"] in item.pages:
            return True
        name = f"{card['name']} {card.get('ids', '')} {card.get('brand', '')}"
        m = item.model
        if not card.get("via") and checks.squeeze(m["maker"]) not in checks.squeeze(" ".join((name, *sum(finder.about(self.shops.get(card["url"], True)), [])))):
            return False  # "HT900E" is a fan and a hedge trimmer
        codes = [c for c in m["codes"] if re.search(r"\d", c) and " " not in c and len(checks.squeeze(c)) >= SHORT_NAME]
        if any(finder.is_it(name, {**m, "model": c, "codes": []}) for c in codes):
            return True
        if codes and not card.get("via") and finder.in_page(self.shops.get(card["url"]), card["name"], m):
            return True
        if TOGETHER.search(card["name"]) and not TOGETHER.search(m["label"]):
            return False
        has = checks.squeeze(name)
        return any(all(checks.squeeze(w[:5] if w.isalpha() else w) in has for w in re.findall(r"[^\W_]+", n) if not COLOURS.match(w)) for n in finder.names(m))

    @staticmethod
    def _state(card: dict) -> str:
        """"yes" when the page shows it can be bought or ordered, "no" when it says sold out and has no way to buy, else ""."""
        return {"in": "yes", "order": "yes", "sold": "no"}.get(card.get("shown", ""), "")

    @staticmethod
    def _version(item: Item, card: dict) -> bool:
        """The shop's name adds a version the picked name lacks, and no maker's number says that it is the same."""
        m = item.model
        if card["url"] in item.pages or any(re.search(r"\d", c) and len(checks.squeeze(c)) >= SHORT_NAME and checks.squeeze(c) in checks.squeeze(f"{card['name']} {card.get('ids', '')}") for c in m["codes"]):
            return False
        asked = checks.squeeze(" ".join((m["label"], m["variant"], *m["codes"])))
        return any(VERSION.match(w) and checks.squeeze(w) not in asked for w in re.findall(r"\d\.0|[^\W_]+", card["name"]))

    def _over(self, card: dict, ship: float | None = 0.0) -> bool:
        return bool(self.max and card.get("price") and card["price"] + (0 if self._pickup(card) else ship or 0) > self.max)

    def _pickup(self, card: dict) -> bool:
        """The product's page offers to collect it for free."""
        if "_pickup" not in card:
            page = "" if card.get("via") else self.shops.get(card["url"])
            rows = sum(finder.about(page), []) if page else []
            two = [f"{a} {b}" for a, b in zip(rows, rows[1:]) if len(a) < 40 and len(b) < 40 and not shop.DELIVERY.search(b)]  # "Collect in the shop" / "6 January (free)"
            card["_pickup"] = any(len(r) < 90 and PICKUP.search(r) and shop.FREE.search(r) for r in (*rows, *two))
        return card["_pickup"]

    def _ready(self, item: Item) -> bool:
        return any(self._good(c, item.model) and not self._version(item, c) and not self._over(c, self._ship(c)) for c in item.cards)

    def _ship(self, card: dict) -> float | None:
        if "_ship" not in card:
            if time.monotonic() > self.look.until + GRACE / 2:  # the block is being written, no more pages now
                return None
            card["_ship"] = self._delivery(card) if card.get("price") else None
        return card["_ship"] if self._local(card["url"]) else None  # a shop abroad names the price for its own country first

    def _delivery(self, card: dict) -> float | None:
        """The cheapest delivery the product's own page names, else the shop's delivery page."""
        if card.get("via"):
            return finder.cheapest_delivery(self.look.delivery(card)[0], card["price"])
        page = sum(finder.about(self.shops.get(card["url"], True)), [])
        cents = re.compile(rf"(?<![\d.,]){round(card['price'] * 100)}\s*(?:€|eur)", re.I)  # cents in small print come out as "450 €" for 4.50
        small = any(cents.search(r) for r in page)

        def cost(lines: list[str]) -> float | None:
            lines = [re.sub(r"(?<![\d.,])(\d{1,2})(\d{2})(?=\s*(?:€|eur))", r"\1.\2", r, flags=re.I) for r in lines] if small else lines
            return finder.cheapest_delivery(lines, card["price"])
        above = ["", *(r if len(r) < 70 and not prices.money(r) else "" for r in page)]  # "Parcel locker" / "7 January (from 2,29 €)"
        own = [r for a, r in zip(above, page) if len(r) < 120 and (shop.WAY.search(r) or shop.WAY.search(a)) and len(prices.money(r)) == 1 and "%" not in r]
        got = cost(own)
        if got is not None:
            return got
        lines, terms = self.look.delivery(card)  # the same page for every product: sure only when nothing in it depends on this one
        text = self.shops.text_of(terms) if terms else ""
        rows = text.splitlines()
        near = [r for i, r in enumerate(rows) if any(x in lines and prices.money(x) for x in rows[i:i + 3])]  # "Orders up to 49 €" stands above its "3,90 €"
        return None if any(VARIES.search(r) for r in (*lines, *near)) or LARGE.search(text) else cost(lines)

    def _sure(self, card: dict) -> bool:
        """The page shows this price; the shop's data alone may hold a price that needs a code or a club card."""
        if card.get("via") or not card.get("price"):
            return False
        return card.get("agrees") is True or bool(card.get("code")) or prices.shows(card["price"], [t for t, _ in shop.Page(self.shops.get(card["url"])).rows])

    # -- finding
    def _sized(self, item: Item, card: dict) -> dict:
        """A shop's data has one stock line per size: the first one being sold out says nothing about the others."""
        if card.get("via"):
            return card
        card = {**card, **on_page.stock(self.shops.get(card["url"], True)), "note": ""}
        size = item.model["size"]
        left = self.shops.size_left(self.shops.get(card["url"], True), size) if size else None
        if left is not None:
            return {**card, "size_left": left, "shown": "order" if left and card["shown"] != "sold" else ""}  # the size buttons show it; the cart button may wait for a choice
        each = {v["stock"].startswith("in stock") for v in card.get("versions") or [] if v["stock"]}
        return {**card, "some": True, "shown": "order" if card["shown"] == "in" else card["shown"]} if len(each) > 1 else card

    def _known(self, item: Item) -> list[dict]:
        """Pages the answer links next to it, then pages of the research that name it."""
        short = len(checks.squeeze(item.model["model"])) < SHORT_NAME and not any(len(checks.squeeze(c)) >= SHORT_NAME for c in item.model["codes"])

        def names_it(u: str) -> bool:
            if short:
                return False
            return finder.is_it(f"{self.about.get(u, '')} {self.titles.get(u, '')} {re.sub(r'[-_/]+', ' ', unquote(urlsplit(u).path))}", item.model)
        for u in item.pages:
            if web.site(u) not in shop.REFUSED:
                self.shops.get(u, once=False)  # the answer's own page is worth another try
        urls = [u for u in dict.fromkeys([*item.pages, *(u for u in (*self.about, *self.titles) if names_it(u))]) if web.site(u) not in shop.REFUSED]
        return [{"url": u, "site": web.site(u), "price": None} for u in sorted(urls, key=lambda u: not self._local(u))[:KNOWN_PAGES]]

    def _add(self, item: Item, rows: list[dict]) -> None:
        """Shops' own pages first: a comparison answers slowly and only says what it last heard."""
        have = {c["url"] for c in item.cards}
        new = [r for r in rows if r["url"] not in have]
        cards = self.look.open(item.model, new, shop.REFUSED) if new else []
        cards = [self._sized(item, c) for c in cards]
        own = {c["site"] for c in cards if not c.get("via")}  # the shop's own page is better than what a comparison says of it
        item.cards = [*(c for c in item.cards if not (c.get("via") and c["site"] in own)), *(c for c in cards if c["url"] not in have and self._sells(c) and self._right(item, c))]
        if self._ready(item):
            return
        for r in rows:  # the shops a comparison names, also those that programs can't open
            raw = "" if r.get("via") or r["price"] or time.monotonic() > self.look.until else self.shops.get(r["url"], True, once=True)
            listed = self.look.rows(shop.plain(shop.LANDED.get(r["url"], r["url"])), raw) if raw else []
            got = {c["site"] for c in item.cards}
            item.cards += [c for c in listed if c["site"] not in got and self.look._fits(c, item.model) and self._sells(c) and self._right(item, c)]

    def _web(self, item: Item, extra: str) -> list[dict]:
        with self.guard:
            if self.left <= 0 or time.monotonic() > self.look.until:
                return []
            self.left -= 1
        try:
            got = self.search(f"{item.name} {extra}".strip())
        except Exception:  # noqa: BLE001 - the other ways still count
            return []
        rows = [{"url": r["url"].split("#")[0], "site": web.site(r["url"]), "price": None, "says": f"{r.get('title')} {r.get('snippet')} {r['url']}"} for r in got]
        return sorted((r for r in rows if finder.is_it(re.sub(r"[-_/]+", " ", r["says"]), item.model) or finder.is_it(r["says"], item.model)), key=lambda r: not self._local(r["url"]))

    def _one(self, item: Item) -> None:
        sites = [s for s in dict.fromkeys(web.site(u) for u in (*self.about, *self.titles) if self._local(u)) if s not in shop.REFUSED][:SITES]
        def both() -> list[dict]:
            """The shops' own searches and one web search, side by side: either can be slow."""
            with ThreadPoolExecutor(1) as pool:
                job = pool.submit(self._web, item, f"site:.{self.country}" if self.country else "price")
                hits = self.look.hits(sites, [item.model]).get(0, [])
                return [*job.result(), *hits]
        steps = (lambda: self._known(item), both,
                 lambda: self._web(item, f"buy {countries.NAMES.get(self.country, '').split('|')[0]}"))
        short = len(checks.squeeze(item.model["model"])) < SHORT_NAME and not any(len(checks.squeeze(c)) >= SHORT_NAME for c in item.model["codes"])
        for step in steps[:1] if short else steps:
            if self._ready(item) and step is not steps[1] or time.monotonic() > self.look.until:  # one shop alone is no comparison
                break
            self._add(item, step())
        near = sorted((c for c in item.cards if c.get("price") and self._state(c) != "no"), key=lambda c: c["price"])[:COMPARED]
        with ThreadPoolExecutor(COMPARED) as pool:
            list(pool.map(self._ship, near))
        item.done = True

    def _other_kind(self, item: Item, card: dict) -> bool:
        """Its shop sells the other products of the answer under a word this one lacks: hand wraps with the name of the gloves."""
        if any(len(checks.squeeze(c)) >= SHORT_NAME and re.search(r"\d", c) and " " not in c for c in item.model["codes"]):
            return False
        words = [{w for w in re.findall(r"[^\W\d_]{5,}", c["name"].lower())} for i in self.items if i is not item for c in i.cards if c["site"] == card["site"]]
        shared = Counter(w for ws in words for w in ws if w not in " ".join(i.name.lower() for i in self.items))
        mine = {w for c in item.cards if c["site"] == card["site"] and c["url"] in item.pages for w in re.findall(r"[^\W\d_]{5,}", c["name"].lower())}
        kind = {w for w, n in shared.items() if n >= 2 or w in mine}
        return bool(kind) and not any(w in card["name"].lower() for w in kind)

    def _settle(self, item: Item) -> None:
        others = [c for c in item.cards if self._version(item, c)]
        item.like = next((c for c in others if not c.get("via") and self._state(c) == "yes"), None)
        item.cards = [c for c in item.cards if c not in others]
        item.cards = list({(c["site"], c.get("price"), bool(c.get("via"))): c for c in reversed(item.cards) if not self._other_kind(item, c)}.values())[::-1]
        sold = [c for c in item.cards if c.get("price") and self._state(c) != "no" and checks.exact(c, "", "", item.model["size"], True)["result"] != checks.FAIL]
        item.sold = sorted({c["site"] for c in item.cards if self._state(c) == "no"})[:3]
        if not sold and item.sold:
            item.gone = "sold"
        elif sold and all(self._over(c, self._ship(c)) for c in sold):
            item.gone = "over"

        def cost(c: dict) -> float:
            return c["price"] + (SHIP_UNKNOWN if self._ship(c) is None else self._ship(c))

        def confirmed(c: dict) -> bool:
            return self._sure(c) and self._state(c) == "yes" and self._good(c, item.model)
        whole = {c["site"] for c in sold if confirmed(c) and self._ship(c) is not None}
        for c in sorted(sold, key=lambda c: (self._over(c, self._ship(c)), not confirmed(c), self._ship(c) is None, cost(c)))[:1]:
            item.offer, item.delivery, item.confirmed = c, self._ship(c), confirmed(c)
            item.compared = len(whole) if c["site"] in whole and all(cost(c) <= cost(o) for o in sold if confirmed(o) and self._ship(o) is not None) else 0

    def run(self, seconds: float = SECONDS) -> str:
        """The block, "" when the answer names no clear product."""
        if not self.items:
            return ""
        self.look.until = time.monotonic() + seconds
        pool = ThreadPoolExecutor(MOST)
        jobs = [pool.submit(self._one, i) for i in self.items]
        end = time.monotonic() + seconds + GRACE
        for j in jobs:
            try:
                j.result(max(0.0, end - time.monotonic()))
            except Exception:  # noqa: BLE001 - this product is written as not found
                pass
        pool.shutdown(wait=False, cancel_futures=True)
        for i in self.items:
            self._settle(i)
        return self.block()

    # ---------------------------------------------------------------- the words
    def block(self) -> str:
        pick, others, say = self.items[0], self.items[1:], self.say
        rows = [f"**{say['title']}** ({say['newer'].format(time.strftime('%Y-%m-%d %H:%M'))})", *(self._row(i, n == 0) for n, i in enumerate(self.items))]
        can = next((i for i in others if i.confirmed and not self._over(i.offer, i.delivery)), None)
        if pick.gone or not pick.offer:
            why = say[f"end_{pick.gone}"] if pick.gone else say["end_none"]
            rows.append(why + (f" {say['can'].format(can.name)}" if can else ""))
        return f"{rows[0]}\n\n" + "\n".join(rows[1:])

    def _not_named(self, item: Item) -> str:
        """Words of the product's name that its page never uses, such as a flavour; colours are left out, shops translate them."""
        c = item.offer
        if c.get("via"):
            return ""
        has = checks.squeeze(" ".join((c["name"], c.get("ids", ""), c.get("brand", ""), *(v["name"] for v in c.get("versions") or []), *sum(finder.about(self.shops.get(c["url"], True)), []))))
        said = re.findall(r"[^\W_]{3,}", checks.SIZE.sub(" ", f"{item.model['label']} {item.model['variant']}"))
        size = item.model["size"] if item.model["size"] and checks.exact(c, "", "", item.model["size"], True)["result"] == checks.UNKNOWN and checks.squeeze(item.model["size"]) not in has else ""
        return ", ".join(w for w in (*dict.fromkeys(said), size) if w and not COLOURS.match(w) and (w == size or checks.squeeze(w[:5] if w.isalpha() else w) not in has))

    def _row(self, item: Item, pick: bool) -> str:
        say, c = self.say, item.offer
        who = f"- {say['pick' if pick else 'other']}, **{item.name}**:"
        if not c:
            if item.sold:
                return f"{who} {say['sold'].format(', '.join(item.sold))}, {say['no_more']}."
            if item.like:
                return f"{who} {say['none']}, {say['like'].format(item.like['name'][:80].strip(), '[{}]({})'.format(item.like['site'], item.like['url']))}."
            lost = item.done and item.pages and not any(self.shops.get(u) for u in item.pages)
            return f"{who} {say['none' if item.done else 'late']}{', ' + say['unopened'] if lost else ''}."
        paid = c.get("currency") or self.money

        def cost(n: float) -> str:
            return f"{n:.2f} {paid}"
        size = item.model["size"]
        missing = "" if size and c.get("size_left") else self._not_named(item)
        notes = [say["missing"].format(missing)] if missing else []
        if not any(re.search(r"\d", n) and " " not in n and len(checks.squeeze(n)) >= SHORT_NAME for n in item.model["codes"]):
            notes.insert(0, say["calls"].format(c["name"][:80].strip()))
        if c.get("via"):  # what a comparison last heard: named as that, never as the shop's price
            parts = [c["site"], say["listed"].format(cost(c["price"]), f"[{c['via']}]({c['url'].split('#')[0]})"), say["see_all"]]
        else:
            parts = [f"[{c['site']}]({c['url']})", *self._facts(item, cost)]
            if item.said and self._sure(c) and abs(item.said[0] - c["price"]) > 0.02 * c["price"]:
                notes.insert(0, say["names"].format(f"{item.said[0]:.2f}"))
        notes += [say[k].format(f"{c[k]:.2f}") for k in ("member", "code") if c.get(k)]
        return f"{who} {', '.join(parts)}." + (f" {say['note']}: {'; '.join(notes)}." if notes else "")

    def _facts(self, item: Item, cost) -> list[str]:
        """What the shop's own page says for sure; anything else is left to look up there."""
        say, c, ship = self.say, item.offer, item.delivery
        if not self._sure(c):
            return [say["see_price"], *self._stock_words(item)]
        parts = [cost(c["price"]), *self._stock_words(item)]
        if ship is None:
            parts += [] if self._local(c["url"]) else [say["abroad"]]
            parts.append(say["see_ship"])
        else:
            parts += [say["ship"].format(cost(ship)), say["total"].format(cost(c["price"] + ship))] if ship else [say["free"]]
        if self._pickup(c):
            parts.append(say["pickup"])
        if self.max:
            whole = c["price"] + (ship or 0)
            fits = "over" if self._over(c, ship) else "within_pickup" if whole > self.max else "before" if ship is None else "within"
            parts.append(say[fits].format(f"{self.max:g} {self.money or c.get('currency') or ''}".strip()))
        if item.compared > 1:
            parts.append(say["cheapest"].format(item.compared))
        return parts

    def _stock_words(self, item: Item) -> list[str]:
        c, say = item.offer, self.say
        if self._state(c) != "yes":
            return [say["see_stock"]]
        words = [say[c["shown"]]]
        if c.get("size_left"):
            words.append(say["in_size"].format(item.model["size"]))
        elif c.get("some"):
            words.append(say["some"])
        if c.get("lead"):
            days, working = c["lead"]
            words.append(say["lead"].format(say["workdays" if working else "days"].format(days)))
        return words


def add(answer: str, question: str, known: str, facts: list[dict], titles: dict[str, str], search, shops=shop, seconds: float = SECONDS, most: float = LONGEST) -> str:
    """The answer with the block under it, or the answer alone when anything goes wrong or it takes too long."""
    done: list[str] = []

    def work() -> None:
        try:
            done.append(Where(question, known, answer, facts, titles, search, shops).run(seconds))
        except Exception:  # noqa: BLE001 - the answer itself is complete without it
            pass
    job = threading.Thread(target=work, daemon=True)
    job.start()
    job.join(most)
    return f"{answer}\n\n{done[0]}" if done and done[0] else answer
