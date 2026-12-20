"""Runs one research in its own process: Hermes' models and search are loaded here, never in the hub.

stdin: {question, known, bot, name, deep, ask, config?}. stdout: "GHOST_SAY <json>" lines while it works, then one
"GHOST_RESULT <json>" ({..., usage: {model: [calls, in, out]}} or {error}).
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
from dataclasses import replace
from pathlib import Path

MODEL_TIMEOUT = 240


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.auxiliary_client import call_llm

    from groove_hub import backup_model
    from groove_hub.expert import engine
    from groove_hub.expert.packs import Store

    args = json.load(sys.stdin)
    usage: dict[str, list[int]] = {}
    steps: list[list] = []  # [model, effort, seconds, characters in], for finding what is slow
    lock = threading.Lock()

    def out(kind: str, value) -> None:
        with lock:
            print(f"{kind} {json.dumps(value)}", flush=True)

    backup = args.get("backup") or {}  # a cheap paid model, only while ChatGPT usage is used up (backup_model.py)
    on_backup = threading.Event()
    if backup.get("now"):
        on_backup.set()

    def ask(model: str, system: str, user: str, effort: str, max_tokens: int) -> str:
        if not on_backup.is_set():
            try:
                return call(args.get("provider") or "openai-codex", model, system, user, effort, max_tokens)
            except Exception as exc:  # noqa: BLE001
                if not backup or not backup_model.USED_UP.search(str(exc)):
                    raise
                on_backup.set()  # it ran out halfway: the rest goes to the backup
        return call(backup["provider"], backup["model"], system, user, effort, max_tokens)

    def call(provider: str, model: str, system: str, user: str, effort: str, max_tokens: int) -> str:
        began = time.monotonic()
        reply = call_llm(provider=provider, model=model, max_tokens=max_tokens, timeout=MODEL_TIMEOUT,
                         messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
                         reasoning_config={"enabled": True, "effort": effort})
        used = getattr(reply, "usage", None)
        with lock:
            row = usage.setdefault(model, [0, 0, 0])
            row[0] += 1
            row[1] += int(getattr(used, "prompt_tokens", 0) or 0)
            row[2] += int(getattr(used, "completion_tokens", 0) or 0)
            steps.append([model, effort, round(time.monotonic() - began, 1), len(system) + len(user)])
        return str(reply.choices[0].message.content or "")

    base = engine.ALL_STRONG if args.get("config") == "strong" else engine.Config()
    config = replace(base, can_ask=bool(args.get("ask", True)), **(args.get("override") or {}))
    run = engine.Engine(ask, Store(Path(args["store"])), config, name=str(args.get("name") or "the owner"),
                        say=lambda text: out("GHOST_SAY", text), mark=lambda: backup_model.RESEARCH_LINE if on_backup.is_set() else "")
    try:
        result = run.run(str(args["question"]), str(args.get("known") or ""), str(args.get("bot") or "an assistant"), bool(args.get("deep")))
    except engine.ResearchError as exc:
        result = {"error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - the bot gets the reason, the log gets the rest
        print(f"research failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        result = {"error": f"The research stopped ({type(exc).__name__})."}
    out("GHOST_RESULT", {**result, "usage": usage, "steps": steps})


if __name__ == "__main__":
    main()
