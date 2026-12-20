"""Model subscriptions the bots can run on: ChatGPT (next to it since 2025), Claude and Gemini (Owner, 20 Dec 2026:
"use Claude and Gemini next to the current ChatGPT subscription on all versions and for all users").

Hermes owns every sign-in and keeps the credential in the main profile, which every bot inherits; this module only
drives Hermes' own login in a child process (signin_worker.py) and turns it into something the apps can show:
a link to open, a device code to type, or a field for the code or address the provider hands back. The owner signs in
from Settings on the PC or the phone, never in a chat. Nothing here stores, returns or logs a credential, and an
answer typed into the field goes only to Hermes' stdin.

Which plans (one row each, in this order):
- ChatGPT Plus/Pro: Hermes' `openai-codex`, device code (open a link anywhere, type the code shown).
- Gemini: Hermes' `google-ai-ultra` (the official Google plugin, Hermes 0.23.6 and later). Google lets only the
  Google AI Ultra plan sign in this way; AI Pro owners use a Gemini API key instead (Settings, KEY_PROVIDERS).
  The browser on the PC finishes by itself; on a phone the owner pastes the address the browser ended on.
- Claude Pro/Max: Hermes' `anthropic` sign-in (the code Claude's page shows is pasted here). Anthropic's terms
  (Feb 2026) forbid using a Pro/Max sign-in in other apps; Owner chose to offer it anyway, next to the Claude API key,
  with the risk said on the row (20 Dec 2026). CLAUDE_PLAN = False hides the row again.
"""
from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
from typing import Any, Callable

from .config import HERMES_AGENT, ROOT, profile_home

log = logging.getLogger("groove.subscriptions")

CODEX, CLAUDE, GEMINI = "openai-codex", "anthropic", "google-ai-ultra"

# the owner's choice on the Claude plan sign-in (20 Dec 2026: "API key plus plan sign-in"), see the module note.
CLAUDE_PLAN = True

PLANS: dict[str, dict[str, str]] = {
    CODEX: {"name": "ChatGPT", "plan": "ChatGPT Plus or Pro", "brand": "openai", "flow": "device",
            "help": "Open the link on any device, sign in to ChatGPT and type the code shown here."},
    GEMINI: {"name": "Gemini", "plan": "Google AI Ultra", "brand": "gemini", "flow": "callback",
             "help": "Sign in with Google. On the PC the browser finishes by itself; on a phone, copy the address "
                     "the browser ends on (it won't load) and paste it here. Only the AI Ultra plan works; "
                     "with AI Pro use a Gemini API key below."},
    CLAUDE: {"name": "Claude", "plan": "Claude Pro or Max", "brand": "anthropic", "flow": "code",
             "help": "Open the link, sign in to Claude and paste the code it shows here. Anthropic's terms don't "
                     "allow Pro/Max sign-in in other apps and may restrict the account; an API key is the safe way."},
}

# Used only through a plan sign-in (never pay-per-use): no spend, no daily cap. Claude joins while it's signed in
# with a plan and has no API key (Hermes estimates list prices for both).
ALWAYS_PLAN = frozenset({CODEX, "codex", GEMINI, "google-account"})

SIGNIN_TIMEOUT_S = 15 * 60
STATUS_TTL_S = 60
URL = re.compile(r"https?://[^\s'\"<>]+")
DEVICE_CODE = re.compile(r"^[A-Z0-9]{3,6}(?:-[A-Z0-9]{3,6}){1,2}$")


def shown() -> list[str]:
    return [p for p in PLANS if p != CLAUDE or CLAUDE_PLAN]


def _worker_argv(*args: str) -> tuple[list[str], dict[str, str]]:
    env = {**os.environ, "GROOVE_AUX_AGENT": str(HERMES_AGENT), "HERMES_HOME": str(profile_home("default")),
           "HERMES_DISABLE_LAZY_INSTALLS": "1", "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"}
    return [sys.executable, "-m", "groove_hub.signin_worker", *args], env


def _messages(text: str) -> list[dict]:
    out = []
    for line in text.splitlines():
        if line.startswith("GROOVE_SIGNIN "):
            try:
                out.append(json.loads(line.removeprefix("GROOVE_SIGNIN ")))
            except ValueError:
                continue
    return out


