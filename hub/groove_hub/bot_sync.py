"""Everything the hub keeps about bots, made to agree with the live team (KHA-156).

One step, settle(), run after a bot is created, renamed, edited, moved or deleted, and once at hub start. It only
writes what is wrong, so running it again changes nothing. What it settles:
  - every bot the owner made has a card, with its present name, title, group and job (bots from before get one);
  - cards and Change bot lessons of bots that are gone are moved out (a copy is kept with the deleted bots);
  - every bot's instructions name the team as it is: teammates, hand-overs, lead, its own name and group.
Sauron's index is keyed by the cards' content, so it follows by itself.
"""
from __future__ import annotations

import json
import re
import time
from collections import Counter
from pathlib import Path
from typing import Callable, NamedTuple

import yaml

from . import agent_bridge, bot_cards, card_text, route_learning
from .card_text import Mate

TEAMS_FILE = bot_cards.SHIPPED.parent / "teams.yaml"
JOB_LIMIT = 16000  # as botctl's set-job


class Bot(NamedTuple):
    """One row of the live roster."""
    profile: str
    name: str
    role: str = ""
    section: str = ""


class Settled(NamedTuple):
    cards: list[str]  # bots whose card was written
    gone: list[str]   # bots whose card or lessons were moved out
    souls: list[str]  # bots whose instructions changed


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def group_teams(bots: list[Bot], shipped: dict[str, dict]) -> dict[str, str]:
    """{group in the app: team in the cards}. A group is the team most of its shipped bots belong to, whatever the owner
    called it; a group of only his own bots is a team of its own."""
    seen: dict[str, Counter] = {}
    for b in bots:
        if b.section:
            seen.setdefault(b.section, Counter()).update([str(shipped[b.profile]["team"])] if b.profile in shipped else [])
    return {g: (c.most_common(1)[0][0] if c else f"own-{_slug(g) or 'group'}") for g, c in seen.items()}


def _settle_cards(bots: list[Bot], job_of: Callable[[str], str]) -> list[str]:
    shipped, saved, ids = bot_cards.shipped(), bot_cards.saved(), {b.profile for b in bots}
    teams, wrote = group_teams(bots, shipped), []
    for b in bots:
        card = saved.get(b.profile)
        if (card is None and b.profile in shipped) or (card or {}).get("kind") == bot_cards.EDIT:
            continue
        team = teams.get(b.section) or f"own-{b.profile}"
        job = job_of(b.profile)
        new = {**card, "name": b.name, "role": b.role, "team": team} if card else bot_cards.from_job(b.profile, b.name, b.role, team, job)
        if card and job:
            new = bot_cards.with_job(new, job)
        new = {**new, "hands_to": {t: why for t, why in (new.get("hands_to") or {}).items() if t in ids and t != b.profile}}
        if new != card and {k: v for k, v in (card or {}).items() if k != "_file"} != {k: v for k, v in new.items() if k != "_file"}:
            bot_cards.save(new)
            wrote.append(b.profile)
    return wrote


def forget(profile: str, keep_in: Path) -> bool:
    """A bot is gone: its card and the messages Change bot taught for it go, with a copy beside its export."""
    had_card = bot_cards.remove(profile, keep_in)
    lessons = route_learning.forget(profile)
    if lessons:
        keep_in.mkdir(parents=True, exist_ok=True)
        (keep_in / f"{profile}-{time.strftime('%Y%m%d-%H%M%S')}.learned.json").write_text(
            json.dumps(lessons, ensure_ascii=False, indent=1), encoding="utf-8")
    return had_card or bool(lessons)


def _abouts(owner: str) -> dict[str, dict]:
    try:
        rows = (yaml.safe_load(TEAMS_FILE.read_text(encoding="utf-8")) or {}).get("teams") or []
    except (OSError, yaml.YAMLError):
        return {}
    return {str(t["name"]): card_text.fill(t, owner) for t in rows}


def live_team(bots: list[Bot], sections: list[str], owner: str) -> list[Mate]:
    """The team as every bot's instructions show it: groups in the app's order, bots without a group last."""
    cards, about = card_text.fill(bot_cards.merged(), owner), _abouts(owner)
    order = {s: i for i, s in enumerate(sections)}
    out = []
    for b in sorted(bots, key=lambda b: order.get(b.section, len(order))):
        card = cards.get(b.profile) or {}
        group = b.section if b.section in order else ""
        owns = () if bot_cards.is_draft(card.get("owns") or []) else tuple(card["owns"])
        out.append(Mate(b.profile, b.name, b.role, group, (about.get(group) or {}).get("about", ""), bool(card.get("lead")), owns,
                        str(card.get("handle") or "")))
    return out


def _settle_souls(team: list[Mate], home_of: Callable[[str], Path]) -> list[str]:
    changed = []
    for m in team:
        path = home_of(m.profile) / "SOUL.md"
        if not path.is_file():
            continue
        old = path.read_text(encoding="utf-8")
        new = card_text.sync(old, m.profile, team)
        if new != old:
            path.write_text(new, encoding="utf-8")
            changed.append(m.profile)
    return changed


def settle(bots: list[Bot], sections: list[str], owner: str, home_of: Callable[[str], Path], keep_in: Path) -> Settled:
    """Make it all agree. An empty list means Hermes gave no team, not that every bot is gone: nothing is touched."""
    if not bots:
        return Settled([], [], [])
    ids = {b.profile for b in bots}
    left = {*bot_cards.saved(), *(r["bot"] for r in route_learning.load())} - ids
    # A bot missing from the list whose folder is still there is one Hermes left out for a moment, not a deleted one.
    gone = [p for p in sorted(left) if bot_cards.SAFE_ID.fullmatch(p) and not home_of(p).is_dir() and forget(p, keep_in)]
    wrote = _settle_cards(bots, lambda p: agent_bridge.bot_job(p, JOB_LIMIT))
    return Settled(wrote, gone, _settle_souls(live_team(bots, sections, owner), home_of))
