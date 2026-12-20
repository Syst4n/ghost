"""expert_research for every bot (KHA-134). The work happens in the hub (hub/groove_hub/expert); this only passes the
question on and brings the checked answer back."""
from __future__ import annotations

import json
import logging
import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)
HERE = Path(__file__).resolve().parent
TOOLSET = "ghost_expert"
TIMEOUT = 400  # the hub answers within 380 s; Hermes gives a tool 420 s
SCHEMA = {
    "name": "expert_research",
    "description": (
        "Research a question the way an expert in that field would: what decides it, real evidence, long-term use, live prices, every claim "
        "checked against its page. Use it for anything where he wants the best option, a recommendation or advice, and always for health, "
        "medicine, money, safety and things to buy. Not for a plain fact, his own files or his log. Takes one to four minutes. It may return "
        "questions to ask him first."),
    "parameters": {"type": "object", "required": ["question"], "properties": {
        "question": {"type": "string", "description": "His whole question, making sense on its own, with everything he said that matters "
                                                      "(budget, size, where, what he has or takes now). Say it when he wants it bought."},
        "answers": {"type": "string", "description": "His answers to the questions this tool returned, in his words."},
        "deep": {"type": "boolean", "description": "True when he asked to go deep or found the last answer too shallow."}}},
}


def _profile() -> str:
    """This bot's profile: the plugin sits in <home>/plugins/ghost-expert, and bots other than the main one in profiles/."""
    home = HERE.parents[1]
    return home.name if home.parent.name == "profiles" else "default"


def expert_research(args: dict | None = None, session_id: str = "", **_: Any) -> str:
    args = args if isinstance(args, dict) else {}
    body = {"actor": _profile(), "command": "expert-research", "value": str(args.get("question") or "")[:1500],
            "answers": str(args.get("answers") or "")[:1500], "deep": args.get("deep") is True, "session": str(session_id or "")}
    req = urllib.request.Request(f"http://127.0.0.1:{os.environ.get('GROOVE_HUB_PORT', '7430')}/api/botctl",
                                 data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            return json.dumps(json.load(res), ensure_ascii=False)
    except urllib.error.HTTPError as exc:
        try:
            reason = json.loads(exc.read().decode("utf-8")).get("error")
        except ValueError:
            reason = None
        return json.dumps({"error": reason or f"The hub said {exc.code}."})
    except (OSError, ValueError) as exc:
        return json.dumps({"error": f"The hub could not be reached ({type(exc).__name__}). Never answer from memory instead."})


def register(ctx) -> None:
    try:  # in plain sight: Hermes hides plugin tools behind tool_search (see ghost-threads)
        import tools.deferral as deferral
        deferral._DIRECT_SURFACE_TOOLSETS = frozenset(deferral._DIRECT_SURFACE_TOOLSETS) | {TOOLSET}
    except Exception:  # noqa: BLE001 - still reachable through tool_search
        log.warning("ghost-expert: expert_research stays behind tool_search", exc_info=True)
    ctx.register_tool(name="expert_research", toolset=TOOLSET, handler=expert_research, description=SCHEMA["description"],
                      schema=SCHEMA, emoji="\U0001f50e")
