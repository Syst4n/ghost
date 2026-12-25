"""Which of the owner's saved towns this computer is in now (KHA-150). Someone with a home in two countries asks for "a pharmacy near me"
in either. The computer's time zone names the country, so this needs no location, no network and no model."""
from __future__ import annotations

import os
import re
from collections.abc import Callable, Iterable
from functools import lru_cache
from pathlib import Path

from .expert import lookup
from .expert.weather import HOME

TABLES = (Path("/usr/share/zoneinfo"), Path("/var/db/timezone/zoneinfo"))
CLOCK = Path("/etc/localtime")
NEAR = re.compile(
    r"(?<!\w)(?:near ?by|near (?:me|here|us)|close to (?:me|here)|close by|around (?:me|here)|closest|nearest|in town|in my (?:town|city|area)|local (?:shops?|stores?|places?)|where can i (?:buy|get|eat|find)|"
    r"(?:open|closed) (?:now|today|tonight|tomorrow|late|on \w+day)|deliver(?:y|s)? (?:to me|here|today|tonight)|takeaway|"
    r"(?:pharmac(?:y|ies)|restaurants?|cafes?|caf[ée]s?|gyms?|barbers?|hairdressers?|cinemas?|supermarkets?|grocery stores?)|"
    r"n[äa]ra mig|n[äa]rmaste|i n[äa]rheten|h[äa]r i stan|apotek\w*|restaurang\w*|[öo]ppe[nt] (?:nu|idag|imorgon|ikv[äa]ll))(?!\w)", re.I)
WEATHER = re.compile(r"(?<!\w)(?:weather|forecast|umbrella|v[äa]d(?:er|ret)|rain(?:ing|y)?|regn|snö|snow(?:ing|y)?|regnar?|sn[öo]ar?|sunrise|sunset|how (?:cold|warm|hot|windy))(?!\w)", re.I)
_facts: Callable[[], Iterable[str]] = list


def known_from(facts: Callable[[], Iterable[str]]) -> None:
    """Where the saved facts come from (the hub sets this once at the start)."""
    global _facts
    _facts = facts


def zone() -> str:
    """"Europe/Paris", read fresh each time: the computer changes it by itself on a trip."""
    if os.environ.get("TZ"):
        return os.environ["TZ"].lstrip(":")
    try:
        return os.readlink(CLOCK).partition("zoneinfo/")[2]
    except OSError:
        return ""


def _rows(name: str) -> list[list[str]]:
    for folder in TABLES:
        try:
            text = (folder / name).read_text(encoding="utf-8")
        except OSError:
            continue
        return [line.split("\t") for line in text.splitlines() if line and not line.startswith("#")]
    return []


@lru_cache(maxsize=8)
def country(name: str) -> str:
    """The country a time zone is named for, "" when the computer has no such table."""
    code = next((r[0] for r in _rows("zone.tab") if len(r) > 2 and r[2] == name), "")
    return next((r[1] for r in _rows("iso3166.tab") if len(r) > 1 and r[0] == code), "") if code else ""


def town(facts: Iterable[str]) -> str:
    """The saved home town in the country this computer is in, "" when none is."""
    land = country(zone())
    homes = [h for fact in facts for h in HOME.findall(str(fact))]
    return next((h for h in homes if land and h.partition(",")[2].strip().casefold() == land.casefold()), "")


def known_line(facts: Iterable[str]) -> list[str]:
    """One more known fact for a look-up or a research."""
    place = town(facts)
    return [f"Is most likely in {place} right now (from this computer's time zone). Use that town for shops, places, opening hours and the weather when the question names none."] if place else []


def note(text: str) -> str:
    """For the bot, on a message about something nearby or the weather. Without it a bot asked about the other home town (24 Dec 2026)."""
    if not (NEAR.search(text) or lookup.HOURS.search(text) or WEATHER.search(text)):
        return ""
    place = town(_facts())
    return (f"[Groove place: from this computer's time zone, the owner is most likely in {place} now. When this message names no place, use that town for shops, places, "
            "opening hours and the weather, not another saved home town; put it in the question of any look-up, and name it in your answer. A place named in this message or earlier in this chat comes first.]") if place else ""
