"""The team router (KHA-124): one front door that picks the bot by topic and the model by difficulty.

Order for each message, first match wins:
  1. Owner named a bot ("@Chef ...", "give this to Chef", "ask Chef to ...")  -> that bot.
  2. A question about the team ("who handles visas?", "what is everyone doing?") -> answered from the directory,
     no bot woken, free.
  3. A request to buy something, of any kind and in any language  -> the Buyer (KHA-133, buy_intent.py).
  4. A follow-up ("yes", "try again", "cheaper") -> the bot that had the last message, same tier as before.
  5. Topic: Laya (local decision model, laya_server.py) picks among bots whose job is written. Two close fits ->
     ask Owner with two buttons. Bots with no job yet (a draft card) are never picked by topic: the home bot takes it.
The tier (fast or deep) comes from the rules in router.py plus HARD_TASK below; when unsure it goes deep.
Inside a bot, the tier maps to that bot's own fast or deep model (its range), and a bot set to one model keeps it.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import NamedTuple

from . import asked, buy_intent, chat_talk, example_router, router
from .expert import depth

# Laya's port: 7431, or 7432 on Windows, where the web relay (work-web/home.mjs) already listens on 7431.
# GHOST_LAYA_PORT overrides it here and in laya_server.py alike.
LAYA_PORT = int(os.environ.get("GHOST_LAYA_PORT") or (7432 if sys.platform == "win32" else 7431))
LAYA_URL = f"http://127.0.0.1:{LAYA_PORT}"
# Laya on a PC's CPU takes 0.5 to 0.8 s once warm (20 Dec 2026, 12 bots), and the first pick after idling more: at 1 s
# half the picks timed out and went to the main bot. Topic picks only run for new tasks, so 2.5 s is fine.
LAYA_TIMEOUT = 2.5
ADVISOR = "advisor"  # picks what to buy when no other bot knows the goods
BUYER = "buyer"  # the only bot that may buy (abilities.BUYER_PROFILE)
ASK_MARGIN = 0.12  # two bots this close on topic: ask Owner instead of guessing
MIN_TOPIC = 0.35  # at or above this one specialist clearly owns it
# With many bots Laya's probabilities spread thin (12 bots: an even split is 0.08 each), so a clear winner can sit
# under MIN_TOPIC: "I feel really anxious today" gave the wellbeing bot 0.30 and went to the main bot. A pick this many
# times an even split, well ahead of the next bot, counts too.
CLEAR_TIMES_EVEN = 2.5
TOPIC_FLOOR = 0.2  # never pick, or offer in an "ask", a bot below this
WORD_WEIGHT = 0.2  # a word only this bot's job has adds this to Laya's probability (less when other jobs share it)
WORD_CAP = 0.4  # at most this much from job words: two words only one job has are enough when Laya is off
JOB_CHARS = 220  # Laya reads each bot's role and the start of its job; a long persona drowned the topic
STOP = frozenset("about with from that this your their them they have will what when where which into over under "
                 "more most some such only also other than then just like make help questions question things stuff "
                 "everyday everything else general "
                 # Words any job or request can have (20 Dec 2026: "Check if the tools are connected" went to the
                 # lights bot because its job says check, tools and connected).
                 "check tool tools connect connected connection status find look show open need want work working "
                 "task tasks today tomorrow time thing please give send tell know keep sure able using use used "
                 "handle handles owner hadi main assistant team bot bots teammate teammates request requests "
                 "anything everyone someone something always never directly own".split())

# Hard work the rules in router.py missed on real messages (19 Dec 2026, 150 labelled messages): shopping and booking
# searches, comparisons, long or detailed writing, health and dosage questions, installs, multi-step requests.
HARD_TASK = re.compile(
    r"\b(look (?:out )?for|search (?:for|\w+ for)|find me|look up .{0,40}\b(?:tickets?|flights?|trains?|hotels?)|"
    r"hotels?|tickets? from|book me|budget|cheap(?:est)?|deals?|offers?|options? in|somewhere else|"
    r"worth it|better than|best \w+|recommend|which (?:one|should)|"
    r"write (?:me |it |a |an )|detailed|\d{2,4} words|essay|assignment|"
    r"dos(?:e|es|age)|\d+ ?(?:mg|mcg|ml)\b|patient|medication|side effects|prescri\w+|"
    r"install|set ?up|configure|first .{3,80}\bthen\b|trip|itinerary)",
    re.IGNORECASE,
)
FOLLOW_UP = re.compile(
    r"^\s*(yes|yeah|yep|no|nope|ok(ay)?|sure|do it|go ahead|again|try again|do it again|retry|more|cheaper|"
    r"how much\??|what about|how about|and\b|but\b|then\b|also\b|not\b|instead|that one|this one|the (first|second|"
    r"third|last|next) one|why\??$|show me)",
    re.IGNORECASE,
)
TEAM_Q = re.compile(
    r"^\s*(who(?:'s| is| are)? (?:on )?(?:my|the) team|who (?:handles|does|owns|takes care of|can (?:do|help with)|"
    r"should i ask (?:about|for)|is good at)\b|which bot\b|what(?:'s| is) everyone (?:doing|working on)|"
    r"who(?:'s| is) (?:busy|working|free)|list (?:my )?bots)",
    re.IGNORECASE,
)
ARTICLE = re.compile(r"^(?:el|la|los|las|le|les|the|der|die|das)\s+", re.IGNORECASE)
DRAFT_JOBS = re.compile(r"^\s*-?\s*(specialist|assistant|a helpful assistant(?: named [^.]*)?)\.?\s*$", re.IGNORECASE)


# About shopping or an order, though not a request to buy. Anything else is never the Buyer's by topic (KHA-140: "how do I
# renew my passport" went to him).
SHOP_TALK = re.compile(r"\b(?:cart|basket|check ?out|orders?|ordered|deliver\w*|shipping|shipped|parcels?|packages?|refunds?|returns?|"
                       r"buy\w*|bought|purchas\w*|shop\w*|stores?|prices?|cheap\w*|deals?|discounts?|in stock)\b", re.IGNORECASE)

ORDER_TALK = re.compile(r"\b(?:cart|basket|check ?out|orders?|ordered|deliver\w*|shipping|shipped|parcels?|packages?|refunds?|returns?)\b", re.IGNORECASE)


# ---------------------------------------------------------------------------- directory

def card(profile: str, name: str, role: str, job: str, models: dict | None, home: bool) -> dict:
    """One bot as the router sees it. A job that is empty or only a generic role is a draft: the bot can still be
    named or asked, but it is never picked by topic until Owner writes its job (Edit Bot)."""
    clean = re.sub(r"\s+", " ", job or "").strip()
    draft = not clean or bool(DRAFT_JOBS.match(clean)) or len(clean) < 12
    policy = models or {"mode": "single"}
    return {"profile": profile, "name": name or profile, "role": role or "", "job": clean,
            "draft": draft, "home": home, "mode": policy.get("mode", "single"),
            "fast": policy.get("fast"), "deep": policy.get("deep")}


def _first(name: str) -> str:
    return name.split()[0] if name.split() else name


def _names(c: dict) -> list[str]:
    out = {c["profile"].lower(), c["name"].lower(), _first(c["name"]).lower()}
    out.add(c["profile"].replace("-", " ").lower())
    bare = ARTICLE.sub("", c["name"]).strip().lower()  # "El Cucuy" also answers to @cucuy (KHA-130)
    if bare and bare != c["name"].lower():
        out.add(bare)
    return sorted((n for n in out if len(n) >= 2), key=len, reverse=True)


def _loose_names(c: dict, cards: list[dict]) -> list[str]:
    """One word of a longer name: "ask Luna to ..." for a bot named Chef Luna (words of 4+ letters that aren't everyday
    words like "help"). Never a word that is another bot's own name: "ask Planner" is not for the Study Planner."""
    taken = {n for other in cards for n in _names(other)}
    return [w for w in c["name"].lower().split() if len(w) >= 4 and w not in STOP and w not in taken]


