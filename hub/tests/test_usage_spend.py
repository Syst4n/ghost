"""Usage numbers agree everywhere (8 Dec 2026). Run: python -m pytest tests/test_usage_spend.py

No Hermes needed: each test writes a small Hermes-shaped state.db and a spend ledger in a temp folder."""
from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())
os.environ.setdefault("HERMES_HOME", tempfile.mkdtemp())

from groove_hub import spend, usage  # noqa: E402

DAY = 86400
NOW = 1_765_324_800.0 + 15 * 3600  # Wed 10 Dec 2025 15:00 UTC (any fixed time works)


def store(path: Path, sessions: list[dict], parts: list[dict]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path)
    con.executescript("""
        CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, billing_provider TEXT, started_at REAL, ended_at REAL,
          last_activity_at REAL, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
          reasoning_tokens INTEGER DEFAULT 0, cache_read_tokens INTEGER DEFAULT 0, estimated_cost_usd REAL,
          actual_cost_usd REAL, system_prompt TEXT);
        CREATE TABLE session_model_usage (session_id TEXT, model TEXT, billing_provider TEXT, task TEXT,
          input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, reasoning_tokens INTEGER DEFAULT 0,
          cache_read_tokens INTEGER DEFAULT 0, estimated_cost_usd REAL DEFAULT 0, actual_cost_usd REAL DEFAULT 0,
          first_seen REAL, last_seen REAL);""")
    for s in sessions:
        con.execute(f"INSERT INTO sessions ({', '.join(s)}) VALUES ({', '.join('?' * len(s))})", list(s.values()))
    for u in parts:
        con.execute(f"INSERT INTO session_model_usage ({', '.join(u)}) VALUES ({', '.join('?' * len(u))})", list(u.values()))
    con.commit()
    con.close()
    return path


def test_a_chat_seen_first_is_spread_over_its_life_and_growth_is_dated(tmp_path):
    ledger = spend.Ledger(tmp_path / "spend.db")
    first = {"profile": "ghost", "sid": "s1", "model": "m", "provider": "openrouter", "task": "", "tin": 100, "tout": 0,
             "cost": 1.0, "est": True, "first": NOW - 10 * DAY, "last": NOW - DAY}
    assert ledger.record([first], now=NOW) == 1
    assert ledger.record([first], now=NOW + 60) == 0  # nothing new
    assert ledger.record([{**first, "tin": 150, "cost": 1.5, "last": NOW + 100}], now=NOW + 120) == 1
    events = sorted(ledger.events(0), key=lambda e: e["t0"])
    assert (events[0]["t0"], events[0]["t1"], events[0]["cost"]) == (NOW - 10 * DAY, NOW - DAY, 1.0)
    assert (events[1]["t0"], events[1]["t1"], round(events[1]["cost"], 6)) == (NOW - DAY, NOW + 100, 0.5)


def test_a_total_that_drops_counts_again_from_the_lower_value(tmp_path):
    ledger = spend.Ledger(tmp_path / "spend.db")
    row = {"profile": "p", "sid": "s", "model": "m", "provider": "x", "task": "~rest", "tin": 10, "tout": 0, "cost": 2.0,
           "est": True, "first": NOW - 100, "last": NOW - 50}
    ledger.record([row], now=NOW)
    ledger.record([{**row, "tin": 2, "cost": 0.4, "last": NOW + 10}], now=NOW + 20)  # dropped: nothing new
    ledger.record([{**row, "tin": 5, "cost": 1.0, "last": NOW + 30}], now=NOW + 40)
    assert round(sum(e["cost"] for e in ledger.events(0)), 6) == 2.6


def test_windows_that_start_at_billed_points_match_openrouter_exactly():
    # OpenRouter billed $3 before the 1st, $1 from the 1st to the 7th, $0.20 since; estimates were 20% high.
    t1, t7 = NOW - 7 * DAY, NOW - DAY
    points = [(t1, 3.0), (t7, 4.0), (NOW, 4.2)]
    events = [(t1 - 5 * DAY, t1 - DAY, 3.6), (t1 + DAY, t1 + 2 * DAY, 1.2), (NOW - 3600, NOW - 3600, 0.24)]
    bill = spend.Bill(points, events)
    billed = lambda a, b: sum(c * share * scale for t0, t1_, c in events  # noqa: E731
                              for lo, hi, share, scale in bill.pieces(t0, t1_) if lo >= a and hi <= b)
    assert round(billed(float("-inf"), NOW), 6) == 4.2
    assert round(billed(t1, t7), 6) == 1.0
    assert bill.exact(t7, NOW) and not bill.exact(t7 + 6 * 3600, NOW)


def test_a_new_key_does_not_shrink_what_the_old_key_paid():
    events = [(NOW - 20 * DAY, NOW - 19 * DAY, 5.0), (NOW - DAY, NOW - DAY, 1.0)]
    bill = spend.Bill([(NOW - 2 * DAY, 0.1), (NOW, 1.0)], events)  # the new key had used $0.10 two days ago
    old = sum(share * scale * 5.0 for *_, share, scale in bill.pieces(*events[0][:2]))
    assert round(old, 6) == round(5.0 * 0.9, 6)  # the known stretch's ratio, not 0.1 / 5


