"""Job cards as text (KHA-130, KHA-156): reading card files, a bot's instructions (SOUL) from its card, and keeping the
parts of every SOUL that name other bots in step with the live team. Pure text, so the hub and scripts/bots share it.

A SOUL names the team in four places: the bot's own first line (name, title, group, lead), "Hand over to", and the list
of teammates, which has two forms ("The whole team" from cards, "Teammates" from souls.py). sync() rewrites those lines
and nothing else; a SOUL that has none of them stays as it is.
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import NamedTuple

import yaml

from .souls import HANDLE

NOTES_START = "<!-- groove:notes -->"
NO_GROUP = "No group"
TEAM_HEAD = "## The whole team (who owns what; the name after -> is the target for hand_over and message_agent)"
LEAD_LINE = "You are the lead of this team: anything in its area that no teammate clearly owns is yours."
INTRO = re.compile(r"(?m)^You are .+ \(@[a-z0-9]+\), one of (?P<of>.+?)'s Ghost Bots\. .*$")
OLD_INTRO = re.compile(r"(?m)^You are .+, one of Owner's bots\. Role: .*$")
TITLE = re.compile(r"\A# .*$", re.M)
WHOLE_TEAM = re.compile(r"(?m)^## The whole team[^\n]*(?:\n[ ]*- [^\n]*)*")
TEAMMATES = re.compile(r"(?m)^## Teammates[^\n]*(?:\n- [^\n]*)*")
HAND_OVER = re.compile(r"(?m)^## Hand over to[^\n]*(?:\n- [^\n]*)*")
HAND_LINE = re.compile(r"^- .+? \(target: ([\w-]+)\): (.*)$")


class Mate(NamedTuple):
    """One bot of the live team, as other bots' instructions show it."""
    profile: str
    name: str
    role: str = ""
    group: str = ""
    about: str = ""
    lead: bool = False
    owns: tuple[str, ...] = ()
    handle: str = ""

    @property
    def at(self) -> str:
        return self.handle or re.sub(r"[^a-z0-9]", "", self.profile)

    @property
    def target(self) -> str:
        return HANDLE.get(self.profile, self.profile)  # the main bot answers message_agent as "hermes"


def read_folder(folder: Path) -> list[dict]:
    """Every readable card in a folder, by file name; a broken file is left out."""
    cards = []
    for f in sorted(folder.glob("*.yaml")):
        try:
            card = yaml.safe_load(f.read_text(encoding="utf-8"))
        except (OSError, yaml.YAMLError):
            continue
        if isinstance(card, dict) and card.get("id"):
            cards.append({**card, "_file": f.name})
    return cards


def fill(value, owner: str):
    """{owner} in a card, team or base text becomes the owner's name."""
    if isinstance(value, str):
        return value.replace("{owner}", owner)
    if isinstance(value, list):
        return [fill(v, owner) for v in value]
    if isinstance(value, dict):
        return {k: fill(v, owner) for k, v in value.items()}
    return value


def job_text(card: dict) -> str:
    """The "## Your job" part."""
    return "\n".join(f"- {line}" for line in card["owns"])


def intro(me: Mate, team: list[Mate], owner: str) -> str:
    lead = LEAD_LINE if me.lead else next(
        (f"Your team lead is {m.name}." for m in team if me.group and m.group == me.group and m.lead and m.profile != me.profile), "")
    where = f"Team: {me.group}{f' ({me.about})' if me.about else '.'} " if me.group else ""
    return f"You are {me.name} (@{me.at}), one of {owner}'s Ghost Bots. {where}Role: {me.role}. {lead}".rstrip()


def whole_team(team: list[Mate]) -> str:
    """The list by group. `team` comes in group order; inside a group the lead is first, then by name."""
    lines = [TEAM_HEAD]
    for group in dict.fromkeys(m.group for m in team):
        lines.append(f"- {group or NO_GROUP}")
        members = sorted((m for m in team if m.group == group), key=lambda m: (not m.lead, m.name))
        lines += [f"  - {m.name}{' (lead)' if m.lead else ''} @{m.at} -> {m.target}: {'; '.join(m.owns) or m.role}" for m in members]
    return "\n".join(lines)


def teammates(me: str, team: list[Mate]) -> str:
    """The older form, for bots whose instructions came from souls.py."""
    rows = [f"- {m.name}: {m.role or 'teammate'}." + (f" {m.owns[0]}" if m.owns else "") + f" (message_agent target: {m.target})"
            for m in team if m.profile != me]
    return "\n".join(["## Teammates", *(rows or ["- None yet."])])


def _hand_over(block: str, team: list[Mate]) -> str:
    """The same lines with the names bots have now; a line for a bot that is gone goes."""
    names = {m.target: m.name for m in team}
    out = []
    for line in block.split("\n"):
        hit = HAND_LINE.match(line)
        if not hit:
            out.append(line)
        elif hit[1] in names:
            out.append(f"- {names[hit[1]]} (target: {hit[1]}): {hit[2]}")
    return "\n".join(out)


def sync(soul: str, profile: str, team: list[Mate]) -> str:
    """This bot's SOUL with everything it says about the team made true again. The hub's notes block is never touched."""
    me = next((m for m in team if m.profile == profile), None)
    if me is None:
        return soul
    top, mark, notes = soul.partition(NOTES_START)
    known = INTRO.search(top)
    if known:
        top = top[:known.start()] + intro(me, team, known["of"]) + top[known.end():]
    elif OLD_INTRO.search(top):
        known = True
        top = OLD_INTRO.sub(lambda _: f"You are {me.name}, one of Owner's bots. Role: {me.role or 'Specialist'}.", top, count=1)
    if known:
        top = TITLE.sub(lambda _: f"# {me.name}", top, count=1)
    top = HAND_OVER.sub(lambda m: _hand_over(m[0], team), top, count=1)
    top = WHOLE_TEAM.sub(lambda _: whole_team(team), top, count=1)
    top = TEAMMATES.sub(lambda _: teammates(profile, team), top, count=1)
    return top + mark + notes


def render(card: dict, me: Mate, team: list[Mate], base: str, owner: str, zone: str = "") -> str:
    """Everything above the hub's notes block, from a full card."""
    names = {m.profile: m for m in team}
    lines = [
        f"# {me.name}", "", intro(me, team, owner), "",
        "## Your job", job_text(card), "",
        "## Never", *[f"- {n}" for n in card["never"]], "",
        "## Hand over to", *[f"- {names[t].name} (target: {names[t].target}): {why}"
                        for t, why in (card["hands_to"] or {}).items() if t in names], "",
        "## Who you are", str(card["persona"]).strip(), "",
    ]
    if card.get("schedule"):
        lines += [f"## Your schedule ({zone or 'local'} time)",
                  *[f"- {s['id']} ({s['cron']}): {s['what']}" for s in card["schedule"]], ""]
    return "\n".join([*lines, base, "", whole_team(team)]).rstrip() + "\n"