# ---------------------------------------------------------------------------- 1. named bot

def named_bot(text: str, cards: list[dict]) -> tuple[dict, str] | None:
    """"@Chef make dinner" / "give this to Chef: ..." / "ask Chef to ..." / "Chef, ..." -> (card, the task)."""
    s = text.strip()
    for c in cards:
        for n in [*_names(c), *_loose_names(c, cards)]:
            esc = re.escape(n).replace(r"\ ", r"[\s-]")
            patterns = (
                rf"^@{esc}\b[\s,:]*",
                rf"^(?:please\s+)?(?:give|pass|send|hand)\s+(?:this|it|that)\s+(?:over\s+)?to\s+{esc}\b[\s,:.-]*",
                rf"^(?:please\s+)?(?:ask|tell|get|have)\s+{esc}\s+(?:to\s+)?",
                rf"^{esc}\s*[,:]\s+",
            )
            for p in patterns:
                m = re.match(p, s, re.IGNORECASE)
                if m:
                    rest = s[m.end():].strip()
                    return c, rest or s
            m = re.search(rf"[\s,.]+(?:give|pass|send|hand)\s+(?:this|it|that)\s+to\s+{esc}\.?\s*$", s, re.IGNORECASE)
            if m:
                return c, s[:m.start()].strip()
            if re.search(rf"(?:^|\s)@{esc}\b", s, re.IGNORECASE):
                return c, re.sub(rf"\s*@{esc}\b", "", s, flags=re.IGNORECASE).strip() or s
    return None


