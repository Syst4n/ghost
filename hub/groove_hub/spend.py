"""When the bots' money was spent, and how much of it OpenRouter actually billed (Settings > Usage and the top meter).

Hermes keeps one running total per chat, model and task (session_model_usage) but no history of single calls, and
for OpenRouter it only stores a list-price estimate (actual_cost_usd stays 0). Adding up those totals put a chat's
whole lifetime cost on the day it was last used, so "7 days" showed nearly everything ever spent, and the estimates
ran about 13% above OpenRouter's bill. The meter, the Usage page and the key line all showed different dollars
(Owner, 8 Dec 2026). Two small records fix that, kept in spend.db in the hub's state folder:

- events: each pass compares every running total with the one seen last time and keeps the difference with the
  stretch of time it happened in (from the total's previous last call to its newest). A total seen for the first
  time is spread evenly from its first call to its last, the best that can be known about the past.
- billed points: OpenRouter's own cumulative count for the key at known times: now, and the starts of the current
  UTC day, week and month (its key endpoint reports those too).

A window's OpenRouter dollars are OpenRouter's billed dollars: between two billed points the bill is shared out over
the estimates that fall there, so models, bots and days always add up to the same total, and a window that starts
and ends at billed points matches OpenRouter exactly. Other paid providers keep Hermes' estimate. Only the stdlib.
"""
from __future__ import annotations

import bisect
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable

