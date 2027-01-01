"""Usage for Settings and the top meter: which models the bots used, how many tokens, and what it cost.

Every Hermes profile keeps running totals in its state.db: per chat, model and task in `session_model_usage`, and per
chat in `sessions` (the main loop only; auxiliary calls such as compression or titles are only in the per-model rows).
`totals()` reads them read-only; `spend.Ledger` turns their growth into dated events; `summary()` adds the events of a
window up per model, per bot and per day. OpenRouter money is OpenRouter's own billed count, shared out over the
estimates (spend.Bill); other paid providers keep Hermes' estimate, or a models.dev price when Hermes had none, marked
estimated. A subscription (ChatGPT/Codex) costs nothing per chat.

Before 8 Dec 2026 the hub added the running totals straight up, so a chat's whole cost landed on the day it was last
used and 7, 30 and 90 days showed nearly the same dollars, all above OpenRouter's bill (Owner: different numbers all
across the app). The window now runs from local midnight `days - 1` days ago to now, so the days add up to the total.
"""
from __future__ import annotations

import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from . import catalog, plan_samples, spend
from .config import profile_home

# Mutable on purpose: subscriptions.py adds "anthropic" while Claude runs on a Pro/Max sign-in without an API key.
SUBSCRIPTION = {"openai-codex", "copilot", "claude-code", "nous", "google-ai-ultra", "google-account"}
# Your own endpoints (a local server, or a "custom" base URL such as the ChatGPT one): no public price applies, so only
# a cost Hermes recorded counts.
OWN_ENDPOINT = {"custom", "ollama", "llamacpp", "lmstudio", ""}
REST = "~rest"  # a chat's own total minus its per-model rows (old stores, or calls Hermes didn't split by model)
UNRECORDED = "Not in the bots' records"
SESSION_COLUMNS = ("id", "model", "billing_provider", "started_at", "ended_at", "last_activity_at", "input_tokens",
                   "output_tokens", "reasoning_tokens", "cache_read_tokens", "estimated_cost_usd", "actual_cost_usd")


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


def _num(value: Any) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def _cost(r: dict[str, Any], provider: str, model: str, tokens_in: float, tokens_out: float, cached: float) -> tuple[float, bool]:
    """(USD, estimated?) for one running total."""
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


def _total(profile: str, sid: str, model: str, provider: str, task: str, r: dict[str, Any],
           first: float | None, last: float | None) -> dict[str, Any]:
    tin = _num(r.get("input_tokens"))
    tout = _num(r.get("output_tokens")) + _num(r.get("reasoning_tokens"))
    cost, est = _cost(r, provider, model, tin, tout, _num(r.get("cache_read_tokens")))
    return {"profile": profile, "sid": sid, "model": model, "provider": provider, "task": task, "tin": tin,
            "tout": tout, "cost": cost, "est": est, "first": first, "last": last}


def totals(profile: str, db: Path) -> list[dict[str, Any]]:
    """Every running total in one bot's Hermes records, read-only: one per chat, model, provider and task, plus the
    part of a chat's own total its per-model rows don't cover."""
    if not db.is_file():
        return []
    con = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    try:
        con.row_factory = sqlite3.Row
        have = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
        if "model" not in have:
            return []
        # Named columns only: `SELECT *` also read every chat's system prompt (tens of KB each) on each pass.
        cols = [c for c in SESSION_COLUMNS if c in have] + (["session_id"] if "id" not in have and "session_id" in have else [])
        sessions = [dict(r) for r in con.execute(f"SELECT {', '.join(cols)} FROM sessions")]
        parts: dict[str, list[dict[str, Any]]] = {}
        if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_model_usage'").fetchone():
            for u in con.execute("SELECT * FROM session_model_usage"):
                parts.setdefault(str(u["session_id"]), []).append(dict(u))
    finally:
        con.close()
    out: list[dict[str, Any]] = []
    for s in sessions:
        sid = str(s.get("id") or s.get("session_id") or "")
        started = _stamp(s.get("started_at"))
        times = [t for t in (_stamp(s.get("last_activity_at")), _stamp(s.get("ended_at")), started) if t]
        s_last = max(times) if times else None
        session_provider = str(s.get("billing_provider") or "")
        rows = parts.get(sid, [])
        main_in = main_out = main_cost = 0.0
        for u in rows:
            model = str(u.get("model") or "").strip() or str(s.get("model") or "").strip()
            provider = str(u.get("billing_provider") or session_provider)
            t = _total(profile, sid, model, provider, str(u.get("task") or ""), u,
                       _stamp(u.get("first_seen")) or started, _stamp(u.get("last_seen")) or s_last)
            out.append(t)
            if not u.get("task"):
                main_in, main_out, main_cost = main_in + t["tin"], main_out + t["tout"], main_cost + t["cost"]
        model = str(s.get("model") or "").strip()
        if model:
            whole = _total(profile, sid, model, session_provider, REST, s, started, s_last)
            rest_in, rest_out = max(whole["tin"] - main_in, 0.0), max(whole["tout"] - main_out, 0.0)
            rest_cost = max(whole["cost"] - main_cost, 0.0)
            if rest_in > 0.5 or rest_out > 0.5 or rest_cost > 1e-9:
                out.append({**whole, "tin": rest_in, "tout": rest_out, "cost": rest_cost})
    return [t for t in out if t["model"] and (t["tin"] or t["tout"] or t["cost"])]


