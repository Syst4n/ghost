"""Codex's own use of the ChatGPT plan, read from its session files (1 Jan 2027)."""
import json
import time
from datetime import datetime, timezone

from groove_hub import codex_sessions, usage


def event(at, inp, cached, out):
    stamp = datetime.fromtimestamp(at, tz=timezone.utc).isoformat().replace("+00:00", "Z")
    return json.dumps({"timestamp": stamp, "payload": {"type": "token_count", "info": {"total_token_usage": {
        "input_tokens": inp, "cached_input_tokens": cached, "output_tokens": out}}}}) + "\n"


def test_counts_grow_by_what_is_new(tmp_path):
    now = time.time()
    day = tmp_path / "2027" / "01" / "01"
    day.mkdir(parents=True)
    file = day / "rollout-a.jsonl"
    file.write_text('{"timestamp": "x", "payload": {"type": "session_meta"}}\n' + event(now - 7000, 1000, 400, 50) + event(now - 100, 3000, 2000, 100), encoding="utf-8")
    s = codex_sessions.Sessions(tmp_path)
    assert s.used(now - 8000, now) == 1100
    assert s.used(now - 1000, now) == 450
    line = event(now - 50, 3000, 2000, 160)
    with file.open("a", encoding="utf-8") as f:
        f.write(line[:30])
    assert s.used(now - 1000, now) == 450  # a half-written line waits
    with file.open("a", encoding="utf-8") as f:
        f.write(line[30:])
    assert s.used(now - 1000, now) == 510


def test_no_codex_here(tmp_path):
    assert codex_sessions.Sessions(tmp_path / "missing").used(0, time.time()) == 0


def test_the_window_names_both_shares():
    class Ledger:
        def events(self, since):
            return [dict(profile="a", t0=3, t1=3, tin=90, tout=10, provider="openai-codex")]
    sub = {"windows": [{"label": "Session", "resetAt": 18002, "usedPercent": 9}]}
    w = usage.plan_tokens(sub, Ledger(), 4, others=lambda start, end: 300)["windows"][0]
    assert w["botTokens"] == {"a": 100} and w["otherTokens"] == 300
    assert "otherTokens" not in usage.plan_tokens(sub, Ledger(), 4, others=lambda start, end: 0)["windows"][0]
