"""Any shop's product page, compared by code (KHA-150). A small model only says which products on the page are what he asked for, how much
is in the pack and what it costs; the hub checks each price against the page, works out the price per kilo or litre and ranks them. A
model that read, compared and ranked in one go named fish balls as the cheapest salmon (24 Dec 2026)."""
from __future__ import annotations

import re
from typing import Callable
from urllib.parse import urljoin

PAGE_CHARS = 80_000   # of each page once pictures and addresses are out; code reads all of it
WHOLE_CHARS = 26_000  # of a page the model gets whole, because code can't tell its products apart
ROWS = 15             # products the small model looks at in one go, the cheapest first: a page of 144 cheeses took it 46 s
MORE = 45             # and in one second go when too few of those fit: phones come after sixty cases
REPEATED = 5          # a line in more products than this ("Add to basket") says nothing about any of them
FEW = 3               # fewer that fit than this: look at the next ones too
HEAD_CHARS = 600     # the top of the page says which shop it is and how many products it has
NUMBER = re.compile(r"\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?(?!\d)|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?(?!\d)|\d+(?:[.,]\d+)?")
MONEY = re.compile(r"(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(?:kr\b|:-|sek\b|eur\b|€)|[€$£]\s?(\d[\d.,]*)", re.I)
PER = re.compile(r"(\d+(?:[.,]\d{1,2})?)\s?(?:kr|:-|€)?\s?/\s?(kg|l|liter|litre)\b", re.I)
SPLIT = re.compile(r"(\d{1,5})\s+(\d{2})\s*/\s*(?:st|kg|l|pc|each|ea|förp)\b", re.I)  # "21\n90/st"
PICTURE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
LINK = re.compile(r"\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)\s]+)[^)]*\)")
AMOUNT = re.compile(r"(?:(\d+)\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|hg|g|gram|liter|litre|l|dl|cl|ml|st|p|pack|pcs|rullar|rolls)\b", re.I)
UNITS = {"kg": ("kg", 1), "hg": ("kg", .1), "g": ("kg", .001), "gram": ("kg", .001), "l": ("l", 1), "liter": ("l", 1), "litre": ("l", 1), "dl": ("l", .1),
         "cl": ("l", .01), "ml": ("l", .001), "st": ("piece", 1), "p": ("piece", 1), "pack": ("piece", 1), "pcs": ("piece", 1), "rullar": ("piece", 1), "rolls": ("piece", 1)}

READ = """Below are pages of a shop or a price comparison site, read a moment ago. {{12}} after a name is the number of its link. Copy out every product that is the kind of thing he asks about. Don't pick or compare: a page with 40 such products gives 40 ROW lines. The hub finds the cheapest itself.
- What counts is what the thing is, not what its name mentions. Something only flavoured with it, made from it, filled with it, made for it or used with it is something else (asked for salmon: fish balls; for butter: butter mixed with rapeseed oil; for a phone: a case or a used one, unless he wants that; for headphones: a cable). A different brand, size, colour or cut is still the same thing, unless he named one.
- Leave out what is out of stock, and adverts for other things.
- Several prices at one product: take what anyone pays today for a new one, tax included. Not the price before a sale, without tax or for members only, and not a second, lower "from" price under the shops of a price comparison site: that is for used ones.
Reply in this form and nothing else, in the page's order, at most {rows} ROW lines:
TOTAL: how many products the page says it has in all, or -
ROW: link number, or the brand and name in words if it has no link number (never -) | what is in the pack (500 g, 1.5 l, 24 st; - if it isn't sold by amount) | price to pay now, with its currency, exactly as on the page
If nothing fits: NONE"""


NO_TAX = re.compile(r"^\W*(?:exkl\w*|excl\w*|ex|utan)\.? (?:moms|vat|tax)\b", re.I)
SHOP_PRICE = re.compile(r"(?:Pris )?(\d{1,3}(?: \d{3})+|\d+)(?:,\d{2})?\s?(?:\.-|:-|kr(?=Pris|\W|\d|$))", re.I)


