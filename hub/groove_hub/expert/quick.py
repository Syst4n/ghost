"""The quick look-up (KHA-150): ChatGPT's own search finds the pages, the hub reads them live, a small model answers from what
the pages say now. The search alone is fast but its prices can be weeks old (19,90 against 21,90 kr on 24 Dec 2026), so a price
no live page shows is never given as today's."""
from __future__ import annotations

import re
import sys
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait as first_of
from pathlib import Path
from typing import Callable

from . import listing, lookup, shelf, verify, weather, web

MODEL = "gpt-6-luna"
PAGES = 3
LISTS = 2          # product pages compared for "the cheapest"
AT_ONCE = 2        # three pages at once took the local reader over 15 s, one takes about 4
READ_S = 16        # all pages together; what isn't there by then counts as not opened
GRACE_S = 2
FACT_GRACE_S = 4
PAGE_CHARS = 7_000
RANGE_PRICES = 6   # a page with this many prices shows a shop's range, not one product
ENGLISH = re.compile(r"\b(?:how much|cheapest|what|when|price|opening|open|close|the|is|does|lowest|will|who|weather|do|news|latest)\b", re.I)
NARROWER = ("\n(Only the cheapest of a longer shelf. If he now names a kind, brand, size or property - smoked, organic, sliced, lactose-free - the cheapest of "
            "those may be missing here: call quick_lookup again with that in the question.)")
MOST = 15          # how many products the bot keeps for "what is the next one?"
FURTHER = re.compile(r"\b(?:next|second|third|fourth|fifth|other|2nd|3rd|näst\w*|andra|tredje|fjärde|after)\b", re.I)
OTHER_KIND = re.compile(r"^\W*OTHER:([^\n]*)$", re.M)
OTHERS = """
- The list is already in order. Go down it from the top and take the first product that is exactly what he asked for (for the second or third cheapest, count only such products).
- Your first line, before the answer: OTHER: and the numbers of all products on the list that are not what he asked for, or OTHER: none. It is removed before he sees the answer. What counts is what the thing is, not what its name mentions: something only flavoured with it, made from it, filled with it or used for it is something else (asked for salmon: fish balls, salmon burgers and salmon spread; for butter: margarine and butter mixed with rapeseed oil; for chocolate: chocolate drink; for cheese: crisps and bread with cheese). A different cut, brand, size, fat content, or fresh, frozen, sliced or grated is still the same thing."""
RANKED = "\n- The list holds only what fits and is numbered: the third cheapest is number 3."
BY_PACK = re.compile(r"\bper (?:pack|package|item|piece)\b|\b(?:single|one) pack\b|\bpack price\b|\bper (?:förpackning|paket|styck)\b|\bstyckpris\b", re.I)
ONLY_SOME = ("\n\nNO LIVE PAGE SHOWS THE SHOP'S RANGE, so nobody can say which is the cheapest. Don't call anything the cheapest: say in the first line that you "
             "couldn't compare them all today, and give the lowest price you did see.")
FACTS = """
- Your very first line, before the answer: SETTLED: yes when the live pages themselves state the answer and nothing newer contradicts it, else SETTLED: no. It is removed before he sees the answer.
- For news: three to five points instead of three lines, each a different story when the pages have more than one, never one story split up; for a dispute, both sides, the newest first, each with its date and its link, under 130 words in all. Nothing older than two weeks unless he asked for it.
- For a result or a date: give the day, and the town or competition when the page does. Times are in the time zone the page gives: name it."""
SETTLED = re.compile(r"^\W*SETTLED:\W*(\w+)[^\n]*\n?", re.M | re.I)
NOT_SETTLED = "The quick look-up couldn't confirm this on a live page. Search with web_search yourself, open the pages, and say so if it stays unclear."
URL = re.compile(r"https?://[^\s)\]>\"']+")
MONEY = re.compile(r"(?:(?<!\w)(?:€|\$|£|eur|sek|kr|usd|gbp)\s?(\d[\d.,]*)|(\d[\d.,:]*)\s?(?:€|\$|£|kr|sek|eur|euros?|usd|gbp|:-)(?!\w))", re.I)
# A shop page often splits the price over two lines ("21\n\n90/st").
SPLIT_PRICE = re.compile(r"(?<![\d.,])(\d{1,5})\s+(\d{2})\s*/\s*(?:st|kg|l|pc|each|ea|förp)\b", re.I)

