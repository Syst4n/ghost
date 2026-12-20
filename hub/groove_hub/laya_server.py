"""The router's local decision model (KHA-124): Laya's English encoder, served on 127.0.0.1 for the hub.

Runs in its own venv (~/GhostHermes/laya-venv, launch agent bot.groove.laya), never in the hub's or the bots' Python,
so torch and transformers stay out of them. One endpoint: POST /decide {state, questions} -> Laya's answers.
The model loads and warms up once at start, so a pick takes about 60 to 150 ms on the Mac (MPS).
"""
from __future__ import annotations

import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock

os.environ.setdefault("USE_TF", "0")
# 7432 on Windows (the web relay has 7431); keep in step with team_router.LAYA_PORT.
PORT = int(os.environ.get("GHOST_LAYA_PORT") or (7432 if sys.platform == "win32" else 7431))
MODEL = os.environ.get("GHOST_LAYA_MODEL", "convaiinnovations/laya")
MAX_STATE = 4000

AGENT = None
LOCK = Lock()  # one forward pass at a time: the model is not safe to share across threads


def load() -> None:
    global AGENT
    import laya

    started = time.time()
    AGENT = laya.Agent(MODEL) if MODEL != "default" else laya.Agent()
    AGENT.predict("hello", {"x": {"type": "choice", "instructions": "warm up", "criteria": {"a": "a", "b": "b"}}})
    print(f"laya ready in {time.time() - started:.1f}s", flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:  # quiet: the hub logs the picks
        return

    def _send(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802 - http.server API
        self._send(200 if AGENT else 503, {"ready": AGENT is not None, "model": MODEL})

    def do_POST(self) -> None:  # noqa: N802 - http.server API
        if self.path != "/decide" or AGENT is None:
            self._send(404 if AGENT else 503, {"error": "not ready" if AGENT is None else "unknown path"})
            return
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            state, questions = str(body.get("state") or "")[:MAX_STATE], body.get("questions")
            if not state or not isinstance(questions, dict) or not questions:
                self._send(400, {"error": "state and questions are required"})
                return
            started = time.time()
            with LOCK:
                out = AGENT.predict(state, questions)
            self._send(200, {"answers": out.get("answers", {}), "ms": round((time.time() - started) * 1000)})
        except Exception as exc:  # noqa: BLE001 - the hub falls back to its rules on any error
            self._send(500, {"error": str(exc)[:300]})


def main() -> int:
    load()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
