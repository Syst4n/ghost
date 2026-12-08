"""Where the time goes when one bot hands work to another (read only).

Reads every bot's Hermes transcript (state.db, opened read only) and, for each `message_agent` hand-off in the
last N days, splits the wall time into:

  decide   the asking bot's turn, from the owner's message to the hand-off call
  deliver  the hand-off call to the teammate's turn starting
  work     the teammate's turn (model calls and tool steps counted)
  return   the teammate's answer to the asking bot being woken with it
  report   the asking bot's wake turn, until its last word

Usage (on the PC, any Python 3.10+):  python hub/tools/handoff_timing.py [--days 7] [--json]
Nothing is written anywhere; message text is never printed.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
import sqlite3
import statistics
import sys
import time
from pathlib import Path

_DEFAULT = Path(os.environ["LOCALAPPDATA"]) / "hermes" if os.name == "nt" and os.environ.get("LOCALAPPDATA") else Path.home() / ".hermes"
HOME = Path(os.environ.get("HERMES_HOME") or _DEFAULT)
WAKE = "[IMPORTANT:"
END = ("stop", "end_turn")


def profiles() -> dict[str, Path]:
    found = {"default": HOME} if (HOME / "state.db").is_file() else {}
    base = HOME / "profiles"
    if base.is_dir():
        for p in sorted(base.iterdir()):
            if (p / "state.db").is_file():
                found[p.name] = p
    return found


def connect(home: Path) -> sqlite3.Connection:
    db = sqlite3.connect((home / "state.db").resolve().as_uri() + "?mode=ro", uri=True, timeout=3)
    db.row_factory = sqlite3.Row
    return db


def turn_after(db: sqlite3.Connection, row_id: int, session: str, limit: int = 600) -> list[sqlite3.Row]:
    """Rows after a user row until the next real user row (same chat, following compaction children)."""
    rows = db.execute(
        "WITH RECURSIVE chain(id) AS (SELECT ? UNION SELECT s.id FROM sessions s JOIN chain c ON s.parent_session_id = c.id) "
        "SELECT id, role, content, tool_name, finish_reason, timestamp FROM messages "
        "WHERE session_id IN (SELECT id FROM chain) AND id > ? ORDER BY id LIMIT ?", (session, row_id, limit)).fetchall()
    out = []
    for r in rows:
        if r["role"] == "user" and not str(r["content"] or "").startswith("[CONTEXT COMPACTION"):
            break
        out.append(r)
        if r["role"] == "assistant" and r["finish_reason"] in END:
            break
    return out


def turn_end(rows: list[sqlite3.Row]) -> float | None:
    ends = [r["timestamp"] for r in rows if r["role"] == "assistant" and r["finish_reason"] in END]
    return ends[0] if ends else None


def split_time(start: float, rows: list[sqlite3.Row]) -> dict:
    """Model time vs tool time inside a turn, from the gaps between stored rows."""
    model = tool = 0.0
    calls = tools = 0
    last = start
    for r in rows:
        gap = max(0.0, r["timestamp"] - last)
        if r["role"] == "assistant":
            model += gap
            calls += 1
        elif r["role"] == "tool":
            tool += gap
            tools += 1
        last = r["timestamp"]
    return {"model_s": round(model, 1), "tool_s": round(tool, 1), "model_calls": calls, "tool_steps": tools}


def acks(db: sqlite3.Connection, since: float):
    for r in db.execute("SELECT id, session_id, content, timestamp, tool_call_id FROM messages WHERE role = 'tool' AND "
                        "tool_name = 'message_agent' AND timestamp >= ? ORDER BY id", (since,)):
        try:
            ack = json.loads(r["content"] or "")
        except ValueError:
            continue
        if isinstance(ack, dict) and ack.get("delivery_id") and not ack.get("error"):
            yield r, ack


def owner_turn_start(db: sqlite3.Connection, row: sqlite3.Row) -> float | None:
    hit = db.execute("SELECT timestamp FROM messages WHERE session_id = ? AND role = 'user' AND id < ? "
                     "ORDER BY id DESC LIMIT 1", (row["session_id"], row["id"])).fetchone()
    return hit["timestamp"] if hit else None


def dispatch_time(db: sqlite3.Connection, row: sqlite3.Row) -> float | None:
    """Use the sender's tool call. Its acknowledgement is often stored after the teammate already started."""
    hit = db.execute("SELECT tool_calls, timestamp FROM messages WHERE session_id=? AND id<? AND role='assistant' "
                     "ORDER BY id DESC LIMIT 1", (row["session_id"], row["id"])).fetchone()
    if hit and row["tool_call_id"]:
        with contextlib.suppress(ValueError, TypeError):
            calls = json.loads(hit["tool_calls"] or "[]")
            if any(isinstance(c, dict) and c.get("id") == row["tool_call_id"] for c in calls):
                return hit["timestamp"]
    return None


