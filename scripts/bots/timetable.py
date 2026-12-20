"""Read khalil's university timetable (iCal feed) for Study Planner, read-only (KHA-130).

    ~/GhostHermes/hermes-agent/venv/bin/python timetable.py [--days 14] [--from 2026-12-20]

The feed link is private: it is read from TIMETABLE_ICAL_URL in the environment or in the bot's own .env
(~/GhostHermes/profiles/study-planner/.env) and is never printed. Output: one line per event in local time.
Standard library only, so any bot's Python can run it.
"""
from __future__ import annotations

import argparse
import os
import re
import ssl
import sys
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

LOCAL_ZONE = ZoneInfo("Europe/London")
ENV_FILE = Path.home() / "GhostHermes" / "profiles" / "study-planner" / ".env"


def feed_url() -> str:
    url = os.environ.get("TIMETABLE_ICAL_URL", "")
    if not url and ENV_FILE.is_file():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            if line.startswith("TIMETABLE_ICAL_URL="):
                url = line.split("=", 1)[1].strip().strip('"')
    return url.replace("webcal://", "https://", 1)


def tls() -> ssl.SSLContext:
    """certifi's bundle when Python has one (Hermes' Python ships it), else the system store."""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def unfold(text: str) -> list[str]:
    return re.sub(r"\r?\n[ \t]", "", text).splitlines()


def parse_dt(value: str, params: str) -> datetime:
    if "VALUE=DATE" in params and len(value) == 8:
        return datetime.strptime(value, "%Y%m%d").replace(tzinfo=LOCAL_ZONE)
    if value.endswith("Z"):
        return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).astimezone(LOCAL_ZONE)
    tz = re.search(r"TZID=([^;:]+)", params)
    zone = ZoneInfo(tz.group(1)) if tz else LOCAL_ZONE
    return datetime.strptime(value[:15], "%Y%m%dT%H%M%S").replace(tzinfo=zone).astimezone(LOCAL_ZONE)


def events(text: str) -> list[dict]:
    out, cur = [], None
    for line in unfold(text):
        if line == "BEGIN:VEVENT":
            cur = {}
        elif line == "END:VEVENT" and cur is not None:
            if "start" in cur:
                out.append(cur)
            cur = None
        elif cur is not None and ":" in line:
            head, value = line.split(":", 1)
            name, _, params = head.partition(";")
            value = value.replace("\\,", ",").replace("\\n", " ").replace("\\;", ";").strip()
            if name == "DTSTART":
                cur["start"] = parse_dt(value, params)
            elif name == "DTEND":
                cur["end"] = parse_dt(value, params)
            elif name in ("SUMMARY", "LOCATION", "DESCRIPTION"):
                cur[name.lower()] = value
    return sorted(out, key=lambda e: e["start"])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--from", dest="start", default=None)
    args = ap.parse_args()
    url = feed_url()
    if not url:
        print("The university timetable is not connected (TIMETABLE_ICAL_URL is not set).")
        return 1
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "GhostBot-timetable"}),
                                    timeout=30, context=tls()) as res:
            text = res.read().decode("utf-8", errors="replace")
    except Exception as exc:  # noqa: BLE001 - say why without echoing the private link
        print(f"Couldn't read the university timetable right now ({type(exc).__name__}).")
        return 2
    first = datetime.combine(date.fromisoformat(args.start) if args.start else date.today(), datetime.min.time(),
                             LOCAL_ZONE)
    last = first + timedelta(days=args.days)
    shown = [e for e in events(text) if first <= e["start"] < last]
    print(f"university timetable, read {datetime.now(LOCAL_ZONE):%d %b %Y %H:%M}, {first:%d %b} to {last:%d %b}: "
          f"{len(shown)} events")
    for e in shown:
        end = f"-{e['end']:%H:%M}" if e.get("end") else ""
        where = f" @ {e['location']}" if e.get("location") else ""
        print(f"{e['start']:%a %d %b %H:%M}{end}  {e.get('summary', '(no title)')}{where}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
