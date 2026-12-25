"""Finds exact models in shops that deliver to the owner, by code: price, stock, delivery (KHA-134).

Each shop's own search box is used, so it costs no web search and no model. A product counts only when its name or the
maker's number is the wanted model, and its page is opened again before its price is believed."""
from __future__ import annotations

import html
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote_plus, urlencode, urljoin, urlsplit

from . import checks, prices, shop, web

SHOPS_AT_ONCE = 5       # one connection per shop; a home router drops new ones when too many open at once
OFFERS_ONE_MODEL = 4    # product pages opened for one model
SELLERS_FOLLOWED = 6    # shops of a price comparison that are visited
SELLERS_AT_ONCE = 3
ENOUGH_SHOPS = 2        # shops with the exact model on sale, then the rest is left
ALL_SECONDS = 120       # for one shortlist, all shops together
SHOP_SECONDS = 75       # a slow shop is left after this; what was not asked by then is logged
CHEAPER_IS_A_PART = 0.4  # "for Philips HD9200" at a tenth of its price is an accessory
FORM = re.compile(r"<form\b[^>]*>.*?</form>", re.I | re.S)
TAG = re.compile(r"<(form|input)\b([^>]*)>", re.I)
ATTR = re.compile(r"([\w-]+)\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+))")
SEARCH_NAME = re.compile(r"^(?:q|s|query|search|keyword|keywords|phrase|text|search_?query|paieska|k|w|term)$", re.I)
LINKED = re.compile(r"[\"']((?:https?://[^\"'\s/]+)?/(?:[\w-]+/){0,2}(?:search|paieska|suche|szukaj|recherche|otsing|meklet)(?:\.php)?(?:/|/?\?(?:q|s|query|search|keywords?|phrase)=))[^\"'&?/\s]{3,60}[\"']", re.I)
EXTRA = re.compile(r"\((?!\s*(?:nuo|from|ab|od|no|alates)\b)[^)]*\)|\+\s*\d+(?:[.,]\d+)?")  # what is paid on top: cash on delivery, islands
PART = re.compile(r"\b(?:compatible|suitable|replacement|spare|accessor|skirt[aoiųu]|tinka|pakaitin|priedas|priedai|dėkl|passend|ersatz|zubehör|pour les?|pasuj|do modeli|reservdel)", re.I)
USED = re.compile(r"\b(?:used|refurbished|renewed|open box|naudot|atnaujint|gebraucht|generalüberholt|d'occasion|reconditionné|używan|outlet|damaged|dented|scratched|b-ware|b-stock|ex-display|display model|demo unit|pažeist|apgadint|įbrėž|ekspozicin|vitrinin|beschädigt|ausstellungsstück|vorführ|endommagé|uszkodz|powystawow|bojāt|lietot|kahjusta)", re.I)  # sold as less than new


def names(model: dict) -> list[str]:
    """What the wanted model is called: its name, then the maker's numbers."""
    return [n for n in (str(model.get("model") or ""), *map(str, model.get("codes") or [])) if n.strip()]


COLOUR = re.compile(r"(?<=\d)(?:wh|bk|ss|rd|gy|bl|w|b|s|r)$")  # a maker's ending for white, black, steel ...


def _any_colour(text: str, maker: str, name: str) -> bool:
    """The text names the maker and the number without its colour ending ("SRM 0600" for "SRM 0600WH"), and no other ending."""
    base = COLOUR.sub("", checks.squeeze(name))
    if base == checks.squeeze(name) or len(base) < 5 or not maker or checks.squeeze(maker) not in checks.squeeze(text):
        return False
    return bool(re.search(r"(?<![a-z0-9])" + r"[\W_]*".join(map(re.escape, base)) + r"(?![a-z0-9])", text.lower()))


def line_of(model: dict) -> str:
    """The product line without size and number, "" when the name is little else: two sizes of one bag are one choice."""
    words = [w for w in re.findall(r"[^\W_]+", checks.SIZE.sub(" ", str(model.get("model") or "").lower())) if not (len(w) > 4 and re.search(r"\d", w))]
    said = " ".join(words)
    return f"{checks.squeeze(str(model.get('maker')))} {said}" if re.search(r"\d|[^\W\d_]{4,}", said) else ""