OPENROUTER = "openrouter"
NEAR_S = 15 * 60  # a window edge this close to a billed point counts as exact (the hub checks every 10 minutes)
KEEP_DAYS = 400
SCHEMA = """
CREATE TABLE IF NOT EXISTS seen (
  profile TEXT NOT NULL, sid TEXT NOT NULL, model TEXT NOT NULL, provider TEXT NOT NULL, task TEXT NOT NULL,
  tin REAL NOT NULL, tout REAL NOT NULL, cost REAL NOT NULL, last REAL,
  PRIMARY KEY (profile, sid, model, provider, task)
);
CREATE TABLE IF NOT EXISTS events (
  t0 REAL NOT NULL, t1 REAL NOT NULL, profile TEXT NOT NULL, sid TEXT NOT NULL, model TEXT NOT NULL,
  provider TEXT NOT NULL, task TEXT NOT NULL, tin REAL NOT NULL, tout REAL NOT NULL, cost REAL NOT NULL,
  est INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS events_t1 ON events (t1);
CREATE TABLE IF NOT EXISTS billed (
  key TEXT NOT NULL, t REAL NOT NULL, total REAL NOT NULL, PRIMARY KEY (key, t)
);
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class Ledger:
    """spend.db. One per hub; every method is safe to call from worker threads."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None

    def _db(self) -> sqlite3.Connection:
        if self._conn is None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._conn = sqlite3.connect(self.path, check_same_thread=False, timeout=10)
            self._conn.executescript(SCHEMA)
            self._conn.commit()
        return self._conn

    # ------------------------------------------------------------------ events
    def record(self, totals: Iterable[dict[str, Any]], now: float | None = None) -> int:
        """Turn the bots' running totals into events. `totals`: dicts with profile, sid, model, provider, task, tin,
        tout, cost, est, first, last (epoch seconds or None). Returns how many events were added."""
        now = time.time() if now is None else now
        added = 0
        with self._lock:
            db = self._db()
            seen = {tuple(r[:5]): r[5:] for r in db.execute(
                "SELECT profile, sid, model, provider, task, tin, tout, cost, last FROM seen")}
            rows: list[tuple] = []
            for t in totals:
                key = (t["profile"], t["sid"], t["model"], t["provider"], t["task"])
                tin, tout, cost = float(t["tin"]), float(t["tout"]), float(t["cost"])
                last = min(float(t.get("last") or now), now)
                old = seen.get(key)
                if old is None:
                    start = min(float(t.get("first") or last), last)
                    piece = (start, last, tin, tout, cost)
                else:
                    # Only growth is new spend. A chat's own total can drop (Hermes' gateway sets it from a rebuilt
                    # agent, or part of it moved into per-model rows): then it counts again from the lower value.
                    o_in, o_out, o_cost, o_last = old
                    d_in, d_out, d_cost = max(tin - o_in, 0.0), max(tout - o_out, 0.0), max(cost - o_cost, 0.0)
                    if not (d_in or d_out or d_cost > 1e-9):
                        piece = None
                    else:
                        start = min(max(float(o_last or last), 0.0), last)
                        piece = (start, last, d_in, d_out, d_cost)
                if piece and (piece[2] or piece[3] or piece[4] > 1e-9):
                    rows.append((piece[0], piece[1], *key, piece[2], piece[3], piece[4], 1 if t.get("est") else 0))
                if old is None or piece or old[3] != last:
                    db.execute("INSERT OR REPLACE INTO seen VALUES (?,?,?,?,?,?,?,?,?)", (*key, tin, tout, cost, last))
            if rows:
                db.executemany("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows)
                added = len(rows)
            db.execute("DELETE FROM events WHERE t1 < ?", (now - KEEP_DAYS * 86400,))
            db.execute("INSERT OR REPLACE INTO meta VALUES ('last_pass', ?)", (str(now),))
            db.commit()
        return added

    def events(self, since: float) -> list[dict[str, Any]]:
        with self._lock:
            cur = self._db().execute(
                "SELECT t0, t1, profile, sid, model, provider, task, tin, tout, cost, est FROM events WHERE t1 >= ?", (since,))
            names = [c[0] for c in cur.description]
            return [dict(zip(names, r)) for r in cur.fetchall()]

    def openrouter_events(self) -> list[tuple[float, float, float]]:
        """(t0, t1, cost) of every OpenRouter event: what the bill is shared out over."""
        with self._lock:
            return [tuple(r) for r in self._db().execute(
                "SELECT t0, t1, cost FROM events WHERE provider = ? AND cost > 0", (OPENROUTER,))]

    # ------------------------------------------------------------------ billed points
    def add_billed(self, key: str, check: dict[str, Any] | None, now: float | None = None) -> None:
        """Keep OpenRouter's cumulative count for this key (`key` is a short hash, never the key) from one check."""
        if not key or not check or not isinstance(check.get("usage"), (int, float)):
            return
        now = time.time() if now is None else now
        with self._lock:
            db = self._db()
            # One "now" point per 15 minutes is plenty; the starts of the day, week and month are exact.
            stamp = now - now % 900
            db.execute("DELETE FROM billed WHERE key = ? AND t > ? AND t <= ?", (key, stamp, now))
            db.executemany("INSERT OR REPLACE INTO billed VALUES (?,?,?)",
                           [(key, t, max(total, 0.0)) for t, total in billed_points(check, now)])
            db.execute("DELETE FROM billed WHERE t < ?", (now - KEEP_DAYS * 86400,))
            db.commit()

    def billed(self, key: str) -> list[tuple[float, float]]:
        with self._lock:
            return [tuple(r) for r in self._db().execute(
                "SELECT t, total FROM billed WHERE key = ? ORDER BY t", (key,))]


def utc_starts(now: float) -> tuple[float, float, float]:
    """Start of the current UTC day, week (Monday) and month, as OpenRouter counts them."""
    d = datetime.fromtimestamp(now, tz=timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return d.timestamp(), (d - timedelta(days=d.weekday())).timestamp(), d.replace(day=1).timestamp()


def billed_points(check: dict[str, Any], now: float) -> list[tuple[float, float]]:
    """(time, cumulative dollars) known from one key check (app._key_check: usage, daily, weekly, monthly)."""
    total = float(check["usage"])
    out = [(now, total)]
    for start, field in zip(utc_starts(now), ("daily", "weekly", "monthly")):
        value = check.get(field)
        if isinstance(value, (int, float)):
            out.append((start, total - float(value)))
    return out


def _overlap(a0: float, a1: float, b0: float, b1: float) -> float:
    return max(0.0, min(a1, b1) - max(a0, b0))


def _share(t0: float, t1: float, b0: float, b1: float) -> float:
    """How much of an event over [t0, t1] falls in (b0, b1]: by time, or all of it for an instant."""
    if t1 <= t0:
        return 1.0 if b0 < t1 <= b1 else 0.0
    return _overlap(t0, t1, b0, b1) / (t1 - t0)


class Bill:
    """OpenRouter's billed dollars shared out over the estimates. `pieces(t0, t1)` turns an OpenRouter event's
    estimated cost into billed dollars; `extra` lists billed money no estimate stands for."""

    def __init__(self, points: list[tuple[float, float]], events: list[tuple[float, float, float]]) -> None:
        pts: list[tuple[float, float]] = []
        for t, total in sorted(points):
            if pts and total < pts[-1][1]:
                total = pts[-1][1]  # never backwards: a late OpenRouter count can lag a moment
            pts.append((t, total))
        self.times = [t for t, _ in pts]
        self.totals = [v for _, v in pts]
        n = len(pts)
        # Segment i covers (times[i-1], times[i]]; segment 0 is everything up to the first point; segment n is
        # after the last point (not billed yet: the overall ratio applies).
        est = [0.0] * (n + 1)
        for t0, t1, cost in events:
            for i in self._segments(t0, t1):
                est[i] += cost * _share(t0, t1, *self._bounds(i))
        billed = [self.totals[0] if n else 0.0] + [self.totals[i] - self.totals[i - 1] for i in range(1, n)]
        # Before the first point OpenRouter only says how much the key used in all: right for a key as old as the
        # records, far off for a new key (its predecessor's spend would shrink to nothing). Only a plausible ratio is
        # taken from there; otherwise, and after the last point, the ratio of the known stretches applies.
        own0 = billed[0] / est[0] if n and est[0] > 1e-12 else None
        first_ok = own0 is not None and 0.5 <= own0 <= 2
        later_est = sum(est[1:n])
        ratio = sum(billed[1:n]) / later_est if later_est > 1e-9 else own0 if first_ok else 1.0
        scales = [(billed[i] / est[i]) if est[i] > 1e-12 else ratio for i in range(n)] + [ratio]
        if n and not first_ok:
            scales[0] = ratio
        self.ratio = ratio
        # A window that starts before the first OpenRouter call takes in all the key's spend when the first
        # stretch's ratio was plausible (the key is as old as the records), so its total is the key's own figure.
        self.first_ok = first_ok
        self.earliest = min((t0 for t0, _t1, cost in events if cost > 0), default=float("inf"))
        self.scales = scales
        # Billed money in a stretch with no estimate at all (a deleted chat, a call Hermes didn't record).
        self.extra: list[tuple[float, float, float]] = []
        for i in range(1, n):
            if est[i] <= 1e-12 and billed[i] > 1e-6:
                lo, hi = self._bounds(i)
                self.extra.append((lo, hi, billed[i]))

    def _bounds(self, i: int) -> tuple[float, float]:
        lo = self.times[i - 1] if i > 0 else float("-inf")
        hi = self.times[i] if i < len(self.times) else float("inf")
        return lo, hi

    def _segments(self, t0: float, t1: float) -> range:
        first = bisect.bisect_left(self.times, t0) if t1 > t0 else bisect.bisect_left(self.times, t1)
        last = bisect.bisect_left(self.times, t1)
        return range(first, last + 1)

    def pieces(self, t0: float, t1: float) -> list[tuple[float, float, float, float]]:
        """(from, to, share, scale) for an OpenRouter event over [t0, t1]: `share` of the event falls in that part
        of its stretch, and its estimate there times `scale` is billed money."""
        out = []
        for i in self._segments(t0, t1):
            lo, hi = self._bounds(i)
            share = _share(t0, t1, lo, hi)
            if share > 0:
                out.append((max(t0, lo), min(t1, hi), share, self.scales[i]))
        return out

    def near(self, t: float) -> bool:
        i = bisect.bisect_left(self.times, t)
        return any(0 <= j < len(self.times) and abs(self.times[j] - t) <= NEAR_S for j in (i - 1, i))

    def exact(self, start: float, end: float) -> bool:
        """True when [start, end] begins and ends at billed points, so its total is OpenRouter's own figure."""
        begins = self.near(start) or (self.first_ok and start <= self.earliest)
        return bool(self.times) and begins and (self.near(end) or end >= self.times[-1] and end - self.times[-1] <= NEAR_S)
