"""Picks the lines of the opened pages that speak to the question, by code: no model is paid to read whole pages.

Every line keeps its page's exact words, so what the writer cites is a quote by construction. A page's lines are ranked by
how rare the words they share with the points to settle are, by what the search engine itself found relevant on that page,
and by the lines next to them."""
from __future__ import annotations

import math
import re

from . import verify, web

PAGE_BUDGET = 4_000    # characters the writer sees of one page
LINE_MIN = 3
STEM = 5               # words are compared by their first letters, so endings (in any language) don't matter
PRICE = re.compile(r"(?:[€$£]|\beur\b|\busd\b|\bkr\b)\s*\d|\d\s*(?:[€$£]|eur\b|usd\b|kr\b)", re.I)
STOCK = re.compile(r"in stock|out of stock|sold out|add to cart|sandėlyje|yra prekyboje|išparduota|į krepšelį", re.I)


def stems(text: str, stop: frozenset[str] = frozenset()) -> set[str]:
    return {w[:STEM] for w in re.findall(r"[^\W\d_]{4,}", text.lower()) if w not in stop}


def rank(rows: list[str], groups: list[set[str]], excerpt: str) -> list[float]:
    """One score per line."""
    words = [stems(r) for r in rows]
    seen = {w: sum(w in row for row in words) for w in set().union(*groups)} if groups else {}
    weight = {w: math.log(1 + len(rows) / n) for w, n in seen.items() if n}
    found = verify.norm(excerpt)
    base = []
    for row, has in zip(rows, words):
        best = sorted((sum(weight.get(w, 0) for w in g & has) / math.sqrt(len(g) or 1) for g in groups), reverse=True)
        score = sum(best[:2])
        if score and re.search(r"\d", row):
            score *= 1.3
        if len(row) > 25 and verify.norm(row)[:80] in found:
            score += 2.0
        if PRICE.search(row) or STOCK.search(row):
            score += 0.8
        base.append(score / (1 + 0.5 * (len(row) < 15)))
    pad = [0.0, *base, 0.0]
    return [s + 0.35 * max(pad[i], pad[i + 2]) for i, s in enumerate(base)]


def pick(text: str, groups: list[set[str]], excerpt: str = "", budget: int = PAGE_BUDGET) -> list[str]:
    """The best lines of one page, in page order."""
    rows = [r for r in web.lines(verify.plain_links(text)) if len(r) >= LINE_MIN]
    scores = rank(rows, groups, excerpt)
    keep, size = {0} if rows else set(), len(rows[0]) if rows else 0
    for i in sorted(range(len(rows)), key=lambda i: -scores[i]):
        if scores[i] <= 0 or size >= budget:
            break
        if i not in keep:
            keep.add(i)
            size += len(rows[i])
    return [rows[i] for i in sorted(keep)]


def kind(row: str) -> str:
    return "price" if PRICE.search(row) else "stock" if STOCK.search(row) else "evidence"
