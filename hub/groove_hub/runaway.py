"""Runaway guard: stops a bot's turn that is stuck or looping, so a local model doesn't keep the GPU busy and a
paid model doesn't keep spending on a glitch (Owner, 2026-11-20).

It watches the live events of every bot (the same stream the apps get) and stops a turn with Hermes'
`session.interrupt` when one of these holds:

- the turn has run longer than `maxMinutes` (default 25),
- nothing at all has happened in it for `idleMinutes` (default 6): no text, no tool, no step,
- the bot called the same tool with the same input `repeat` times in a row (default 5), or twice that in one turn,
- the turn used more than `maxTools` tool calls (default 80),
- the reply keeps repeating the same chunk of text (a model stuck in a loop), or passed 60,000 characters.

After a stop it frees a local model's GPU right away, tells Owner in the app (a banner), and keeps the last 40
stops for Settings. A bot Owner is driving through Take over is never stopped for being idle, and time a bot spends
waiting for Owner's answer (a question, an approval, a sign-in) doesn't count, up to `WAIT_LIMIT_S` (KHA-166).
Settings live in hub-state.json under "runaway"; the app edits them with /api/runaway.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import time
from collections import Counter, deque
from dataclasses import dataclass, field
from typing import Awaitable, Callable

log = logging.getLogger("groove.runaway")

DEFAULTS = {"enabled": True, "maxMinutes": 25, "idleMinutes": 6, "repeat": 5, "maxTools": 80}
MAX_TEXT = 60_000
CHECK_EVERY_S = 20
LOG_SIZE = 40
WAIT_LIMIT_S = 60 * 60  # an unanswered card doesn't hold a turn open for ever


@dataclass
class Turn:
    started: float
    last: float
    session_id: str | None = None
    generation: int | None = None
    tools: int = 0
    calls: Counter = field(default_factory=Counter)
    last_call: str = ""
    streak: int = 0
    text: list[str] = field(default_factory=list)
    chars: int = 0
    stopping: bool = False
    asking: bool = False  # a question of its own is on screen
    waited: float = 0.0
    checked: float = 0.0


def _repeating(tail: str) -> bool:
    """True when the last ~1,500 characters are one short chunk over and over ("the the the", a list re-sent)."""
    if len(tail) < 1500:
        return False
    tail = tail[-1500:]
    for size in (8, 16, 24, 40, 64, 100, 160, 250):
        chunk = tail[-size:]
        if chunk.strip() and tail.count(chunk) >= max(6, 1500 // size // 2):
            return True
    return False


class RunawayGuard:
    def __init__(self, state, stop: Callable[[str, str | None, int | None], Awaitable[None]],
                 tell: Callable[[str, str], Awaitable[None]], free_gpu: Callable[[str], Awaitable[None]],
                 driving: Callable[[str], bool] = lambda _p: False,
                 waiting: Callable[[str, str | None], bool] = lambda _p, _s: False) -> None:
        self.state = state
        self.stop = stop
        self.tell = tell
        self.free_gpu = free_gpu
        self.driving = driving
        self.waiting = waiting  # (profile, session): a card of the hub's holds this turn
        self.turns: dict[str, Turn] = {}
        self.sessions: dict[str, tuple[str | None, int | None]] = {}
        self.log: deque[dict] = deque(self.state.get("runawayLog", [])[-LOG_SIZE:], maxlen=LOG_SIZE)
        self.task: asyncio.Task | None = None

    # ------------------------------------------------------------------ settings
    def settings(self) -> dict:
        saved = self.state.get("runaway") or {}
        return {**DEFAULTS, **{k: saved[k] for k in DEFAULTS if k in saved}}

    def save_settings(self, changes: dict) -> dict:
        current = self.settings()
        for key, value in (changes or {}).items():
            if key == "enabled":
                current[key] = bool(value)
            elif key in DEFAULTS:
                with contextlib.suppress(TypeError, ValueError):
                    current[key] = max(1, min(int(value), 600))
        self.state.set("runaway", current)
        return current

    def view(self) -> dict:
        now = time.time()
        return {"settings": self.settings(), "log": list(self.log)[::-1],
                "running": {p: {"minutes": round((now - t.started) / 60, 1), "tools": t.tools} for p, t in self.turns.items()}}

    # ------------------------------------------------------------------ events
    def on_event(self, profile: str, event: dict) -> None:
        kind = event.get("type")
        payload = event.get("payload") if isinstance(event.get("payload"), dict) else event
        sid = event.get("session_id") or payload.get("session_id")
        now = time.time()
        if kind == "session.info":
            gen = payload.get("execution_generation")
            self.sessions[profile] = (sid or self.sessions.get(profile, (None, None))[0], gen if isinstance(gen, int) else None)
            turn = self.turns.get(profile)
            if turn and isinstance(gen, int):
                turn.generation = gen
            return
        if kind == "message.start":
            known = self.sessions.get(profile, (None, None))
            self.turns[profile] = Turn(started=now, last=now, session_id=sid or known[0], generation=known[1])
            return
        if kind == "message.complete":
            self.turns.pop(profile, None)
            return
        turn = self.turns.get(profile)
        if not turn:
            return
        turn.last = now
        if sid and not turn.session_id:
            turn.session_id = sid
        if kind == "clarify.request":
            turn.asking = True
        elif kind in ("clarify.settled", "tool.complete", "tool.start", "message.delta") and (
                not sid or not turn.session_id or sid == turn.session_id):
            turn.asking = False
        if kind == "tool.start":
            turn.tools += 1
            name = str(payload.get("tool_name") or payload.get("name") or "tool")
            args = payload.get("args") if payload.get("args") is not None else {}
            key = name + ":" + hashlib.sha1(json.dumps(args, sort_keys=True, default=str).encode()).hexdigest()[:12]
            turn.calls[key] += 1
            turn.streak = turn.streak + 1 if key == turn.last_call else 1
            turn.last_call = key
        elif kind == "message.delta":
            text = payload.get("text") if isinstance(payload.get("text"), str) else payload.get("delta")
            if isinstance(text, str) and text:
                turn.chars += len(text)
                turn.text.append(text)
                if sum(len(t) for t in turn.text) > 4000:
                    joined = "".join(turn.text)[-2000:]
                    turn.text = [joined]

    def on_request(self, profile: str, frame: dict) -> bool:
        """A question Hermes sends as a request instead of an event. Only noted here: the apps answer it."""
        turn = self.turns.get(profile)
        if turn and isinstance(frame, dict) and frame.get("id") is not None:
            turn.asking = True
        return False

    # ------------------------------------------------------------------ checks
    def _pause(self, profile: str, turn: Turn, now: float) -> None:
        """While the turn waits for Owner, its clocks stand still."""
        since, turn.checked = now - (turn.checked or now), now
        if not (turn.asking or self.waiting(profile, turn.session_id)) or turn.waited > WAIT_LIMIT_S:
            return
        turn.waited += since
        turn.started = min(now, turn.started + since)
        turn.last = now

    def reason(self, profile: str, turn: Turn, now: float) -> str | None:
        s = self.settings()
        minutes = (now - turn.started) / 60
        if minutes > s["maxMinutes"]:
            return f"it was still working after {int(minutes)} minutes (limit {s['maxMinutes']})"
        if (now - turn.last) / 60 > s["idleMinutes"] and not self.driving(profile):
            return f"nothing happened for {s['idleMinutes']} minutes, so it looked stuck"
        # The same tool with the same input: in a row (a loop), or twice the limit in one reply.
        if turn.streak >= s["repeat"] or (turn.calls and max(turn.calls.values()) >= s["repeat"] * 2):
            name = (turn.last_call if turn.streak >= s["repeat"] else turn.calls.most_common(1)[0][0]).split(":", 1)[0]
            return f"it kept repeating the same step ({name}) with the same input, so it looked stuck in a loop"
        if turn.tools > s["maxTools"]:
            return f"it used {turn.tools} tool steps in one reply (limit {s['maxTools']})"
        if turn.chars > MAX_TEXT:
            return "its reply went past 60,000 characters"
        if _repeating("".join(turn.text)):
            return "its reply kept repeating the same words"
        return None

    async def check(self) -> None:
        if not self.settings()["enabled"]:
            return
        now = time.time()
        for profile, turn in list(self.turns.items()):
            if turn.stopping:
                if now - turn.last > 120:  # Hermes never confirmed: forget it, the next turn starts fresh
                    self.turns.pop(profile, None)
                continue
            self._pause(profile, turn, now)
            why = self.reason(profile, turn, now)
            if why:
                turn.stopping = True
                turn.last = now
                await self._stop(profile, turn, why)

    async def _stop(self, profile: str, turn: Turn, why: str) -> None:
        entry = {"profile": profile, "at": time.time(), "why": why, "minutes": round((time.time() - turn.started) / 60, 1),
                 "tools": turn.tools, "stopped": False}
        try:
            await self.stop(profile, turn.session_id, turn.generation)
            entry["stopped"] = True
        except Exception as exc:  # noqa: BLE001
            entry["error"] = str(exc)[:200]
        with contextlib.suppress(Exception):
            await self.free_gpu(profile)
        self.log.append(entry)
        self.state.set("runawayLog", list(self.log))
        log.warning("runaway guard stopped %s: %s (%s)", profile, why, entry.get("error", "ok"))
        with contextlib.suppress(Exception):
            await self.tell(profile, f"I stopped this reply because {why}. Nothing else was changed. Ask again if you still need it."
                            if entry["stopped"] else f"This reply looks stuck ({why}), and stopping it failed: {entry.get('error')}. Tap Stop.")

    def start(self) -> None:
        async def loop() -> None:
            while True:
                await asyncio.sleep(CHECK_EVERY_S)
                with contextlib.suppress(Exception):
                    await self.check()
        self.task = asyncio.get_running_loop().create_task(loop(), name="runaway-guard")