FIND = """Today is {today}. Find the web pages that answer the question. Use the shop's or place's own site first.
For the cheapest of something in a shop: find the product with the lowest price per kilo or litre, every brand and pack size. The first PAGE must be that shop's own page that lists all of them: its category page for exactly that kind of product, or else its search results for the word in the shop's language; sorted by lowest price if its address can say so. No shop named: a price comparison site's page for that product. Never an article, a recipe or a campaign.
For news: the newest pages about it, at least one of them from an independent newsroom and not only the company's own site. For a result, a match or a release date: the organiser's or league's own page if it says so.
Reply in this form and nothing else:
FOUND: one or two sentences with what you found (name, size, price, price per unit, or hours)
PAGE: address (the page that proves it)
PAGE: address (the shop's listing page of exactly that kind of product, if there is one)
What is known about the person. Use it only if the question needs it (their country or city), and never put anything else about them in a search:
{known}"""

SHELF = """These are the numbered shelves of a Swedish grocery shop. Where does the product he asks about stand? Reply in this form and nothing else:
SHELVES: the numbers of the shelves that hold that product itself, at most 4. When a whole group is that product, give only the number of the group, not of its shelves (cheese: the group Ost). Fresh and frozen stand apart: give both unless he said which. Never shelves with things only flavoured with it. "none" if no shelf fits.
WORD: only when the shelves hold other things too, or he named a brand or kind: the Swedish words of which every such product has one in its name, at most 4, with commas (salmon on a fish shelf: lax; chicken breast: kycklingfilé, kycklingbröst). "-" when the shelves hold just that product
SEARCH: the plain Swedish word for it, one or two words, as typed in the shop's search box

{shelves}"""

ANSWER = """Today is {today}. Answer the question from the LIVE PAGES, read a moment ago. They win over the SEARCH NOTE, which can be old.
- Write every word in the language of the QUESTION, whatever language the pages are in. First line in bold: the answer itself. Then at most three short lines. Under 70 words.
- Only the exact thing asked for: what counts is what it is, not what its name mentions. Something flavoured with it, made from it or made for it is something else (soured milk is not yoghurt, a case is not a phone, fish balls are not salmon), and so are another model, size, shop, town or date than he named. Never give one of those as the answer or as a remark; if only those were found, say so.
- For the cheapest: compare every fitting product on the live pages by price per kilo or litre, the store's own cheap brands too, and give name, pack size, price and price per unit. If one small pack costs less in total, add it in one line. Asked for the next or the third cheapest: count down the live list from its cheapest fitting product, and correct what was said before if the list shows otherwise.
- Link each fact to the live page it is on (never the page of another product), written as the site's name: ([willys.se](https://...)).
- If a price or time is only in the SEARCH NOTE, give it but say plainly that you couldn't confirm it today.
- One short line on what limits the answer when it matters: which store the prices are for, or that only part of the range was seen. Never list what you tried."""


def money(text: str) -> set[str]:
    """The prices in a text, in one spelling (verify.numbers)."""
    return {n for m in MONEY.finditer(text) for n in verify.numbers((m[1] or m[2]).strip(".,:").replace(":", "."))}


def page_numbers(text: str) -> set[str]:
    return verify.numbers(verify.plain_links(text)) | {n for m in SPLIT_PRICE.finditer(text) for n in verify.numbers(f"{m[1]}.{m[2]}")}


def unproven(answer: str, pages: dict[str, str]) -> list[str]:
    """Prices in the answer that no live page shows."""
    seen = set().union(*(page_numbers(t) for t in pages.values())) if pages else set()
    return sorted(money(verify.plain_links(answer)) - seen)


def urls_in(text: str) -> list[str]:
    clean = (re.sub(r"[?&]utm_source=[^&#\s]*", "", u).rstrip(".,;") for u in URL.findall(text))
    return list(dict.fromkeys(clean))


def _said(reply: str, field: str) -> str:
    found = re.search(rf"^\W*{field}:\s*(.*)$", reply, re.M)
    text = found[1].strip(" .\"'") if found else ""
    return "" if text.casefold() in ("-", "none") or len(text) > 90 else text


