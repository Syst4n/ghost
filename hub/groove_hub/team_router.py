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
import re
import time
import urllib.request
from pathlib import Path

from . import buy_intent, example_router, router
from .expert import depth

LAYA_URL = "http://127.0.0.1:7431"
LAYA_TIMEOUT = 1.0  # seconds; slower than this and the rules decide alone (a new team list takes ~0.5 s once)
BUYER = "buyer"  # the only bot that may buy (abilities.BUYER_PROFILE)
ASK_MARGIN = 0.12  # two bots this close on topic: ask Owner instead of guessing
MIN_TOPIC = 0.35  # below this no specialist clearly owns it: the home bot takes it
WORD_WEIGHT = 0.2  # each word of a bot's job found in the message adds this to Laya's probability
STOP = frozenset("about with from that this your their them they have will what when where which into over under "
                 "more most some such only also other than then just like make help questions question things stuff "
                 "everyday everything else general".split())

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


# ---------------------------------------------------------------------------- 1. named bot

def named_bot(text: str, cards: list[dict]) -> tuple[dict, str] | None:
    """"@Chef make dinner" / "give this to Chef: ..." / "ask Chef to ..." / "Chef, ..." -> (card, the task)."""
    s = text.strip()
    for c in cards:
        for n in _names(c):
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
        if pick and pick[1] >= MIN_TOPIC:
            c = pick[0]
            return f"{c['name']} handles that: {c['job']}"
        home = next((c for c in cards if c["home"]), cards[0] if cards else None)
        if home:
            return f"Nobody has that as their job yet, so {home['name']} takes it."
    rows = [f"{c['name']}: {c['job'] if not c['draft'] else (c['role'] or 'no job written yet')}" for c in cards]
    return "\n".join(rows) or "There are no bots yet."


# ---------------------------------------------------------------------------- 4. topic, with Laya

def laya(state: str, questions: dict, url: str = LAYA_URL, timeout: float = LAYA_TIMEOUT) -> dict | None:
    """Laya's answers, or None when it is off, slow or fails (the caller then decides without it)."""
    try:
        req = urllib.request.Request(f"{url}/decide", json.dumps({"state": state[:4000], "questions": questions}).encode(),
                                     {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.load(res).get("answers")
    except Exception:  # noqa: BLE001 - the router works without Laya
        return None


def _topic(text: str, cards: list[dict], decide=None, examples=None) -> tuple[dict, float, list[tuple[dict, float]]] | None:
    """(best card, its probability, all cards ranked): from the job-card examples when the bots have them
    (KHA-130), else from Laya, else None. A test that passes its own decide gets Laya only, unless it passes
    examples too."""
    if not cards:
        return None
    if len(cards) == 1:
        return cards[0], 1.0, [(cards[0], 1.0)]
    if examples is None and decide is None:
        examples = example_router.probabilities
    probs = examples(text, [c["profile"] for c in cards]) if examples else None
    if probs:
        by = {c["profile"]: c for c in cards}
        ranked = sorted(((by[k], v) for k, v in probs.items()), key=lambda x: -x[1])
        ranked += [(c, 0.0) for c in cards if c["profile"] not in probs]
        return ranked[0][0], ranked[0][1], ranked
    criteria = {c["profile"]: f"{c['name']}: {c['job']}" for c in cards}
    q = {"bot": {"type": "choice", "instructions": "Which teammate's job covers this message?", "criteria": criteria}}
    answers = (decide or laya)(text, q)
    probs = ((answers or {}).get("bot") or {}).get("probabilities") or {}
    said = _stems(text)
    scores = {c["profile"]: float(probs.get(c["profile"], 0)) + WORD_WEIGHT * len(said & _stems(c["job"])) for c in cards}
    if not probs and not any(scores.values()):
        return None
    by = {c["profile"]: c for c in cards}
    ranked = sorted(((by[k], v) for k, v in scores.items()), key=lambda x: -x[1])
    return ranked[0][0], ranked[0][1], ranked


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

    named = named_bot(text, visible)
    if named:
        c, task = named
        return done(c, task, "as you asked")
    if team_question(text):
        return {"kind": "answer", "answer": answer_team(text, visible, busy or {}, decide),
                "reason": "answered from the team list", "ms": round((time.time() - started) * 1000)}
    by = {c["profile"]: c for c in visible}
    buying = BUYER in by and buy_intent.wants_to_buy(text)
    shop = buying and (by.get(buying_bot(text)) or by[BUYER])  # an expert picks first, then the Buyer buys (KHA-134)
    why_shop = "you asked to buy something" if not shop or shop["profile"] == BUYER else "picks the best one, then the Buyer buys it"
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
    pick = _topic(text, pool, decide, examples)
    if not pick:
        return done(home, text, "topic check unavailable, main bot")
    best, p, ranked = pick
    best = shop if buying else best  # trial mode: logged, not sent
    if not topic_live:  # shadow mode: log what it would have done, send to the main bot
        out = done(home, text, f"{_first(home['name'])} is the main bot")
        return {**out, "shadow": {"bot": best["profile"], "score": round(p, 2)}}
    if p < MIN_TOPIC:
        return done(home, text, "no clear owner, main bot")
    if len(ranked) > 1 and ranked[1][1] >= MIN_TOPIC * 0.6 and p - ranked[1][1] < ASK_MARGIN:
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
    """Who starts a purchase: the bot that knows these goods, or the Buyer when the thing is already chosen or nobody's."""
    return BUYER if depth.already_chosen(text) else depth.area(text) or BUYER


def other_owner(text: str, profile: str, cards: list[dict], examples=None) -> dict | None:
    """The bot a message sent straight to `profile` clearly belongs to, or None when it may well be this bot's, when he
    named a bot, or when it only goes on with the chat (KHA-133: the Strategist searched the lectures itself)."""
    others = [c for c in cards if c["profile"] != profile and not c["draft"]]
    mine = next((c for c in cards if c["profile"] == profile and not c["draft"]), None)
    if not mine or not others or named_bot(text, cards):
        return None
    if buy_intent.wants_to_buy(text):
        if profile in (wanted := buying_bot(text), BUYER):  # the expert picks first; the Buyer never sends a purchase back
            return None
        return next((c for c in others if c["profile"] == wanted), None) or next((c for c in others if c["profile"] == BUYER), None)
    if len(text.split()) < HINT_MIN_WORDS or FOLLOW_UP.match(text):
        return None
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
