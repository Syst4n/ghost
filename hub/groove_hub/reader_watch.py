"""Tells Owner when the local page reader gave up on its browser (KHA-148).

The reader (scripts/mac/page-reader) replaces a broken browser by itself, at most 3 times an hour. When that does not
help it writes "gave_up" to page-reader.json; the bots then can't read pages that need a browser. It tries again as the
hour passes, so a browser that stays broken makes it give up again and again: that is one breakdown and one notice.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta
from pathlib import Path

log = logging.getLogger("groove.reader")

FILE = "page-reader.json"
CHECK_EVERY_S = 300
SAME_BREAKDOWN = timedelta(hours=3)
TITLE = "Page reader needs a look"
BODY = "Your bots can't open some web pages: the page reader's browser keeps stopping. It tries again within the hour."


def gave_up(folder: Path) -> tuple[str, str]:
    """(when, the reader's error) while the reader has given up; ("", "") when it works or there is no reader."""
    try:
        state = json.loads((folder / FILE).read_text(encoding="utf-8"))
    except FileNotFoundError:  # a reader without self-repair, or none at all
        return "", ""
    except (OSError, ValueError) as exc:
        log.warning("%s can't be read: %s", FILE, exc)
        return "", ""
    if not isinstance(state, dict) or state.get("state") != "gave_up":
        return "", ""
    return str(state.get("at") or ""), str(state.get("error") or "")


def same_breakdown(last: str, at: str) -> bool:
    """Whether giving up at `at` continues the breakdown of `last` instead of being a new one."""
    try:
        return timedelta(0) <= datetime.fromisoformat(at) - datetime.fromisoformat(last) < SAME_BREAKDOWN
    except (ValueError, TypeError):  # nothing before it, or no readable time
        return False
