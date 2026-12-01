"""Usage for Settings: which models the bots used, how many tokens, and what it cost, from Hermes' own records.

Every Hermes profile keeps a `sessions` table in its state.db with the session's model, token counts and cost
(actual from the provider when known, else Hermes' estimate). The hub only reads it (read-only connection) and adds
it up per model, per bot and per day. A chat with tokens but no cost (Hermes had no price for that model) gets an
estimate from the models.dev price list, marked as estimated. A subscription (ChatGPT/Codex) costs nothing per chat.
"""
from __future__ import annotations

import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import catalog
from .config import profile_home

TIME_COLUMNS = ("started_at", "created_at", "updated_at", "last_active_at", "ended_at")
SUBSCRIPTION = {"openai-codex", "copilot", "claude-code", "nous"}
# Your own endpoints (a local server, or a "custom" base URL such as the ChatGPT one): no public price applies, so only
# a cost Hermes recorded counts.
OWN_ENDPOINT = {"custom", "ollama", "llamacpp", "lmstudio", ""}


def _stamp(value: Any) -> float | None:
    if isinstance(value, (int, float)):
        return float(value) / (1000 if value > 1e12 else 1)
    if isinstance(value, str) and value:
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()
        except ValueError:
            try:
                return float(value)
            except ValueError:
                return None
    return None


def _rows(db: Path, since: float) -> list[dict[str, Any]]:
    if not db.is_file():
        return []
    con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True, timeout=5)
    try:
        con.row_factory = sqlite3.Row
        cols = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
        if "model" not in cols:
            return []
        when = next((c for c in TIME_COLUMNS if c in cols), None)
        rows = [dict(r) for r in con.execute("SELECT * FROM sessions")]
        # Per model inside a chat (Hermes' session_model_usage): one chat that ran GLM 5.3, then 5.3 FlashX, then 5.3
        # Flash showed as one model, the last (Owner, 25 Nov 2026). Older stores without the table keep the chat's total.
        per_model: dict[str, list[dict[str, Any]]] = {}
        if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_model_usage'").fetchone():
            for u in con.execute("SELECT * FROM session_model_usage"):
                per_model.setdefault(str(u["session_id"]), []).append(dict(u))
    finally:
        con.close()
    out = []
    for r in rows:
        sid = str(r.get("id") or r.get("session_id") or "")
        parts = per_model.get(sid)
        if parts:
            for u in parts:
                at = _stamp(u.get("last_seen")) or (_stamp(r.get(when)) if when else None)
                if at is not None and at < since:
                    continue
                out.append({**u, "provider": r.get("provider"), "_at": at, "_sid": sid})
            continue
        at = _stamp(r.get(when)) if when else None
        if at is not None and at < since:
            continue
        r["_at"] = at
        r["_sid"] = sid
        out.append(r)
    return out


def _num(value: Any) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def _cost(r: dict[str, Any], provider: str, model: str, tokens_in: float, tokens_out: float, cached: float) -> tuple[float, bool]:
    """(USD, estimated?) for one session."""
    if provider in SUBSCRIPTION:  # paid monthly; Hermes still estimates a list price for these chats
        return 0.0, False
    actual, guess = r.get("actual_cost_usd"), r.get("estimated_cost_usd")
    if isinstance(actual, (int, float)) and actual > 0:
        return float(actual), False
    if isinstance(guess, (int, float)) and guess > 0:
        return float(guess), True
    if provider in OWN_ENDPOINT or not (tokens_in or tokens_out):
        return 0.0, False
    price = catalog.price(provider, model)
    if not price:
        return 0.0, False
    fresh = max(tokens_in - cached, 0)
    usd = (fresh * price.get("input", 0) + cached * price.get("cache_read", price.get("input", 0))
           + tokens_out * price.get("output", 0)) / 1_000_000
    return usd, True


def summary(team: list[dict[str, str]], days: int = 30, tz_offset_min: int = 0) -> dict[str, Any]:
    """Totals per model, per bot and per day over the last `days` days. `team` is [{profile, name}]."""
    since = time.time() - days * 86400
    models: dict[str, dict[str, Any]] = {}
    bots: dict[str, dict[str, Any]] = {}
    daily: dict[str, dict[str, float]] = {}
    total = {"cost": 0.0, "tokens": 0.0, "sessions": 0, "estimated": False}
    seen: set[tuple[str, Any]] = set()  # a chat counts once, however many models it used
    for member in team:
        profile = member["profile"]
        try:
            rows = _rows(profile_home(profile) / "state.db", since)
        except sqlite3.Error:
            continue
        for r in rows:
            model = str(r.get("model") or "").strip()
            tin, tout = _num(r.get("input_tokens")), _num(r.get("output_tokens")) + _num(r.get("reasoning_tokens"))
            cached = _num(r.get("cache_read_tokens"))
            if not model or not (tin or tout):
                continue
            provider = str(r.get("billing_provider") or r.get("provider") or "")
            cost, estimated = _cost(r, provider, model, tin, tout, cached)
            # per model and provider: a chat can keep its first model's name after the bot moved to another provider
            m = models.setdefault(f"{provider}|{model}", {"model": model, "name": catalog.name(provider, model), "provider": provider,
                                          "cost": 0.0, "input": 0.0, "output": 0.0, "sessions": 0, "bots": [],
                                          "estimated": False, "subscription": provider in SUBSCRIPTION, "_sids": set()})
            m["cost"] += cost
            m["input"] += tin
            m["output"] += tout
            m["_sids"].add((profile, r.get("_sid")))
            m["sessions"] = len(m["_sids"])
            first = (profile, r.get("_sid")) not in seen
            seen.add((profile, r.get("_sid")))
            m["estimated"] = m["estimated"] or estimated
            if member["name"] not in m["bots"]:
                m["bots"].append(member["name"])
            b = bots.setdefault(profile, {"profile": profile, "name": member["name"], "cost": 0.0, "tokens": 0.0, "sessions": 0})
            b["cost"] += cost
            b["tokens"] += tin + tout
            b["sessions"] += 1 if first else 0
            if r["_at"] is not None:
                day = datetime.fromtimestamp(r["_at"] - tz_offset_min * 60, tz=timezone.utc).strftime("%Y-%m-%d")
                d = daily.setdefault(day, {"cost": 0.0, "tokens": 0.0})
                d["cost"] += cost
                d["tokens"] += tin + tout
            total["cost"] += cost
            total["tokens"] += tin + tout
            total["sessions"] += 1 if first else 0
            total["estimated"] = total["estimated"] or estimated
    rnd = lambda v: round(v, 4)  # noqa: E731
    days_out = []
    for i in range(days - 1, -1, -1):
        day = datetime.fromtimestamp(time.time() - tz_offset_min * 60 - i * 86400, tz=timezone.utc).strftime("%Y-%m-%d")
        d = daily.get(day, {"cost": 0.0, "tokens": 0.0})
        days_out.append({"date": day, "cost": rnd(d["cost"]), "tokens": int(d["tokens"])})
    return {
        "days": days,
        "total": {**total, "cost": rnd(total["cost"]), "tokens": int(total["tokens"])},
        "models": sorted(({**{k: v for k, v in m.items() if k != "_sids"}, "cost": rnd(m["cost"]), "input": int(m["input"]),
                           "output": int(m["output"])} for m in models.values()), key=lambda m: (-m["cost"], -(m["input"] + m["output"]))),
        "bots": sorted(({**b, "cost": rnd(b["cost"]), "tokens": int(b["tokens"])} for b in bots.values()),
                       key=lambda b: (-b["cost"], -b["tokens"])),
        "daily": days_out,
    }
