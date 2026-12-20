"""Daily dollar caps for pay-per-use models only (KHA-124, Owner 18 Dec 2026: "the budget should be in dollars and only
where it spends money like in openrouter and so on, not on usage from subscriptions and codex").

A cap is per bot, in dollars per local day. Spend comes from the hub's ledger (spend.py), which is filled every few
minutes, so a cap can be passed by up to one pass's worth of messages. Subscription and local models never count.
"""
from __future__ import annotations

import time
from datetime import datetime

# Paid by subscription or running on this computer: never capped, never counted.
FREE_PROVIDERS = frozenset({"openai-codex", "codex", "ollama", "llamacpp", "custom", "local", "nous", "copilot",
                            "claude-code", "anthropic-oauth", "google-ai-ultra", "google-account"})
# Providers the owner is on a monthly plan for right now (subscriptions.py fills it: Claude while it is signed in with
# Pro/Max and has no API key, since Hermes uses the one name "anthropic" for both).
PLAN_PROVIDERS: set[str] = set()


def pay_per_use(provider: str | None) -> bool:
    name = str(provider or "").lower()
    return bool(name) and name not in FREE_PROVIDERS and name not in PLAN_PROVIDERS


def day_start(now: float | None = None) -> float:
    now = time.time() if now is None else now
    d = datetime.fromtimestamp(now)
    return d.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def spent_today(events: list[dict], now: float | None = None) -> dict[str, float]:
    """Dollars each bot spent on pay-per-use models since local midnight. An event that straddles midnight counts
    only its share after it."""
    start = day_start(now)
    out: dict[str, float] = {}
    for e in events:
        if not pay_per_use(e.get("provider")) or not e.get("cost"):
            continue
        t0, t1 = float(e.get("t0") or 0), float(e.get("t1") or 0)
        if t1 < start:
            continue
        share = 1.0 if t0 >= start or t1 <= t0 else (t1 - start) / (t1 - t0)
        out[e["profile"]] = out.get(e["profile"], 0.0) + float(e["cost"]) * share
    return out


def clean_caps(raw: object) -> dict[str, float]:
    """{profile: dollars} with sane values only (0 < cap <= 1000)."""
    out: dict[str, float] = {}
    if isinstance(raw, dict):
        for k, v in raw.items():
            if isinstance(k, str) and type(v) in (int, float) and 0 < v <= 1000:
                out[k] = round(float(v), 2)
    return out


def blocked(profile: str, provider: str | None, caps: dict[str, float], spent: dict[str, float]) -> str | None:
    """The reason this message must not go, or None. Only pay-per-use models are ever stopped."""
    cap = caps.get(profile)
    if cap is None or not pay_per_use(provider):
        return None
    used = spent.get(profile, 0.0)
    if used < cap:
        return None
    return (f"reached its ${cap:.2f} pay-per-use cap for today (${used:.2f} spent). Raise the cap in Settings, "
            "or move it to a subscription model.")
