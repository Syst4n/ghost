"""The shared knowledge pages as one linked map (Owner, 24 Nov 2026: "all the memories and MD files linked together, to
be reached whenever a bot wants to know where to look, instead of reading the whole files").

Ghost Bot rebuilds index.md itself whenever a page changes: every page, what it holds, the subjects on it and the pages
it links to. A bot reads this one short file, then opens only the page it needs (or searches all pages for a word).
Bots don't edit the index; they only write pages.
"""
from __future__ import annotations

import re
import shutil
import time
from datetime import datetime
from pathlib import Path

# What a page is for, when the old index or the page itself doesn't say.
ABOUT = {
    "travel": "flights, hotels, trips, visas, loyalty numbers (never passwords)",
    "family": "family members, birthdays, schools, plans",
    "work": "employer, roster and shifts, colleagues, work admin",
    "roster": "work roster by month, shift codes and times",
    "home": "address, utilities, devices, deliveries, repairs",
    "money": "bills, subscriptions, renewals, orders and refunds (never card numbers)",
    "health": "appointments, doctors, medicines",
    "shopping": "things to buy, orders, sizes, wishlists",
    "contacts": "people, phone numbers and how they relate to him",
    "preferences": "how he likes things done, tastes, language",
    "profile": "his own profile, written by him: who he is, how to talk to him, the workflows he taught his bots. Read it first",
    "vehicles": "cars, plates, parking SMS, tolls",
    "projects": "his apps, repos and sites",
    "plans": "plans and ideas he wants to follow up",
    "other": "anything that fits no other page",
}

HEADER = """# What the bots know (index)

Ghost Bot rebuilds this map by itself whenever a page changes, so don't edit it: write the pages.
To find something, don't read every page. Pick the page here from what it covers, or search all pages at once for a
word (search_files or grep in this folder), then open only the page that matches. Pages link to each other with
[[page-name]].
"""

NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,60}\.md$")
LINK = re.compile(r"\[\[([a-z0-9_-]+)\]\]")
BULLET = re.compile(r"(?m)^\s*[-*]\s+(.+)$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:\s*\([^)]*\))?:\s*")


def valid_name(name: str) -> bool:
    return bool(NAME.match(name)) and name != "index.md"


def _subject(line: str) -> str:
    """A few words that say what a line is about: its label before a colon, or its first words."""
    text = DATE.sub("", line.strip())
    text = re.sub(r"\s*\((from|source):[^)]*\)\s*$", "", text, flags=re.I)
    text = LINK.sub(r"\1", text).replace("`", "")
    head = text.split(":", 1)[0].strip() if ":" in text[:40] else ""
    if not head:
        head = " ".join(text.split()[:5])
    return head.strip(" .,;")[:40]


def _old_about(index: Path) -> dict[str, str]:
    """Descriptions a bot wrote in the old index ("- [[travel]]: flights ..."), kept for pages it named."""
    out: dict[str, str] = {}
    if index.is_file():
        for m in re.finditer(r"(?m)^- (?:\[\[([a-z0-9_-]+)\]\]|\[[^\]]+\]\(([a-z0-9_-]+)\.md\))[^:\n]*:\s*(.+)$",
                             index.read_text(encoding="utf-8", errors="replace")):
            about = m.group(3).split(" Covers:")[0].strip()
            if not about.startswith("[[") and "lines, " not in about:
                out[m.group(1) or m.group(2)] = about
    return out


def _bot_page(stem: str) -> str:
    return f"what {stem[4:].replace('-', ' ').title()} learned in its own chats, for that bot" if stem.startswith("bot-") else "details"


def render(folder: Path) -> str:
    about = {**ABOUT, **_old_about(folder / "index.md")}
    lines = [HEADER]
    for page in sorted(p for p in folder.glob("*.md") if p.name != "index.md"):
        text = page.read_text(encoding="utf-8", errors="replace")
        items = BULLET.findall(text)
        # A page written as a table or sections (roster.md) is named by its headings and counted by its rows.
        heads = re.findall(r"(?m)^#{2,4}\s+(.+)$", text)
        if not items:
            items = [ln for ln in text.splitlines() if ln.strip() and not ln.startswith("#") and not re.match(r"^\s*\|?[\s:|-]+\|?\s*$", ln)]
        subjects: list[str] = [h.strip()[:40] for h in heads]
        for item in BULLET.findall(text):
            s = _subject(item)
            if s and s.casefold() not in {x.casefold() for x in subjects}:
                subjects.append(s)
        links = sorted({m for m in LINK.findall(text) if m != page.stem})
        when = datetime.fromtimestamp(page.stat().st_mtime).strftime("%d %b")
        row = f"- [[{page.stem}]]: {about.get(page.stem) or _bot_page(page.stem)}. {len(items)} line{'s' if len(items) != 1 else ''}, updated {when}."
        if subjects:
            row += " Covers: " + ", ".join(subjects[:12]) + ("…" if len(subjects) > 12 else "") + "."
        if links:
            row += " Links: " + ", ".join(f"[[{x}]]" for x in links) + "."
        lines.append(row)
    return "\n".join(lines) + "\n"


_last: dict[str, float] = {}


def rebuild(folder: Path, force: bool = False) -> bool:
    """Rewrite index.md when a page changed since the last look. Returns True when it wrote."""
    if not folder.is_dir():
        return False
    stamp = {p.name: p.stat().st_mtime for p in folder.glob("*.md") if p.name != "index.md"}
    if not force and stamp == _last:
        return False
    text = render(folder)
    index = folder / "index.md"
    if not index.is_file() or index.read_text(encoding="utf-8", errors="replace") != text:
        index.write_text(text, encoding="utf-8")
    _last.clear()
    _last.update(stamp)
    return True


def delete(folder: Path, name: str, keep: Path) -> None:
    """A deleted page leaves the bots' folder for good; a copy goes to Ghost Bot's own folder in case of a slip."""
    page = folder / name
    keep.mkdir(parents=True, exist_ok=True)
    shutil.copy2(page, keep / f"{page.stem}-{time.strftime('%Y%m%d-%H%M%S')}.md")
    page.unlink()
    rebuild(folder, force=True)
