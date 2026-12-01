"""Local models on this PC, all through Ollama (one runner, no llama.cpp).

- A model loads on the first message and stays loaded while it is used. After its last turn it is kept
  for HOLD (30 minutes by default, GROOVE_LOCAL_HOLD) and then Ollama frees the GPU.
- Unload frees the GPU now (for games); the next message loads the model again.
- Two bots on two local models: before a turn starts, the hub checks that the model fits in the GPU next
  to what is already loaded. Idle models are unloaded to make room. If the other model is busy answering,
  the new turn waits for it, so two big models never fight for the GPU and spill onto the CPU.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import urllib.request
from typing import Callable

from .config import OLLAMA_URL

log = logging.getLogger("groove.local")

HOLD = os.environ.get("GROOVE_LOCAL_HOLD", "30m")
HEADROOM = 0.92  # leave room for the desktop, the browser and the context cache
WAIT_LIMIT_S = 900


def _post(path: str, body: dict, timeout: float = 120) -> dict:
    request = urllib.request.Request(f"{OLLAMA_URL}{path}", method="POST", headers={"Content-Type": "application/json"},
                                     data=json.dumps(body).encode())
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - loopback only
        raw = response.read().decode("utf-8") or "{}"
    return json.loads(raw.splitlines()[-1])


def _get(path: str, timeout: float = 3) -> dict:
    with urllib.request.urlopen(f"{OLLAMA_URL}{path}", timeout=timeout) as response:  # noqa: S310 - loopback only
        return json.loads(response.read().decode("utf-8"))


def base(name: str) -> str:
    return name.removesuffix(":latest")


def loaded() -> list[dict]:
    """Models in memory now: name, bytes on the GPU, total bytes, and when Ollama will free them."""
    try:
        rows = _get("/api/ps").get("models", [])
    except Exception:  # noqa: BLE001 - Ollama not running
        return []
    return [{"name": base(m.get("name", "")), "sizeVram": int(m.get("size_vram") or 0), "size": int(m.get("size") or 0),
             "expiresAt": m.get("expires_at")} for m in rows]


def _disk_size(model: str) -> int:
    try:
        for m in _get("/api/tags").get("models", []):
            if base(m.get("name", "")) == base(model):
                return int(m.get("size") or 0)
    except Exception:  # noqa: BLE001
        pass
    return 0


def keep(model: str, hold: str = HOLD) -> None:
    """Load the model if needed and (re)start its idle timer. Sends no prompt, so nothing is generated."""
    _post("/api/generate", {"model": model, "keep_alive": hold, "stream": False}, timeout=180)


def unload(model: str) -> None:
    _post("/api/generate", {"model": model, "keep_alive": 0, "stream": False}, timeout=30)


class LocalModels:
    def __init__(self, vram_total: Callable[[], int | None]):
        self.vram_total = vram_total  # bytes, or None when the GPU can't be read
        self.busy: dict[str, str] = {}  # profile -> model answering right now
        self.started: dict[str, float] = {}
        self.changed = asyncio.Event()

    def _mark(self) -> None:
        self.changed.set()
        self.changed = asyncio.Event()

    def busy_models(self) -> set[str]:
        stale = [p for p, t in self.started.items() if time.time() - t > WAIT_LIMIT_S]
        for p in stale:  # a turn that never reported back must not block the GPU forever
            self.busy.pop(p, None)
            self.started.pop(p, None)
        return {base(m) for m in self.busy.values()}

    async def blocking(self, model: str) -> list[str]:
        """Busy models that leave no room on the GPU for `model` (after idle ones are unloaded). Empty = go."""
        model = base(model)
        while True:
            rows = await asyncio.to_thread(loaded)
            total = self.vram_total()
            if any(r["name"] == model for r in rows) or not total:
                return []
            need = await asyncio.to_thread(_disk_size, model) * 1.15 or total * 0.5
            others = [r for r in rows if r["name"] != model]
            if sum(r["sizeVram"] for r in others) + need <= total * HEADROOM:
                return []
            busy = self.busy_models()
            idle = [r for r in others if r["name"] not in busy]
            if not idle:
                return sorted(r["name"] for r in others)
            for r in idle:
                log.info("unloading %s to make room for %s", r["name"], model)
                await asyncio.to_thread(unload, r["name"])

    async def prepare(self, profile: str, model: str, wait: bool = True) -> bool:
        """Make room for `model`, mark the bot busy on it and load it with the long hold.
        With wait=False, returns False at once (marking nothing) when a busy model is in the way."""
        model = base(model)
        deadline = time.monotonic() + WAIT_LIMIT_S
        while await self.blocking(model):
            if not wait:
                return False
            if time.monotonic() > deadline:
                log.warning("gave up waiting for room for %s", model)
                break
            try:
                await asyncio.wait_for(self.changed.wait(), timeout=30)
            except asyncio.TimeoutError:
                pass
        self.mark_busy(profile, model)
        try:
            await asyncio.to_thread(keep, model)
        except Exception as exc:  # noqa: BLE001 - Hermes will load it itself
            log.warning("could not load %s ahead of the turn: %s", model, exc)
        return True

    def mark_busy(self, profile: str, model: str) -> None:
        self.busy[profile] = base(model)
        self.started[profile] = time.time()
        self._mark()

    def finished(self, profile: str) -> None:
        """A turn ended: free the slot and restart the model's idle timer (each Hermes call resets it to
        Ollama's own default, which is shorter)."""
        model = self.busy.pop(profile, None)
        self.started.pop(profile, None)
        self._mark()
        if model:
            asyncio.get_running_loop().run_in_executor(None, _quiet_keep, model)

    async def unload_all(self) -> list[str]:
        names = [r["name"] for r in await asyncio.to_thread(loaded)]
        for name in names:
            await asyncio.to_thread(unload, name)
        return names


def _quiet_keep(model: str) -> None:
    try:
        keep(model)
    except Exception:  # noqa: BLE001
        pass