# ---------------------------------------------------------------------------- 2. team questions

def team_question(text: str) -> bool:
    return bool(TEAM_Q.match(text))


def answer_team(text: str, cards: list[dict], busy: dict[str, str], decide=None) -> str:
    """The router's own answer, from the directory: no bot is woken and nothing is spent."""
    s = text.strip()
    if re.search(r"everyone|busy|working|free", s, re.IGNORECASE):
        lines = [f"{c['name']}: {busy[c['profile']]}" for c in cards if busy.get(c["profile"])]
        idle = [c["name"] for c in cards if not busy.get(c["profile"])]
        out = "\n".join(lines) if lines else "Nobody is working on anything right now."
        if lines and idle:
            out += f"\nFree: {', '.join(idle)}."
        return out
    topic = re.sub(TEAM_Q, "", s, count=1).strip(" ?.")
    if topic:
        jobbed = [c for c in cards if not c["draft"]]
        pick = _topic(topic, jobbed, decide) if jobbed else None
        if pick and strong_pick(pick) and not (pick.thin and close_call(pick)):
            c = pick.best
            return f"{c['name']} handles that: {c['job']}"
        home = next((c for c in cards if c["home"]), cards[0] if cards else None)
        if home:
            return f"Nobody has that as their job yet, so {home['name']} takes it."
    rows = [f"{c['name']}: {c['job'] if not c['draft'] else (c['role'] or 'no job written yet')}" for c in cards]
    return "\n".join(rows) or "There are no bots yet."


# ---------------------------------------------------------------------------- 4. topic, with Laya

