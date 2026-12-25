"""The bots and routines lists answer at once, whatever else is going on (KHA-159, 25 Dec 2026).

Both asked Hermes for the bots on every request, through the main bot's gateway link. That link also opens every bot's
chat when an app starts, so on a busy Mac both lists waited over a minute and stayed empty.

Now a request waits WAIT_S for Hermes and else uses the last known bots, also right after a restart (they are kept on
disk). Only what Hermes says about each bot is kept. Pictures, models, previews and routines are read from this
computer's own files for every request, and a change made here goes into the kept bots at once, so nothing old is shown."""
from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Awaitable, Callable

log = logging.getLogger("groove.lists")

WAIT_S = 0.4  # Hermes answers in about 0.05 s
TRIES = 3  # a read that a change overtook is done again, this many times at most
VOLATILE = ("last_session", "canonical_session")  # moves with every message; the hub sends previews by itself

# The hub's common threads can all be waiting on slow commands. The lists have their own.
_THREADS = ThreadPoolExecutor(4, thread_name_prefix="lists")


async def in_lists_thread(work: Callable, *args) -> Any:
    return await asyncio.get_running_loop().run_in_executor(_THREADS, contextvars.copy_context().run, work, *args)


def _said(rows: list[dict] | None) -> list[dict]:
    return [{k: v for k, v in row.items() if k not in VOLATILE} for row in rows or []]


class KeptRows:
    """Hermes' bot rows. `fetch` asks Hermes, `file` is the copy on disk, `tell` makes the apps read again."""

    def __init__(self, fetch: Callable[[], Awaitable[list[dict]]], file: Callable[[], Path], tell: Callable[[], Awaitable[Any]]) -> None:
        self.fetch, self.file, self.tell = fetch, file, tell
        self.rows: list[dict] | None = None
        self._loaded = False
        self._task: asyncio.Task | None = None
        self._changes = 0  # a read that started before a change is not used
        self._shown: list[dict] | None = None  # the older rows somebody got while a read was running

    async def get(self, wait: float = WAIT_S) -> list[dict]:
        if not self._loaded:
            kept = await in_lists_thread(self._read)
            self.rows = self.rows or kept
            self._loaded = True
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._refresh())
            self._task.add_done_callback(lambda t: t.cancelled() or t.exception())  # logged in _refresh
        task = self._task
        if not self.rows:
            return await asyncio.shield(task)  # nothing known yet: wait, and pass on why it failed
        done, _ = await asyncio.wait({task}, timeout=wait)
        if not done:
            self._shown = self.rows
        return self.rows

    def expire(self) -> None:
        """Something about the bots changed: a read already running may have missed it."""
        self._changes += 1

    def patch(self, profile: str, change: Callable[[dict], dict]) -> None:
        """A change made through the hub, in the kept rows right away."""
        self.expire()
        self.rows = [change(row) if row.get("name") == profile else row for row in self.rows or []]

    def drop(self, profile: str) -> None:
        self.expire()
        self.rows = [row for row in self.rows or [] if row.get("name") != profile]

    async def _refresh(self) -> list[dict]:
        for _ in range(TRIES):
            started = self._changes
            try:
                fresh = await self.fetch()
            except Exception as exc:
                log.warning("bots not read (%s); showing the last known ones", f"{type(exc).__name__}: {exc}"[:200])
                raise
            if started == self._changes:
                break
        before, self.rows = self.rows, fresh or self.rows or []
        shown, self._shown = self._shown, None
        if _said(before) != _said(self.rows):
            await in_lists_thread(self._write, self.rows)
        if shown is not None and _said(shown) != _said(self.rows):
            try:
                await self.tell()
            except Exception as exc:  # noqa: BLE001 - the apps also read again by themselves
                log.warning("the apps were not told about the new bots: %s", exc)
        return self.rows

    def _read(self) -> list[dict]:
        try:
            rows = json.loads(self.file().read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError) as exc:
            log.warning("the last known bots could not be read: %s", exc)
            return []
        return [r for r in rows if isinstance(r, dict) and isinstance(r.get("name"), str)] if isinstance(rows, list) else []

    def _write(self, rows: list[dict]) -> None:
        file = self.file()
        temp = file.with_suffix(".tmp")
        try:
            file.parent.mkdir(parents=True, exist_ok=True)
            with open(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
                json.dump(_said(rows), out, default=str)
            temp.replace(file)
        except OSError as exc:
            log.warning("the last known bots were not saved: %s", exc)