def _whole(code: str, text: str) -> bool:
    """The number stands on its own in the text: "RE1010" is not in "KYBKRE1010"."""
    return bool(re.search(r"(?<![a-z0-9])" + r"[\W_]*".join(map(re.escape, code)) + r"(?!\d)", text.lower()))


def is_it(text: str, model: dict) -> bool:
    """The text names this exact model, by maker and name or by a maker's number long enough to be unique."""
    maker = str(model.get("maker") or "")
    for n in names(model):
        if checks.same_model(text, maker, n) or _any_colour(text, maker, n):
            return True
        code = checks.squeeze(n)
        if len(code) >= 6 and " " not in n.strip() and re.search(r"\d", code) and re.search(r"[a-z]", code) and _whole(code, text):
            return True
    return False


def in_page(raw: str, name: str, model: dict) -> bool:
    """A shop whose title only says "air fryer BRAND, 4.2 l" names the maker's number in the text about the product itself."""
    codes = [c for c in map(checks.squeeze, names(model)) if len(c) >= 6 and re.search(r"\d", c) and re.search(r"[a-z]", c) and len(c) <= 14]
    other = [w for w in re.findall(r"[^\W_]+", name) if len(w) >= 5 and re.search(r"\d", w) and re.search(r"[^\W\d_]", w) and not checks.SIZE.fullmatch(w)]
    if not codes or other or checks.squeeze(str(model.get("maker"))) not in checks.squeeze(name):
        return False
    maker = checks.squeeze(str(model.get("maker")))
    before, after = about(raw)
    return any(_whole(c, t) for c in codes for t in (*after, *(r for r in before if maker in checks.squeeze(r))))


def about(raw: str) -> tuple[list[str], list[str]]:
    """(the page's lines above the product's name, those from there up to the next products)"""
    page = shop.Page(raw)
    at = max(0, page._name_at())
    rows = [t for t, _ in page.rows]
    end = next((i for i in range(at, len(rows)) if len(rows[i]) < 60 and shop.OTHERS.search(rows[i])), len(rows))
    return rows[:at], rows[at:end]


def _own_page(card: dict, model: dict) -> bool:
    """A comparison's row leads to the page of this very model: some offers are filed under a sister model or another size."""
    page = urlsplit(card.get("url", ""))
    if not card.get("via") or page.query:  # a search page for the model's own number; the row's title was matched already
        return True
    slug = re.sub(r"[-_/]+", " ", page.path)
    return is_it(slug, model) or is_it(re.sub(r"(?<=\d)(?=(?:l|ml|kg|g|cm|w)\b)", " ", slug), model)


def search_box(home: str, raw: str) -> str:
    """The shop's own search address with {q} where the words go, "" when its page has none."""
    for block in shop.Page(raw).data:
        try:
            nodes = list(shop._nodes(json.loads(block.strip().rstrip(";"), strict=False)))
        except ValueError:
            continue
        for n in nodes:
            target = n.get("target") if "SearchAction" in str(n.get("@type")) else None
            target = target[0] if isinstance(target, list) and target else target
            url = target.get("urlTemplate") if isinstance(target, dict) else target
            if isinstance(url, str) and "{" in url:
                return urljoin(home, re.sub(r"\{[^}]*\}", "{q}", html.unescape(url), count=1))
    if meta := re.search(r"<meta[^>]*itemprop=[\"']target[\"'][^>]*content=[\"']([^\"']*\{[^\"']*)[\"']", raw, re.I):
        return urljoin(home, re.sub(r"\{[^}]*\}", "{q}", html.unescape(meta[1]), count=1))
    for form in FORM.findall(raw):
        rows = [(tag.lower(), {k.lower(): html.unescape(a or b or c) for k, a, b, c in ATTR.findall(attrs)}) for tag, attrs in TAG.findall(form)]
        top = rows[0][1]
        if top.get("method", "get").lower() != "get":
            continue
        boxes = [a for t, a in rows[1:] if a.get("name") and a.get("type", "text").lower() in ("text", "search")]
        named = [a for a in boxes if SEARCH_NAME.match(a["name"])]
        is_search = re.search(r"search|paie|such|recherch|buscar|szuk|cerca", " ".join(top.values()), re.I)
        box = named[0] if named else boxes[0] if len(boxes) == 1 and is_search else None
        if box:
            fixed = {a["name"]: a.get("value", "") for t, a in rows[1:] if a.get("type", "").lower() == "hidden" and a.get("name")}
            address = urljoin(home, top.get("action") or home)
            return address + ("&" if "?" in address else "?") + (urlencode(fixed) + "&" if fixed else "") + box["name"] + "={q}"
    if hit := LINKED.search(raw):  # no box in the page itself, but it links one of its own searches
        return urljoin(home, html.unescape(hit[1])) + "{q}"
    return ""


