"""Run Hermes' tool-free inference without importing Hermes' bootstrap in the hub."""
from __future__ import annotations

import json
import os
import sys


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    from agent.auxiliary_client import call_llm

    args = json.load(sys.stdin)
    picked = {k: args[k] for k in ("provider", "model") if args.get(k)}  # an LLM workflow step's own model (KHA-84)
    if picked.get("provider") == "llamacpp":
        picked["provider"] = "custom"
    reply = call_llm(
        **picked,
        task=args.get("task"),  # "title_generation": Hermes' small model for titles (KHA-75)
        messages=[{"role": "system", "content": args["system"]}, {"role": "user", "content": args["user"]}],
        max_tokens=args["max_tokens"],
        timeout=args["timeout"],
    )
    print("GROOVE_AUX_RESULT " + json.dumps(str(reply.choices[0].message.content or "")))


if __name__ == "__main__":
    main()
