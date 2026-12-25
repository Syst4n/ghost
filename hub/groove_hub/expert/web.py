"""Search results and full pages for the research engine. Search is Hermes' own (Tavily, with its backups); pages come
from the local Firecrawl. A cache folder (tests only) lets several variants judge the very same pages."""
from __future__ import annotations

import hashlib
import json
import os
import re
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

FIRECRAWL = os.environ.get("GROOVE_FIRECRAWL_URL", "http://127.0.0.1:3002")
READ_TIMEOUT = 60
RESULTS = 8
PAGE_CHARS = 24_000  # what one reader sees of one page
WINDOW = 900
LINE_CHARS = 300  # a numbered line of a page is at most about this long
BLOCKED = re.compile(r"access denied|verify you are human|enable javascript and cookies|captcha|are you a robot|"
                     r"403 forbidden|unusual traffic|too many requests", re.I)


def site(url: str) -> str:
    return re.sub(r"^(?:www|old|m)\.", "", (urlsplit(url).hostname or "").lower())


def _cached(kind: str, key: str, make):
    folder = os.environ.get("GHOST_EXPERT_CACHE")
    if not folder:
        return make()
    path = Path(folder) / f"{kind}-{hashlib.sha1(key.encode()).hexdigest()[:20]}.json"  # noqa: S324 - a file name
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    value = make()
    if value:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value), encoding="utf-8")
    return value


def search(query: str) -> list[dict]:
    """[{url, title, snippet}], empty when nothing came back."""
    def run() -> list[dict]:
        from tools.web_tools import web_search_tool
        data = json.loads(web_search_tool(query, RESULTS))
        rows = (data.get("data") or {}).get("web") or []
        return [{"url": str(r.get("url") or ""), "title": str(r.get("title") or "")[:140],
                 "snippet": str(r.get("description") or "")[:240], "excerpt": str(r.get("description") or "")[:3000]} for r in rows if str(r.get("url") or "").startswith("http")]
    return _cached("search2", query, run)


def read(url: str, live: bool = False, whole: bool = False) -> str:
    """The page as text, "" when it can't be read. live=True skips the test cache, whole=True keeps menus and side boxes."""
    def run() -> str:
        target = re.sub(r"^https?://(?:www\.)?reddit\.com", "https://old.reddit.com", url)
        body = json.dumps({"url": target, "formats": ["markdown"], "onlyMainContent": not whole}).encode()
        req = urllib.request.Request(f"{FIRECRAWL}/v2/scrape", body, {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=READ_TIMEOUT) as res:  # noqa: S310 - the local page reader
            text = str((json.load(res).get("data") or {}).get("markdown") or "")
        return "" if len(text) < 300 or (len(text) < 2500 and BLOCKED.search(text)) else text
    try:
        return run() if live else _cached("page", url, run)
    except Exception:  # noqa: BLE001 - one unreadable page never stops the research
        return ""


def passages(text: str, words: set[str], limit: int = PAGE_CHARS) -> str:
    """The page, or for a long one its start plus the parts that mention the question's words most, in page order."""
    if len(text) <= limit:
        return text
    head = text[:limit // 4]
    parts = [(i, text[i:i + WINDOW]) for i in range(len(head), len(text), WINDOW)]
    scored = sorted(parts, key=lambda p: -sum(p[1].lower().count(w) for w in words))
    keep = sorted(scored[:(limit - len(head)) // WINDOW])
    return head + "\n...\n" + "\n...\n".join(t for _, t in keep)


def lines(text: str) -> list[str]:
    """The page as short lines a reader can point at by number, so it never has to copy them out."""
    out = []
    for raw in text.splitlines():
        line = " ".join(raw.split())
        while len(line) > LINE_CHARS:
            ends = [m.end() for m in re.finditer(r"[.!?;|] ", line[:LINE_CHARS])]
            at = ends[-1] if ends and ends[-1] > 60 else line.rfind(" ", 0, LINE_CHARS) + 1 or LINE_CHARS
            out.append(line[:at].strip())
            line = line[at:].strip()
        out.append(line)
    seen: set[str] = set()  # menus and banners come back on a page; short lines ("In stock") belong to what is next to them
    return [t for t in out if re.search(r"\w", t) and not (len(t) > 40 and t in seen or seen.add(t))]


def around(text: str, quote: str, size: int = 200) -> str:
    """The quote with the text around it, as found on a page that was opened again ("" = no longer there)."""
    from .verify import norm, on_page
    page = norm(text)
    if not on_page(quote, page):
        return ""
    first = next(p.strip(" .") for p in re.split(r"\.\.\.|…", norm(quote)) if p.strip(" ."))
    at = page.find(first)
    return page[max(0, at - size):at + len(first) + size]


def same_number(text: str, quote: str, size: int = 250) -> str:
    """Where the page now shows a number of the quote near the quote's own words: shops word a price differently from one
    read to the next (a sale badge, another language), so different words alone don't mean the price is gone."""
    from .verify import NUMBER, norm, numbers
    page, said = norm(text), norm(quote)
    want = {n for n in numbers(said) if "." in n} or numbers(said)  # 12.90 says more than 500 (grams)
    words = {w for w in re.findall(r"[^\W\d_]{4,}", said)}
    best, score = "", 0
    for m in NUMBER.finditer(page):
        if numbers(m[0]) & want:
            part = page[max(0, m.start() - size):m.end() + size]
            hits = sum(w in part for w in words)
            if hits > score:
                best, score = part, hits
    return best
