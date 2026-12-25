"""Coach's WHOOP tool (KHA-130). Installed only in Coach's Hermes home, with hub.json beside it (the hub's address and
token). It asks the hub, which holds the WHOOP sign-in; this file never sees a WHOOP key or token."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
TIMEOUT = 90
KINDS = ("summary", "recovery", "sleep", "strain", "workouts", "body")
ABOUT = ("The owner's own WHOOP numbers, read only. summary: the newest recovery, last night's sleep, the current day's "
         "strain and the workouts of the last two days. The others list the last `days` days, newest first; walks come as "
         "one total. WHOOP never has exercises, sets or weights. A row with "
         "today: false is an older day, so say which day it is and never call it today's. If it says WHOOP is not "
         "connected, tell the owner that in one line and go on with the training log.")


def _hub() -> dict:
    return json.loads((HERE / "hub.json").read_text(encoding="utf-8"))


def spelled_out(answer: str) -> str:
    """Says how many workouts there are, first: the bot once took the walks off the listed ones and dropped seven."""
    got = json.loads(answer)
    if not isinstance(got, dict) or not isinstance(got.get("workouts"), list):
        return answer
    count, walks = len(got["workouts"]), (got.get("walks") or {}).get("count", 0)
    note = f"All {count} rows in workouts are workouts, none is a walk. The {walks} walks are extra and only in walks."
    return json.dumps({"workout_count": count, "note": note, **got}, ensure_ascii=False)


def whoop_read(args: dict | None = None, **_: Any) -> str:
    args = args or {}
    try:
        hub = _hub()
        req = urllib.request.Request(str(hub["url"]).rstrip("/") + "/api/whoop/read",
                                     data=json.dumps({"what": args.get("what") or "summary", "days": args.get("days") or 1}).encode(),
                                     headers={"x-groove-token": hub["token"], "Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return spelled_out(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return json.dumps({"ok": False, "error": f"The hub said {exc.code}."})
    except (OSError, ValueError, KeyError) as exc:
        return json.dumps({"ok": False, "error": f"The hub could not be reached ({type(exc).__name__})."})


def _available() -> bool:
    try:
        return bool(_hub().get("token"))
    except (OSError, ValueError):
        return False


def register(ctx) -> None:
    params = {"type": "object", "properties": {
        "what": {"type": "string", "enum": list(KINDS), "description": "What to read. Default: summary."},
        "days": {"type": "integer", "minimum": 1, "maximum": 25, "description": "How many days back, for the lists. Default: 1."}}}
    ctx.register_tool(name="whoop_read", toolset="ghost_whoop", handler=whoop_read, description=ABOUT,
                      schema={"name": "whoop_read", "description": ABOUT, "parameters": params},
                      emoji="\U0001f49a", check_fn=_available)
