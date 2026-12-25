"""What shops say about their own products, read by code: name, price, stock and delivery (KHA-134).

Most shops describe each product for search engines (schema.org Product, microdata, or Shopify's product file). That is
exact and costs no model, so many products can be compared before a model sees any. Category pages give product links with
the price next to them. Pages are asked for plainly, once each, and only from public addresses."""
from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

from . import prices, web
from .prices import amount, money

TIMEOUT = 12
TRY_AGAIN_AFTER = (4, 0)  # seconds
MISSING: set[str] = set()  # pages that no longer exist
LANDED: dict[str, str] = {}  # where an address that forwards ended up
REFUSED: set[str] = set()  # sites that turned this program away; the next plan doesn't search them
LOST: dict[str, str] = {}  # why a site gave nothing, for the log
PACE = 1.2               # seconds between two pages of one site: a dozen quick searches got "too many requests"
BUSY_WAIT, BUSY_LONGEST = 20, 40  # after "too many requests"
ANSWERED: set[str] = set()  # sites that gave a page before
SLOW: set[str] = set()   # sites that said "too many requests": asked at SLOW_PACE from then on
SLOW_PACE = 5.0
_paced: dict[str, list] = {}
_rules: dict[str, list[tuple[str, bool]]] = {}
_guard = threading.Lock()
MAX_BYTES = 4_000_000
AGENT = "Mozilla/5.0 (compatible; shopping-assistant/1.0)"
SKIP_TAGS = frozenset(("script", "style", "noscript", "template", "svg", "select"))
BLOCKS = frozenset("p div li tr td th h1 h2 h3 h4 h5 h6 br section article ul ol table dt dd header footer nav aside main form button option label".split())
STOCK = {"instock": "in stock", "onlineonly": "in stock", "limitedavailability": "in stock, few left", "instoreonly": "only in the physical shop",
         "outofstock": "sold out", "soldout": "sold out", "discontinued": "no longer sold", "backorder": "on back order, not in stock now",
         "preorder": "pre-order, not in stock now"}
NONE_LEFT = re.compile(r"\b(?:stock|in stock|likutis|sandėlyje|lager|bestand|stan|zapas)\s*:?\s*0\b(?![.,]\d)|sold out|out of stock|not available|currently unavailable|išparduota|neturime|nėra sandėlyje|šiuo metu nėra|"
                       r"prekė šiuo metu papildoma|ausverkauft|nicht verfügbar|agotado|épuisé|esaurito|wyprzedan|niedostępn|izpārdots|läbi müüdud|loppuunmyyty|slutsåld", re.I)
GONE = ("sold out", "no longer sold")
DELIVERY = re.compile(r"pristat|deliver|shipping|versand|liefer|livraison|env[ií]o|spedizion|dostaw|wysy[lł]k|piegād|tarne|toimit|verzend|leverans", re.I)
LISTING_ROWS = 60
PRICE_ROWS = 40         # a product's own price is within this many lines after its name
PICTURE = re.compile(r"\.(?:jpe?g|png|webp|gif|svg|avif|pdf)$", re.I)
OTHERS = re.compile(r"also (?:bought|like|viewed)|similar|related|recommended|panaš|kiti pirko|susij|rekomenduo|kunden kauften|ähnlich|zubehör|podobne|polecane", re.I)
PAST = re.compile(r"anksčiau galioj|previous offers|expired offers|no longer available offers|frühere angebote|nicht mehr verfügbare", re.I)  # what a comparison lists after today's offers
IN_STOCK = re.compile(r"\bin stock\b|\byra sandėlyje|\bturime\b|auf lager|en stock|disponibile|na stanie|ir noliktavā|laos olemas", re.I)
LONGEST_INFO_PATH = 70
OFFER_PATH = re.compile(r"nemokam|free|gratis|akcij|pasiulym|sale", re.I)  # "free delivery" product lists, not the terms
WAY = re.compile(DELIVERY.pattern + r"|paštomat|pastomat|kurjer|courier|locker|parcel|paketa|pakiautomaa|omniva|dpd|venipak|unisend|smartpost|lp express|siunt", re.I)
NOT_DELIVERY = re.compile(r"\bc\.?o\.?d\b|cash on delivery|in cash|gryn|(?:apmok|atsiskait|mok)\w* (?:\w+ ){0,3}(?:pristatymo metu|atsiimant|kurjeriui)|pristatymo metu|administravim|aptarnavim|handling|service fee|surcharge|nachnahme|bearbeitungsgeb|contre[- ]remboursement|contrassegno|contra ?reembolso|pobrani|efterkrav|postiennakko|"
                          r"minimal|minimum|mindestbestell|mindermengen|krepšeli|insurance|draudim|return|grąžinim|rücksend", re.I)  # money a delivery page names that isn't the delivery cost
