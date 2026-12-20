"""Topic picking from the bots' job-card examples (KHA-130): which bot's examples look most like this message.

Laya alone picked the right bot for 16% of the card examples (it leans on one option when there are many), so the
router scores each bot by meaning instead: the message's sentence vector (Laya server's /embed, a small local
model) against that bot's ~15-20 card examples and job lines, plus shared words. Team first, then the bot inside
the team. Scores become probabilities (softmax), so team_router's MIN_TOPIC / ASK_MARGIN rules apply unchanged.
Held-out test (bots/route-test.yaml, 55 messages never used for picking): see scripts/bots/route_test.py.
"""
from __future__ import annotations

import json
import math
import re
import urllib.request
from collections import Counter
from pathlib import Path

import yaml

CARDS_DIR = Path(__file__).resolve().parents[2] / "bots" / "cards"
EMBED_URL = "http://127.0.0.1:7431/embed"
TOP_K = 3  # mean of the bot's 3 closest examples
JOB_WEIGHT = 0.3  # closest job line
WORD_WEIGHT = 0.05  # each shared word stem with the bot's examples and job
UNIQUE_WEIGHT = 0.1  # inside a team: each word only this teammate uses
TEMPERATURE = 0.05  # softmax: lower = more sure of the top bot
INDEX_TIMEOUT = 20.0  # seconds for embedding all card examples once
STOP = frozenset(
    "about after also and any anything are around based been before being both but can could does doing done for "
    "from have here his how into just khalil like make more most not now only other over own same should some such "
    "than that the their them then there these they thing things this those what when where which while will with "
    "would your you please give".split())

_cache: dict = {"key": None}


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


def load_cards(folder: Path = CARDS_DIR) -> dict[str, dict]:
    """{profile: {team, examples, owns}} from the card files; empty when there are none."""
    out = {}
    for f in sorted(folder.glob("*.yaml")):
        try:
            c = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
        except (OSError, yaml.YAMLError):
            continue
        if c.get("id") and c.get("examples"):
            out[str(c["id"])] = {"team": c.get("team"), "examples": [str(e) for e in c["examples"]],
                                 "owns": [str(o) for o in c.get("owns") or []]}
    return out


def http_embed(texts: list[str], timeout: float) -> list[list[float]] | None:
    try:
        req = urllib.request.Request(EMBED_URL, json.dumps({"texts": texts}).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.load(res).get("vectors")
    except Exception:  # noqa: BLE001 - no vectors: the caller uses Laya
        return None


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


class Index:
    """Card examples and job lines with their vectors, built once per change of the card files."""

    def __init__(self, cards: dict[str, dict], ex: dict[str, list], job: dict[str, list]) -> None:
        self.cards, self.ex, self.job = cards, ex, job
        self.words = {p: Counter(w for t in c["examples"] + c["owns"] for w in stems(t)) for p, c in cards.items()}

    @classmethod
    def build(cls, cards: dict[str, dict], embed) -> Index | None:
        texts = [t for c in cards.values() for t in c["examples"] + c["owns"]]
        vecs = embed(texts)
        if not vecs or len(vecs) != len(texts):
            return None
        it = iter(vecs)
        ex, job = {}, {}
        for p, c in cards.items():
            ex[p] = [next(it) for _ in c["examples"]]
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

    def pick(self, vec: list[float], text: str, pool: list[str]) -> dict[str, float]:
        """Probabilities over pool: team first (best bot's team), then teammates by their own words."""
        raw = self.raw(vec, text, pool)
        team = self.cards[max(raw, key=raw.get)]["team"]
        said = stems(text)
        mates = [p for p in pool if self.cards[p]["team"] == team]
        for p in mates:
            others = Counter()
            for q in mates:
                if q != p:
                    others += self.words[q]
            raw[p] += UNIQUE_WEIGHT * len(said & {w for w in self.words[p] if w not in others})
        top = max(raw.values())
        exp = {p: math.exp((v - top) / TEMPERATURE) for p, v in raw.items()}
        total = sum(exp.values())
        return {p: v / total for p, v in exp.items()}


def probabilities(text: str, profiles: list[str], embed=None, cards: dict[str, dict] | None = None,
                  timeout: float = 1.0) -> dict[str, float] | None:
    """{profile: probability} for the profiles that have card examples, or None (fewer than 2, or no vectors).
    embed(texts) -> vectors; default the Laya server, with a longer wait for the one-time card batch."""
    cards = cards if cards is not None else load_cards()
    pool = [p for p in profiles if p in cards]
    if len(pool) < 2:
        return None
    key = json.dumps(cards, sort_keys=True)
    if _cache["key"] != key:
        idx = Index.build(cards, embed or (lambda texts: http_embed(texts, INDEX_TIMEOUT)))
        if idx is None:
            return None
        _cache.update(key=key, index=idx)
    vec = (embed or (lambda texts: http_embed(texts, timeout)))([text])
    if not vec:
        return None
    return _cache["index"].pick(vec[0], text, pool)
