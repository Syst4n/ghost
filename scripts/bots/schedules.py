"""Turn on the card schedules (KHA-130 step 5): one Hermes routine per card schedule entry.

    PY=~/GhostHermes/hermes-agent/venv/bin/python
    $PY scripts/bots/schedules.py                 # show what each card wants and what exists
    $PY scripts/bots/schedules.py --apply [--only researcher,recall]

Each routine is made through the hub (/api/routines/save), so it reports into that bot's own Bot Chat in the
app (no outward messages). With `timezone` in bots/mine.local.yaml it is pinned to that zone, for someone who travels;
without it the routine follows this computer's clock.
A routine already there with the same name is updated, never doubled.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_bots as B  # noqa: E402
import cards as C  # noqa: E402

HERMES_AGENT = B.HERMES_HOME / "hermes-agent"
APP_ONLY = " Deliver it here in the Ghost Bot app only: never send, post or message anyone."


def pin_timezone(profile: str, name: str, tz: str) -> dict:
    sys.path.insert(0, str(HERMES_AGENT))
    from cron import jobs as cron_jobs
    with cron_jobs.use_cron_store(B.home(profile)):
        job = next(j for j in cron_jobs.list_jobs(include_disabled=True) if j.get("name") == name)
        cron_jobs.update_job(job["id"], {"timezone": tz})
        job = next(j for j in cron_jobs.list_jobs(include_disabled=True) if j.get("id") == job["id"])
    return {"id": job["id"], "next": job.get("next_run_at"), "timezone": job.get("timezone")}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    zone = C.load_mine().get("timezone", "")
    only = {x for x in args.only.split(",") if x}
    hub = B.Hub()
    for c in C.fill(C.load_cards(), hub.owner()):
        if only and c["id"] not in only:
            continue
        for s in c.get("schedule") or []:
            name = f"{c['name']}: {s['id']}"
            have = {r["name"]: r for r in hub.call(f"/api/routines?profile={c['id']}").get("routines", [])}
            print(f"{name} [{s['cron']} {zone or 'this computer'}] {'exists' if name in have else 'missing'}")
            if not args.apply:
                continue
            body = {"profile": c["id"], "name": name, "when": s["cron"], "prompt": s["what"].strip() + APP_ONLY}
            if name in have:
                body["id"] = have[name]["id"]
            hub.call("/api/routines/save", body)
            if zone:
                print("   ", pin_timezone(c["id"], name, zone))
    return 0


if __name__ == "__main__":
    sys.exit(main())