FREE = re.compile(r"nemokam|\bfree\b|gratis|kostenlos|gratuit|bezmaksas|tasuta|darmow", re.I)
COUNTED = re.compile(r"\(\d+\)$")
TO_SELLER = re.compile(r"(?:[^\W\d_]+ ){1,3}((?:www\.)?[a-z0-9-]{1,40}(?:\.[a-z]{2,3})?\.[a-z]{2,4})", re.I)  # "To the shop name.lt"
SELLER = re.compile(r"(?:www\.)?[a-z0-9-]{1,40}(?:\.[a-z]{2,3})?\.[a-z]{2,4}", re.I)


def _hidden(a: dict[str, str]) -> bool:
    """An element the page doesn't show: a "sold out" kept ready for later says nothing about today."""
    names = a.get("class", "").lower().split()
    return "hidden" in a or bool(re.search(r"display\s*:\s*none", a.get("style", ""), re.I)) or bool({"hidden", "d-none"} & set(names)) and not any(re.search(r":|^d-\w+-", n) for n in names)


def _off(a: dict[str, str]) -> bool:
    return "disabled" in a or a.get("aria-disabled", "").lower() == "true" or bool({"disabled", "btn-disabled", "is-disabled"} & set(a.get("class", "").lower().split()))


class Page(HTMLParser):
    """The page as rows [(text, address of the link it is in, its size class)], its product data and its links."""

    def __init__(self, text: str) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[tuple[str, str]] = []
        self.data: list[str] = []
        self.meta: dict[str, str] = {}
        self.props: list[tuple[str, str]] = []
        self.links: list[tuple[str, str]] = []
        self.title = ""
        self.h1 = ""
        self._skip: list[str] = []
        self._json = self._in_title = self._in_h1 = False
        self._unseen: list = []            # [tag, how deep] of an element the page hides
        self.unseen: set[int] = set()      # rows inside one
        self._dead = ""
        self.off: set[int] = set()         # rows on a button that is switched off
        self._href, self._words = "", ""
        self._prop = ""
        self.feed(text)
        self._flush()

    def _flush(self) -> None:
        text = " ".join(self._words.split())
        if text:
            if self._unseen:
                self.unseen.add(len(self.rows))
            if self._dead:
                self.off.add(len(self.rows))
            self.rows.append((text, self._href))
            if self._href:
                self.links.append((self._href, text))
        self._words = ""

    def handle_starttag(self, tag, attrs) -> None:
        a = {k: v or "" for k, v in attrs}
        if self._unseen:
            self._unseen[1] += tag == self._unseen[0]
        elif tag in BLOCKS - {"br"} and _hidden(a):
            self._flush()
            self._unseen = [tag, 1]
        if tag == "script" and "ld+json" in a.get("type", ""):
            self._json = True
            self.data.append("")
        elif tag in SKIP_TAGS:
            self._skip.append(tag)
        elif tag == "meta" and (name := a.get("property") or a.get("name")):
            self.meta.setdefault(name.lower().replace("product.", "product:").replace("price.", "price:"), a.get("content", ""))
        if prop := a.get("itemprop", "").lower():
            value = a.get("content") or a.get("href")
            if value:
                self.props.append((prop, value))
            else:
                self._prop = prop
        if tag == "title":
            self._in_title = True
        if tag == "h1":
            self._in_h1 = True
        if tag == "a":
            self._flush()
            self._href = a.get("href", "")
            if label := a.get("title") or a.get("aria-label"):
                self.links.append((self._href, " ".join(label.split())))
        elif tag == "img" and self._href and a.get("alt"):
            self.links.append((self._href, " ".join(a["alt"].split())))
        elif tag in BLOCKS:
            self._flush()
        if tag == "input" and a.get("type", "").lower() in ("submit", "button") and a.get("value"):
            self._flush()
            self._dead, self._words = "input" if _off(a) else "", a["value"]
            self._flush()
            self._dead = ""
        elif tag in ("button", "a") and _off(a):
            self._dead = tag

    def handle_endtag(self, tag) -> None:
        if self._unseen and tag == self._unseen[0]:
            self._unseen[1] -= 1
            if not self._unseen[1]:
                self._flush()
                self._unseen = []
        if tag == "script":
            self._json = False
        if self._skip and tag == self._skip[-1]:
            self._skip.pop()
        if tag == "title":
            self._in_title = False
        if tag == "h1":
            self._in_h1 = False
        if tag == "a":
            self._flush()
            self._href = ""
        elif tag in BLOCKS:
            self._flush()
        if tag == self._dead:
            self._dead = ""

    def handle_data(self, data) -> None:
        if self._json:
            self.data[-1] += data
        elif self._in_title:
            self.title += data
        elif not self._skip:
            self._words += data
            if self._in_h1:
                self.h1 += data
            if self._prop and data.strip():
                self.props.append((self._prop, data.strip()))
                self._prop = ""

    def text(self) -> str:
        """What the page says, without its menus (short links without a number) and what it repeats."""
        seen: set[str] = set()
        return "\n".join(t for t, href in self.rows if not (href and len(t) < 40 and not re.search(r"\d", t)) and not (len(t) > 8 and t in seen or seen.add(t)))

    def _name_at(self) -> int:
        """The line with the product's name, -1 when the page has no heading."""
        title = _once(" ".join(self.h1.split()))
        return max((i for i, (t, _) in enumerate(self.rows) if title and t in (title, " ".join(self.h1.split()))), default=-1)

    def price_rows(self) -> list[str]:
        """The lines after the product's name where its own price stands, up to the next products."""
        at = self._name_at()
        out: list[str] = []
        for text, _ in self.rows[at + 1:at + 1 + PRICE_ROWS] if at >= 0 else []:
            if out and len(text) < 60 and OTHERS.search(text):
                break
            out.append(text)
        return out

    def stock_note(self) -> str:
        """A line close to the product's name that says it can't be bought now; some shops' product data says otherwise."""
        at = self._name_at()
        return next((t for i, (t, _) in enumerate(self.rows[at:at + 45], at) if i not in self.unseen and len(t) < 260 and NONE_LEFT.search(t) and not re.search(r"personali[sz]", t, re.I)), "")[:120] if at >= 0 else ""