class Finder:
    """shops = the shop module (or a stand-in with get, product, listing ... in tests)."""

    def __init__(self, shops=shop, boxes: dict[str, str] | None = None) -> None:
        self.shops, self.boxes = shops, dict(boxes or {})
        self.answered: set[str] = set()
        self.listed: dict[tuple[str, str], list[dict]] = {}  # (comparison site, words): shops with a price, as that site lists them
        self.until = time.monotonic() + ALL_SECONDS
        self.lost: dict[str, str] = {}  # why a site gave nothing
        self.used_too = False  # he asked for used or damaged goods

    def box(self, site: str) -> str:
        if site not in self.boxes:
            home = f"https://{site}/"
            raw = self.shops.get(home, once=True) or ("" if site in shop.REFUSED else self.shops.get(f"https://www.{site}/", once=True))
            self.boxes[site] = search_box(home, raw) if raw else ""
            if not self.boxes[site]:
                self.lost[site] = "no search a program can use" if raw else shop.LOST.get(site, "no answer")
        return self.boxes[site]

    def _ask(self, site: str, words: str) -> list[dict]:
        """What the shop's own search shows for these words."""
        box = self.box(site)
        url = box.replace("{q}", quote_plus(words)) if box else ""
        raw = self.shops.get(url, True, once=True) if url else ""
        if not raw:
            return []
        landed = shop.LANDED.get(url, url)
        self.listed[(site, words)] = self.rows(landed, raw)
        one = self.shops.card(landed, raw) if urlsplit(landed).path != urlsplit(url).path else None  # a single hit often opens its product page
        rows = [one] if one else self.shops.listing(landed, raw)
        if rows:
            self.answered.add(site)
        return rows

    def rows(self, landed: str, raw: str) -> list[dict]:
        """What a price comparison's page lists: one card for each shop and price."""
        return [{"url": f"{r['group'] or landed}#{r['site']}", "site": r["site"], "name": r["title"][:140], "price": r["price"], "currency": r["currency"], "stock": "", "brand": "",
                 "rating": "", "versions": [], "member": None, "agrees": None, "unsure": "", "ids": "", "note": "", "ship": r["ship"], "via": web.site(landed), "link": r["link"], "seen": time.strftime("%Y-%m-%d")}
                for r in self.shops.listed(landed, raw)]

    def hits(self, sites: list[str], models: list[dict]) -> dict[int, list[dict]]:
        """{number of the model: products of that exact model}, from every shop's own search."""
        def one(site: str) -> list[tuple[int, dict]]:
            began, out = time.monotonic(), []
            for i, m in enumerate(models):
                if time.monotonic() - began > SHOP_SECONDS or time.monotonic() > self.until:
                    self.lost[site] = f"too slow, {len(models) - i} models not asked"
                    break
                out += [(i, c) for c in self._matching(site, m)]
                if not self.boxes.get(site) or site in shop.REFUSED:
                    break
            return out
        found: dict[int, list[dict]] = {}
        with ThreadPoolExecutor(SHOPS_AT_ONCE) as pool:
            for got in pool.map(one, dict.fromkeys(sites)):
                for i, c in got:
                    found.setdefault(i, []).append(c)
        return found

    def open(self, model: dict, rows: list[dict], refused: set[str] = frozenset()) -> list[dict]:
        """The products of one model read again from their own pages, those that can be bought first, then the cheapest."""
        via = {c["site"]: c for c in sorted((c for c in rows if c.get("via")), key=lambda c: -c["price"])}  # the cheapest row of every shop
        cards = self._from_sellers([c for c in sorted(via.values(), key=lambda c: c["price"]) if c["site"] not in refused][:SELLERS_FOLLOWED], model)
        cheap = sorted((c for c in rows if not c.get("via")), key=lambda c: c.get("price") or 1e9)
        first = {c["site"]: c["url"] for c in reversed(cheap)}  # the cheapest of every shop before a second one of any
        urls = list(dict.fromkeys([c["url"] for c in cheap if first[c["site"]] == c["url"]] + [c["url"] for c in cheap]))
        for url in urls[:OFFERS_ONE_MODEL]:
            if time.monotonic() > self.until or len({c["site"] for c in cards if checks.stock(c)["result"] == checks.PASS}) >= ENOUGH_SHOPS:
                break
            cards += self._at(url, model)
        seen = {c["site"] for c in cards}
        cards += [c for c in via.values() if c["site"] not in seen]  # a shop that programs can't open still sells to people
        best: dict[str, dict] = {}
        for c in cards:
            if (c.get("via") or c["site"] not in refused) and c["site"] not in best:
                best[c["site"]] = c
        return sorted(best.values(), key=quality)

    def _fits(self, card: dict, model: dict, raw: str = "") -> bool:
        name, guess = card["name"], prices.amount(model.get("price")) or 0
        if USED.search(name) and not self.used_too or PART.search(name) or not _own_page(card, model) or (card.get("price") and card["price"] < CHEAPER_IS_A_PART * guess):
            return False
        return is_it(f"{name} {card.get('ids', '')} {card.get('brand', '')}", model) or bool(raw) and in_page(raw, name, model)

    @staticmethod
    def _named(card: dict, model: dict) -> dict:
        """A row whose link only says "compare prices (10)" gets its name from its address."""
        slug = re.sub(r"[-_/]+", " ", urlsplit(card["url"]).path).strip()
        return {**card, "name": slug} if not is_it(card["name"], model) and card["name"].lower().find(str(model.get("maker")).lower()) < 0 and is_it(slug, model) else card

    def _at(self, url: str, model: dict, follow: bool = True, fits=None) -> list[dict]:
        """The model as the real shops sell it: a price comparison is followed to the shops it names, never bought from."""
        raw = self.shops.get(url, True, once=True)
        landed = shop.plain(shop.LANDED.get(url, url))
        if not raw or web.site(landed) in shop.REFUSED:
            return []
        rows = self.shops.sold_at(landed, raw)
        if rows or shop.compares(raw):
            return self._from_sellers([r for r in rows if r["site"] not in shop.REFUSED][:SELLERS_FOLLOWED], model, fits) if follow else []
        got = self.shops.product(landed, live=True, wanted=f"{model.get('maker', '')} {model.get('model', '')}", raw=raw)
        return [got] if got and (fits(got) if fits else self._fits(got, model, raw)) else []

    def _from_sellers(self, rows: list[dict], model: dict, fits=None) -> list[dict]:
        """The product at the shops a comparison names: by its link where programs may open it, else by the shop's own search."""
        def one(r: dict) -> list[dict]:
            if time.monotonic() > self.until:
                return []
            if self.shops.allowed(r["link"]):
                return self._at(r["link"], model, False, fits)
            right = fits or (lambda c: self._fits(c, model))
            words = str((model.get("codes") or [""])[0]) or f"{model.get('maker', '')} {model.get('model', '')}"
            hits = [c for c in self._ask(r["site"], words) if right(c)]
            return [x for c in hits[:1] for x in self._at(c["url"], model, False, fits)]
        found: list[dict] = []
        with ThreadPoolExecutor(SELLERS_AT_ONCE) as pool:
            for i in range(0, len(rows), SELLERS_AT_ONCE):
                for got in pool.map(one, rows[i:i + SELLERS_AT_ONCE]):
                    found += got
                if sum(checks.stock(c)["result"] == checks.PASS for c in found) >= ENOUGH_SHOPS:
                    break
        return found

    def _matching(self, site: str, model: dict) -> list[dict]:
        """This shop's search results that are the wanted model: by the maker's number, then by name unless the shop asked for fewer questions."""
        out: dict[str, dict] = {}
        for words in dict.fromkeys(w for w in (*map(str, (model.get("codes") or [])[:1]), f"{model.get('maker', '')} {model.get('model', '')}".strip()) if w):
            out |= {c["url"]: c for row in self._ask(site, words) if self._fits(c := self._named(row, model), model)}
            out |= {c["url"]: c for c in reversed(self.listed.get((site, words), [])) if self._fits(c, model)}
            if out or not self.box(site) or site in shop.SLOW:
                break
        via = [c for c in out.values() if c.get("via")]
        return via or list(out.values())[:OFFERS_ONE_MODEL]

    def refills(self, maker: str, refill: str, sites: list[str], below: float) -> list[dict]:
        """This exact refill or part on sale, from its own page: at most two."""
        words = [w for w in re.findall(r"[^\W_]+", refill.lower()) if w not in re.findall(r"[^\W_]+", maker.lower())]
        numbers = [w for w in words if re.search(r"\d", w)]

        def fits(c: dict) -> bool:
            name = f"{c['name']} {c.get('ids', '')} {c.get('brand', '')}".lower()
            has = set(re.findall(r"[^\W_]+", name))
            right = any(n in has or len(n) >= 5 and n in checks.squeeze(name) for n in numbers) if numbers else bool(words) and set(words) <= has
            return right and checks.squeeze(maker) in checks.squeeze(name) and bool(c.get("price")) and c["price"] < below and not USED.search(name)
        out: list[dict] = []
        for site in dict.fromkeys(sites):
            for row in sorted(filter(fits, self._ask(site, refill)), key=lambda c: c["price"])[:2]:
                out += [c for c in self._at(row["url"], {"maker": maker, "model": refill}, fits=fits) if c["url"] not in [x["url"] for x in out] and c.get("agrees") is not False
                        and checks.stock(c)["result"] != checks.FAIL]
                if len(out) >= 2:
                    return out[:2]
        return out

    def delivery(self, card: dict) -> tuple[list[str], str]:
        """(the shop's own lines about delivery cost, the page they are on)"""
        if card.get("via"):
            return ([f"Delivery from {card['site']} costs {card['ship']:.2f} {card['currency']}, as {card['via']} lists it"] if card.get("ship") else []), card["url"]
        raw = self.shops.get(card["url"])
        page = self.shops.delivery_page(card["url"], raw) if raw else ""
        text = self.shops.text_of(page) if page else ""
        return (self.shops.fees(text, 900) if text else []), page


