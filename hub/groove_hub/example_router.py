"""Topic picking from the bots' job-card examples (KHA-130): which bot's examples look most like this message.

Laya alone picked the right bot for 16% of the card examples (it leans on one option when there are many), so the
router scores each bot by meaning instead: the message's sentence vector (Laya server's /embed, a small local
model) against that bot's ~15-20 card examples and job lines, plus shared words. Team first, then the bot inside
the team. A small classifier trained on the same examples (route_model.py) is blended in. Scores become
probabilities (softmax), so team_router's MIN_TOPIC / ASK_MARGIN rules apply unchanged.
Held-out test (bots/route-test.yaml, 55 messages never used for picking): see scripts/bots/route_test.py.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import threading
import time
import urllib.request
from collections import Counter
from pathlib import Path

import yaml

from . import asked, bot_cards, card_text, route_learning, route_model, substances

CARDS_DIR = bot_cards.SHIPPED
MORE_FILE = CARDS_DIR.parent / "route-examples.yaml"  # everyday examples only the router reads (KHA-140)
MINE_FILE = CARDS_DIR.parent / "route-examples.local.yaml"  # the same, in this owner's own words; never in git (KHA-141)
# As team_router.LAYA_PORT and laya_server.PORT (team_router imports this file, so it can't be read from there).
EMBED_PORT = int(os.environ.get("GHOST_LAYA_PORT") or (7432 if sys.platform == "win32" else 7431))
EMBED_URL = f"http://127.0.0.1:{EMBED_PORT}/embed"
NAME = "Sam"  # stands for {owner} in the job lines: any first name, so the picks are the same for everyone
TOP_K = 3  # mean of the bot's 3 closest examples
JOB_WEIGHT = 0.3  # closest job line
WORD_WEIGHT = 0.03  # each shared word stem with the bot's examples and job
UNIQUE_WEIGHT = 0.02  # inside a team: each word only this teammate uses
TEMPERATURE = 0.05  # softmax: lower = more sure of the top bot
MODEL_SHARE = 0.6  # how much the trained classifier counts next to the closest examples
LOG_FLOOR = -12.0  # a bot far behind on closest examples can still be lifted by the classifier
LEARNED_FROM = 0.6  # a message at least this close to one Owner moved himself counts for the bot he gave it to
LEARNED_WEIGHT = 2.0  # how much: the same words again add (1 - 0.6) * 2 = 0.8, a loose match next to nothing
ASKED_WEIGHT = 0.3  # "quiz me ..." or "what do my lecture notes say ...": how it is asked decides, not the topic in it
QUIZ = re.compile(r"\b(?:quiz|test|drill|examine) me\b|\bflash ?cards?\b", re.IGNORECASE)
OWN_MATERIAL = re.compile(
    r"\b(?:lectures?|(?:lecture |course |my |our )(?:notes|slides?|books?|materials?)|slides?|textbook)\b.{0,40}\b(?:says?|recommends?|mentions?|about|explains?)\b"
    r"|\b(?:in|from|according to) (?:my|our|the) (?:lectures?|(?:lecture |course )?(?:notes|slides?|materials?)|textbook|course)\b",
    re.IGNORECASE)
EMBED_BATCH = 64  # texts per call (the server takes at most 512); short ones together, so little is padded
PICK_TIMEOUT = 4.0  # seconds for one message: normally ~25 ms, but over 1 s when the Mac is busy, and then the main bot got it
INDEX_TIMEOUT = 20.0  # seconds for embedding all card examples once
STOP = frozenset(
    "about after also and any anything are around based been before being both but can could does doing done for "
    "from have here his how into just like make more most not now only other over own same should some such "
    "than that the their them then owner there these they thing things this those what when where which while will with "
    "would your you please give".split())

_cache: dict = {"key": None}
_building = threading.Lock()  # a message that comes in while the index is being built waits for it
_example_vecs: dict[str, list[float]] = {}  # example -> its vector, so a changed card only embeds what is new
KEEP_VECS = 64  # last messages whose vector is kept: the box's preview, the send and the "whose job" check ask for the same words
STALLED_S = 10.0  # after a timeout the local server is stuck (a busy Mac): nobody waits for it a second time for this long
_said_vecs: dict[str, list[float]] = {}  # message -> its vector, newest last
_stalled = {"until": 0.0}
_learned_vecs: dict[str, list[float]] = {}  # learned message -> its vector, so each is embedded once


def stems(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]{4,}", text.lower()):
        if w in STOP:
            continue
        for end in ("ing", "es", "s"):
            if w.endswith(end) and len(w) - len(end) >= 4:
                w = w[: -len(end)]
                break
        out.add(w)
    return out


def load_more(path: Path = MORE_FILE) -> dict[str, list[str]]:
    """{profile: [everyday examples]}, or {} when the file is missing or broken (the cards then decide alone)."""
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError):
        return {}
    return {str(p): [str(t) for t in texts or []] for p, texts in data.items()} if isinstance(data, dict) else {}


def load_cards(folder: Path = CARDS_DIR) -> dict[str, dict]:
    """{profile: {team, examples, owns, more}} from the cards, the owner's own ones too (KHA-156); empty when there are none."""
    out = {}
    extra, mine = load_more(folder.parent / MORE_FILE.name), load_more(folder.parent / MINE_FILE.name)
    cards = bot_cards.merged() if folder == CARDS_DIR else {str(c["id"]): c for c in card_text.read_folder(folder)}
    for profile, c in cards.items():
        if not c.get("examples"):
            continue
        more, his = ([], []) if c.get("_mine") else (extra.get(profile, []), mine.get(profile, []))
        out[profile] = {"team": c.get("team"), "examples": list(dict.fromkeys([*map(str, c["examples"]), *his])),
                        "owns": [str(o).replace("{owner}", NAME) for o in c.get("owns") or []], "more": more}
    return out