# ---------------------------------------------------------------- fetching
def public(url: str) -> bool:
    """Only the open web: a link on a page may never lead the hub to this machine or the home network."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.port not in (None, 80, 443):
        return False
    try:
        return all(ipaddress.ip_address(i[4][0].split("%")[0]).is_global for i in socket.getaddrinfo(parts.hostname, parts.port or 443, proto=socket.IPPROTO_TCP))
    except (OSError, ValueError):
        return False


class _Public(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not public(newurl):
            return None
        if urlsplit(newurl).path != "/robots.txt" and not allowed(newurl):  # a link that forwards to a closed page is closed too
            LOST[web.site(newurl)] = "asks programs not to open these pages"
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_open = urllib.request.build_opener(_Public).open


def rules(text: str) -> list[tuple[str, bool]]:
    """[(path pattern, allowed)] that a robots.txt sets for programs it doesn't name."""
    out: list[tuple[str, bool]] = []
    agents: list[str] = []
    naming = False
    for raw in text.splitlines():
        key, _, value = raw.split("#")[0].partition(":")
        key, value = key.strip().lower(), value.strip()
        if key == "user-agent":
            agents = [*agents, value] if naming else [value]
            naming = True
        elif key in ("allow", "disallow"):
            naming = False
            if "*" in agents and value:
                out.append((value, key == "allow"))
        elif key:
            naming = False
    return out


def welcome(path: str, said: list[tuple[str, bool]]) -> bool:
    """The longest rule that fits the path decides, as search engines read it."""
    fits = [(len(p), ok) for p, ok in said if re.match(re.escape(p).replace(r"\*", ".*").replace(r"\$", "$"), path)]
    return max(fits)[1] if fits else True


