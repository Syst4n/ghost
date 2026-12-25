"""A shop's whole range, cheapest first (KHA-150). A web search shows a few products and a listing page the first twenty or so, so "the
cheapest" named from those was wrong twice on 24 Dec 2026. The shop's own shelves hold every product of a kind; its search box also
matches names ("ost" finds bread with cheese, "lax" fish balls), so that is only used when no shelf fits."""
from __future__ import annotations

import json
import re
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable
from urllib.parse import quote

SHOPS = {"willys": "https://www.willys.se", "hemköp": "https://www.hemkop.se", "hemkop": "https://www.hemkop.se"}
PAGE_SIZE = 100
MAX_PAGES = 8    # for each shelf; all cheese at Willys is five pages
AT_ONCE = 4
MAX_SHELVES = 4
SHOWN = (30, 8)  # the cheapest ones the model reads, for the unit most are priced in and the next: coffee is priced per kilo and per cup
FEWEST = 3       # fewer search matches than this: the word was wrong, try the next way
TIMEOUT = 3      # a dropped connection is tried anew at once: that is faster than waiting for the old one
TRIES = 4
KEEP_S = 86400   # a shop's shelves are read once a day
Get = Callable[[str], dict]


def shop_in(question: str) -> str:
    """The address of the shop he named, or ""."""
    said = question.casefold()
    return next((site for name, site in SHOPS.items() if re.search(rf"(?<!\w){name}(?!\w)", said)), "")


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0"})
    for left in range(TRIES - 1, -1, -1):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as res:  # noqa: S310 - only the addresses in SHOPS
                return json.load(res)
        except urllib.error.HTTPError:  # the shop answered: asking again doesn't help
            raise
        except OSError:
            if not left:
                raise
    raise AssertionError("unreachable")


def _tree(site: str, get: Get, keep: Path | None) -> dict:
    """The shop's shelves, from today's copy on disk if there is one; an older copy when the shop can't be reached."""
    file = keep / f"shelves-{re.sub(r'[^a-z]', '', site.split('www.')[-1])}.json" if keep else None
    old = None
    if file and file.is_file():
        try:
            old = json.loads(file.read_text(encoding="utf-8"))
        except ValueError:
            old = None  # half written: read it from the shop again
        if old and time.time() - file.stat().st_mtime < KEEP_S:
            return old
    try:
        tree = get(f"{site}/leftMenu/categorytree")
    except OSError:
        if old:
            return old
        raise
    if file and tree.get("children"):
        file.parent.mkdir(parents=True, exist_ok=True)
        part = file.with_suffix(f".{time.time_ns()}")
        part.write_text(json.dumps(tree, ensure_ascii=False), encoding="utf-8")
        part.replace(file)
    return tree


def shelves(site: str, keep: Path | None = None, get: Get = _get) -> tuple[str, list[str]]:
    """(the shop's shelves as short numbered lines, their addresses by number)."""
    lines, urls = [], []

    def add(node: dict) -> str:
        urls.append(str(node.get("url") or ""))
        return f"{len(urls) - 1} {' '.join(str(node.get('title') or '').split())}"

    def walk(node: dict, depth: int) -> None:
        for child in node.get("children") or []:
            if not child.get("url"):
                continue
            below = child.get("children") or []
            name = add(child)
            if below and not any(c.get("children") for c in below):
                name += ": " + ", ".join(add(c) for c in below if c.get("url"))
                lines.append("  " * depth + name)
            else:
                lines.append("  " * depth + name)
                walk(child, depth + 1)

    walk(_tree(site, get, keep), 0)
    return "\n".join(lines), urls


def _amount(price: object) -> float:
    found = re.search(r"\d+(?:[.,]\d+)?", str(price or "").replace("\xa0", "").replace(" ", ""))
    return float(found[0].replace(",", ".")) if found else float("inf")


def _all(address: str, get: Get) -> tuple[list[dict], bool]:
    """(every product behind this address, whether that was all of them)."""
    def page(n: int) -> dict:
        return get(f"{address}size={PAGE_SIZE}&page={n}")

    first = page(0)
    count = int((first.get("pagination") or {}).get("numberOfPages") or 1)
    with ThreadPoolExecutor(AT_ONCE) as pool:
        rest = list(pool.map(page, range(1, min(count, MAX_PAGES))))
    rows = [r for d in (first, *rest) for r in d.get("results") or [] if isinstance(r, dict) and r.get("code") and r.get("price")]
    return rows, count <= MAX_PAGES


def _weight(r: dict) -> float | None:
    """The usual weight of one piece of something priced per kilo (0 = unknown), None for a normal pack."""
    return float(r.get("averageWeight") or 0) if str(r.get("priceUnit") or "").endswith("/kg") else None


