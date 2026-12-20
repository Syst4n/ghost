"""One expert research: scope, search, read, write, check.

Facts count only when their exact words are on a page that was opened (verify.py checks that, not a model). The strong
model plans, writes and checks; the reader model only picks pages and copies quotes. Which model reads, how many pages
are read and whether old research is reused are the usage savers, each kept only while the graded test set scores the
same as the all-strong run (scripts/bots/research_test.py).
"""
from __future__ import annotations

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from typing import Callable

from . import prompts, verify, web
from .packs import REUSE_DAYS, Store

STRONG = "gpt-6.2-sol"
CHEAP = "gpt-6-luna"
LIVE_KINDS = ("price", "stock")
STOP = frozenset("what which when where with from that this have does should would could best good about into your mine "
                 "they them than then there their will much many need want like make more most".split())


@dataclass(frozen=True)
class Config:
    reader: str = STRONG         # picks pages and copies quotes (CHEAP scored 9 points lower on 5 asks, 20 Dec 2026)
    first_pages: int = 12        # read before the first try at an answer (6 to 8 scored 5 points lower on the test set)
    max_pages: int = 16          # and at most this many when the writer asks for more
    queries: int = 6
    reuse_days: int = 0          # 0 = always start fresh; REUSE_DAYS once its graded test passes
    can_ask: bool = True

    def deeper(self, steps: int) -> Config:
        return replace(self, first_pages=self.first_pages + 3 * steps, max_pages=self.max_pages + 4 * steps) if steps > 0 else self


ALL_STRONG = Config(reader=STRONG, reuse_days=0)  # what every saver is measured against


class ResearchError(Exception):
    """Said to the bot as it is."""


def parse(text: str) -> dict:
    m = re.search(r"\{.*\}", str(text or ""), re.S)
    try:
        data = json.loads(m.group(0)) if m else {}
    except ValueError:
        data = {}
    return data if isinstance(data, dict) else {}


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]{4,}", text.lower()) if w not in STOP}


def _strings(value, limit: int) -> list[str]:
    return [str(v).strip() for v in value if str(v).strip()][:limit] if isinstance(value, list) else []