def whole_range(question: str, ask: Callable[..., str], keep: Path | None = None) -> tuple[str, str]:
    """(page, every matching product, cheapest first) for "the cheapest X at <shop>", ("", "") for anything else."""
    site = shelf.shop_in(question) if lookup.CHEAPEST.search(question) else ""
    if not site:
        return "", ""
    by_pack = bool(BY_PACK.search(question))
    try:
        names, urls = shelf.shelves(site, keep)
        reply = ask(MODEL, SHELF.format(shelves=names), question, "low", 400)
        picked = shelf.whole_groups([urls[n] for n in map(int, re.findall(r"\d+", _said(reply, "SHELVES"))) if n < len(urls)], urls)
        page, products = shelf.on_shelves(site, picked, _said(reply, "WORD").split(","), by_pack) if picked else ("", "")
        word = _said(reply, "SEARCH")
        return (page, products) if page or not word else shelf.by_name(site, word, by_pack)
    except Exception as exc:  # noqa: BLE001 - the shop's pages are down or changed: the normal way still works
        print(f"shelf look-up failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return "", ""


def shows_range(text: str) -> bool:
    return len(MONEY.findall(text)) >= RANGE_PRICES


def read_live(urls: list[str], read: Callable[[str], str], wait: float = READ_S, enough: Callable[[str], bool] = lambda _t: False,
              any_page: bool = False) -> dict[str, str]:
    """{address: text} of the pages that opened in time. When the first page, the one that proves it, is `enough`, the others get GRACE_S
    more. any_page: every page can be the one that proves it (news), so the first to open starts a longer wait, FACT_GRACE_S."""
    pool = ThreadPoolExecutor(AT_ONCE)
    jobs, until, out = {pool.submit(read, u): u for u in urls[:PAGES]}, time.monotonic() + wait, {}
    waiting = set(jobs)
    while waiting:
        done, waiting = first_of(waiting, max(0.0, until - time.monotonic()), FIRST_COMPLETED)
        if not done:
            break
        for job in done:
            try:
                text = job.result()
            except Exception:  # noqa: BLE001 - a page that doesn't open is left out, and the answer says so
                continue
            if not text:
                continue
            out[jobs[job]] = text
            if any_page:
                until = min(until, time.monotonic() + FACT_GRACE_S)
            elif jobs[job] == urls[0] and enough(text):
                until = min(until, time.monotonic() + GRACE_S)
    pool.shutdown(wait=False, cancel_futures=True)
    return {u: out[u] for u in urls if u in out}


FACT = re.compile(r"\d\s?(?:€|\$|£|kr|sek|eur|gbp|:-|/\s?(?:st|kg|l)\b)|[€$£]\s?\d|\b\d{1,2}[:.]\d{2}\b", re.I)


def _live(url: str) -> str:
    """The page's own text. Asked for whole, a shop that fills in its prices later comes back as its menu only (willys.se), so
    the whole page is read only when the main part shows no price and no time."""
    main = web.read(url, live=True, whole=False)
    return main if FACT.search(main or "") else (web.read(url, live=True, whole=True) or main)


def run(question: str, known: str, find: Callable[..., str], ask: Callable[..., str], today: str,
        read: Callable[[str], str] = _live, say: Callable[[str], None] = lambda _t: None, keep: Path | None = None) -> dict:
    """{"answer", "pages", "confirmed"} or {"error"}. find(system, question) searches; ask(model, system, user, effort, max) writes."""
    say("Looking it up.")
    if weather.asked(question) and (out := _weather(question, known, ask)):
        return out
    page, products = whole_range(question, ask, keep)
    if page:
        out = _answer(question, "none", {page: products}, ask, today, OTHERS)
        if FURTHER.search(question):  # counting goes wrong with other things in between: count again in a list of only what fits
            fitting = shelf.without(products, out.get("others") or [], shelf.SHOWN[0])
            ranked = "Only what fits, by price per unit, 1 = the cheapest:\n" + "\n".join(f"{n}. {r[2:]}" for n, r in enumerate(fitting.splitlines(), 1))
            out = {**_answer(question, "none", {page: ranked}, ask, today, RANKED), "others": out.get("others") or []}
        links = [u for u in urls_in(str(out.get("answer") or "")) if "/produkt/" in u]
        return {**{k: v for k, v in out.items() if k != "others"}, "next_ones": shelf.without(products, out.get("others") or [], MOST, "" if FURTHER.search(question) else (links or [""])[0]) + NARROWER}
    note = find(FIND.format(today=today, known=known or "- nothing"), question)
    urls = urls_in(note)
    if not urls:
        return {"error": "The quick search found no page. Search with web_search instead."}
    say("Checking the page for today's price.")
    cheapest, fact = bool(lookup.CHEAPEST.search(question)), lookup.is_fact(question)
    opened = read_live(urls, read, enough=shows_range if cheapest else lambda t: bool(FACT.search(t)), any_page=fact)
    lists = {u: t for u, t in opened.items() if shows_range(t)} if cheapest else {}
    rules = "" if FURTHER.search(question) else ANSWER.format(today=today) + f"\n- Write the ANSWER in {'English, whatever language the page is in' if ENGLISH.search(question) else 'the language of his question'}. Leave out what the page doesn't say, like a missing pack size."
    page, products, answer = listing.compare(question, dict(list(lists.items())[:LISTS]), ask, MODEL, rules) if lists else ("", "", "")
    if page:
        out = {"answer": answer, "confirmed": True} if answer and not unproven(answer, {**lists, "": products}) else _answer(question, "none", {page: products}, ask, today, RANKED)
        return {**out, "pages": list(lists), "next_ones": listing.keep(products, MOST) + NARROWER}
    words = {w for w in re.findall(r"[^\W\d_]{4,}", (question + " " + note).lower())}
    pages = {u: web.passages(verify.plain_links(t), words, PAGE_CHARS) for u, t in opened.items()}
    if not fact:
        return _answer(question, note, pages, ask, today)
    out = _answer(question, note, pages, ask, today, FACTS) if pages else {}
    said = SETTLED.search(str(out.get("answer") or ""))
    if not said or said[1].casefold() != "yes":  # the bot's own, slower search is the fallback
        return {"error": NOT_SETTLED}
    return {**out, "answer": SETTLED.sub("", out["answer"]).strip()}


def _weather(question: str, known: str, ask: Callable[..., str]) -> dict:
    """The forecast service's answer, {} when it has none and the normal look-up should try."""
    try:
        out = weather.answer(question, known)
    except Exception as exc:  # noqa: BLE001 - the service is down: the web still knows
        print(f"weather failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return {}
    if out and not ENGLISH.search(question):
        text = ask(MODEL, "Translate the text into the language of the question. Keep every number, unit, link and the layout exactly. Reply with the translation only.",
                   f"QUESTION: {question}\n\nTEXT:\n{out['answer']}", "low", 500)
        out = {**out, "answer": text or out["answer"]}
    return out


def _site_names(answer: str) -> str:
    """A link named after a site carries the name of the site it goes to: ICA's page was once called willys.se."""
    return re.sub(r"\[(?:www\.)?[\w-]+(?:\.[\w-]+)+\]\((https?://(?:www\.)?([^/\s)]+)[^\s)]*)\)", lambda m: f"[{'.'.join(m[2].split('.')[-2:])}]({m[1]})", answer)


def _split(text: str) -> tuple[str, list[int]]:
    """The answer, and the numbers of the products that are something else."""
    said = OTHER_KIND.search(text)
    return OTHER_KIND.sub("", text).strip(), [int(n) for n in re.findall(r"\d+", said[1])] if said else []


def _answer(question: str, note: str, pages: dict[str, str], ask: Callable[..., str], today: str, extra: str = "") -> dict:
    """`extra` = the rules for a list that holds the shop's whole range."""
    live = "\n\n".join(f"LIVE PAGE {u}\n{t}" for u, t in pages.items()) or "LIVE PAGES: none opened."
    part = not extra and bool(lookup.CHEAPEST.search(question)) and not any(shows_range(t) for t in pages.values())
    user = f"QUESTION: {question}\n\nSEARCH NOTE (can be old):\n{note}\n\n{live}{ONLY_SOME if part else ''}\n\nAnswer now, in {"English" if ENGLISH.search(question) else "the language of this question"}: {question}"
    system = ANSWER.format(today=today) + extra
    answer, others = _split(ask(MODEL, system, user, "low", 900))
    answer = _site_names(answer)
    wrong = unproven(answer, pages) if pages else []
    if wrong:  # sums it made itself, or an old price told as today's: one correction, then it goes out as it is
        answer = ask(MODEL, system, f"{user}\n\nYOUR ANSWER:\n{answer}\n\nThese prices are on no live page: {', '.join(wrong)}. Write the answer again: use the "
                     "live pages' prices, or say that this price couldn't be confirmed today. A price per unit you worked out from a live price is fine.", "low", 900)
        answer, others = _split(answer)[0], _split(answer)[1] or others
    if not answer:
        return {"error": "The quick look-up came back empty. Search with web_search instead."}
    return {"answer": answer, "pages": list(pages), "confirmed": bool(pages) and not part and not unproven(answer, pages), **({"others": others} if others else {})}
