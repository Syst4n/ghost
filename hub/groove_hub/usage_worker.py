"""Read Hermes' account-usage snapshot (the ChatGPT/Codex subscription windows, etc.) in a child process.

Runs like aux_worker: the hub starts it with Hermes' agent on the path and HERMES_HOME set, so Hermes resolves
the provider's own credentials. It only reads (read_only), never rotates a credential, and prints one JSON line.
Real numbers only: when nothing is available it says so rather than inventing a figure.
"""
from __future__ import annotations

import json
import os
import sys


def _window(w) -> dict:
    reset = None
    at = getattr(w, "reset_at", None)
    if at is not None:
        try:
            reset = at.timestamp()
        except Exception:  # noqa: BLE001
            reset = None
    return {
        "label": getattr(w, "label", ""),
        "usedPercent": getattr(w, "used_percent", None),
        "resetAt": reset,
        "detail": getattr(w, "detail", None),
        "scope": getattr(w, "scope", "account"),
    }


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.account_usage import fetch_account_usage

    provider = os.environ.get("GROOVE_USAGE_PROVIDER", "openai-codex")
    out: dict = {"available": False, "provider": provider}
    try:
        snap = fetch_account_usage(provider, read_only=True)
    except Exception as exc:  # noqa: BLE001
        print("GROOVE_USAGE_RESULT " + json.dumps({**out, "reason": f"{type(exc).__name__}"}))
        return
    if snap is None:
        out["reason"] = "no snapshot"
    elif getattr(snap, "unavailable_reason", None):
        out["reason"] = str(snap.unavailable_reason)
    else:
        windows = [_window(w) for w in (snap.windows or ())]
        windows = [w for w in windows if w["usedPercent"] is not None or w["resetAt"] is not None]
        if windows:
            out = {
                "available": True, "provider": snap.provider, "plan": getattr(snap, "plan", None),
                "title": getattr(snap, "title", "Account limits"), "windows": windows,
                "fetchedAt": snap.fetched_at.timestamp() if getattr(snap, "fetched_at", None) else None,
            }
        else:
            out["reason"] = "no usage windows"
    print("GROOVE_USAGE_RESULT " + json.dumps(out))


if __name__ == "__main__":
    main()
