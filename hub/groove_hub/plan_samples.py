"""How much of the ChatGPT plan was used outside Ghost Bot (Settings > Usage, 1 Jan 2027).

ChatGPT only says how full each window is, and ChatGPT on a phone, in a browser or on another computer leaves no token count here. So
the hub notes the percentage now and then. Where it went up while no bot and no Codex on this computer used anything, the rise came from
outside. Codex notes the same percentages in its own files, which fills in times the hub didn't look. Readings are whole percents, so the
result is an estimate; a rise while a bot was working counts for the bot."""
from __future__ import annotations

import json
import os
import threading
from collections.abc import Callable, Iterable
from pathlib import Path

KEEP_S = 8 * 86400
SPANS = {"session": 18000, "weekly": 604800}
SAME_RESET_S = 300  # a window's end is told a little differently each time
LATE_S = 120        # a step's use can show in the percentage a moment later
QUIET_TOKENS = 500


def _span(label) -> int | None:
    return SPANS.get(str(label or "").lower())


class Samples:
    """plan-samples.json: [time, seconds of the window, percent, end of the window]. Of a run of equal readings only the first and last stay."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._rows: list[list[float]] | None = None

    def _load(self) -> list[list[float]]:
        if self._rows is None:
            try:
                rows = json.loads(self.path.read_text(encoding="utf-8"))
                self._rows = [[float(x) for x in r] for r in rows if len(r) == 4]
            except (OSError, ValueError, TypeError):
                self._rows = []
        return self._rows

    def add(self, subscription: dict | None, now: float) -> None:
        with self._lock:
            rows, before = self._load(), 0
            for w in (subscription or {}).get("windows") or []:
                span, pct, end = _span(w.get("label")), w.get("usedPercent"), w.get("resetAt")
                if not span or not isinstance(pct, (int, float)) or not isinstance(end, (int, float)):
                    continue
                before += 1
                mine = [r for r in rows if r[1] == span][-2:]
                if len(mine) == 2 and all(r[2] == pct and abs(r[3] - end) < SAME_RESET_S for r in mine):
                    rows.remove(mine[1])
                rows.append([now, span, float(pct), float(end)])
            if not before:
                return
            self._rows = rows = [r for r in rows if r[0] >= now - KEEP_S]
            tmp = self.path.with_suffix(".tmp")
            try:
                tmp.write_text(json.dumps(rows), encoding="utf-8")
                os.replace(tmp, self.path)
            except OSError:
                pass  # kept in memory; the next reading tries again

    def rows(self) -> list[list[float]]:
        with self._lock:
            return list(self._load())


def outside(rows: Iterable, span: int, end: float, percent: float, now: float, tokens: Callable[[float, float], float]) -> float:
    """Percentage points of this window that nobody here used. tokens(a, b): what the bots and Codex on this computer used."""
    points = sorted((r[0], r[2]) for r in rows if r[1] == span and abs(r[3] - end) < SAME_RESET_S and end - span <= r[0] <= now)
    points = [(end - span, 0.0), *points, (now, float(percent))]
    found, high, since = 0.0, 0.0, points[0][0]
    for at, pct in points:
        if pct > high:
            if tokens(since - LATE_S, at) < QUIET_TOKENS:
                found += pct - high
            high = pct
        since = at
    return max(0.0, min(float(percent), found))
