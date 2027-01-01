"""Another model answers while the ChatGPT window is used up, and only then (Owner, 20 Dec 2026, KHA-134).

Hermes' own fallback list also switches on a timeout or a server hiccup, so the hub decides instead: it knows the real
usage, picks the backup for one message at a time, and the next message after the reset is back on the strong model.
The Buyer never runs on it. Each bot can have its own (models.backup in its policy), or none."""
from __future__ import annotations

import re
import time

PRIMARY = "openai-codex"
MODEL = {"provider": "openrouter", "model": "openai/gpt-6-luna"}  # about $0.10 in / $0.50 out per million tokens
NEVER = frozenset({"buyer"})
NEAR = 90        # from here on a message waits for a fresh reading; below it an older one will do
FRESH_S = 60
USED_UP = re.compile(r"usage[_ ]limit|quota[_ ]exceeded|insufficient[_ ]quota", re.I)


def back_at(usage: dict | None, now: float | None = None) -> float | None:
    """When a used-up ChatGPT window opens again (the latest, if several are used up); None while there is usage left."""
    now = time.time() if now is None else now
    ends = [float(w.get("resetAt") or 0) for w in (usage or {}).get("windows") or []
            if w.get("scope", "account") == "account" and (w.get("usedPercent") or 0) >= 100]
    return max((e for e in ends if e > now), default=None)


def near(usage: dict | None) -> bool:
    return any((w.get("usedPercent") or 0) >= NEAR for w in (usage or {}).get("windows") or [])


def applies(profile: str, target: dict | None, until: float | None) -> bool:
    return bool(until) and profile not in NEVER and (target or {}).get("provider") == PRIMARY


def chosen(policy: dict | None) -> dict | None:
    """The backup the owner picked for this bot in its model panel, the usual cheap one when nothing is picked, None for "no backup"."""
    pick = (policy or {}).get("backup") or {}
    if pick.get("provider") == "none":
        return None
    return {"provider": pick["provider"], "model": pick["model"]} if pick.get("provider") and pick.get("model") else MODEL


def check(pick: dict) -> dict:
    """A picked backup as it is stored ({} = the usual one). ValueError says what is wrong."""
    provider, model = str(pick.get("provider") or "").strip()[:80], str(pick.get("model") or "").strip()[:200]
    if provider == "none":
        return {"provider": "none", "model": ""}
    if not provider and not model:
        return {}
    if not provider or not model:
        raise ValueError("Pick a backup model.")
    if provider == PRIMARY:
        raise ValueError("That model uses your ChatGPT plan too, so it can't step in when the plan is used up. Pick another one.")
    return {"provider": provider, "model": model}


def until_text(until: float, now: float | None = None) -> str:
    now = time.time() if now is None else now
    return time.strftime("%H:%M" if until - now < 20 * 3600 else "%a %d %b %H:%M", time.localtime(until))


def line(until: float) -> str:
    """The step line in the chat."""
    return f"Backup model: your ChatGPT usage is used up until {until_text(until)}."


def note(until: float) -> str:
    return (f"[Groove backup: ChatGPT usage is used up until {until_text(until)}, so you run on a smaller backup model for now. Start your final reply "
            f"with this line of its own: *Backup answer: ChatGPT usage is used up until {until_text(until)}.* Say plainly when something needs the strong model.]")


RESEARCH_LINE = "*Backup answer: ChatGPT usage was used up, so a smaller model did this research. Ask again after the reset for the full check.*"
