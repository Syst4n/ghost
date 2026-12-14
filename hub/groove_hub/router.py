"""Model routing: pick the fast or the deep model for one message.

Each bot has a policy {mode, fast, deep}. mode = "auto" asks this module; "fast"/"deep" pin a tier.
The classifier is deterministic and local (no model call), so routing adds no latency. A user can
force a tier per message from the composer, or with a leading "/fast" or "/deep".
"""
from __future__ import annotations

import re

DEEP_WORDS = re.compile(
    r"\b(analy[sz]e|analysis|architect|audit|benchmark|compare|comparison|debug|derive|design|diagnos\w*|"
    r"evaluate|explain why|implement|investigate|optimi[sz]e|plan|proof|prove|refactor|research|review|"
    r"root cause|step[- ]by[- ]step|strategy|trade[- ]?offs?|think (hard|deeply|through)|(write|draft) (a|an|the|some|me a) "
    r"(\w+ )?(code|script|program|function|essay|report|spec|letter|cover letter|email|proposal|post|cv|resume)|"
    r"why (does|is|did|won't|doesn't|isn't)|crash(es|ed|ing)?|error|bug|not working|broken|make (me )?a page)\b",
    re.IGNORECASE,
)
# Jobs on the web or across apps take several steps (open, sign in, search, fill, confirm): the deep model.
BROWSER_HANDOFF = re.compile(r"\b(take over|take control|sign in for me|let me (?:sign|log) in)\b", re.I)
ACTIONS = re.compile(r"^\s*(please\s+)?(book|reserve|buy|purchase|order (me|a|an|the)|apply|fill|sign (me )?up|register|"
                     r"cancel my|pay|renew|file a|submit)\b", re.IGNORECASE)
# Two steps in one message: "check my gmail ... and add it to my calendar".
CHAINED = re.compile(r"\b(and|then)\s+(add|send|book|create|reply|forward|save|put|email|message|schedule|update|"
                     r"download|upload|share|make|fill|pay)\b", re.IGNORECASE)
CODE = re.compile(r"```|^\s{4,}\S|\b(def|class|function|import|SELECT|const|let|var)\b.*[;:{(]", re.MULTILINE)
FAST_OPENERS = re.compile(
    r"^\s*(hi|hey|hello|yo|thanks|thank you|ok|okay|yes|no|sure|cool|nice|good (morning|night|evening)|"
    r"what time|what's the time|remind me|turn (on|off)|set (a )?timer|status|ping)\b",
    re.IGNORECASE,
)


# Short home / media / status commands: a bot shouldn't trawl its whole memory or reason hard to run these.
SIMPLE = re.compile(
    r"\b(lights?|lamp|bulb|plug|socket|switch|thermostat|temperature|heating|aircon|fan|"
    r"timer|alarm|remind me|reminder|volume|mute|unmute|music|song|track|playlist|play(ing|s|ed)?|pause|resume|"
    r"skip|next|previous|stop|scene|dim|brighten|brightness|turn (on|off)|what time|time is it|"
    r"weather|status|battery|is it|are the|is the)\b",
    re.IGNORECASE,
)


# Answer quality (KHA-106, 13 Dec 2026): a question whose answer lives on the live web (is it open, is the flight delayed, the
# weather, a price, the news). SIMPLE above lists "weather", "status", "is the" and "is it" as home commands, so
# "Copenhagen weather tomorrow" or "is the museum open today?" went out with thinking OFF and the bot stopped after one
# search snippet. OpenBot runs the same model at medium. Home devices and music stay simple.
LOOKUP = re.compile(
    r"\b(weather|forecast|rain|news|headlines?|delay(ed|s)?|cancell?ed|on time|departures?|arrivals?|flights?|"
    r"opening hours|open(ing)? times|hours today|closed|tickets?|traffic|prices?|cost(s)?|rates?|exchange|stock|"
    r"scores?|results?|standings|who won|latest|look (it )?up|find out|search (for|the web)|"
    r"check (if|whether|why|when|what|where|how|the)\b)"
    r"|\b(is|are)\b.{1,40}\bopen\b",
    re.IGNORECASE,
)
HOME = re.compile(
    r"\b(lights?|lamp|bulb|plug|socket|thermostat|heating|aircon|fan|timer|alarm|reminder|volume|mute|music|song|"
    r"track|playlist|playing|scene|dim|brightness|battery)\b",
    re.IGNORECASE,
)


def lookup(text: str) -> bool:
    """True for a question answered from live web facts, never for a home, music or timer command."""
    return bool(LOOKUP.search(text)) and not HOME.search(text)


def simple_command(text: str, attachments: int = 0) -> bool:
    """True for a short home / media / status / small-talk message that needs no memory recall and no hard
    reasoning — "are the lights on?", "set a timer for 5", "play some jazz", "hi". Conservative: anything with
    code, attachments, deep-work words, a web/app task, or several steps is never simple."""
    s = text.strip()
    if attachments or not s:
        return False
    if CODE.search(s) or DEEP_WORDS.search(s) or ACTIONS.match(s) or BROWSER_HANDOFF.search(s) or CHAINED.search(s):
        return False
    if lookup(s):
        return False
    if len(s.split()) > 12 or s.count("?") >= 3 or s.count("\n") >= 2:
        return False
    return bool(CHAT.match(s) or FAST_OPENERS.match(s) or SIMPLE.search(s))