def with_tax(line: str) -> str:
    """A line with the price with and without tax, without the second one: a small model took 192 kr for a price of 240 (24 Dec 2026)."""
    values = {_price(m[1]) for m in SHOP_PRICE.finditer(line)}
    return SHOP_PRICE.sub(lambda m: "" if _price(m[1]) == min(values) else m[0], line) if len(values) == 2 else line


def compact(text: str, base: str, first: int = 1) -> tuple[str, dict[int, str]]:
    """(the page without pictures and addresses, {link number: address})."""
    links: dict[int, str] = {}
    known: dict[str, int] = {}

    def link(m: re.Match) -> str:
        words, url = " ".join(m[1].replace("*", "").split()), urljoin(base, m[2])
        if not words or not url.startswith("http"):
            return words
        if url not in known:
            known[url] = first + len(links)
            links[known[url]] = url
        return f"{words} {{{known[url]}}}"

    out, last = [], ""
    for line in LINK.sub(link, PICTURE.sub("", text)).splitlines():
        line = " ".join(line.replace("\xa0", " ").split())
        if NO_TAX.match(line) and out:
            out[-1] = with_tax(out[-1])
        if line.startswith("#") and re.search(r"\w", line) and "{" not in line:  # a product name without a link of its own: the page it is on
            links[first + len(links)] = base
            line = f"{line} {{{first + len(links) - 1}}}"
        if re.search(r"\w", line) and line != last:
            out.append(line)
            last = line
    return "\n".join(out)[:PAGE_CHARS], links


def _price(text: str) -> float | None:
    found = re.search(r"\d[\d\s.,]*", text)
    if not found:
        return None
    raw = re.sub(r"\s", "", found[0]).strip(".,")
    if re.search(r"[.,]\d{1,2}$", raw):
        whole, cents = re.split(r"[.,](?=\d{1,2}$)", raw)
        raw = f"{re.sub(r'[.,]', '', whole)}.{cents}"
    else:
        raw = re.sub(r"[.,]", "", raw)
    return float(raw)


def _amount(text: str) -> tuple[str, float] | None:
    found = AMOUNT.search(text)
    if not found:
        return None
    unit, factor = UNITS[found[3].lower()]
    much = float(found[2].replace(",", ".")) * int(found[1] or 1) * factor
    return (unit, much) if much else None


def _digits(text: str) -> str:
    return re.sub(r"[\s.,:]", "", text)


def _currency(text: str) -> str:
    found = re.search(r"€|\$|£|kr|sek|eur|usd|gbp", text, re.I)
    return "kr" if not found or found[0].lower() in ("kr", "sek") else found[0]


def _shown(page: str) -> set[str]:
    """Every number on the page, digits only."""
    return {_digits(m[0]) for m in NUMBER.finditer(page)} | {m[1] + m[2] for m in SPLIT.finditer(page)}


def ranked(reply: str, page: str, links: dict[int, str]) -> tuple[str, str]:
    """(the products as numbered lines, the cheapest first, what they are ranked by). Prices the page doesn't show are left out."""
    shown, rows, seen = _shown(page), [], set()
    names = {int(m[2]): m[1].strip(" #*-") for m in reversed(list(re.finditer(r"([^{}\n]+) \{(\d+)\}", page)))}
    for line in re.findall(r"^\W*ROW:\s*(.+)$", reply, re.M):
        parts = [p.strip() for p in line.split("|")]
        if len(parts) < 3 or (price := _price(parts[2])) is None or _digits(re.search(r"\d[\d\s.,]*", parts[2])[0]) not in shown:
            continue
        number = re.fullmatch(r"\W*(\d+)\W*", parts[0])
        name, url = (names.get(int(number[1]), ""), links.get(int(number[1]), "")) if number else (parts[0], "")
        if not re.search(r"\w", name) or (key := (name.casefold(), price)) in seen:
            continue
        seen.add(key)
        rows.append((name, parts[1], parts[2], price, _amount(parts[1]), url))
    units = [r[4][0] for r in rows if r[4]]
    unit = max(set(units), key=units.count) if units else ""
    by_unit = bool(unit) and units.count(unit) * 2 > len(rows)
    per = lambda r: r[3] / r[4][1] if r[4] and r[4][0] == unit else float("inf")  # noqa: E731
    rows.sort(key=(lambda r: (per(r), r[3])) if by_unit else (lambda r: r[3]))
    out = [f"{n}. {r[0]}{f', {r[1]}' if r[1] not in ('', '-') else ''}: {r[2]}{f', {per(r):.2f} {_currency(r[2])}/{unit}' if by_unit and per(r) != float('inf') else ''}"
           f"{f' {r[5]}' if r[5] else ''}" for n, r in enumerate(rows, 1)]
    return "\n".join(out), f"price per {unit}" if by_unit else "price"