def allowed(url: str) -> bool:
    """The site lets programs open this address."""
    parts = urlsplit(url)
    host = f"{parts.scheme}://{parts.netloc}"
    if host not in _rules:
        try:
            with _open(urllib.request.Request(f"{host}/robots.txt", headers={"User-Agent": AGENT}), timeout=TIMEOUT) as res:
                _rules[host] = rules(res.read(300_000).decode("utf-8", "replace"))
        except Exception:  # noqa: BLE001 - no rules to read; the page itself still can say no
            _rules[host] = []
    return welcome(parts.path + (f"?{parts.query}" if parts.query else ""), _rules[host])


def _turn(host: str) -> None:
    """Waits until this site may be asked again."""
    with _guard:
        slot = _paced.setdefault(host, [threading.Lock(), 0.0])
    with slot[0]:
        time.sleep(max(0.0, slot[1] + (SLOW_PACE if host in SLOW else PACE) - time.monotonic()))
        slot[1] = time.monotonic()


def _busy(exc: urllib.error.HTTPError) -> float:
    after = (exc.headers.get("Retry-After") if exc.headers else None) or ""
    return min(float(after), BUSY_LONGEST) if after.isdigit() else BUSY_WAIT


def get(url: str, live: bool = False, once: bool = False) -> str:
    """The page as the shop sends it, "" when it doesn't answer or says no."""
    def run() -> str:
        if not public(url):
            return ""
        if not allowed(url):
            LOST[web.site(url)] = "asks programs not to open these pages"
            return ""
        _turn(web.site(url))
        req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "text/html,application/json;q=0.9,*/*;q=0.5", "Accept-Language": "en;q=0.8,*;q=0.5"})
        with _open(req, timeout=TIMEOUT) as res:
            LANDED[url] = res.geturl()
            ANSWERED.add(web.site(url))
            if not re.search(r"html|json|xml", res.headers.get("Content-Type") or "html"):
                return ""
            return res.read(MAX_BYTES).decode(res.headers.get_content_charset() or "utf-8", "replace")
    if web.site(url) in REFUSED:
        return ""
    waited = False
    for wait in (TRY_AGAIN_AFTER[-1:] if once else TRY_AGAIN_AFTER) + (0,):
        try:
            return run() if live else web._cached("shop", url, run)
        except urllib.error.HTTPError as exc:  # the shop said no: not asked again
            if exc.code == 429 and not waited:  # asked too fast: once more after a pause, "not found" would be wrong
                if web.site(url) not in ANSWERED:  # a new shop that is busy is left for another day
                    LOST[web.site(url)] = "too many requests"
                    return ""
                waited = True
                SLOW.add(web.site(url))
                time.sleep(_busy(exc))
                continue
            if exc.code == 429:
                LOST[web.site(url)] = "too many requests"
            if exc.code in (401, 403):
                LOST[web.site(exc.geturl() or url)] = "turns programs away"
                REFUSED.add(web.site(exc.geturl() or url))  # the shop a link forwards to, not the page that names it
            if exc.code in (404, 410):
                MISSING.add(url)
            return ""
        except Exception:  # noqa: BLE001 - once more for a dropped line, then this shop is left out
            LOST[web.site(url)] = "no answer"
            if once or waited or not wait:
                break
            time.sleep(wait)
    return ""


def text_of(url: str, live: bool = False) -> str:
    raw = get(url, live)
    return Page(raw).text() if raw else ""


# ---------------------------------------------------------------- one product
def _nodes(value):
    if isinstance(value, list):
        for v in value:
            yield from _nodes(v)
    elif isinstance(value, dict):
        yield value
        for v in value.values():
            yield from _nodes(v)


def _is(node: dict, kind: str) -> bool:
    t = node.get("@type")
    return kind in (t if isinstance(t, list) else [t])


def _name(value) -> str:
    value = value.get("name") if isinstance(value, dict) else value[0] if isinstance(value, list) and value else value
    return " ".join(html.unescape(str(value or "")).split()) if not isinstance(value, (dict, list)) else ""


