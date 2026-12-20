"""Is a bot told when a message is a teammate's job (KHA-133)? Needs the Laya server, like route_test.py.

    ~/GhostHermes/hermes-agent/venv/bin/python scripts/bots/handoff_test.py

Two numbers: messages sent to the wrong bot where the right owner is named (bots/handoff-test.yaml), and messages sent
to their own bot where no teammate may be named (bots/route-test.yaml).
"""
from __future__ import annotations

import sys

import route_test as R
import yaml
from groove_hub import team_router


def run() -> tuple[list[str], list[str], int, int]:
    """(missed or wrong owners, false alarms, number of hand-off cases, number of own messages)"""
    team = TEAM
    data = yaml.safe_load((R.C.BOTS / "handoff-test.yaml").read_text(encoding="utf-8"))
    cases = [(bot, text, owner) for bot, rows in data.items() for text, owner in rows]
    missed = []
    team_router.other_owner("what can I cook with eggs tonight", "coach", team)  # builds the index; the first call is slow
    for bot, text, owner in cases:
        got = (team_router.other_owner(text, bot, team) or {}).get("profile")
        if got != owner:
            missed.append(f"{bot} -> {owner}, got {got}: {text}")
    own = R.messages("held-out", [])
    alarms = [f"{bot} told it is {hit['profile']}'s: {text}" for bot, text in own
              if (hit := team_router.other_owner(text, bot, team))]
    return missed, alarms, len(cases), len(own)


TEAM = R.router_cards(R.C.load_cards())


def main() -> int:
    missed, alarms, cases, own = run()
    print(f"Sent to the wrong bot: {cases - len(missed)}/{cases} named the right owner")
    print(f"Sent to the right bot: {own - len(alarms)}/{own} left alone")
    for line in (*missed, *alarms):
        print("  " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
