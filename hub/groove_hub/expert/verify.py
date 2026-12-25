"""Checks done by code, not by a model: a quote must be on the page, a number must be in the quote it cites."""
from __future__ import annotations

import re

MIN_QUOTE = 8
MARKUP = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")  # a markdown link or picture keeps its words only
LINK_END = re.compile(r"\]\((?:https?:|/|#|data:)[^)\s]*\)")  # what is left of a picture inside a link
NOISE = re.compile(r"[*_`#|>\\]+")
DASHES = str.maketrans({"–": "-", "—": "-", "−": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "\u00a0": " ", "\u202f": " "})
REF = re.compile(r"\[(F\d+(?:\s*,\s*F\d+)*)\]")
RANGE = re.compile(r"F(\d+)\s*(?:-|–|—|to)\s*F?(\d+)")
LOOSE_REF = re.compile(r"\[((?:F\d+|[-–—,;&\s]|to|and|\d+)+)\]")
NUMBER = re.compile(r"\d+(?:[.,\u202f ]\d{3})*(?:[.,]\d+)?")
SCORE = re.compile(r"\b\d(?:\.\d)?\s*/\s*(?:5|10)\b")


def plain_links(text: str) -> str:
    """Links and pictures as their words only: addresses are a third of some pages and never evidence."""
    return LINK_END.sub("", MARKUP.sub(r"\1", text))


def norm(text: str) -> str:
    """Page or quote text without markdown, odd spaces and typographic marks, for comparing."""
    plain = plain_links(str(text or "")).translate(DASHES)
    return re.sub(r"\s+", " ", NOISE.sub(" ", plain)).strip().lower()


def on_page(quote: str, page: str) -> bool:
    """True when the quote (each part of it, around any "...") is really on the page. `page` is already norm()ed."""
    parts = [p.strip(" .") for p in re.split(r"\.\.\.|…", norm(quote))]
    parts = [p for p in parts if p]
    return bool(parts) and sum(map(len, parts)) >= MIN_QUOTE and all(p in page for p in parts)


def numbers(text: str) -> set[str]:
    """The numbers in a text in one spelling: 1,499 = 1499, 12,90 = 12.9, 3.0 = 3."""
    out = set()
    for raw in NUMBER.findall(str(text or "").translate(DASHES)):
        n = raw.replace(" ", "").replace("\u202f", "")
        if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", n):
            n = re.sub(r"[.,]", "", n)
        else:
            head, sep, tail = n.replace(",", ".").rpartition(".")
            n = f"{head.replace('.', '')}.{tail}" if sep else n
        if "." in n:
            n = n.rstrip("0").rstrip(".")
        out.add(n.lstrip("0") or "0")
    return out


def clean_fact(fact: dict, page_norm: str) -> dict | None:
    """The fact when its quote is on the page. A claim with a number its quote doesn't have becomes the quote."""
    quote = " ".join(str(fact.get("quote") or "").split())
    claim = " ".join(str(fact.get("claim") or "").split())
    if not claim or not on_page(quote, page_norm):
        return None
    if numbers(claim) - numbers(quote):
        claim = quote
    return {**fact, "claim": claim[:400], "quote": quote[:500]}


def plain_refs(text: str) -> str:
    """Every way a writer groups ids ([F3-F6], [F3; F4], [F3][F4]) as the one form the checks read: [F3, F4]."""
    def fix(m: re.Match) -> str:
        wide = RANGE.sub(lambda r: ", ".join(f"F{i}" for i in range(int(r[1]), min(int(r[2]), int(r[1]) + 12) + 1)), m[1])
        ids = list(dict.fromkeys(re.findall(r"F\d+", wide)))
        return f"[{', '.join(ids)}]" if ids else m[0]
    return LOOSE_REF.sub(fix, text)


def refs_in(text: str) -> list[str]:
    return list(dict.fromkeys(r.strip() for m in REF.findall(text) for r in m.split(",")))


def loose_numbers(answer: str, facts: dict[str, dict], allowed: str = "") -> list[str]:
    """Lines that state a number none of their cited quotes has (and the question doesn't either)."""
    known = numbers(allowed)
    out = []
    for line in answer.splitlines():
        cited = set().union(*(numbers(facts[r]["quote"] + " " + facts[r].get("date", "")) for r in refs_in(line) if r in facts), known)
        plain = SCORE.sub(" ", REF.sub(" ", re.sub(r"^\s*(?:\d+[.)]|[-*])\s+", "", line)))
        if "|" in line:  # a score table: bare 1-5 cells are the writer's own scores
            plain = re.sub(r"\|\s*\d(?:\.\d)?\s*(?=\|)", "| ", plain)
        missing = sorted(numbers(plain) - cited)
        if missing:
            out.append(f"{', '.join(missing)} in: {line.strip()[:220]}")
    return out


def apply_edits(answer: str, edits: list[dict]) -> tuple[str, list[dict]]:
    """(the corrected answer, edits that could not be placed). An edit replaces text found exactly once."""
    left = []
    for e in edits:
        find, new = str(e.get("find") or ""), str(e.get("replace") or "")
        if find and answer.count(find) == 1:
            answer = answer.replace(find, new)
        else:
            left.append(e)
    return re.sub(r"\n{3,}", "\n\n", answer).strip(), left


def drop_unknown_refs(answer: str, facts: dict[str, dict]) -> str:
    def keep(m: re.Match) -> str:
        good = [r.strip() for r in m[1].split(",") if r.strip() in facts]
        return f"[{', '.join(good)}]" if good else ""
    return REF.sub(keep, answer)


def link_refs(answer: str, facts: dict[str, dict]) -> str:
    """[F3, F4] becomes ([examine.com](https://...)): one link per page, not repeated while a line stays on the same page."""
    last = ""
    def link(m: re.Match) -> str:
        nonlocal last
        pages = {facts[r.strip()]["url"]: facts[r.strip()]["site"] for r in m[1].split(",") if r.strip() in facts}
        text = "(" + ", ".join(f"[{site}]({url})" for url, site in pages.items()) + ")" if pages else ""
        if text == last:
            return ""
        last = text
        return text

    lines = []
    for line in answer.split("\n"):
        last = ""
        lines.append(re.sub(r" +([.,;:)])", r"\1", REF.sub(link, line)))
    return "\n".join(lines)