def http_embed(texts: list[str], timeout: float) -> list[list[float]] | None:
    out: list[list[float]] = []
    try:
        for i in range(0, len(texts), EMBED_BATCH):
            req = urllib.request.Request(EMBED_URL, json.dumps({"texts": texts[i:i + EMBED_BATCH]}).encode(),
                                         {"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as res:
                out += json.load(res).get("vectors") or []
        _stalled["until"] = 0.0
        return out
    except TimeoutError:
        _stalled["until"] = time.monotonic() + STALLED_S
        return None
    except Exception:  # noqa: BLE001 - no vectors: the caller uses Laya
        return None


def stalled() -> bool:
    """True when the local server just let a message wait until its time was up. Laya runs in the same server."""
    return time.monotonic() < _stalled["until"]


def embed_message(text: str, timeout: float) -> list[list[float]] | None:
    """One message's vector, kept for the next check of the same words."""
    if text not in _said_vecs:
        vecs = http_embed([text], timeout)
        if not vecs:
            return None
        for old in list(_said_vecs)[:max(0, len(_said_vecs) - KEEP_VECS + 1)]:
            _said_vecs.pop(old, None)
        _said_vecs[text] = vecs[0]
    return [_said_vecs[text]]


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


class Index:
    """Card examples and job lines with their vectors, built once per change of the card files."""

    def __init__(self, cards: dict[str, dict], ex: dict[str, list], job: dict[str, list]) -> None:
        self.cards, self.ex, self.job = cards, ex, job
        self.model = route_model.train({p: [*ex[p], *job[p]] for p in cards})
        self.words = {p: Counter(w for t in c["examples"] + c["owns"] for w in stems(substances.plain(t))) for p, c in cards.items()}

    @classmethod
    def build(cls, cards: dict[str, dict], embed) -> Index | None:
        texts = [substances.plain(t) for c in cards.values() for t in [*c["examples"], *c.get("more", []), *c["owns"]]]
        vecs = embed(texts)
        if not vecs or len(vecs) != len(texts):
            return None
        it = iter(vecs)
        ex, job = {}, {}
        for p, c in cards.items():
            ex[p] = [next(it) for _ in [*c["examples"], *c.get("more", [])]]
            job[p] = [next(it) for _ in c["owns"]]
        return cls(cards, ex, job)

    def raw(self, vec: list[float], text: str, pool: list[str]) -> dict[str, float]:
        said = stems(text)
        out = {}
        for p in pool:
            sims = sorted((_dot(vec, e) for e in self.ex[p]), reverse=True)[:TOP_K]
            job = max((_dot(vec, j) for j in self.job[p]), default=0.0)
            out[p] = sum(sims) / len(sims) + JOB_WEIGHT * job + WORD_WEIGHT * len(said & set(self.words[p]))
        return out

    def pick(self, vec: list[float], text: str, pool: list[str], bonus: dict[str, float] | None = None) -> dict[str, float]:
        """Probabilities over pool: team first (best bot's team), then teammates by their own words. bonus: what Owner
        taught for messages like this one."""
        extra = bonus or {}
        raw = {p: v + extra.get(p, 0.0) for p, v in self.raw(vec, text, pool).items()}
        team = self.cards[max(raw, key=raw.get)]["team"]
        said = stems(text)
        mates = [p for p in pool if self.cards[p]["team"] == team]
        for p in mates:
            others = Counter()
            for q in mates:
                if q != p:
                    others += self.words[q]
            raw[p] += UNIQUE_WEIGHT * len(said & {w for w in self.words[p] if w not in others})
        logs = self._blend(vec, {p: v - extra.get(p, 0.0) for p, v in raw.items()}, pool)
        logs = {p: v + extra.get(p, 0.0) / TEMPERATURE for p, v in logs.items()}
        top = max(logs.values())
        exp = {p: math.exp(v - top) for p, v in logs.items()}
        total = sum(exp.values())
        return {p: v / total for p, v in exp.items()}

    def _blend(self, vec: list[float], raw: dict[str, float], pool: list[str]) -> dict[str, float]:
        """Closest examples and the classifier together, as log scores."""
        top = max(raw.values())
        near = {p: (v - top) / TEMPERATURE for p, v in raw.items()}
        if self.model is None:
            return near
        seen = self.model.scores(vec, pool)
        return {p: (1 - MODEL_SHARE) * max(near[p], LOG_FLOOR) + MODEL_SHARE * seen[p] for p in near}


def embed_examples(texts: list[str]) -> list[list[float]] | None:
    """Vectors for the card examples, keeping the ones already made."""
    new = sorted({t for t in texts if t not in _example_vecs}, key=len)
    if new:
        vecs = http_embed(new, INDEX_TIMEOUT)
        if not vecs or len(vecs) != len(new):
            return None
        _example_vecs.update(zip(new, vecs))
    return [_example_vecs[t] for t in texts]


def ready(cards: dict[str, dict] | None = None, embed=None) -> Index | None:
    """The index for these cards, built when they changed. The hub calls this at start and every few minutes, so the
    first message after a restart does not wait for it (it took 3 to 5 seconds, and then the main bot could get it)."""
    cards = cards if cards is not None else load_cards()
    key = json.dumps(cards, sort_keys=True)
    with _building:
        if _cache["key"] != key:
            idx = Index.build(cards, embed or embed_examples) if cards else None
            if idx is None:
                return None
            _cache.update(key=key, index=idx)
        return _cache["index"]


def asked_bonus(text: str) -> dict[str, float]:
    """{bot: extra score} when the wording names the job: being quizzed, or an answer from the owner's own lectures."""
    if QUIZ.search(text):
        return {"recall": ASKED_WEIGHT}
    return {"librarian": ASKED_WEIGHT} if OWN_MATERIAL.search(text) else {}


def learned_bonus(vec: list[float], rows: list[dict], embed) -> dict[str, float]:
    """{bot: extra score} from the messages Owner placed himself, by how close the nearest one is (KHA-140)."""
    rows = [{**r, "text": substances.plain(r["text"])} for r in rows]
    fresh = [t for t in dict.fromkeys(r["text"] for r in rows) if t not in _learned_vecs]
    if fresh:
        vecs = embed(fresh)
        if vecs and len(vecs) == len(fresh):
            _learned_vecs.update(zip(fresh, vecs))
    out: dict[str, float] = {}
    for r in rows:
        near = _dot(vec, _learned_vecs[r["text"]]) if r["text"] in _learned_vecs else 0.0
        if near > LEARNED_FROM:
            out[r["bot"]] = max(out.get(r["bot"], 0.0), (near - LEARNED_FROM) * LEARNED_WEIGHT)
    return out


def probabilities(text: str, profiles: list[str], embed=None, cards: dict[str, dict] | None = None,
                  timeout: float = PICK_TIMEOUT, learned: list[dict] | None = None) -> dict[str, float] | None:
    """{profile: probability} for the profiles that have card examples, or None (fewer than 2, or no vectors).
    embed(texts) -> vectors; default the Laya server, with a longer wait for the one-time card batch. learned: messages
    Owner placed himself (route_learning); a test passes its own list."""
    cards = cards if cards is not None else load_cards()
    pool = [p for p in profiles if p in cards]
    if len(pool) < 2:
        return None
    index = ready(cards, embed)
    if index is None:
        return None
    text = substances.plain(text)
    vec = embed([text]) if embed else embed_message(text, timeout)
    if not vec:
        return None
    rows = route_learning.load() if learned is None else learned
    bonus = learned_bonus(vec[0], rows, embed or (lambda texts: http_embed(texts, timeout))) if rows else {}
    for p, v in {**asked_bonus(text), **{p: ASKED_WEIGHT for p in asked.owner(text, {q: cards[q]["owns"] for q in pool})}}.items():
        bonus = {**bonus, p: bonus.get(p, 0.0) + v}
    return index.pick(vec[0], text, pool, bonus)
