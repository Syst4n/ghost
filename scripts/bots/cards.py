"""Job cards for Ghost Bot teams v2 (KHA-130): load, check, and turn into each bot's SOUL text.

The cards fit anyone (KHA-141): {owner} becomes the name in the app, and facts about a person are never written here.

One card per bot in bots/cards/<name>.yaml, teams in bots/teams.yaml, the shared base in bots/base.md.
No network, no Hermes: build_bots.py does the applying.
"""
from __future__ import annotations

import re
import sys
from itertools import combinations
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "hub"))

from groove_hub import card_text  # noqa: E402 - text only: the hub and these scripts read and write cards the same way
from groove_hub.card_text import NOTES_START, fill, job_text  # noqa: E402,F401
BOTS = ROOT / "bots"
MINE = BOTS / "mine.local.yaml"
NO_NAME = "your owner"  # the same words the hub uses while no name is set
REQUIRED = ("id", "name", "handle", "team", "lead", "role", "owns", "never", "hands_to", "examples", "persona")
MIN_EXAMPLES, MAX_EXAMPLES = 12, 20
PERSONA_WORDS = (150, 450)
OWNS_OVERLAP = 0.45  # share of job words two cards may have in common before they count as overlapping
STOP = frozenset(
    "about after also and any anything are around based been before being both but can could does doing done for "
    "from have here his how into just like make more most not now only other over own same should some such "
    "than that the their them then owner there these they thing things this those what when where which while will with "
    "would your you".split())


def load_teams(path: Path = BOTS / "teams.yaml") -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    return {"teams": list(data.get("teams") or [])}


def load_mine(path: Path = MINE) -> dict:
    """This computer's own settings, never in git: {timezone: Europe/Paris}. Missing file: the computer's own zone."""
    return (yaml.safe_load(path.read_text(encoding="utf-8")) or {}) if path.is_file() else {}


def load_cards(folder: Path = BOTS / "cards") -> list[dict]:
    """The shipped cards. Cards of bots the owner made live in the hub's state folder (groove_hub/bot_cards.py)."""
    return card_text.read_folder(folder)


def load_base(path: Path = BOTS / "base.md") -> str:
    return path.read_text(encoding="utf-8").strip()


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", re.sub(r"\s+", " ", str(text).lower())).strip()


def stems(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]{4,}", str(text).lower()):
        if w in STOP:
            continue
        for end in ("ing", "es", "s"):
            if w.endswith(end) and len(w) - len(end) >= 4:
                w = w[: -len(end)]
                break
        out.add(w)
    return out


def _shape_errors(card: dict, team_ids: set[str]) -> list[str]:
    where = card.get("_file", card.get("id", "?"))
    errors = [f"{where}: missing {k}" for k in REQUIRED if k not in card]
    if errors:
        return errors
    if card["team"] not in team_ids:
        errors.append(f"{where}: unknown team {card['team']!r}")
    if not re.fullmatch(r"[a-z0-9-]+", str(card["id"])):
        errors.append(f"{where}: id must be a-z, 0-9 and dashes")
    if not re.fullmatch(r"[a-z0-9]+", str(card["handle"])):
        errors.append(f"{where}: handle must be a-z and 0-9")
    n = len(card["examples"] or [])
    if not MIN_EXAMPLES <= n <= MAX_EXAMPLES:
        errors.append(f"{where}: {n} examples, want {MIN_EXAMPLES} to {MAX_EXAMPLES}")
    if not card["owns"]:
        errors.append(f"{where}: owns is empty")
    words = len(str(card["persona"]).split())
    if not PERSONA_WORDS[0] <= words <= PERSONA_WORDS[1]:
        errors.append(f"{where}: persona is {words} words, want {PERSONA_WORDS[0]} to {PERSONA_WORDS[1]}")
    for item in card.get("schedule") or []:
        if not (item.get("id") and item.get("cron") and item.get("what")):
            errors.append(f"{where}: a schedule entry needs id, cron and what")
    return errors


def _unique_errors(cards: list[dict], key: str) -> list[str]:
    seen: dict[str, str] = {}
    errors = []
    for c in cards:
        value = str(c.get(key, "")).lower()
        if value in seen:
            errors.append(f"{c['_file']}: {key} {value!r} is also used by {seen[value]}")
        seen[value] = c["_file"]
    return errors


def overlap(a: dict, b: dict) -> float:
    """How much of the smaller card's job (owns) the other card's job also names."""
    sa, sb = stems(" ".join(a["owns"])), stems(" ".join(b["owns"]))
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / min(len(sa), len(sb))


def check(cards: list[dict], teams: dict) -> list[str]:
    """Every problem with the cards, as plain lines. An empty list means they can be built."""
    team_ids = {t["id"] for t in teams["teams"]}
    errors = [e for c in cards for e in _shape_errors(c, team_ids)]
    if errors:
        return errors
    for key in ("id", "name", "handle"):
        errors += _unique_errors(cards, key)
    ids = {c["id"] for c in cards}
    for t in team_ids:
        leads = [c["name"] for c in cards if c["team"] == t and c["lead"]]
        if len(leads) != 1:
            errors.append(f"team {t}: needs exactly one lead, has {leads or 'none'}")
    for c in cards:
        for target in c["hands_to"] or {}:
            if target not in ids:
                errors.append(f"{c['_file']}: hands_to {target!r} is not a bot")
            elif target == c["id"]:
                errors.append(f"{c['_file']}: hands_to itself")
    example_owner: dict[str, str] = {}
    for c in cards:
        for ex in c["examples"]:
            k = _norm(ex)
            if k in example_owner and example_owner[k] != c["_file"]:
                errors.append(f"{c['_file']}: example {ex!r} is also on {example_owner[k]}")
            example_owner[k] = c["_file"]
    for a, b in combinations(cards, 2):
        score = overlap(a, b)
        if score > OWNS_OVERLAP:
            errors.append(f"{a['_file']} and {b['_file']} overlap: {score:.0%} of their job words are shared")
    return errors


# ---------------------------------------------------------------------------- SOUL text

def mates(cards: list[dict], teams: dict) -> list[card_text.Mate]:
    """The cards as a team, in the order of teams.yaml."""
    return [card_text.Mate(c["id"], c["name"], c["role"], t["name"], t["about"], bool(c["lead"]), tuple(c["owns"]), c["handle"])
            for t in teams["teams"] for c in cards if c["team"] == t["id"]]


def render_soul(card: dict, cards: list[dict], teams: dict, base: str, owner: str = NO_NAME, zone: str = "") -> str:
    """Everything above the hub's notes block. The hub appends its operating notes on start."""
    card, cards, teams, base = (fill(x, owner) for x in (card, cards, teams, base))
    team = mates(cards, teams)
    return card_text.render(card, next(m for m in team if m.profile == card["id"]), team, base, owner, zone)


def with_old_notes(new_top: str, old_soul: str) -> str:
    """The new text above the notes block, the bot's current notes block (if any) kept below it."""
    _, mark, tail = old_soul.partition(NOTES_START)
    return f"{new_top.rstrip()}\n\n{mark}{tail}" if mark else new_top