def _stock(value) -> str:
    return STOCK.get(re.sub(r"[^a-z]", "", str(value or "").lower().rsplit("/", 1)[-1]), "")


def _ids(product: dict) -> str:
    """The maker's part number and EAN, as the shop gives them."""
    return " ".join(dict.fromkeys(str(product.get(k)) for k in ("mpn", "model", "gtin13", "gtin", "ean") if isinstance(product.get(k), (str, int)) and product.get(k)))


def _offers(product: dict) -> list[dict]:
    """[{name, price, currency, stock}], one for each version the page prices."""
    out = []
    for node in _nodes([product.get("offers"), product.get("hasVariant")]):
        if _is(node, "Product") and node.get("offers"):
            for o in _nodes(node["offers"]):
                o.setdefault("_of", _name(node))
        spec = node.get("priceSpecification")
        spec = spec[0] if isinstance(spec, list) and spec else spec
        price = amount(node.get("price") or node.get("lowPrice") or (spec or {}).get("price") if isinstance(spec, (dict, type(None))) else node.get("price"))
        if price and (_is(node, "Offer") or _is(node, "AggregateOffer")):
            out.append({"name": node.get("_of") or _name(node), "price": price, "stock": _stock(node.get("availability")),
                        "currency": str(node.get("priceCurrency") or (spec or {}).get("priceCurrency") or "")})
    return out


def _alike(a: str, b: str) -> float:
    x, y = (set(re.findall(r"\w{2,}", t.lower())) for t in (a, b))
    return len(x & y) / (len(x | y) or 1)


def is_model(name: str, wanted: str) -> bool:
    """True when a product's name has the maker or model words of a search, and its model number when it has one."""
    has = set(re.findall(r"\w{2,}", name.lower()))
    words = re.findall(r"\w{2,}", wanted.lower())[:4]  # "<maker and model> <price> <country>": the model comes first
    codes = {w for w in words if re.search(r"\d", w)}
    return codes <= has and len(has & set(words)) >= min(2, len(words))


def card(url: str, raw: str, wanted: str = "") -> dict | None:
    """{url, site, name, price, currency, stock, brand, rating, versions, member, agrees, unsure}: the one product this page sells, or None.

    A shop without product data counts only when its page says it is a product, or its heading is the `wanted` model."""
    if raw.lstrip()[:1] == "{":
        return _shopify(url, raw)
    page = Page(raw)
    title = _once(" ".join((page.h1 or page.meta.get("og:title") or page.title).split()))
    found = []
    for block in page.data:
        try:
            nodes = list(_nodes(json.loads(block.strip().rstrip(";"), strict=False)))
        except ValueError:
            continue
        found += [n for n in nodes if (_is(n, "Product") or _is(n, "ProductGroup")) and _offers(n)]
    same = sorted(found, key=lambda n: -_alike(_name(n), title))
    row = None
    if same and (len(found) == 1 or _alike(_name(same[0]), title) >= 0.3):
        node = same[0]
        rows = _offers(node)
        score = node.get("aggregateRating") if isinstance(node.get("aggregateRating"), dict) else {}
        row = {"name": _name(node) or title, "ids": _ids(node), "brand": _name(node.get("brand")), **{k: rows[0][k] for k in ("price", "currency", "stock")}, "versions": rows,
               "rating": f"{score.get('ratingValue')} from {score.get('reviewCount') or score.get('ratingCount')} ratings" if score.get("ratingValue") and (score.get("reviewCount") or score.get("ratingCount")) else ""}
    elif not found:
        props: dict[str, str] = {}
        for k, v in page.props:
            props.setdefault(k, v)
        price = amount(props.get("price") or page.meta.get("product:price:amount") or page.meta.get("og:price:amount"))
        if price:
            row = {"name": title or props.get("name", ""), "brand": props.get("brand", ""), "price": price,
                   "currency": props.get("pricecurrency") or page.meta.get("product:price:currency") or page.meta.get("og:price:currency") or "",
                   "stock": _stock(props.get("availability") or page.meta.get("product:availability") or page.meta.get("og:availability")),
                   "versions": [], "rating": ""}
        elif title and (page.meta.get("og:type", "").lower() in ("product", "og:product", "product.item") or wanted and is_model(title, wanted)):  # no data: only what the page shows
            rows = page.price_rows()
            row = {"name": title, "brand": "", "price": None, "currency": next((c for r in rows for _, c in prices.normal(r)), ""),
                   "stock": "in stock" if any(len(r) < 60 and IN_STOCK.search(r) for r in rows) else "", "versions": [], "rating": ""}
    if not row or not row["name"]:
        return None
    listed = [p for p in [row["price"], *(v["price"] for v in row["versions"])] if p]
    checked = prices.judge(listed, page.price_rows())
    if checked["agrees"] is None and checked["price"] and listed and prices.shows(checked["price"], [t for t, _ in page.rows]):
        checked = {**checked, "agrees": True}  # shown elsewhere on the page, and nothing next to the name says otherwise
    if not listed and not checked["price"]:
        return None
    return {"url": url, "site": web.site(url), **row, **_for_all(raw, page, checked), "name": row["name"].replace("|", ",")}