def record(team: Iterable[dict[str, str]], ledger: spend.Ledger) -> int:
    """Read every bot's running totals and keep their growth in the ledger. Returns how many events were added."""
    found: list[dict[str, Any]] = []
    for member in team:
        try:
            found += totals(member["profile"], profile_home(member["profile"]) / "state.db")
        except sqlite3.Error:
            continue  # a bot whose store is busy or damaged: its growth is picked up next pass
    return ledger.record(found)


def window(days: int, tz_offset_min: int, now: float) -> float:
    """Start of the window: local midnight `days - 1` days ago (tz as JS getTimezoneOffset)."""
    local = now - tz_offset_min * 60
    return (local - local % 86400) - (days - 1) * 86400 + tz_offset_min * 60


def summary(team: list[dict[str, str]], days: int = 30, tz_offset_min: int = 0, *, ledger: spend.Ledger,
            billed_key: str = "", now: float | None = None) -> dict[str, Any]:
    """Totals per model, per bot and per day from local midnight `days - 1` days ago to now. `team` is
    [{profile, name}] (names for the bot rows; bots no longer on the team keep their profile name)."""
    now = time.time() if now is None else now
    start = window(days, tz_offset_min, now)
    names = {m["profile"]: m["name"] for m in team}
    points = ledger.billed(billed_key) if billed_key else []
    bill = spend.Bill(points, ledger.openrouter_events()) if points else None

    daily = [{"cost": 0.0, "tokens": 0.0, "byBot": {}} for _ in range(days)]
    models: dict[str, dict[str, Any]] = {}
    bots: dict[str, dict[str, Any]] = {}
    chats: set[tuple[str, str]] = set()
    total = {"cost": 0.0, "tokens": 0.0}
    estimated = {"other": False, "openrouter": False}

    def spread(a: float, b: float, money: float, tin: float, tout: float, add: Any) -> None:
        """Share an amount over [a, b] out into the window's days (all of it at b for an instant)."""
        if b <= a:
            spans = [(b, 1.0)] if start <= b <= now + 1 else []
        else:
            lo, hi = max(a, start), min(b, now + 1)
            first, last = int((lo - start) // 86400), int((hi - start - 1e-6) // 86400)
            spans = [(start + d * 86400, spend._overlap(lo, hi, start + d * 86400, start + (d + 1) * 86400) / (b - a))
                     for d in range(max(first, 0), min(last, days - 1) + 1)] if hi > lo else []
        for at, frac in spans:
            if frac <= 0:
                continue
            d = min(max(int((at - start) // 86400), 0), days - 1)
            daily[d]["cost"] += money * frac
            daily[d]["tokens"] += (tin + tout) * frac
            part = daily[d]["byBot"].setdefault(profile, {"cost": 0.0, "tokens": 0.0})
            part["tokens"] += (tin + tout) * frac
            part["cost"] += money * frac
            add(money * frac, tin * frac, tout * frac)

    for e in ledger.events(start):
        provider, model, profile = e["provider"], e["model"], e["profile"]
        if provider == spend.OPENROUTER and bill:
            pieces = bill.pieces(e["t0"], e["t1"])
        else:
            pieces = [(e["t0"], e["t1"], 1.0, 1.0)]
        key = f"{provider}|{model}"
        m = models.get(key)
        b = bots.get(profile)
        got = {"cost": 0.0, "tin": 0.0, "tout": 0.0}

        def add(money: float, tin: float, tout: float) -> None:
            got["cost"] += money
            got["tin"] += tin
            got["tout"] += tout
        for a, z, share, scale in pieces:
            spread(a, z, e["cost"] * share * scale, e["tin"] * share, e["tout"] * share, add)
        if not (got["tin"] or got["tout"] or got["cost"]):
            continue
        if m is None:
            m = models[key] = {"model": model, "name": catalog.name(provider, model), "provider": provider, "cost": 0.0,
                               "input": 0.0, "output": 0.0, "bots": [], "estimated": False,
                               "subscription": provider in SUBSCRIPTION, "_chats": set()}
        if b is None:
            b = bots[profile] = {"profile": profile, "name": names.get(profile, profile), "cost": 0.0, "tokens": 0.0,
                                 "_chats": set()}
        m["cost"] += got["cost"]
        m["input"] += got["tin"]
        m["output"] += got["tout"]
        m["_chats"].add((profile, e["sid"]))
        if b["name"] not in m["bots"]:
            m["bots"].append(b["name"])
        b["cost"] += got["cost"]
        b["tokens"] += got["tin"] + got["tout"]
        b["_chats"].add(e["sid"])
        chats.add((profile, e["sid"]))
        total["cost"] += got["cost"]
        total["tokens"] += got["tin"] + got["tout"]
        if got["cost"] > 0:
            if provider == spend.OPENROUTER and bill:
                estimated["openrouter"] = True  # decided below for the whole window
            elif e["est"]:
                m["estimated"] = estimated["other"] = True

    # Billed money no bot's record stands for (a deleted chat, a call Hermes didn't keep).
    if bill:
        unrec = {"cost": 0.0}

        def add_unrec(money: float, _tin: float, _tout: float) -> None:
            unrec["cost"] += money
        for a, z, money in bill.extra:
            spread(a, z, money, 0.0, 0.0, add_unrec)
        if unrec["cost"] > 1e-6:
            models[f"{spend.OPENROUTER}|"] = {"model": "", "name": UNRECORDED, "provider": spend.OPENROUTER,
                                             "cost": unrec["cost"], "input": 0.0, "output": 0.0, "bots": [],
                                             "estimated": False, "subscription": False, "_chats": set()}
            total["cost"] += unrec["cost"]

    exact = bool(bill and bill.exact(start, now))
    or_estimated = estimated["openrouter"] and not exact if bill else False
    for m in models.values():
        if m["provider"] == spend.OPENROUTER and bill:
            m["estimated"] = or_estimated and m["cost"] > 0
    rnd = lambda v: round(v, 4)  # noqa: E731
    days_out = []
    for i in range(days):
        day = datetime.fromtimestamp(start + i * 86400 - tz_offset_min * 60 + 43200, tz=timezone.utc).strftime("%Y-%m-%d")
        days_out.append({"date": day, "cost": rnd(daily[i]["cost"]), "tokens": int(daily[i]["tokens"]), "byBot": daily[i]["byBot"]})
    return {
        "days": days,
        "since": start,
        "billed": {"source": "openrouter" if bill else "records", "exact": exact},
        "total": {"cost": rnd(total["cost"]), "tokens": int(total["tokens"]), "sessions": len(chats),
                  "estimated": bool(estimated["other"] or or_estimated)},
        "models": sorted(({**{k: v for k, v in m.items() if k != "_chats"}, "sessions": len(m["_chats"]),
                           "cost": rnd(m["cost"]), "input": int(m["input"]), "output": int(m["output"])}
                          for m in models.values()), key=lambda m: (-m["cost"], -(m["input"] + m["output"]))),
        "bots": sorted(({**{k: v for k, v in b.items() if k != "_chats"}, "sessions": len(b["_chats"]),
                         "cost": rnd(b["cost"]), "tokens": int(b["tokens"])} for b in bots.values()),
                       key=lambda b: (-b["cost"], -b["tokens"])),
        "daily": days_out,
    }


def plan_tokens(subscription: dict, ledger: spend.Ledger, now: float, others=None, samples=None, quick=None) -> dict:
    """Token mix during each reported window, independent of the account quota percentage. others(start, end): what Codex itself used.
    samples(): earlier readings of the percentage, for what was used outside (`outsidePercent`, plan_samples.py); quick: `others` without looking for new files."""
    windows = [dict(w) for w in subscription.get("windows") or []]
    spans = {"session": 18000, "weekly": 604800}
    events = [e for e in ledger.events(now - 604800) if e["provider"] == "openai-codex"]

    def bots(start: float, until: float) -> dict[str, float]:
        counts: dict[str, float] = {}
        for e in events:
            a, b = e["t0"], e["t1"]
            frac = spend._overlap(a, b, start, until) / (b - a) if b > a else float(start <= b <= until)
            if frac > 0:
                counts[e["profile"]] = counts.get(e["profile"], 0) + (e["tin"] + e["tout"]) * frac
        return counts

    for w in windows:
        seconds = spans.get(str(w.get("label")).lower())
        end = w.get("resetAt")
        if not seconds or not end or not end - seconds <= now < end:
            continue
        start = end - seconds
        counts = bots(start, now)
        w["botTokens"] = {k: round(v) for k, v in counts.items() if v > 0}
        if others and (rest := others(start, now)) > 0:
            w["otherTokens"] = round(rest)
        if samples and isinstance(w.get("usedPercent"), (int, float)):
            rows = samples()
            # Only the times the percentage went up are asked for, so a busy week stays quick.
            here = lambda a, b: sum(bots(a, b).values()) + ((quick or others)(a, b) if others else 0)  # noqa: E731
            if (share := plan_samples.outside(rows, seconds, end, w["usedPercent"], now, here)) >= 0.5:
                w["outsidePercent"] = round(share, 1)
    return {**subscription, "windows": windows}
