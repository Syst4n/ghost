"""Runs one research in its own process: Hermes' models and search are loaded here, never in the hub.

stdin: {question, known, bot, name, deep, ask, config?}. stdout: "GHOST_SAY <json>" lines while it works, then one
"GHOST_RESULT <json>" ({..., usage: {model: [calls, in, out, of in cached]}} or {error}).
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import uuid
from dataclasses import replace
from pathlib import Path

MODEL_TIMEOUT = 240
FIND_TIMEOUT = 45


def _quick(args: dict, ask, call_llm, usage: dict, steps: list, say, on_backup) -> dict:
    """A plain price or fact (quick.py). ChatGPT searches inside its own call; when that can't be had, Hermes' search does."""
    from agent.transports import codex

    from groove_hub.expert import quick, web

    swap = codex._alias_wire_tools

    def built_in(tools, *rest, **more):  # this process only: "web_search" becomes ChatGPT's own search. Hermes does that swap for bots, not for this call
        wire, names = swap(tools, *rest, **more)
        return [{"type": "web_search"} if t.get("name") == "web_search" else t for t in wire or []] or wire, names

    codex._alias_wire_tools = built_in
    tool = {"type": "function", "function": {"name": "web_search", "description": "", "parameters": {"type": "object", "properties": {}}}}

    def find(system: str, question: str) -> str:
        if not on_backup.is_set():
            began = time.monotonic()
            try:
                reply = call_llm(provider="openai-codex", model=quick.MODEL, max_tokens=900, timeout=FIND_TIMEOUT, tools=[tool],
                                 messages=[{"role": "system", "content": system}, {"role": "user", "content": question}],
                                 reasoning_config={"enabled": True, "effort": "medium"})
                used, note = getattr(reply, "usage", None), str(reply.choices[0].message.content or "")
                row = usage.setdefault(quick.MODEL, [0, 0, 0, 0])
                row[0] += 1
                row[1] += int(getattr(used, "prompt_tokens", 0) or 0)
                row[2] += int(getattr(used, "completion_tokens", 0) or 0)
                steps.append(["search", "medium", round(time.monotonic() - began, 1)])
                if quick.urls_in(note):
                    return note
                print("built-in search gave no page", file=sys.stderr)
            except Exception as exc:  # noqa: BLE001 - the other search still can
                print(f"built-in search failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return "\n".join(f"PAGE: {r['url']} {r['title']}: {r['snippet']}" for r in web.search(question)[:quick.PAGES])

    try:
        return quick.run(str(args["question"]), str(args.get("known") or ""), find, ask, time.strftime("%A %d %B %Y"), say=say, keep=Path(args["store"]) if args.get("store") else None)
    except Exception as exc:  # noqa: BLE001 - the bot goes on with its own search
        print(f"quick look-up failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return {"error": f"The quick look-up stopped ({type(exc).__name__}). Search with web_search instead."}


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.auxiliary_client import call_llm

    from groove_hub import backup_model
    from groove_hub.expert import engine, shop
    from groove_hub.expert.packs import Store

    args = json.load(sys.stdin)
    usage: dict[str, list[int]] = {}
    steps: list[list] = []  # [model, effort, seconds, characters in], for finding what is slow
    lock = threading.Lock()
    run_id = f"ghost-expert-{uuid.uuid4().hex}"  # ChatGPT only reuses text it has read before inside one session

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
                         reasoning_config={"enabled": True, "effort": effort}, extra_headers={"session_id": run_id})
        used = getattr(reply, "usage", None)
        with lock:
            row = usage.setdefault(model, [0, 0, 0, 0])
            row[0] += 1
            row[1] += int(getattr(used, "prompt_tokens", 0) or 0)
            row[2] += int(getattr(used, "completion_tokens", 0) or 0)
            row[3] += (cached := int(getattr(getattr(used, "prompt_tokens_details", None), "cached_tokens", 0) or 0))
            steps.append([model, effort, round(time.monotonic() - began, 1), len(system) + len(user),
                          int(getattr(used, "prompt_tokens", 0) or 0), int(getattr(used, "completion_tokens", 0) or 0), cached])
        return str(reply.choices[0].message.content or "")

    if args.get("quick"):
        out("GHOST_RESULT", {**_quick(args, ask, call_llm, usage, steps, lambda text: out("GHOST_SAY", text), on_backup), "usage": usage, "steps": steps})
        return

    base = engine.ALL_STRONG if args.get("config") == "strong" else engine.Config()
    config = replace(base, can_ask=bool(args.get("ask", True)), **(args.get("override") or {}))
    run = engine.Engine(ask, Store(Path(args["store"])), config, name=str(args.get("name") or "the owner"),
                        say=lambda text: out("GHOST_SAY", text), mark=lambda: backup_model.RESEARCH_LINE if on_backup.is_set() else "", shops=shop)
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
