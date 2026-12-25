"""Does a message ask for one of the apps linked in Composio? (KHA-166)

The routing note went out only on the exact word: "Is my google calender filled" got none, and neither did the
follow-up "but it should be in my main one". Close misspellings count now, and a chat that got the note keeps it for a
while. Stdlib only.
"""
from __future__ import annotations

import re
import time

EXACT = re.compile(r"\b(?:composio|gmail|github|spotify|music|listening|playing|playlist|calendars?|drive|notion|slack)\b", re.I)
#: Long enough that a close match is a typo and not another word ("notion" / "motion" would not be).
FUZZY = ("composio", "github", "spotify", "playlist", "calendar", "calendars")
#: A follow-up in the same chat is about the same app for this long.
FOLLOW_S = 2 * 3600


def _slips(a: str, b: str) -> int:
    """How many letters are wrong, missing or extra."""
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        before, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            before, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, before + (x != y))
    return row[-1]


def names_app(text: str) -> bool:
    if EXACT.search(text):
        return True
    return any(_slips(word, app) <= (2 if len(app) >= 8 else 1)
               for word in set(re.findall(r"[a-z]{6,10}", text.lower())) for app in FUZZY)


class AppChats:
    """The chats whose last messages were about a linked app."""

    def __init__(self) -> None:
        self.at: dict[tuple[str, str], float] = {}

    def wants(self, profile: str, session: str, text: str, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        self.at = {k: t for k, t in self.at.items() if now - t < FOLLOW_S}
        if names_app(text):
            self.at[(profile, session)] = now
            return True
        return (profile, session) in self.at