def test_summary_days_add_up_and_old_spend_stays_out_of_7_days(tmp_path):
    home = tmp_path
    db = store(home / "state.db",
               [{"id": "old", "model": "k3", "billing_provider": "openrouter", "started_at": NOW - 40 * DAY,
                 "last_activity_at": NOW - 31 * DAY, "input_tokens": 1000, "estimated_cost_usd": 2.0},
                {"id": "chat", "model": "k3", "billing_provider": "openrouter", "started_at": NOW - 20 * DAY,
                 "last_activity_at": NOW - 3600, "input_tokens": 3000, "estimated_cost_usd": 3.0, "system_prompt": "x" * 9999},
                {"id": "plan", "model": "gpt", "billing_provider": "openai-codex", "started_at": NOW - DAY,
                 "last_activity_at": NOW - 60, "input_tokens": 500, "estimated_cost_usd": 9.0}],
               [{"session_id": "chat", "model": "k3", "billing_provider": "openrouter", "task": "", "input_tokens": 2000,
                 "estimated_cost_usd": 2.0, "first_seen": NOW - 20 * DAY, "last_seen": NOW - 3600},
                {"session_id": "chat", "model": "flash", "billing_provider": "openrouter", "task": "compression",
                 "input_tokens": 800, "estimated_cost_usd": 0.5, "first_seen": NOW - 2 * DAY, "last_seen": NOW - 2 * DAY}])
    rows = usage.totals("default", db)
    kinds = sorted((r["sid"], r["model"], r["task"], round(r["cost"], 3)) for r in rows)
    # the chat's own total ($3) beyond its main-loop row ($2) is kept as the rest; compression on top
    assert kinds == [("chat", "flash", "compression", 0.5), ("chat", "k3", "", 2.0), ("chat", "k3", "~rest", 1.0),
                     ("old", "k3", "~rest", 2.0), ("plan", "gpt", "~rest", 0.0)]
    ledger = spend.Ledger(tmp_path / "spend.db")
    ledger.record(rows, now=NOW)
    team = [{"profile": "default", "name": "Main bot"}]
    week = usage.summary(team, 7, -240, ledger=ledger, now=NOW)
    month = usage.summary(team, 30, -240, ledger=ledger, now=NOW)
    for out in (week, month):
        assert all(abs(sum(v["cost"] for v in d["byBot"].values()) - d["cost"]) < 1e-3 for d in out["daily"])
        assert abs(sum(d["cost"] for d in out["daily"]) - out["total"]["cost"]) < 1e-3
        assert abs(sum(m["cost"] for m in out["models"]) - out["total"]["cost"]) < 1e-3
        assert out["total"]["estimated"] and out["billed"]["source"] == "records"
    assert week["total"]["cost"] < month["total"]["cost"] < 5.5  # the old chat ended 31 days ago
    assert week["daily"][-1]["date"] == "2025-12-10" and len(week["daily"]) == 7
    gpt = next(m for m in week["models"] if m["model"] == "gpt")
    assert gpt["cost"] == 0 and gpt["subscription"]  # ChatGPT plan: included


def test_summary_with_openrouter_bill_matches_the_key(tmp_path):
    ledger = spend.Ledger(tmp_path / "spend.db")
    ledger.record([{"profile": "ghost", "sid": "a", "model": "k3", "provider": "openrouter", "task": "", "tin": 10,
                    "tout": 10, "cost": 2.4, "est": True, "first": NOW - 20 * DAY, "last": NOW - 600}], now=NOW)
    check = {"usage": 2.0, "daily": 0.05, "weekly": 0.3, "monthly": 1.2}
    ledger.add_billed("abc", check, now=NOW)
    out = usage.summary([{"profile": "ghost", "name": "Ghost"}], 90, 0, ledger=ledger, billed_key="abc", now=NOW)
    assert round(out["total"]["cost"], 4) == 2.0 and out["billed"]["source"] == "openrouter"
    assert out["billed"]["exact"] and not out["total"]["estimated"]  # starts before the first call
    assert out["bots"][0]["name"] == "Ghost" and round(out["bots"][0]["cost"], 4) == 2.0
    today = usage.summary([{"profile": "ghost", "name": "Ghost"}], 1, 0, ledger=ledger, billed_key="abc", now=NOW)
    assert round(today["total"]["cost"], 4) == 0.05 and today["billed"]["exact"] and not today["total"]["estimated"]


def test_utc_starts_are_openrouters_day_week_and_month():
    day, week, month = spend.utc_starts(NOW)
    assert NOW - day == 15 * 3600 and day - week == 2 * DAY and NOW - month == 9 * DAY + 15 * 3600  # Monday the 8th


def test_plan_split_uses_only_codex_and_keeps_account_percentage():
    class Readings:
        def events(self, since):
            return [dict(profile=p, t0=a, t1=b, tin=90, tout=10, provider=who) for p, a, b, who in [
                ("a", 1, 3, "openai-codex"), ("b", 3, 3, "openai-codex"), ("c", 3, 3, "openrouter")]]
    sub = {"windows": [{"label": "Session", "resetAt": 18002, "usedPercent": 9}]}
    result = usage.plan_tokens(sub, Readings(), 4)["windows"][0]
    assert result["botTokens"] == {"a": 50, "b": 100}
    assert result["usedPercent"] == 9 and "botTokens" not in sub["windows"][0]
