"""Changes reach the bots without a restart, and a restart that cuts nobody off (Owner, 1 Jan 2027: "I shouldn't reset the hub
for each edit").

Edits made in the apps already told Hermes to rebuild a running chat's prompt once. Edits made beside them did not: a job,
skill or note changed by hand, by a bot or by Codex or Claude waited for the next start. `Watch` looks at those files every
LOOK_S seconds. The permission check runs as a copy (guard.py), which follows the checkout here too, when it compiles.

What still needs a restart: the hub's own code, and new tools, which Hermes loads when its gateway starts. `Restart` waits until
no bot is replying, then does it; Settings > This PC shows what it waits for."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import time
from pathlib import Path
from typing import Awaitable, Callable

log = logging.getLogger("groove.hub.live_changes")
LOOK_S = 20
HEAD = 1500  # a skill's name and description: all of it that stands in the prompt; the bot reads the rest when it uses the skill


def skills_mark(folder: Path) -> str:
    """Changes when a skill is added, removed or gets another name or description, not with every edit inside one."""
    out = hashlib.sha1()
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if not d.startswith((".", "__")) and d != "node_modules")
        if "SKILL.md" in files:
            path = Path(root) / "SKILL.md"
            dirs[:] = []
            try:
                head = path.read_bytes()[:HEAD]
            except OSError:
                continue
            head = head.split(b"\n---", 1)[0] if head.startswith(b"---") else head
            out.update(str(path.relative_to(folder)).encode("utf-8", "replace") + b"\0" + head.replace(b"\r", b"") + b"\0")
    return out.hexdigest()


def _bytes(path: Path) -> bytes:
    try:
        return path.read_bytes()
    except OSError:
        return b""


class Watch:
    """Which bots' instructions changed since they were last handed to Hermes."""

    def __init__(self, shared_skills: Path) -> None:
        self.shared_skills = shared_skills
        self.known: dict[str, str] = {}
        self._pending: dict[str, str] = {}

    def mark(self, home: Path, shared: str | None = None) -> str:
        shared = skills_mark(self.shared_skills) if shared is None else shared
        return hashlib.sha1(_bytes(home / "SOUL.md") + skills_mark(home / "skills").encode() + shared.encode()).hexdigest()

    def told(self, profile: str, home: Path) -> None:
        """Hermes was just asked to rebuild this bot's prompt: the files as they are now count as known."""
        if profile in self.known:
            self.known[profile] = self.mark(home)
            self._pending.pop(profile, None)

    def changed(self, homes: dict[str, Path]) -> list[str]:
        """Bots to tell now. A change counts once it looked the same twice, so a file being written isn't read halfway, and
        each telling costs the model's cache once, not for every save."""
        shared = skills_mark(self.shared_skills)
        out = []
        for profile, home in homes.items():
            now = self.mark(home, shared)
            before = self.known.get(profile)
            if before is None or now == before:
                self.known[profile] = now
                self._pending.pop(profile, None)
            elif self._pending.get(profile) == now:
                self.known[profile] = now
                self._pending.pop(profile, None)
                out.append(profile)
            else:
                self._pending[profile] = now
        for gone in set(self.known) - set(homes):
            self.known.pop(gone, None)
        return out


def compiles(path: Path) -> bool:
    try:
        compile(path.read_bytes(), str(path), "exec")
        return True
    except (OSError, SyntaxError, ValueError):
        return False


class Restart:
    """One safe restart at a time: {what: hub | bots, state: waiting | restarting | done | failed, message, at}."""

    LIMIT_S = 30 * 60

    def __init__(self, busy: Callable[[], str], do: dict[str, Callable[[], Awaitable[str]]], tell: Callable[[], Awaitable[None]]) -> None:
        self.busy, self.do, self.tell = busy, do, tell  # busy() says in words what it waits for, '' when nothing
        self.status: dict = {}
        self._cancel = False

    @property
    def running(self) -> bool:
        return self.status.get("state") in ("waiting", "restarting")

    async def _say(self, state: str, message: str) -> None:
        self.status.update(state=state, message=message, at=time.time())
        await self.tell()

    def cancel(self) -> bool:
        self._cancel = self.status.get("state") == "waiting"
        return self._cancel

    async def run(self, what: str, step: float = 2.0) -> None:
        if self.running:
            return
        self.status, self._cancel = {"what": what, "state": "waiting", "message": "", "at": time.time()}, False
        end, quiet = time.monotonic() + self.LIMIT_S, 0
        while quiet < 2:  # two looks in a row: a bot that hands over starts its teammate a moment later
            waits = self.busy()
            if self._cancel:
                await self._say("done", "Not restarted.")
                return
            if time.monotonic() > end:
                await self._say("failed", f"Not restarted: still waiting for {waits} after half an hour.")
                return
            quiet = 0 if waits else quiet + 1
            if waits and self.status.get("message") != f"Waiting for {waits}":
                await self._say("waiting", f"Waiting for {waits}")
            await asyncio.sleep(step)
        await self._say("restarting", "Restarting. This page reconnects by itself." if what == "hub" else "Restarting the bots' engine")
        try:
            await self._say("restarting" if what == "hub" else "done", await self.do[what]())
        except Exception as exc:  # noqa: BLE001 - said in Settings
            log.warning("restart of %s failed: %s", what, exc)
            await self._say("failed", f"Not restarted: {str(exc)[:200]}")