def find_delivery(dbs: dict[str, sqlite3.Connection], delivery_id: str, skip: str):
    for name, db in dbs.items():
        if name == skip:
            continue
        hit = db.execute("SELECT id, session_id, timestamp FROM messages WHERE role = 'user' AND "
                         "platform_message_id = ? ORDER BY id LIMIT 1", (f"bot:{delivery_id}",)).fetchone()
        if hit:
            return name, db, hit
    return None, None, None


def measure(days: float) -> list[dict]:
    homes = profiles()
    since = time.time() - days * 86400
    results = []
    with contextlib.ExitStack() as stack:
        dbs = {}
        for name, home in homes.items():
            try:
                dbs[name] = stack.enter_context(contextlib.closing(connect(home)))
            except sqlite3.Error:
                continue
        for sender, db in dbs.items():
            for row, ack in acks(db, since):
                item = {"from": sender, "to": str(ack.get("to") or "?"), "at": time.strftime(
                    "%Y-%m-%d %H:%M", time.localtime(row["timestamp"])), "status": ack.get("status")}
                begun = owner_turn_start(db, row)
                dispatched = dispatch_time(db, row)
                if begun and dispatched is not None and dispatched >= begun:
                    item["decide_s"] = round(dispatched - begun, 1)
                mate, mdb, start = find_delivery(dbs, str(ack["delivery_id"]), sender)
                if start is not None:
                    item["to"] = mate
                    if dispatched is not None and start["timestamp"] >= dispatched:
                        item["deliver_s"] = round(start["timestamp"] - dispatched, 1)
                    rows = turn_after(mdb, start["id"], start["session_id"])
                    done = turn_end(rows)
                    if done:
                        item["work_s"] = round(done - start["timestamp"], 1)
                        item["work"] = split_time(start["timestamp"], rows)
                proc = ack.get("process_id")
                if proc:
                    wake = db.execute("SELECT id, session_id, timestamp FROM messages WHERE role = 'user' AND id > ? "
                                      "AND substr(content, 1, ?) = ? AND instr(content, ?) > 0 ORDER BY id LIMIT 1",
                                      (row["id"], len(WAKE), WAKE, f"Background process {proc}")).fetchone()
                    if wake is not None:
                        if "work_s" in item:
                            item["return_s"] = round(wake["timestamp"] - (start["timestamp"] + item["work_s"]), 1)
                        rows = turn_after(db, wake["id"], wake["session_id"])
                        done = turn_end(rows)
                        if done:
                            item["report_s"] = round(done - wake["timestamp"], 1)
                            item["report"] = split_time(wake["timestamp"], rows)
                        if done and begun and done >= begun:
                            item["total_s"] = round(done - begun, 1)
                results.append(item)
    return results


def summary(rows: list[dict]) -> dict:
    out = {"handoffs": len(rows)}
    for key in ("decide_s", "deliver_s", "work_s", "return_s", "report_s", "total_s"):
        vals = [r[key] for r in rows if isinstance(r.get(key), (int, float))]
        if vals:
            out[key] = {"median": round(statistics.median(vals), 1), "p90": round(sorted(vals)[math.ceil(len(vals) * 0.9) - 1], 1),
                        "n": len(vals)}
    calls = [r["work"]["model_calls"] for r in rows if r.get("work")]
    if calls:
        out["teammate_model_calls_median"] = statistics.median(calls)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=float, default=7)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    rows = measure(a.days)
    if a.json:
        print(json.dumps({"summary": summary(rows), "handoffs": rows}, indent=1))
        return 0
    for r in rows:
        parts = [f"{k[:-2]} {r[k]}s" for k in ("decide_s", "deliver_s", "work_s", "return_s", "report_s", "total_s") if k in r]
        print(f"{r['at']}  {r['from']} -> {r['to']}: " + ", ".join(parts))
    print(json.dumps(summary(rows), indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