def laya(state: str, questions: dict, url: str = LAYA_URL, timeout: float = LAYA_TIMEOUT) -> dict | None:
    """Laya's answers, or None when it is off, slow or fails (the caller then decides without it)."""
    if url == LAYA_URL and example_router.stalled():  # the same server just timed out: a second wait gave nothing (24 Dec 2026: 6.5 s)
        return None
    try:
        req = urllib.request.Request(f"{url}/decide", json.dumps({"state": state[:4000], "questions": questions}).encode(),
                                     {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.load(res).get("answers")
    except Exception:  # noqa: BLE001 - the router works without Laya
        return None


class Pick(NamedTuple):
    """A topic pick. `thin`: the scores are Laya's, which spread thin over many bots. The scores from the job-card
    examples don't, so those keep the plain cut-off (KHA-111)."""
    best: dict
    score: float
    ranked: list[tuple[dict, float]]
    thin: bool = False


def _short_job(job: str) -> str:
    """The start of a job, whole sentences up to JOB_CHARS: what the bot is for, not every rule it follows."""
    job = re.sub(r"\s+", " ", job or "").strip()
    if len(job) <= JOB_CHARS:
        return job
    out = ""
    for sentence in re.split(r"(?<=[.!?;])\s+", job):
        if out and len(out) + len(sentence) + 1 > JOB_CHARS:
            break
        out = f"{out} {sentence}".strip()
    return out[:JOB_CHARS].rstrip(" ,;")


def criterion(c: dict) -> str:
    """How Laya sees one bot: its name, its role and what its job is about."""
    role = (c.get("role") or "").strip()
    head = f"{c['name']} ({role})" if role and role.lower() not in c["name"].lower() else c["name"]
    return f"{head}: {_short_job(c['job'])}"


def _word_bonus(text: str, cards: list[dict]) -> dict[str, float]:
    """Job words found in the message. A word in one job only counts fully; a word many jobs share counts little."""
    said = _stems(text)
    words = {c["profile"]: _stems(f"{c.get('role') or ''} {c['job']}") for c in cards}
    shared: dict[str, int] = {}
    for ws in words.values():
        for w in ws:
            shared[w] = shared.get(w, 0) + 1
    return {p: min(WORD_CAP, sum(WORD_WEIGHT / shared[w] for w in said & ws)) for p, ws in words.items()}


def warm() -> bool:
    """One tiny pick so Laya stays loaded and quick (the hub calls this every few minutes). True when it answered."""
    q = {"bot": {"type": "choice", "instructions": "Which teammate's job covers this message?",
                 "criteria": {"a": "Lights: turn lights on and off", "b": "Cooking: recipes and meals"}}}
    return laya("turn on the lights", q, timeout=15) is not None


def _topic(text: str, cards: list[dict], decide=None, examples=None) -> Pick | None:
    """The best card, its score and all cards ranked: from the job-card examples when the bots have them
    (KHA-130), else from Laya, else None. A test that passes its own decide gets Laya only, unless it passes
    examples too."""
    if not cards:
        return None
    if len(cards) == 1:
        return Pick(cards[0], 1.0, [(cards[0], 1.0)])
    if examples is None and decide is None:
        examples = example_router.probabilities
    probs = examples(text, [c["profile"] for c in cards]) if examples else None
    if probs:
        by = {c["profile"]: c for c in cards}
        ranked = sorted(((by[k], v) for k, v in probs.items()), key=lambda x: -x[1])
        ranked += [(c, 0.0) for c in cards if c["profile"] not in probs]
        return Pick(ranked[0][0], ranked[0][1], ranked)
    criteria = {c["profile"]: criterion(c) for c in cards}
    q = {"bot": {"type": "choice", "instructions": "Which teammate's job covers this message?", "criteria": criteria}}
    answers = (decide or laya)(text, q)
    probs = ((answers or {}).get("bot") or {}).get("probabilities") or {}
    bonus = _word_bonus(text, cards)
    scores = {c["profile"]: float(probs.get(c["profile"], 0)) + bonus[c["profile"]] for c in cards}
    if not probs and not any(scores.values()):
        return None
    by = {c["profile"]: c for c in cards}
    ranked = sorted(((by[k], v) for k, v in scores.items()), key=lambda x: -x[1])
    return Pick(ranked[0][0], ranked[0][1], ranked, thin=True)


def strong_pick(pick: Pick) -> bool:
    """The top bot stands out: a high score, or (with many bots) far above an even split. Not yet: ahead of the next."""
    p = pick.score
    return p >= MIN_TOPIC or (pick.thin and p >= max(TOPIC_FLOOR, CLEAR_TIMES_EVEN / len(pick.ranked)))


def close_call(pick: Pick) -> bool:
    """The second bot is nearly as good as the first: ask Owner rather than guess."""
    ranked, floor = pick.ranked, TOPIC_FLOOR if pick.thin else MIN_TOPIC * 0.6
    return len(ranked) > 1 and ranked[1][1] >= floor and ranked[0][1] - ranked[1][1] < ASK_MARGIN


def _stems(text: str) -> set[str]:
    """Rough word stems (trips -> trip, cooking -> cook), so a bot's job words can be found in a message."""
    out = set()
    for w in re.findall(r"[a-zA-Z]{4,}", text.lower()):
        if w in STOP:
            continue
        for end in ("ing", "es", "s"):
            if w.endswith(end) and len(w) - len(end) >= 4:
                w = w[: -len(end)]
                break
        out.add(w)
    return out


# ---------------------------------------------------------------------------- tier

def tier_for(text: str, attachments: int = 0) -> tuple[str, str]:
    """fast or deep, with the reason. Unsure goes deep: a hard message is never sent to the cheap model on purpose."""
    tier, why = router.classify(text, attachments)
    if tier == "deep":
        return tier, why
    m = HARD_TASK.search(text)
    if m:
        return "deep", f"needs careful work ({m.group(0).strip().lower()[:30]})"
    return tier, why


def model_for(c: dict, tier: str) -> dict | None:
    """The model inside the bot's own range. A bot set to one model (Owner's lock) keeps it."""
    mode = c.get("mode", "single")
    if mode == "single":
        return c.get("fast")
    if mode in ("fast", "deep"):
        return c.get(mode)
    return c.get(tier) or c.get("fast")


# ---------------------------------------------------------------------------- the whole decision

def route(text: str, cards: list[dict], *, last: str | None = None, last_tier: str | None = None,
          attachments: int = 0, busy: dict[str, str] | None = None, decide=None, last_age: float | None = None,
          topic_live: bool = True, examples=None) -> dict:
    """One decision: {kind: bot|ask|answer, bot, task, tier, model, reason, options?, answer?}."""
    started = time.time()
    visible = [c for c in cards if c]
    if not visible:
        return {"kind": "answer", "answer": "There are no bots yet. Add one first.", "reason": "no bots"}
    home = next((c for c in visible if c["home"]), visible[0])

    def done(c: dict, task: str, reason: str, tier: str | None = None, why: str = "") -> dict:
        if tier is None:
            tier, why = tier_for(task, attachments)
        return {"kind": "bot", "bot": c["profile"], "name": c["name"], "task": task, "tier": tier,
                "model": model_for(c, tier), "reason": reason, "tierReason": why,
                "ms": round((time.time() - started) * 1000)}

    if chat_talk.closes(text):  # said where there is no thread yet: opening one to close it helps nobody (KHA-160)
        return {"kind": "answer", "answer": "Open the thread you want to close and say it there, or pick End Thread in its menu.",
                "reason": "no thread to close here", "ms": round((time.time() - started) * 1000)}
    named = named_bot(text, visible)
    if named:
        c, task = named
        return done(c, task, "as you asked")
    if team_question(text):
        return {"kind": "answer", "answer": answer_team(text, visible, busy or {}, decide),
                "reason": "answered from the team list", "ms": round((time.time() - started) * 1000)}
    by = {c["profile"]: c for c in visible}
    paying = BUYER in by and buy_intent.wants_to_pay(text)  # a bill or a top-up: nothing to pick (KHA-145)
    buying = BUYER in by and (paying or buy_intent.wants_to_buy(text))
    shop = buying and (by.get(buying_bot(text)) or by[BUYER])  # an expert picks first, then the Buyer buys (KHA-134)
    why_shop = "you asked to pay for something" if paying else "you asked to buy something" if not shop or shop["profile"] == BUYER else "picks the best one, then the Buyer buys it"
    if buying and topic_live and not (last in by and buy_intent.points_back(text)):
        return done(shop, text, why_shop)
    words = len(text.split())
    recent = last_age is not None and last_age < 600
    if last in by and ((FOLLOW_UP.match(text) and words <= 12) or (recent and words <= 5 and not HARD_TASK.search(text))):
        tier = last_tier if last_tier in ("fast", "deep") else None
        return done(by[last], text, "follow-up", tier, "same as the message before" if tier else "")
    if buying and topic_live:  # "buy it" with nobody to follow up
        return done(shop, text, why_shop)
    jobbed = [c for c in visible if not c["draft"]]
    if not jobbed or (len(jobbed) == 1 and jobbed[0]["home"]):
        return done(home, text, f"{_first(home['name'])} is the main bot" if not jobbed else "main bot's job")
    pool = jobbed if home in jobbed else [*jobbed, {**home, "job": home["job"] or "everything else"}]
    looking = asked.SEEK.search(text) and not ORDER_TALK.search(text)  # "find me a cheap suitcase": the Buyer never picks
    if not buying and (looking or depth.plain_lookup(text) or not SHOP_TALK.search(text)) and len(pool) > 1:
        pool = [c for c in pool if c["profile"] != BUYER] or pool
    pick = _topic(text, pool, decide, examples)
    if not pick:
        return done(home, text, "topic check unavailable, main bot")
    best, p, ranked = pick.best, pick.score, pick.ranked
    best = shop if buying else best  # trial mode: logged, not sent
    if not topic_live:  # shadow mode: log what it would have done, send to the main bot
        out = done(home, text, f"{_first(home['name'])} is the main bot")
        return {**out, "shadow": {"bot": best["profile"], "score": round(p, 2)}}
    if not strong_pick(pick):
        return done(home, text, "no clear owner, main bot")
    if close_call(pick):
        a, b = ranked[0][0], ranked[1][0]
        tier, why = tier_for(text, attachments)
        return {"kind": "ask", "task": text, "tier": tier, "tierReason": why,
                "options": [{"bot": a["profile"], "name": a["name"]}, {"bot": b["profile"], "name": b["name"]}],
                "reason": f"{_first(a['name'])} and {_first(b['name'])} both fit",
                "ms": round((time.time() - started) * 1000)}
    return done(best, text, f"{(best['job'] or best['role']).lstrip('- ')[:48].rstrip(' ,.')}")


HINT_SURE, HINT_NOT_MINE = 0.6, 0.04  # another bot this likely and this one this unlikely: tell the bot whose job it is
HINT_MIN_WORDS = 4


def buying_bot(text: str) -> str:
    """Who starts a purchase: the bot that knows these goods, Advisor for goods that are nobody's, the Buyer when nothing is left to pick (KHA-150)."""
    return BUYER if depth.settled(text) or (buy_intent.wants_to_pay(text) and not buy_intent.wants_to_buy(text)) else depth.area(text) or ADVISOR


def other_owner(text: str, profile: str, cards: list[dict], examples=None, handed: bool = False) -> dict | None:
    """The bot a message sent straight to `profile` clearly belongs to, or None when it may well be this bot's, when he
    named a bot, or when it only goes on with the chat (KHA-133: the Strategist searched the lectures itself)."""
    others = [c for c in cards if c["profile"] != profile and not c["draft"]]
    mine = next((c for c in cards if c["profile"] == profile and not c["draft"]), None)
    if not mine or not others or named_bot(text, cards) or chat_talk.about_chat(text):  # "close the thread" is no job (KHA-160)
        return None
    if buy_intent.wants_to_buy(text):
        wanted = buying_bot(text)
        if profile == wanted or (profile == BUYER and handed):  # a job a teammate gave the Buyer never goes back
            return None
        if profile == BUYER:  # he asked the Buyer to pick something: its bot picks, then hands it back to buy
            return next((c for c in others if c["profile"] == wanted), None)
        return next((c for c in others if c["profile"] == wanted), None) or next((c for c in others if c["profile"] == BUYER), None)
    if buy_intent.wants_to_pay(text):  # a bill or a top-up is the Buyer's too, however small it looks (KHA-145)
        return None if profile == BUYER else next((c for c in others if c["profile"] == BUYER), None)
    if len(text.split()) < HINT_MIN_WORDS or FOLLOW_UP.match(text):
        return None
    if depth.plain_lookup(text):  # a price or opening hours: the bot that was asked looks it up itself (KHA-150)
        return None
    if not SHOP_TALK.search(text):
        others = [c for c in others if c["profile"] != BUYER] or others
    probs = (examples or example_router.probabilities)(text, [c["profile"] for c in [mine, *others]])
    if not probs or probs.get(profile, 1.0) > HINT_NOT_MINE:
        return None
    best = max(others, key=lambda c: probs.get(c["profile"], 0.0))
    return best if probs.get(best["profile"], 0.0) >= HINT_SURE else None


# ---------------------------------------------------------------------------- the log behind the dashboard

def _append(path: Path, row: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
    except OSError:
        pass


def log_decision(path: Path, decision: dict, text: str) -> None:
    model = decision.get("model") or {}
    _append(path, {"t": round(time.time()), "kind": decision.get("kind"), "bot": decision.get("bot"),
                   "tier": decision.get("tier"), "model": model.get("model"), "reason": decision.get("reason"),
                   "ms": decision.get("ms"), "words": len(text.split()),
                   "options": [o["bot"] for o in decision.get("options") or []] or None,
                   "shadow": (decision.get("shadow") or {}).get("bot")})


def log_change(path: Path, kind: str, bot: str, to: str | None = None) -> None:
    """Owner pressed Stronger, Change bot, or picked one of two bots: what the router learns from."""
    _append(path, {"t": round(time.time()), "kind": kind, "bot": bot, "to": to})


def _rows(path: Path, since: float) -> list[dict]:
    out = []
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if r.get("t", 0) >= since:
                out.append(r)
    except OSError:
        pass
    return out


def _lessons(moves: dict[tuple[str, str], int], asks: dict[tuple, dict], shadow_miss: int, names: dict[str, str]) -> list[dict]:
    """What the router could learn, only from what really happened (never example numbers)."""
    out = []
    for (a, b), n in sorted(moves.items(), key=lambda x: -x[1]):
        if n >= 3:
            out.append({"text": f"You moved {n} tasks from {names.get(a, a)} to {names.get(b, b)}. "
                                f"Add those topics to {names.get(b, b)}'s job.", "bot": b})
    for pair, r in asks.items():
        if r["times"] >= 3 and r["picks"]:
            top, n = max(r["picks"].items(), key=lambda x: x[1])
            if n == r["times"]:
                out.append({"text": f"You picked {names.get(top, top)} all {n} times it asked between "
                                    f"{' and '.join(names.get(x, x) for x in pair)}. Make that {names.get(top, top)}'s job.",
                            "bot": top})
    if shadow_miss >= 5:
        out.append({"text": f"In trial mode it would have picked another bot {shadow_miss} times. "
                            "Check those bots' jobs before you turn topic picking on.", "bot": None})
    return out


def stats(path: Path, days: int = 7, names: dict[str, str] | None = None) -> dict:
    """Numbers for the router dashboard, from the decision log."""
    names = names or {}
    rows = _rows(path, time.time() - days * 86400)
    picks = [r for r in rows if r.get("kind") in ("bot", "ask", "answer")]
    per_bot: dict[str, dict] = {}

    def bot(name: str) -> dict:
        return per_bot.setdefault(name, {"messages": 0, "deep": 0, "movedAway": 0, "steppedUp": 0})

    models: dict[str, int] = {}
    asks: dict[tuple, dict] = {}
    for r in picks:
        if r.get("bot"):
            b = bot(r["bot"])
            b["messages"] += 1
            b["deep"] += r.get("tier") == "deep"
        if r.get("model"):
            models[r["model"]] = models.get(r["model"], 0) + 1
        if r.get("kind") == "ask" and r.get("options"):
            asks.setdefault(tuple(sorted(r["options"])), {"times": 0, "picks": {}})["times"] += 1
    moves: dict[tuple[str, str], int] = {}
    for r in rows:
        if r.get("kind") == "change" and r.get("bot"):
            bot(r["bot"])["movedAway"] += 1
            if r.get("to"):
                moves[(r["bot"], r["to"])] = moves.get((r["bot"], r["to"]), 0) + 1
        elif r.get("kind") == "stronger" and r.get("bot"):
            bot(r["bot"])["steppedUp"] += 1
        elif r.get("kind") == "picked" and r.get("bot"):
            for pair, a in asks.items():
                if r["bot"] in pair:
                    a["picks"][r["bot"]] = a["picks"].get(r["bot"], 0) + 1
    shadow_miss = sum(1 for r in picks if r.get("shadow") and r.get("shadow") != r.get("bot"))
    ms = sorted(r.get("ms") or 0 for r in picks)
    return {
        "days": days, "messages": len(picks),
        "routedToBot": sum(r["kind"] == "bot" for r in picks),
        "asked": sum(r["kind"] == "ask" for r in picks),
        "answeredFree": sum(r["kind"] == "answer" for r in picks),
        "deep": sum(r.get("tier") == "deep" for r in picks),
        "stronger": sum(r.get("kind") == "stronger" for r in rows),
        "changedBot": sum(r.get("kind") == "change" for r in rows),
        "shadowDiffers": shadow_miss,
        "medianMs": ms[len(ms) // 2] if ms else 0,
        "models": models,
        "asks": [{"bots": list(k), **v} for k, v in asks.items()],
        "bots": per_bot,
        "lessons": _lessons(moves, asks, shadow_miss, names),
    }
