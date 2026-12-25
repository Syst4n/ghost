"""Sauron topic test (KHA-130): route messages through the real router with topic picking ON, and score it.

    ~/GhostHermes/hermes-agent/venv/bin/python scripts/bots/route_test.py [--set held-out|cards|tune|check|advisor-tune|advisor-check|advisor-final] [--laya] [--json out]

--set held-out (default): bots/route-test.yaml, messages that are on no card, so the router never saw them.
--set cards: the card examples themselves (they are what the router learns from, so this only checks wiring).
--set tune / check: everyday questions; "check" is only for the final score.
--set advisor-tune / advisor-check / advisor-final: Advisor, Researcher or another bot (KHA-142), same rule.
--laya: the old way, Laya choosing among the jobs (16% on the cards, 19 Dec).
Correct = the router picks the right bot. An "ask" between two bots that includes the right one is counted
apart, never as correct. Prints the score and every miss.
"""
from __future__ import annotations

import argparse
import json
import sys
from functools import partial
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "hub"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from groove_hub import bot_cards, route_learning, team_router  # noqa: E402

import cards as C  # noqa: E402
import yaml  # noqa: E402

HELD_OUT = C.BOTS / "route-test.yaml"
EVERYDAY = C.BOTS / "route-test-everyday.yaml"  # {tune, check}: everyday questions (KHA-140)
FRESH = C.BOTS / "route-test-fresh.local.yaml"  # {fresh, fresh-2, fresh-3}: only on the owner's computer (KHA-140)
SCIENCE = C.BOTS / "route-test-science.yaml"  # {science, science-final}: how it works or should I take it (KHA-140)
FOLLOWUPS = C.BOTS / "route-test-followups.yaml"  # {coding, products, decided, found, again}: code help, product picks, purchases (24 Dec)
ADVISOR = C.BOTS / "route-test-advisor.yaml"  # {tune, check}: advice or studies (KHA-142)
bot_cards.FOLDER = Path("/nonexistent")  # the shipped bots only, not the ones made on this computer
route_learning.FILE = Path("/nonexistent")  # score the shipped examples, not what this computer learned

FOLLOWUP_SETS = ("coding", "products", "decided", "found", "again")
LAYA_TEST_TIMEOUT = 15.0  # the live hub waits 1 s; the test waits longer so it measures Laya, not its speed


def router_cards(cards: list[dict]) -> list[dict]:
    return [team_router.card(c["id"], c["name"], c["role"], C.job_text(c), None, c["id"] == "default") for c in cards]


def messages(which: str, cards: list[dict]) -> list[tuple[str, str]]:
    if which == "cards":
        return [(c["id"], ex) for c in cards for ex in c["examples"]]
    if which in ("tune", "check", "advisor-tune", "advisor-check", "advisor-final"):
        source = ADVISOR if which.startswith("advisor-") else EVERYDAY
        data = yaml.safe_load(source.read_text(encoding="utf-8"))[which.removeprefix("advisor-")]
        return [(bot, text) for bot, texts in data.items() for text in texts]
    if which.startswith(("fresh", "science", "borders")):
        data = yaml.safe_load((FRESH if which.startswith("fresh") else SCIENCE).read_text(encoding="utf-8"))[which]
        return [(bot, text) for bot, texts in data.items() for text in texts]
    if which in FOLLOWUP_SETS:
        data = yaml.safe_load(FOLLOWUPS.read_text(encoding="utf-8"))[which]
        return [(bot, text) for bot, texts in data.items() for text in texts]
    data = yaml.safe_load(HELD_OUT.read_text(encoding="utf-8"))
    return [(bot, text) for bot, texts in data.items() for text in texts]


def run(cards: list[dict], which: str = "held-out", use_laya: bool = False) -> dict:
    rc = router_cards(cards)
    decide = partial(team_router.laya, timeout=LAYA_TEST_TIMEOUT) if use_laya else None
    rows, right, asked = [], 0, 0
    for want, ex in messages(which, cards):
        d = team_router.route(ex, rc, decide=decide, topic_live=True)
        got = d.get("bot") if d["kind"] == "bot" else None
        opts = [o["bot"] for o in d.get("options") or []]
        ok = got == want
        right += ok
        asked += (d["kind"] == "ask" and want in opts)
        rows.append({"want": want, "text": ex, "kind": d["kind"], "got": got, "options": opts or None,
                     "reason": d.get("reason"), "ok": ok})
    total = len(rows)
    return {"total": total, "right": right, "askedWithRight": asked, "score": right / total if total else 0.0,
            "misses": [r for r in rows if not r["ok"]], "rows": rows}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path)
    ap.add_argument("--set", dest="which", choices=("held-out", "cards", "tune", "check", "fresh", "fresh-2", "fresh-3", "science", "science-final", "borders", "borders-final", "advisor-tune", "advisor-check", "advisor-final", *FOLLOWUP_SETS), default="held-out")
    ap.add_argument("--laya", action="store_true")
    args = ap.parse_args()
    res = run(C.load_cards(), args.which, args.laya)
    print(f"Sauron topic test ({args.which}{', Laya' if args.laya else ''}): {res['right']}/{res['total']} = {res['score']:.1%} "
          f"(plus {res['askedWithRight']} asks that offered the right bot)")
    for m in res["misses"]:
        where = m["got"] or (f"ask {m['options']}" if m["options"] else m["kind"])
        print(f"  MISS want {m['want']:<14} got {where!s:<32} | {m['text']}")
    if args.json:
        args.json.write_text(json.dumps(res, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