def keep(products: str, most: int) -> str:
    """The first products of a ranked list, for the bot to keep in the chat."""
    return "\n".join(f"- {r}" for r in re.findall(r"^\d+\. (.+)$", products, re.M)[:most])


def blocks(body: str) -> list[str]:
    """The page cut into pieces that each hold one product and its price (roughly: a name can end up in the piece before)."""
    out, piece, priced = [], [], False
    for line in body.splitlines():
        price = bool(MONEY.search(line))
        if priced and not price and (line.startswith("#") or re.search(r"\{\d+\}", line)):
            out.append("\n".join(piece))
            piece, priced = [], False
        piece.append(line)
        priced = priced or price
    return [*out, "\n".join(piece)] if priced else out


TOTAL = re.compile(r"(?<![\d.,])(\d{1,3}(?:[ .,]\d{3})+|\d+) (?:produkter|artiklar|varor|träffar|resultat|products|items|results)\b", re.I)
SAVING = re.compile(r"\b(?:du )?spara\w*|\b(?:you )?save\b|rabatt|discount|bonus|poäng|\boff\b", re.I)
STOCK = re.compile(r"lager|slut|stock|sold|utgår|begagn|used|moms|vat|medlem|member", re.I)


def short(pieces: list[str]) -> list[str]:
    """The products without the button texts and labels that stand at nearly all of them."""
    often: dict[str, int] = {}
    for piece in pieces:
        for line in set(piece.splitlines()):
            often[line] = often.get(line, 0) + 1
    dull = {line for line, n in often.items() if n > REPEATED and not re.search(r"\d|\{", line) and not STOCK.search(line)}
    return ["\n".join(line for line in p.splitlines() if line not in dull) for p in pieces]


def _least(piece: str) -> float | None:
    """The lowest price in a piece. What he saves is no price: "SPARA 80 kr" once hid the cheapest headphones (24 Dec 2026)."""
    lines = [line for line in piece.splitlines() if not SAVING.search(line)]
    return min((v for m in MONEY.finditer("\n".join(lines) if lines else piece) if (v := _price(m[1] or m[2]))), default=None)


def floors(pieces: list[str]) -> tuple[str, list[float]]:
    """(what is compared, for each piece the lowest it can possibly be): the price per kilo or litre where most show one or a pack size,
    else the price. A piece can hold other numbers too, so its product may cost more than this, never less."""
    per = [min((v for m in PER.finditer(p) if (v := _price(m[1]))), default=None) for p in pieces]
    if sum(v is not None for v in per) * 2 > len(pieces):
        return "unit", [0.0 if v is None else v for v in per]
    least = [_least(p) for p in pieces]
    most = [max((a[1] for m in AMOUNT.finditer(p) if (a := _amount(m[0])) and a[0] != "piece"), default=0.0) for p in pieces]
    if sum(m > 0 for m in most) * 2 > len(pieces):
        return "unit", [v / m if v and m else 0.0 for v, m in zip(least, most)]
    return "price", [v or 0.0 for v in least]


def _best(products: str, by: str) -> tuple[str, float]:
    """(what the ranked list compares, the lowest of it)."""
    first = products.splitlines()[0]
    per = re.search(r", (\d+\.\d\d) \S+/(?:kg|l)\b", first)
    if per:
        return "unit", float(per[1])
    return ("price" if by == "price" else "other"), _first_price(products) or 0.0


def _first_price(products: str) -> float | None:
    return _price(re.sub(r" https?://\S+$", "", products.splitlines()[0]).rsplit(": ", 1)[-1])


THEN = """

After the ROW lines, on a new line:
ANSWER: the answer to his question, by the rules below, from the cheapest of your ROW lines that is exactly what he asked for. It starts with the number of that product, like {{12}}, and holds no link.
{rules}"""