def _for_all(raw: str, page: Page, checked: dict) -> dict:
    """What anyone pays, when the shop's data gives the price for its club ("Loyalty price 79 99 129,00") or with a discount code."""
    price = checked["price"]
    if not price:
        return checked
    whole, cents = f"{price:.2f}".split(".")
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style|svg|template)\b.*?</\1>", " ", raw)))
    for m in re.finditer(rf"(?<![\d.,]){whole}\s?[.,]?\s?{cents}(?!\d)", text):
        if prices.MEMBER.search(text[max(0, m.start() - 40):m.start()]):
            after = re.match(r"[\s€]*(\d{1,5}[.,]\d{2})(?!\d)", text[m.end():m.end() + 25])
            full = prices.amount(after[1]) if after else None
            return {**checked, "price": full if full and full > price else None, "member": price, "agrees": True}
    named = prices.amount(page.meta.get("product:price:amount") or page.meta.get("og:price:amount"))
    if checked["agrees"] is None and named and price < named < 2 * price:
        return {**checked, "price": named, "code": price}
    return checked


def size_left(raw: str, size: str) -> bool | None:
    """Whether this size can be bought, from the list behind the page's size buttons; None when the page has none."""
    want = re.sub(r"\W", "", size).lower()
    left = [m[2].lower() == "true" for m in re.finditer(r'"label"\s*:\s*"([^"]{1,30})"[^{}]{0,300}?"(?:isInStock|inStock|in_stock|available)"\s*:\s*(true|false)', raw, re.I) if re.sub(r"\W", "", m[1]).lower() == want]
    return any(left) if want and left else None


def _once(title: str) -> str:
    """A heading some shops print twice (for phone and computer) without a space between."""
    half = len(title) // 2
    return title[:half].strip() if half > 8 and title[:half].strip() == title[half:].strip() else title


def _sold_at(raw: str, url: str) -> list[dict]:
    """The rows of a price comparison: [{site, link, price, currency, ship}], without old, sold out and members-only ones."""
    home = web.site(url) if "/" in url else url
    base = url if "/" in url else f"https://{home}/"
    price = ship = None
    link, title, group, off = "", "", "", False
    out: list[dict] = []
    for text, href in Page(raw).rows:
        if len(text) < 90 and PAST.search(text):
            break
        seller = SELLER.fullmatch(text) or href and TO_SELLER.fullmatch(text)
        if len(text) < 60 and (got := money(text)):
            if DELIVERY.search(text) or re.search(r"достав", text, re.I):
                ship = got[0]
            else:
                price, ship = (got[0], None) if not price or got[0] != price else (price, ship)
        elif price and seller and web.site(f"https://{seller[seller.lastindex or 0]}") != home:
            name = seller[seller.lastindex or 0].lower()
            if not off:
                out.append({"site": web.site(f"https://{name}"), "name": name, "link": link, "title": title, "group": group, "price": price[0], "currency": price[1], "ship": ship[0] if ship else None})
            price = ship = None
            link, title, group, off = "", "", "", False
        elif len(text) < 120 and (NONE_LEFT.search(text) or prices.MEMBER.search(text)):
            off = True
        elif href and len(text) > 9 and not href.startswith(("#", "javascript", "mailto", "tel")):
            address = urljoin(base, html.unescape(href))
            if COUNTED.search(text):  # "compare prices (30)": the page that compares this product
                group = address
            elif address != link:
                link, title, off, price, ship = address, text, False, None, None
    return sorted(out, key=lambda r: r["price"] + (r["ship"] or 0))


