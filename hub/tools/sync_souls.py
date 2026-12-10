"""(Re)write each specialist bot's SOUL.md from hub/seed/roster.json.

Run with Hermes' Python from the hub/ folder:
    & "$env:LOCALAPPDATA\\hermes\\hermes-agent\\venv\\Scripts\\python.exe" tools\\sync_souls.py [--dry-run]

- Only profiles that already exist in Hermes are touched; missing ones are listed (create them in the app).
- The default profile (the default bot) is never rewritten.
- The first time a SOUL is replaced, the old one is kept beside it as SOUL.md.before-groove.
- The text comes from groove_hub/souls.py, the same generator the app uses for new bots. The hub adds its
  notes block on its next start.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import souls  # noqa: E402
from groove_hub.config import load_seed, profile_home  # noqa: E402

def soul(profile: str, bot: dict, team: dict) -> str:
    mates = [{"profile": p, "name": b["name"], "role": b["role"], "job": b["job"][0]} for p, b in team.items() if p != profile]
    return souls.soul(bot["name"], bot["role"], bot["job"], mates, coordinator="coordinat" in bot["role"].lower())


def main() -> None:
    dry = "--dry-run" in sys.argv
    team = load_seed()["bots"]
    for profile, bot in team.items():
        if profile == "default":
            continue
        home = profile_home(profile)
        if not home.is_dir():
            print(f"{profile:10} missing in Hermes (create it in the app first)")
            continue
        target = home / "SOUL.md"
        text = soul(profile, bot, team)
        if target.is_file() and "<!-- groove:notes -->" in (old := target.read_text(encoding="utf-8")):
            text = f"{text.rstrip()}\n\n{old[old.index('<!-- groove:notes -->'):]}"  # keep the hub's notes block
        if target.is_file() and target.read_text(encoding="utf-8") == text:
            print(f"{profile:10} unchanged")
            continue
        if dry:
            print(f"{profile:10} would update")
            continue
        backup = home / "SOUL.md.before-groove"
        if target.is_file() and not backup.exists():
            backup.write_text(target.read_text(encoding="utf-8"), encoding="utf-8")
        target.write_text(text, encoding="utf-8")
        print(f"{profile:10} updated")


if __name__ == "__main__":
    main()
