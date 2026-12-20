"""Make the Ghost Bot team from the job cards (KHA-130): Hermes profiles + hub entries, checked first.

    PY=~/GhostHermes/hermes-agent/venv/bin/python
    $PY scripts/bots/build_bots.py                 # check the cards and show the plan (changes nothing)
    $PY scripts/bots/build_bots.py --apply         # create/update every bot from its card
    $PY scripts/bots/build_bots.py --apply --remove-others   # also delete bots that have no card
    $PY scripts/bots/build_bots.py --apply --reset-default   # once: wipe the default bot's memory, fresh Bot Chat

Talks to the running hub on 127.0.0.1:7430 (its token is read from the hub state file and never printed).
Bots are created through the hub (so they get its tools, guard, browser and Composio set-up), then each SOUL
above the hub's notes block is written from the card. Missing .env keys are copied from the default profile
(names only are reported). Topic picking (shadow mode) is not touched here.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cards as C  # noqa: E402

HERMES_HOME = Path(os.environ.get("HERMES_HOME") or Path.home() / "GhostHermes")
STATE_DIR = Path.home() / "Library" / "Application Support" / "GrooveBot"
HUB = "http://127.0.0.1:7430"
FAST = {"provider": "openai-codex", "model": "gpt-6-luna"}
DEEP = {"provider": "openai-codex", "model": "gpt-6.1-terra"}


def home(profile: str) -> Path:
    return HERMES_HOME if profile == "default" else HERMES_HOME / "profiles" / profile


class Hub:
    def __init__(self) -> None:
        self.token = json.loads((STATE_DIR / "hub-state.json").read_text(encoding="utf-8"))["token"]

    def call(self, path: str, body: dict | None = None, timeout: float = 300) -> dict:
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(HUB + path, data, {"Content-Type": "application/json", "x-groove-token": self.token})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.load(res)
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"{path}: {exc.code} {exc.read()[:300].decode(errors='replace')}") from exc

    def roster(self) -> dict[str, dict]:
        return {b["profile"]: b for b in self.call("/api/roster")["bots"]}


def env_keys(path: Path) -> dict[str, str]:
    out = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v
    return out


def copy_missing_env(profile: str) -> list[str]:
    """Keys the default profile has and this bot lacks are appended. Returns the key names only."""
    if profile == "default":
        return []
    src, dst = env_keys(HERMES_HOME / ".env"), home(profile) / ".env"
    have = env_keys(dst)
    missing = [k for k in src if k not in have]
    if missing:
        with dst.open("a", encoding="utf-8") as f:
            f.write("\n# copied from the default profile by build_bots.py (KHA-130)\n")
            f.writelines(f"{k}={src[k]}\n" for k in missing)
        dst.chmod(0o600)
    return missing


def write_soul(card: dict, cards: list[dict], teams: dict, base: str) -> None:
    path = home(card["id"]) / "SOUL.md"
    old = path.read_text(encoding="utf-8") if path.is_file() else ""
    backups = STATE_DIR / "soul-backups"
    backups.mkdir(parents=True, exist_ok=True)
    if old:
        (backups / f"{card['id']}-{time.strftime('%Y%m%d-%H%M%S')}-pre-kha130.md").write_text(old, encoding="utf-8")
    path.write_text(C.with_old_notes(C.render_soul(card, cards, teams, base), old), encoding="utf-8")
    hermes = HERMES_HOME / "bin" / "hermes"
    args = [str(hermes)] + ([] if card["id"] == "default" else ["-p", card["id"]]) + ["sessions", "refresh-prompts"]
    subprocess.run(args, env={**os.environ, "HERMES_HOME": str(HERMES_HOME)}, capture_output=True, timeout=120)


def apply_card(hub: Hub, card: dict, cards: list[dict], teams: dict, base: str, roster: dict, order: int) -> str:
    team = next(t for t in teams["teams"] if t["id"] == card["team"])
    if card["id"] not in roster:
        made = hub.call("/api/bots/new", {"name": card["name"], "role": card["role"], "section": team["name"],
                                          "description": C.job_text(card), "color": team["color"]}, timeout=600)
        if made.get("profile") != card["id"]:
            raise RuntimeError(f"{card['name']}: hub made profile {made.get('profile')!r}, card says {card['id']!r}")
        if made.get("warning"):
            print(f"  note: {made['warning']}")
        hub.call("/api/bots/models", {"profile": card["id"], "models": {"mode": "auto", "fast": FAST, "deep": DEEP}})
        action = "created"
    else:
        action = "updated"
    write_soul(card, cards, teams, base)
    meta = {"name": card["name"], "role": card["role"], "section": team["name"], "color": team["color"],
            "order": order, "featured": bool(card["id"] == "default")}
    hub.call("/api/bots", {"profile": card["id"], "meta": meta})
    keys = copy_missing_env(card["id"])
    return f"{action}{f', copied env keys: {len(keys)}' if keys else ''}"


def reset_default(hub: Hub) -> None:
    """The default profile keeps its keys and config; its persona memory goes (backed up first by the operator)."""
    for name in ("MEMORY.md", "USER.md"):
        p = HERMES_HOME / "memories" / name
        if p.is_file():
            p.write_text("", encoding="utf-8")
    print("  default memory cleared;", hub.call("/api/chat/new", {"profile": "default"}, timeout=120))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--remove-others", action="store_true")
    ap.add_argument("--reset-default", action="store_true")
    args = ap.parse_args()
    cards, teams, base = C.load_cards(), C.load_teams(), C.load_base()
    problems = C.check(cards, teams)
    if problems:
        print("Cards don't pass:\n  " + "\n  ".join(problems))
        return 1
    team_order = [t["id"] for t in teams["teams"]]
    cards.sort(key=lambda c: (team_order.index(c["team"]), not c["lead"], c["name"]))
    print(f"{len(cards)} cards in {len(teams['teams'])} teams pass the checks.")
    if not args.apply:
        for c in cards:
            print(f"  {c['team']:<9} {c['name']:<14} @{c['handle']:<13} {'lead' if c['lead'] else ''}")
        return 0
    hub = Hub()
    hub.call("/api/sections", {"sections": [t["name"] for t in teams["teams"]]})
    roster = hub.roster()
    for i, c in enumerate(cards):
        print(f"{c['name']}: {apply_card(hub, c, cards, teams, base, roster, i)}", flush=True)
    if args.reset_default:
        reset_default(hub)
    if args.remove_others:
        keep = {c["id"] for c in cards}
        for profile, bot in hub.roster().items():
            if profile not in keep and profile != "default":
                res = hub.call("/api/bots/delete", {"profile": profile, "confirm": bot["name"]}, timeout=900)
                print(f"removed {bot['name']} ({profile}), hub backup: {res.get('backup')}")
    names = sorted(b["name"] for b in hub.roster().values())
    print(f"Hub now lists {len(names)} bots: {', '.join(names)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