def listed(url: str, raw: str) -> list[dict]:
    """The rows of a price comparison, or of its search page, that name a product, a shop and a price of today."""
    home = web.site(url)
    rows = [r for r in _sold_at(raw, url) if r["link"] and web.site(r["link"]) in (home, r["site"])]  # a footer also names companies
    return rows if len({r["site"] for r in rows}) > 1 or rows and compares(raw) else []


def sold_at(url: str, raw: str) -> list[dict]:
    """The shops a price comparison page sends its visitors to, cheapest first, each once; [] on any other page."""
    rows = {r["site"]: r for r in reversed(listed(url, raw))}
    return sorted(rows.values(), key=lambda r: r["price"] + (r["ship"] or 0))


def compares(raw: str) -> bool:
    """A price comparison page, also one whose shops have all sold out."""
    return any(len(t) < 90 and PAST.search(t) for t, _ in Page(raw).rows)


def plain(url: str) -> str:
    """The address without what says where the visitor came from."""
    parts = urlsplit(url)
    kept = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not re.match(r"utm_|gclid|fbclid|ref$|aff", k, re.I)]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(kept), ""))


def sellers(raw: str, home: str = "") -> list[str]:
    """On a price comparison page: "shop.lt 35.00 EUR + 4.99 delivery" for each shop it names, cheapest first."""
    rows = {r["name"]: r for r in reversed(_sold_at(raw, home or "none")) if not r["link"] or web.site(r["link"]) in (home, r["site"], "none")}
    best = sorted(rows.values(), key=lambda r: r["price"] + (r["ship"] or 0))
    return [f"{r['name']} {r['price']:.2f} {r['currency']}" + (f" + {r['ship']:.2f} delivery" if r["ship"] else "") for r in best] if len(best) > 1 else []


def _shopify(url: str, raw: str) -> dict | None:
    try:
        p = json.loads(raw)
    except ValueError:
        return None
    rows = [{"name": str(v.get("title") or ""), "price": round((v.get("price") or 0) / 100, 2), "stock": "in stock" if v.get("available") else "sold out", "currency": ""}
            for v in p.get("variants") or [] if isinstance(v, dict)]
    if not rows or not p.get("title"):
        return None
    first = next((r for r in rows if r["stock"] == "in stock"), rows[0])
    return {"url": url, "site": web.site(url), "name": str(p["title"]), "brand": str(p.get("vendor") or ""), "price": first["price"], "currency": "",
            "stock": first["stock"], "versions": rows, "rating": "", "member": None, "agrees": None, "unsure": ""}


def _tail(name: str, of: str) -> str:
    """A version's name without the product's own."""
    known = set(re.findall(r"\w+", of.lower()))
    left = " ".join(w for w in name.split() if not set(re.findall(r"\w+", w.lower())) <= known or re.search(r"\d", w))
    return (left or name).strip(" -,|")[:60]


def line(c: dict) -> str:
    """The product in one line, as the writer and the checker see it."""
    def price(r: dict) -> str:
        if r["price"] is None:
            return f"price unclear ({c.get('unsure') or 'none found'})"
        return f"{r['price']:.2f} {r['currency'] or c['currency']}".strip()
    extra = {(r["price"], r["stock"]): r for r in reversed(c["versions"]) if r["name"] and _alike(r["name"], c["name"]) < 0.95}
    if len(extra) > 1:  # one of each price and stock, those that can be bought first
        rows = sorted(extra.values(), key=lambda r: (r["stock"] in GONE, r["price"]))[:8]
        note = "; versions: " + ", ".join(f"{_tail(r['name'], c['name'])} {price(r)}{' ' + r['stock'] if r['stock'] else ''}" for r in rows)
    else:
        note = ""
    brand = f" ({c['brand']})" if c["brand"] and c["brand"].lower() not in c["name"].lower() else ""
    if c.get("note") and c["stock"] == "in stock":
        c = {**c, "stock": f"in stock by its data, but the page itself says \"{c['note']}\""}
    if c.get("sellers"):
        return f"{c['name'][:140]}{brand}, prices compared at {c['site']}, stock not stated: {', '.join(c['sellers'][:8])}"
    if c.get("via"):
        return f"{c['name'][:140]}: {price(c)} at {c['site']}, price as listed by {c['via']}, stock not stated"
    club = f", {c['member']:.2f} {c['currency']} only for members" if c.get("member") else ""
    return (f"{c['name'][:140]}{brand}: {price(c)}, {c['stock'] or 'stock not stated'}{club}"
            f"{', rated ' + c['rating'] if c['rating'] else ''}{note}")