def quality(card: dict) -> tuple:
    """Sorts offers: in stock, a price both sources agree on, then the price."""
    return (checks.stock(card)["result"] != checks.PASS, card.get("agrees") is not True, card.get("price") is None, card.get("price") or 0)


NOT_FREE = re.compile(r"\([^()]*(?:nemokam|free|gratis|kostenlos)[^()]*(?:netaikom|negalioj|not (?:apply|available|valid|included)|n't apply|gilt nicht|nicht)[^()]*\)|(?:nemokam|free|gratis|kostenlos)\w*(?: \w+){0,3} (?:netaikom|negalioj|(?:does |is )?not (?:apply|available|valid|included)|doesn't apply|gilt nicht)\w*", re.I)


def cheapest_delivery(lines: list[str], price: float) -> float | None:
    """The lowest delivery cost the shop's lines name, 0 when the order is above the free limit; None when they name none."""
    lines = [row for row in (NOT_FREE.sub(" ", EXTRA.sub(" ", r)) for r in lines) if shop.FREE.search(row) or not shop.NOT_DELIVERY.search(row)]
    free = [n for row in lines if shop.FREE.search(row) for n, _ in prices.money(row)]
    if free and price >= min(free):
        return 0.0
    costs = [n for row in lines if not shop.FREE.search(row) for n, _ in prices.money(row) if n < 40]
    return min(costs) if costs else None