def read_status(providers: list[str], timeout: float = 60) -> dict[str, dict]:
    """{provider: {known, signedIn, plan, label?, expired?}} from Hermes, in a child process. Blocking."""
    argv, env = _worker_argv("status", *providers)
    try:
        proc = subprocess.run(argv, cwd=ROOT / "hub", env=env, capture_output=True, encoding="utf-8", errors="replace",
                              timeout=timeout, stdin=subprocess.DEVNULL,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as exc:  # noqa: BLE001
        log.warning("subscription status unavailable: %s", type(exc).__name__)
        return {}
    for msg in _messages(proc.stdout):
        if isinstance(msg.get("status"), list):
            return {r["provider"]: r for r in msg["status"] if isinstance(r, dict) and r.get("provider")}
    log.warning("subscription status: no answer (exit %s)", proc.returncode)
    return {}


class SignIn:
    """One sign-in running in its own child process, as the apps see it."""

    def __init__(self, provider: str, action: str = "add", on_end: Callable[[SignIn], None] | None = None) -> None:
        self.provider, self.action, self.on_end = provider, action, on_end
        self.state = "starting"  # starting | waiting | done | failed | cancelled
        self.url = self.code = self.ask = self.error = ""
        self.lines: list[str] = []
        self.started = time.time()
        self._code_next = False
        argv, env = _worker_argv(action, provider)
        self.proc = subprocess.Popen(  # noqa: S603 - our own worker on the hub's Python
            argv, cwd=ROOT / "hub", env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            encoding="utf-8", errors="replace", bufsize=1, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        threading.Thread(target=self._read, name=f"signin-{provider}", daemon=True).start()
        timer = threading.Timer(SIGNIN_TIMEOUT_S, self._expire)
        timer.daemon = True
        timer.start()

    @property
    def open(self) -> bool:
        return self.state in ("starting", "waiting")

    def _said(self, line: str) -> None:
        self.lines = (self.lines + [line])[-8:]
        if self._code_next and DEVICE_CODE.match(line.strip()):
            self.code = line.strip()
        self._code_next = "code" in line.lower() and not self.code
        if not self.code and DEVICE_CODE.match(line.strip()):
            self.code = line.strip()
        for url in URL.findall(line):
            url = url.rstrip(".,)")
            host = re.sub(r"^https?://", "", url).split("/")[0].split(":")[0]
            if host in ("127.0.0.1", "localhost") or self.url:
                continue
            self.url = url
        if self.url and self.state == "starting":
            self.state = "waiting"

    def _read(self) -> None:
        assert self.proc.stdout is not None
        for raw in self.proc.stdout:
            line = raw.rstrip("\n")
            if not line.startswith("GROOVE_SIGNIN "):
                continue  # Python warnings and the like; Hermes' own prints come wrapped
            try:
                msg = json.loads(line.removeprefix("GROOVE_SIGNIN "))
            except ValueError:
                continue
            if "say" in msg:
                self._said(str(msg["say"]))
            elif "ask" in msg:
                self.ask = str(msg["ask"])
                self.state = "waiting" if self.state == "starting" else self.state
            elif msg.get("done"):
                self.state = "done"
            elif "error" in msg:
                self.error, self.state = str(msg["error"])[:400], "failed"
        self.proc.wait()
        if self.open:
            self.state = "failed"
            self.error = self.error or (self.lines[-1] if self.lines else "Sign-in stopped.")
        self.ask = ""
        if self.on_end:
            try:
                self.on_end(self)
            except Exception as exc:  # noqa: BLE001
                log.warning("after sign-in: %s", type(exc).__name__)

    def answer(self, text: str) -> bool:
        """Hand the pasted code or address to Hermes (its stdin only)."""
        text = text.strip().replace("\r", "").replace("\n", "")
        if not self.open or not text or self.proc.stdin is None:
            return False
        try:
            self.proc.stdin.write(text + "\n")
            self.proc.stdin.flush()
        except OSError:
            return False
        self.ask = ""
        return True

    def cancel(self, why: str = "cancelled") -> None:
        if not self.open:
            return
        self.state = why
        with _quiet():
            self.proc.kill()

    def _expire(self) -> None:
        if self.open:
            self.error = "The sign-in timed out. Start it again."
            self.cancel("failed")

    def view(self) -> dict[str, Any]:
        return {"state": self.state, "action": self.action, "url": self.url, "code": self.code, "ask": self.ask,
                "error": self.error, "said": self.lines[-1] if self.lines else "", "started": self.started}


class _quiet:
    def __enter__(self) -> None:
        return None

    def __exit__(self, *exc: object) -> bool:
        return True


class Plans:
    """The plan rows the apps show, the running sign-ins, and the status cache."""

    def __init__(self, on_change: Callable[[], None] | None = None) -> None:
        self.on_change = on_change
        self.running: dict[str, SignIn] = {}
        self._status: tuple[float, dict[str, dict]] = (0.0, {})
        self._lock = threading.Lock()

    def status(self, fresh: bool = False) -> dict[str, dict]:
        """Blocking: call from a worker thread."""
        with self._lock:
            at, known = self._status
            if fresh or not known or time.monotonic() - at > STATUS_TTL_S:
                got = read_status(list(PLANS))
                if got or not known:
                    self._status = (time.monotonic(), got)
            return self._status[1]

    def forget_status(self) -> None:
        self._status = (0.0, self._status[1])

    def rows(self, status: dict[str, dict]) -> list[dict]:
        out = []
        for pid in shown():
            st = status.get(pid) or {}
            run = self.running.get(pid)
            out.append({"id": pid, **{k: PLANS[pid][k] for k in ("name", "plan", "brand", "flow", "help")},
                        "known": bool(st.get("known", pid == CODEX)), "signedIn": bool(st.get("signedIn")),
                        "onPlan": bool(st.get("plan")), "expired": bool(st.get("expired")),
                        "account": st.get("label") or "", "signin": run.view() if run else None})
        return out

    def start(self, provider: str, action: str = "add") -> SignIn:
        old = self.running.get(provider)
        if old and old.open:
            if old.action == action:
                return old
            old.cancel()
        run = SignIn(provider, action, on_end=self._ended)
        self.running[provider] = run
        return run

    def _ended(self, run: SignIn) -> None:
        log.info("%s %s for %s: %s", "sign-in" if run.action == "add" else "sign-out", run.state, run.provider,
                 run.error[:120] if run.error else "ok")
        self.forget_status()
        if self.on_change:
            self.on_change()

    def plan_providers(self, status: dict[str, dict], claude_key: bool) -> set[str]:
        """Providers whose turns cost nothing extra right now (a monthly plan): for Usage and the daily caps."""
        out = set(ALWAYS_PLAN)
        if (status.get(CLAUDE) or {}).get("plan") and not claude_key:
            out.add(CLAUDE)
        return out