# ---------------------------------------------------------------- category pages and delivery
def listing(url: str, raw: str) -> list[dict]:
    """[{url, name, price, currency}]: the products a category, search or price comparison page shows with a price."""
    page = Page(raw)
    home = web.site(url)
    label: dict[str, str] = {}
    for href, text in page.links:  # the longest text of a product's own links is its name
        if len(text) > len(label.get(href, "")) and not money(text) and len(text) < 200:
            label[href] = text
    out: dict[str, dict] = {}
    last, age = "", 0
    for text, href in page.rows:
        if href and len(label.get(href, "")) > 9 and not href.startswith(("#", "javascript", "mailto", "tel")):
            if href != last:
                last, age = href, 0
        age += 1
        found = prices.normal(text)
        if not found or not last or age > 14:
            continue
        address = urljoin(url, html.unescape(last)).split("#")[0]
        if web.site(address) != home or address == url or PICTURE.search(urlsplit(address).path):
            continue
        low = min(found)
        row = out.setdefault(address, {"url": address, "site": home, "name": label[last][:140], "price": low[0], "currency": low[1], "stock": "", "brand": "", "rating": "", "versions": []})
        if low[0] < row["price"] and low[0] > row["price"] * 0.4:  # the lower one is the sale price, a far lower one is per unit or a rate
            row["price"] = low[0]
    return list(out.values())[:LISTING_ROWS]


def delivery_page(url: str, raw: str) -> str:
    """The address of the shop's own page about delivery, "" when it links none."""
    best: dict[str, tuple] = {}
    for href, text in Page(raw).links:
        address = urljoin(url, href).split("#")[0]
        path = urlsplit(address).path
        if web.site(address) != web.site(url) or "checkout" in address or len(path) > LONGEST_INFO_PATH:  # long = a product with "delivery" in its name
            continue
        said, named = bool(DELIVERY.search(text) and len(text) < 60), bool(DELIVERY.search(path))
        if said or named:
            best.setdefault(address, (-(said + named), bool(OFFER_PATH.search(path)), len(path)))
    return min(best, key=best.get) if best else ""


def fees(text: str, room: int) -> list[str]:
    """The lines of a delivery page that say what delivery costs, each with the line that names the way of delivery."""
    rows = [r.strip() for r in text.splitlines() if r.strip()]
    keep: list[int] = []
    for i, row in enumerate(rows):
        near = next((k for k in (i, i - 1, i - 2) if k >= 0 and WAY.search(rows[k])), None)
        if near is not None and len(row) < 400 and (money(row) or FREE.search(row)):
            keep += [k for k in (near, i) if k not in keep]
    out: list[str] = []
    for k in keep:
        if rows[k] not in out and sum(map(len, out)) + len(rows[k]) <= room:
            out.append(rows[k])
    return out


def product(url: str, live: bool = False, wanted: str = "", raw: str = "") -> dict | None:
    """The product card of a page, from Shopify's product file when the page itself has none."""
    raw = raw or get(url, live)
    got = card(url, raw, wanted) if raw else None
    if "/products/" in urlsplit(url).path and (not got or not got["stock"]):
        extra = card(url, get(url.split("?")[0].rstrip("/") + ".js", live) or "x")
        if extra:
            extra["currency"] = (got or {}).get("currency") or Page(raw).meta.get("og:price:currency", "") if raw else ""
            got = extra
    return {**got, "sellers": sellers(raw, web.site(url)) if raw else [], "note": Page(raw).stock_note() if raw[:1] != "{" else "", "seen": time.strftime("%Y-%m-%d")} if got else None