class Engine:
    """ask(model, system, user, effort, max_tokens) -> str. search(query) and read(url, live, whole) as in web.py."""

    def __init__(self, ask: Callable[..., str], store: Store, config: Config = Config(), *, search=web.search,
                 read=web.read, say: Callable[[str], None] = lambda _t: None, name: str = "the owner",
                 today: str | None = None, mark: Callable[[], str] = str) -> None:
        self.mark = mark  # a line above the answer, e.g. that the backup model wrote it
        self.ask, self.store, self.config, self.search, self.read, self.say = ask, store, config, search, read, say
        self.name, self.today = name, today or time.strftime("%A %d %B %Y")

    # ---------------------------------------------------------------- helpers
    def _json(self, model: str, system: str, user: str, effort: str, max_tokens: int, need: str) -> dict:
        for _ in range(2):  # one retry for an answer that isn't the JSON asked for
            data = parse(self.ask(model, system, user, effort, max_tokens))
            if need in data:
                return data
        return {}

    def _pages(self, urls: list[str], live: bool = False, whole: bool = False) -> dict[str, str]:
        with ThreadPoolExecutor(6) as pool:
            return {u: t for u, t in zip(urls, pool.map(lambda u: self.read(u, live, whole), urls)) if t}

    def _seen_again(self, cited: list[dict]) -> list[str]:
        """For every cited fact, what its page says now. Prices and stock are opened live again; a page that didn't answer
        this time is judged on the first reading."""
        live = list(dict.fromkeys(f["url"] for f in cited if f["kind"] in LIVE_KINDS))
        texts = {**self._pages([u for u in dict.fromkeys(f["url"] for f in cited) if u not in live]), **self._pages(live, live=True)}
        spots = [web.around(texts[f["url"]], f["quote"]) if f["url"] in texts else None for f in cited]
        lost = list(dict.fromkeys(f["url"] for f, spot in zip(cited, spots) if spot == "" and f["url"] in live))
        whole = self._pages(lost, live=True, whole=True)  # once more, with the parts of the page the first read leaves out
        rows = []
        for f, spot in zip(cited, spots):
            again = whole.get(f["url"], "")
            spot = spot or (web.around(again, f["quote"]) if again and spot == "" else spot)
            near = "" if spot or spot is None else web.same_number(again, f["quote"]) or web.same_number(texts[f["url"]], f["quote"])
            rows.append(f"now: {spot}" if spot else "the page didn't open a second time" if spot is None
                        else f"other words now, with the same number: {near}" if near else "GONE")
        return rows

    @staticmethod
    def _aim(question: str, pack: dict) -> str:
        return (f"Question: {question}\nCriteria: {', '.join(str(c.get('name')) for c in pack['criteria'])}\n"
                f"Points to settle: {'; '.join(pack.get('cover') or []) or 'the question'}")

    # ---------------------------------------------------------------- 1. scope
    def scope(self, question: str, known: str, topic_hint: str = "") -> dict:
        packs = self.store.all_packs()
        recent = self.store.recent(self.config.reuse_days) if self.config.reuse_days else []
        close = sorted(packs, key=lambda p: -len(_words(question + " " + topic_hint) & _words(p["topic"].replace("-", " ") + " " + json.dumps(p["criteria"]))))[:2]
        user = "\n\n".join((
            f"Question: {question}", f"Known about {self.name}:\n{known or '- nothing yet'}",
            "Existing pack topics: " + (", ".join(p["topic"] for p in packs[:80]) or "none"),
            "Closest packs: " + (json.dumps([{k: p[k] for k in ("topic", "criteria", "sources", "red_flags")} for p in close], ensure_ascii=False) if close else "none"),
            "Recent research: " + (json.dumps(recent, ensure_ascii=False) if recent else "none")))
        system = prompts.SCOPE.format(name=self.name, today=self.today, n=self.config.queries,
                                      ask="" if self.config.can_ask else prompts.ASK_OFF)
        plan = self._json(STRONG, system, user, "low", 3000, "queries")
        if not _strings(plan.get("queries"), 10):
            raise ResearchError("The research could not be planned. Try once more.")
        return plan

    # ---------------------------------------------------------------- 2. search and pick
    def find(self, question: str, queries: list[str], pack: dict, n: int, seen: set[str]) -> list[str]:
        with ThreadPoolExecutor(4) as pool:
            lists = list(pool.map(self._search, queries))
        rows: dict[str, dict] = {}
        for rank in range(web.RESULTS):  # best results of every search first
            for results in lists:
                if rank < len(results):
                    rows.setdefault(results[rank]["url"].split("#")[0], results[rank])
        rows = {u: r for u, r in rows.items() if u not in seen}
        if len(rows) <= n:
            return list(rows)
        urls = list(rows)[:45]
        listing = "\n".join(f"{i}. {web.site(u)} | {rows[u]['title']} | {rows[u]['snippet']}" for i, u in enumerate(urls, 1))
        user = f"{self._aim(question, pack)}\n\n{listing}"
        want = n + 4  # spares for pages that can't be opened
        picked = self._json(self.config.reader, prompts.SELECT.format(n=want), user, "low", 1500, "pages").get("pages") or []
        chosen = [urls[i - 1] for i in picked if isinstance(i, int) and 0 < i <= len(urls)]
        return list(dict.fromkeys([*chosen, *urls]))[:want]

    def _search(self, query: str) -> list[dict]:
        try:
            return self.search(query)
        except Exception:  # noqa: BLE001 - the other searches still count
            return []

    # ---------------------------------------------------------------- 3. read
    def facts_from(self, question: str, pack: dict, url: str, text: str) -> list[dict]:
        words = _words(question + " " + " ".join(pack.get("cover") or [])) | {w for c in pack["criteria"] for w in _words(str(c.get("name")))}
        user = (f"{self._aim(question, pack)}\n\n"
                f"Page: {url}\n<page>\n{web.passages(text, words)}\n</page>")
        got = self._json(self.config.reader, prompts.READ, user, "low", 4000, "facts")
        page, out = verify.norm(text), []
        for f in got.get("facts") or []:
            fact = verify.clean_fact(f, page) if isinstance(f, dict) else None
            if fact and (f.get("kind") != "price" or verify.numbers(fact["quote"])):  # a price without a number says nothing
                out.append({"claim": fact["claim"], "quote": fact["quote"], "about": str(f.get("about") or "")[:80],
                            "criterion": str(f.get("criterion") or "")[:60], "kind": str(f.get("kind") or ""),
                            "url": url, "site": web.site(url), "type": str(got.get("type") or "other")[:30],
                            "date": str(got.get("date") or "")[:30]})
        return out[:12]

    def gather(self, question: str, queries: list[str], pack: dict, n: int, seen: set[str]) -> list[dict]:
        """Facts from up to n newly opened pages; `seen` gets every address that was tried."""
        urls = self.find(question, queries, pack, n, seen)
        texts = self._pages(urls)
        use = [u for u in urls if u in texts][:n]
        seen.update(urls)
        self.say(f"Reading {len(use)} pages: {', '.join(dict.fromkeys(web.site(u) for u in use))}.")
        with ThreadPoolExecutor(12) as pool:
            return [f for facts in pool.map(lambda u: self.facts_from(question, pack, u, texts[u]), use) for f in facts]

    def refresh(self, question: str, pack: dict, facts: list[dict]) -> list[dict]:
        """Old research: what was read stays, prices and stock are read again from the same pages now."""
        keep = [f for f in facts if f["kind"] not in LIVE_KINDS]
        urls = list(dict.fromkeys(f["url"] for f in facts if f["kind"] in LIVE_KINDS))[:self.config.max_pages]
        texts = self._pages(urls, live=True)
        with ThreadPoolExecutor(6) as pool:
            fresh = [f for got in pool.map(lambda u: self.facts_from(question, pack, u, texts[u]), texts) for f in got]
        return keep + [f for f in fresh if f["kind"] in LIVE_KINDS]

    # ---------------------------------------------------------------- 4. write, 5. check
    @staticmethod
    def ledger(facts: list[dict]) -> str:
        return "\n".join(f"F{i} ({f['site']}, {f['type']}{', ' + f['date'] if f['date'] else ''}; {f['kind']}; {f['about']}): "
                         f"{f['claim']}" + ("" if verify.norm(f["claim"]) == verify.norm(f["quote"]) else f" | \"{f['quote']}\"")
                         for i, f in enumerate(facts, 1))

    def write(self, question: str, known: str, pack: dict, assumed: list[str], facts: list[dict], bot: str, may_ask_more: bool) -> str:
        system = prompts.WRITE.format(bot=bot, name=self.name, today=self.today, more=prompts.MORE_ON if may_ask_more else "",
                                      length=prompts.LENGTHS[pack.get("length", 0)])
        user = "\n\n".join((f"Question: {question}", f"Known about {self.name}:\n{known or '- nothing yet'}",
                            f"Assumed: {'; '.join(assumed) or 'nothing'}",
                            f"What an expert checks: {json.dumps({k: pack[k] for k in ('criteria', 'red_flags')}, ensure_ascii=False)}",
                            "Points to settle:\n" + ("\n".join(f"- {c}" for c in pack.get("cover") or []) or "- the question"),
                            f"Facts:\n{self.ledger(facts)}"))
        return self.ask(STRONG, system, user, "medium", 6000).strip()

    def check(self, question: str, known: str, answer: str, facts: list[dict]) -> tuple[str, list[dict]]:
        """(the answer with every unsupported claim fixed or removed, what was changed)"""
        by = {f"F{i}": f for i, f in enumerate(facts, 1)}
        answer = verify.drop_unknown_refs(verify.plain_refs(answer), by)
        cited = [r for r in verify.refs_in(answer) if r in by]
        rows = [f"{r} ({by[r]['site']}, {by[r]['type']}) quote: \"{by[r]['quote']}\"\n   {now}"
                for r, now in zip(cited, self._seen_again([by[r] for r in cited]))]
        loose = verify.loose_numbers(answer, by, f"{question} {known} {self.today}")
        user = "\n\n".join((f"Question: {question}", f"Known about {self.name}:\n{known or '- nothing'}", f"Answer:\n<answer>\n{answer}\n</answer>",
                            "Cited facts:\n" + "\n".join(rows),
                            "Numbers not found in the cited quotes (fine only as labelled math, scores or general counting):\n" + ("\n".join(loose) or "none")))
        data = self._json(STRONG, prompts.CHECK.format(name=self.name, today=self.today), user, "medium", 5000, "edits")
        if not data:
            raise ResearchError("The fact check did not finish, so there is no checked answer. Try once more.")
        edits = [e for e in data["edits"] if isinstance(e, dict)]
        fixed, left = verify.apply_edits(answer, edits)
        if left:  # an edit that didn't match word for word: never send the claim unfixed
            redo = ("Apply these corrections to the answer and change nothing else. Reply with the whole corrected answer only.\n\n"
                    f"Corrections: {json.dumps(left, ensure_ascii=False)}\n\n<answer>\n{fixed}\n</answer>")
            fixed = re.sub(r"</?answer>", "", self.ask(STRONG, "You apply corrections exactly.", redo, "low", 6000)).strip() or fixed
        return verify.drop_unknown_refs(verify.plain_refs(fixed), by), edits

    # ---------------------------------------------------------------- all of it
    def run(self, question: str, known: str = "", bot: str = "an assistant", deep: bool = False) -> dict:
        """{"needs": [...]} when he must be asked first, else {"id", "answer", "topic", "sources", ...}."""
        plan = self.scope(question, known)
        topic, assumed = str(plan.get("topic") or "general"), _strings(plan.get("assumed"), 6)
        needs = [n for n in plan.get("needs") or [] if isinstance(n, dict) and n.get("q")][:3] if self.config.can_ask else []
        pack = self.store.pack(topic)
        if isinstance(plan.get("pack"), dict) and plan["pack"].get("criteria") or not pack:
            pack = self.store.save_pack(topic, plan.get("pack") or {})
        pack = {**pack, "cover": _strings(plan.get("cover"), 8)}  # for this question only, not saved
        if needs:
            return {"needs": [{"q": str(n["q"])[:200], "choices": _strings(n.get("choices"), 4), "why": str(n.get("why") or "")[:160],
                               "everyone": n.get("everyone") is True} for n in needs], "topic": pack["topic"]}
        # A purchase needs independent tests, owners and several shops, so it reads more.
        conf = self.config.deeper(pack.get("depth", 0) + (1 if deep else 0) + (1 if plan.get("shop") is True else 0))
        old = self.store.load(str(plan.get("reuse") or "")) if conf.reuse_days and not deep else None
        seen: set[str] = set()
        evidence_at = time.time()
        if old and old.get("facts"):
            self.say("I researched this recently, checking today's prices and facts again.")
            facts, evidence_at = self.refresh(question, pack, old["facts"]), old.get("evidence_at") or old["at"]
            seen = {f["url"] for f in facts}
        else:
            old = None
            facts = self.gather(question, _strings(plan["queries"], conf.queries), pack, conf.first_pages, seen)
        read = len({f["url"] for f in facts})
        room = max(conf.max_pages - conf.first_pages, 0)
        answer = self.write(question, known, pack, assumed, facts, bot, bool(room)) if facts else "MORE: " + question
        if answer.upper().startswith("MORE:"):
            more = [q.strip() for q in answer[5:].splitlines()[0].split("|") if q.strip()][:3]
            facts += self.gather(question, more, pack, room or 2, seen)
            read = len({f["url"] for f in facts})
            if not facts:
                raise ResearchError("No page with usable facts could be opened. Say so plainly and don't answer from memory.")
            answer = self.write(question, known, pack, assumed, facts, bot, False)
        self.say("Checking every claim against its source.")
        answer, edits = self.check(question, known, answer, facts)
        by = {f"F{i}": f for i, f in enumerate(facts, 1)}
        cited = [by[r] for r in verify.refs_in(answer) if r in by]
        final = "\n\n".join(t for t in (self.mark(), verify.link_refs(answer, by)) if t)
        rid = self.store.save({"topic": pack["topic"], "question": question, "bot": bot, "answer": final, "facts": facts,
                               "edits": edits, "evidence_at": evidence_at, "reused": (old or {}).get("id")})
        return {"id": rid, "topic": pack["topic"], "answer": final, "pages": read, "facts": len(facts), "edits": len(edits),
                "reused": (old or {}).get("id"), "sources": list(dict.fromkeys(f["url"] for f in cited))}