def classify(text: str, attachments: int = 0) -> tuple[str, str]:
    """Returns (tier, reason) where tier is "fast" or "deep"."""
    stripped = text.strip()
    forced = re.match(r"^/(fast|deep)\b", stripped, re.IGNORECASE)
    if forced:
        tier = forced[1].lower()
        return tier, f"forced with /{tier}"
    if re.match(r"^/plan\b", stripped, re.IGNORECASE):
        return "deep", "asks for a plan"
    words = len(stripped.split())
    if attachments:
        return "deep", "has attachments"
    if CODE.search(stripped):
        return "deep", "contains code"
    if DEEP_WORDS.search(stripped):
        return "deep", "asks for reasoning"
    if ACTIONS.match(stripped) or BROWSER_HANDOFF.search(stripped):
        return "deep", "a task on the web or in an app"
    if CHAINED.search(stripped) and words >= 6:
        return "deep", "several steps"
    if words >= 70 or stripped.count("\n") >= 6:
        return "deep", "long message"
    if stripped.count("?") >= 3:
        return "deep", "several questions"
    if FAST_OPENERS.match(stripped) or words <= 14:
        return "fast", "short message"
    return "fast", "default"


def strip_force_prefix(text: str) -> str:
    return re.sub(r"^\s*/(fast|deep)\b\s*", "", text, count=1, flags=re.IGNORECASE)


# --------------------------------------------------------------------------- thinking level, and the small helper

HARD = re.compile(r"\b(think (hard|deeply|carefully|it through)|step[- ]by[- ]step|prove|proof|derive|root cause|"
                  r"tricky|hard problem|in depth|thorough(ly)?|debug|crash(es|ed|ing)?|stack ?trace|"
                  r"traceback|exception|not working|won't work|doesn't work|broken)\b", re.IGNORECASE)
CHAT = re.compile(r"^\s*(hi|hey|hello|yo|thanks|thank you|ok|okay|yes|no|sure|cool|nice|good (morning|night|evening))\b[\s!.]*$",
                  re.IGNORECASE)
LEVELS = ("off", "low", "medium", "high")


def thinking_for(text: str, tier: str) -> tuple[str, str]:
    """A thinking level by rules: none for small talk, low for everyday asks, medium for deep work, high when asked."""
    if CHAT.match(text):
        return "off", "small talk"
    if HARD.search(text):
        return "high", "asks to think hard"
    if lookup(text):
        return "medium", "checks live facts"
    return ("medium", "deep work") if tier == "deep" else ("low", "everyday task")


# qwen2.5:3b answered the old prompt with {"tier": "fast + low"} (copying its "fast + low" shorthand), so most
# picks were thrown away. Plain labels and examples fix that; the parser also accepts a combined answer.
HELPER_PROMPT = (
    "Classify one chat message sent to an AI assistant. Answer with JSON only, exactly like "
    '{"tier":"fast","thinking":"low"}. "tier" is "fast" or "deep". "thinking" is "off", "low", "medium" or "high".\n'
    "fast/off: greetings, thanks, yes or no, small talk.\n"
    "fast/low: quick questions, reminders, sums, turning devices on or off, checking one thing.\n"
    "deep/medium: writing letters or emails, research, comparing, planning trips, code, booking or buying online, "
    "any job with several steps.\n"
    "deep/high: hard reasoning, debugging, or the user asks to think hard.\n"
    'Examples: "hi" -> {"tier":"fast","thinking":"off"}. "turn the lights to 40%" -> {"tier":"fast","thinking":"low"}. '
    '"plan a 4 day trip to Georgia" -> {"tier":"deep","thinking":"medium"}. '
    '"why does my script crash with KeyError" -> {"tier":"deep","thinking":"high"}.'
)


def ask_helper(model: str, text: str, ollama_url: str, timeout: float = 1.0) -> tuple[str, str] | None:
    """The small local model's pick, or None when it is slower than `timeout` or answers nonsense. Runs on the
    CPU (num_gpu 0) and stays loaded, so it never pushes the bots' own model out (needs Ollama to allow 2 models)."""
    import json
    import urllib.request

    body = {"model": model, "stream": False, "format": "json", "keep_alive": "60m",
            "options": {"temperature": 0, "num_gpu": 0, "num_predict": 32, "num_ctx": 1024},
            "messages": [{"role": "system", "content": HELPER_PROMPT}, {"role": "user", "content": text[:1500]}]}
    request = urllib.request.Request(f"{ollama_url}/api/chat", method="POST", data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as r:  # noqa: S310 - loopback only
            pick = json.loads(json.loads(r.read()).get("message", {}).get("content", "") or "{}")
    except Exception:  # noqa: BLE001 - too slow or not running: the rules decide
        return None
    raw = f"{pick.get('tier', '')} {pick.get('thinking', '')}".lower() if isinstance(pick, dict) else ""
    tier = "deep" if "deep" in raw else "fast" if "fast" in raw else None
    level = next((lv for lv in ("high", "medium", "low", "off") if lv in raw), None)
    if tier and not level:
        level = "low" if tier == "fast" else "medium"
    return (tier, level) if tier else None


def choose(text: str, attachments: int = 0, helper: str = "", ollama_url: str = "", timeout: float = 1.0) -> tuple[str, str, str]:
    """(tier, thinking, reason) for one message. Forced tiers and attachments keep the rules; otherwise the small
    helper model decides when it is set and answers within `timeout`, else the rules do."""
    tier, reason = classify(text, attachments)
    forced = reason.startswith("forced") or attachments or reason == "asks for a plan"
    if helper and ollama_url and not forced:
        picked = ask_helper(helper, strip_force_prefix(text), ollama_url, timeout)
        if picked:
            return picked[0], picked[1], f"helper {helper}"
    level, why = thinking_for(strip_force_prefix(text), tier)
    return tier, level, f"{reason}; {why}"