def _pack(r: dict) -> float:
    weight = _weight(r)
    return _amount(r["price"]) * (1 if weight is None else weight or float("inf"))


def _row(site: str, r: dict) -> str:
    """One product. Cheese cut by weight has its price per kilo in "price", so what one piece costs is worked out."""
    per = f"{r.get('comparePrice') or '?'}/{r.get('comparePriceUnit') or '?'}"
    weight, price = _weight(r), str(r["price"])
    if weight is not None:
        price = f"about {_pack(r):.0f} kr a piece, sold by weight" if weight else "sold by weight"
    place = str(r.get("googleAnalyticsCategory") or "").replace("|", " > ")
    return f"{r.get('name')}, {r.get('productLine2') or r.get('manufacturer') or ''}: {price}, {per}{f' [{place}]' if place else ''} {site}/produkt/{r['code']}"


def without(products: str, others: list[int], most: int, given: str = "") -> str:
    """The products for the bot to keep in the chat, cheapest first, starting at the one he was just `given` (its address). The model
    marks what does NOT fit, the safe way round: marking too little leaves a wrong one on the list, never a list of one cheese."""
    rows = [m[2] for m in re.finditer(r"^(\d+)\. (.+)$", products, re.M) if int(m[1]) not in others]
    start = next((n for n, r in enumerate(rows) if given and r.endswith(f" {given}")), 0)
    return "\n".join(f"- {r}" for r in rows[start:start + most])


def _plain(text: str) -> str:
    """"Kyckling Filè" and "kycklingfilé" are the same word, and "smör" is "smor" in an address."""
    return "".join(c for c in unicodedata.normalize("NFD", text.casefold()) if c.isalnum())


def whole_groups(urls: list[str], every: list[str]) -> list[str]:
    """The picked shelves; most shelves of one group picked = the whole group, so no kind of cheese is left out."""
    out = list(dict.fromkeys(u for u in urls if u))
    for group in dict.fromkeys(u.rsplit("/", 1)[0] for u in out if u.count("/") >= 2):
        inside = {u for u in every if u.startswith(f"{group}/")}
        picked = [u for u in out if u in inside]
        if group in out or (len(picked) >= 3 and len(picked) * 3 >= len(inside)):
            out = [group, *(u for u in out if u not in inside and u != group)]
    return out[:MAX_SHELVES]


def on_shelves(site: str, urls: list[str], words: list[str], by_pack: bool = False, get: Get = _get) -> tuple[str, str]:
    """(page he can open, products as text) from these shelves, only names with one of the `words` if given; ("", "") when that leaves too little."""
    urls = list(dict.fromkeys(u for u in urls if u))[:MAX_SHELVES]
    found = [_all(f"{site}/c/{u}?", get) for u in urls]
    rows = [r for some, _ in found for r in some]
    said = [w for w in map(_plain, words) if w]
    if said and not any(_plain(part) in said for u in urls for part in u.split("/")):  # on the shelf "ost" a Gouda is cheese without saying so
        rows = [r for r in rows if any(w in _plain(f"{r.get('name')}{r.get('manufacturer') or ''}") for w in said)]
    return _listed(site, f"{site}/sortiment/{urls[0]}" if urls else "", rows, all(whole for _, whole in found), by_pack, 1)  # two kinds of bananas is all there is


def by_name(site: str, word: str, by_pack: bool = False, get: Get = _get) -> tuple[str, str]:
    """The same from the shop's search box."""
    rows, whole = _all(f"{site}/search?q={quote(word)}&", get)
    return _listed(site, f"{site}/sok?q={quote(word)}", rows, whole, by_pack)


def _listed(site: str, page: str, rows: list[dict], whole: bool, by_pack: bool, fewest: int = FEWEST) -> tuple[str, str]:
    buyable = list({str(r["code"]): r for r in rows if not r.get("outOfStock")}.values())
    if len(buyable) < fewest:
        return "", ""
    units: dict[str, list[dict]] = {}
    for r in sorted(buyable, key=_pack if by_pack else lambda r: _amount(r.get("comparePrice") or r["price"])):
        units.setdefault("" if by_pack else str(r.get("comparePriceUnit") or "?"), []).append(r)
    groups = sorted(units.values(), key=len, reverse=True)[:len(SHOWN)]  # most cheese is priced per kilo, a cheese slicer per piece
    shown = [r for rows_of, most in zip(groups, SHOWN) for r in rows_of[:most]]
    order = "by the price of one pack, lowest first" if by_pack else "by price per unit, cheapest first (never compare a price per kilo with one per piece or cup)"
    return page, (f"{len(buyable)} products in stock were compared{'' if whole else ' (the shop has more than were read)'}. These are the cheapest, {order}:\n"
                  + "\n".join(f"{n}. {_row(site, r)}" for n, r in enumerate(shown, 1)))