def _read(question: str, joined: str, ask: Callable[..., str], model: str, rules: str = "") -> str:
    return ask(model, READ.format(rows=MORE) + (THEN.replace("{{12}}", "{12}").replace("{rules}", rules) if rules else ""), f"QUESTION: {question}\n\n{joined}\n\nNow every product above that is the kind of thing in this question, cheap or dear, one ROW line each: {question}", "low", 2500)


def _draft(reply: str, products: str, links: dict[int, str], untold: bool) -> str:
    """The answer the model wrote with its rows, linked by the hub, if it is about the cheapest product and gives its price. `untold`: it
    doesn't know yet that only a part of the range was read."""
    text = reply.partition("ANSWER:")[2]
    about = re.match(r"\W*\{?(\d+)\}", text)
    if untold or not about or not (url := links.get(int(about[1]))):
        return ""
    lines = re.sub(r"\s*\{\d+\}|\s*\(?\[[^\]]*\]\([^)]*\)\)?", "", text[:about.start(1)].replace("{", "") + text[about.end():]).strip().splitlines()
    price = _first_price(products)
    row = next((r for r in products.splitlines() if r.endswith(f" {url}")), "")
    if not lines or not row or _first_price(row) != price or price not in {_price(m[1] or m[2]) for m in MONEY.finditer(lines[0])}:
        return ""
    site = ".".join(url.split("/")[2].split(".")[-2:])
    first = re.sub(r"^\*\*\s+", "**", lines[0].strip())
    return "\n".join([f"{first} ([{site}]({url}))", *lines[1:]])


def compare(question: str, pages: dict[str, str], ask: Callable[..., str], model: str, rules: str = "") -> tuple[str, str, str]:
    """(the page with most of them, the products that fit as a ranked list, the answer) from the pages that were read, ("", "", "") when
    nothing fits. The answer is "" when it must be written from the ranked list instead: it isn't about the cheapest one."""
    heads, pieces, whole, full, links = [], [], [], [], {}
    for url, text in pages.items():
        body, more = compact(text, url, len(links) + 1)
        links |= more
        heads.append(f"PAGE {url}\n{body[:HEAD_CHARS]}")
        whole.append(f"PAGE {url}\n{body[:WHOLE_CHARS]}")
        full.append(body)
        pieces += blocks(body)
    joined, (kind, low) = "\n\n".join(whole), floors(pieces)
    order = sorted(zip(low, short(pieces)), key=lambda p: p[0])
    said = max((int(_price(m[1]) or 0) for t in pages.values() for m in TOTAL.finditer(t.replace("\xa0", " "))), default=0)
    if rules and said > len(pieces) > 1:
        rules += f"\n- Only {len(pieces)} of the shop's {said} products were read: say in one line that there may be a cheaper one."
    top = [p for _, p in order[:ROWS]]
    # A page that code can't cut up goes to the model whole.
    last = _read(question, "\n\n".join([*heads, *top]) if len(order) > ROWS else joined, ask, model, rules)
    reply = last.split("ANSWER:")[0]
    products, by = ranked(reply, "\n".join(full), links)
    if rest := order[ROWS:]:
        same, best = _best(products, by) if products else ("", 0.0)
        few = len(products.splitlines()) < FEW or same != kind
        # Whatever could still be cheaper than the cheapest found is read too.
        if more := [p for v, p in rest if few or v < best][:MORE]:
            last = _read(question, "\n\n".join([*heads, *more]), ask, model, rules)
            reply += "\n" + last.split("ANSWER:")[0]
            products, by = ranked(reply, "\n".join(full), links)
    if not products:
        return "", "", ""
    total = re.search(r"^\W*TOTAL:\D*(\d[\d\s.,]*)", reply, re.M)
    count = said or (int(_price(total[1]) or 0) if total else 0)
    read = max(len(pieces), len(re.findall(r"^\W*ROW:", reply, re.M)))
    part = f"\nThe shop has {count} products here and only the first ones were read: say that it is the cheapest of those." if count > read else ""
    return max(pages, key=lambda u: len(pages[u])), f"Only products that fit, ranked by {by}, 1 = the cheapest:\n{products}{part}", _draft(last, products, links, bool(part) and not said)
