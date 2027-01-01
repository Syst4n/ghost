"""Plan use outside Ghost Bot: rises of the percentage while nobody here used anything (1 Jan 2027)."""
import json

from groove_hub import plan_samples, usage

END, SPAN = 100_000.0, 18000
START = END - SPAN


def rows(*points):
    return [[START + at, SPAN, pct, END + 20] for at, pct in points]


def test_a_rise_without_anyone_here_is_outside():
    seen = rows((1000, 2), (2000, 2), (2300, 8), (4000, 8), (4300, 11))
    bots = lambda a, b: 9000 if a <= START + 4200 <= b else 0  # noqa: E731
    assert plan_samples.outside(seen, SPAN, END, 12, START + 5000, bots) == 2 + 6  # from 4200 on a bot was at work, its use can show a little late
    assert plan_samples.outside(seen, SPAN, END, 12, START + 5000, lambda a, b: 9000) == 0
    assert plan_samples.outside([], SPAN, END, 14, START + 5000, lambda a, b: 0) == 14
    # Another window's readings, and a reading that wobbles back, change nothing.
    old = [[START + 100, SPAN, 90, END - 7000], [START + 2100, SPAN, 1, END]]
    assert plan_samples.outside(seen + old, SPAN, END, 12, START + 5000, bots) == 8


def test_readings_are_kept_short_and_survive_a_restart(tmp_path):
    s = plan_samples.Samples(tmp_path / "plan-samples.json")
    sub = lambda pct: {"windows": [{"label": "Session", "usedPercent": pct, "resetAt": END}, {"label": "Odd", "usedPercent": 1, "resetAt": END}]}  # noqa: E731
    for i, pct in enumerate([5, 5, 5, 5, 6, 6]):
        s.add(sub(pct), START + i)
    s.add(None, START + 9)
    assert [(r[0] - START, r[2]) for r in s.rows()] == [(0, 5), (3, 5), (4, 6), (5, 6)]
    assert plan_samples.Samples(tmp_path / "plan-samples.json").rows() == s.rows()
    assert json.loads((tmp_path / "plan-samples.json").read_text())


def test_the_window_says_how_much_was_outside():
    class Ledger:
        def events(self, since):
            return [dict(profile="a", t0=START + 2900, t1=START + 3000, tin=9000, tout=1000, provider="openai-codex")]
    sub = {"windows": [{"label": "Session", "resetAt": END, "usedPercent": 10}]}
    w = usage.plan_tokens(sub, Ledger(), START + 9000, lambda a, b: 0, lambda: rows((1000, 4), (2500, 4), (3100, 10)))["windows"][0]
    assert w["outsidePercent"] == 4 and w["botTokens"] == {"a": 10000}
