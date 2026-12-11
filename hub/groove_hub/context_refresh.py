"""A fresh working context for a bot's Bot Chat after a quiet gap (KHA-96).

Bot Chat is one long Hermes session, so every step of a new question re-sent the whole chat: 42K tokens per call at
the start of the 11 Dec benchmark, 93K at the end, against OpenBot's 10K-12K (it opens a new chat per question).

After the chat has been quiet for QUIET_S, the hub asks Hermes to compact it in the background with its own
`/compress --keep 1` (`session.mutate` compress). Hermes writes a short summary of the older turns and keeps the last
exchange word for word; the model then starts the next question from that instead of the whole chat. It is done in
place: same session id and "Bot Chat" title, the app still shows every old message (Hermes keeps the display
transcript), the older turns stay searchable (session_search) and trimmed tool output stays on disk. The bot's
memory (its MEMORY.md and the shared knowledge pages) is not touched.

The compaction runs outside the bot's live agent, so Hermes keeps the trim runway the old chat left in the session
(`_proactive_prune_rearm_tokens`, ~91K on Charles): without clearing it the next trim would wait until the fresh
chat is that big again. After a refresh the hub removes those two keys (Hermes' own `patch_session_model_config`;
the mutation already evicted the live agent, so the next turn loads the cleared value). A message sent while a refresh runs waits for
it (`wait_ready`), so it never races the compaction.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import secrets
import time
from typing import Any, Awaitable, Callable

log = logging.getLogger("groove.hub.context_refresh")

BOT_CHAT_TITLE = "Bot Chat"
# Quiet time before the next message counts as a new question. Close follow-ups keep the whole chat.
QUIET_S = 15 * 60
# The chat's own messages (system prompt and tools not counted) must be at least this big: below it a summary saves
# little and costs a model call. About 60,000 characters of history.
MIN_HISTORY_TOKENS = 12_000
# Hermes' boundary form: summarize everything before the last exchange, keep that exchange word for word.
KEEP = "--keep 1"
CHECK_S = 60
COMPRESS_TIMEOUT_S = 660  # Hermes' own budget for a compress RPC (hermes_cli.gateway_client)
WAIT_S = 120  # longest a new message waits for a refresh that is already running


def history_tokens(messages: list) -> int:
    """Rough token count of a model history (4 characters a token), the system prompt and tools left out."""
    return sum(len(json.dumps(m, ensure_ascii=False, default=str)) for m in messages if isinstance(m, dict)) // 4


class Refresher:
    """Decides when a quiet Bot Chat is refreshed, runs it, and holds new messages while it runs."""

    def __init__(self, quiet_s: float = QUIET_S, min_tokens: int = MIN_HISTORY_TOKENS,
                 clear_runway: Callable[[str, str], None] | None = None) -> None:
        self.quiet_s, self.min_tokens = quiet_s, min_tokens
        self.clear_runway = clear_runway  # (profile, stored session id): forget the old chat's trim runway
        self._handled: dict[str, float] = {}  # profile -> the finished-turn time already refreshed (or judged)
        self._running: dict[str, asyncio.Event] = {}
        self.log: list[dict] = []  # recent outcomes, newest last

    def due(self, touched: dict[str, float], turning: set[str], now: float | None = None) -> list[str]:
        """Bots whose chat finished a turn at least quiet_s ago and has not been handled for that turn yet."""
        now = time.time() if now is None else now
        return sorted(profile for profile, at in touched.items()
                      if profile not in turning and profile not in self._running
                      and now - at >= self.quiet_s and self._handled.get(profile) != at)

    def busy(self, profile: str) -> bool:
        return profile in self._running

    async def wait_ready(self, profile: str, timeout: float = WAIT_S) -> None:
        """Hold a new message until a refresh of this bot's chat has finished (never longer than timeout)."""
        event = self._running.get(profile)
        if event is not None:
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(event.wait(), timeout)

    async def refresh(self, profile: str, touched_at: float, call: Callable[..., Awaitable[Any]]) -> dict:
        """Compact one bot's Bot Chat if it is idle and big enough. `call(method, params, timeout=...)` is the bot's
        Hermes link. Returns what happened; never raises."""
        self._handled[profile] = touched_at
        event = self._running[profile] = asyncio.Event()
        started = time.time()
        try:
            outcome = await self._refresh(profile, call)
        except Exception as exc:  # noqa: BLE001 - a failed refresh leaves the chat as it was
            outcome = {"status": "failed", "error": str(exc)[:200]}
        finally:
            self._running.pop(profile, None)
            event.set()
        outcome = {"bot": profile, "at": started, "seconds": round(time.time() - started, 1), **outcome}
        self.log = (self.log + [outcome])[-20:]
        log.info("context refresh: %s", outcome)
        return outcome

    async def _refresh(self, profile: str, call: Callable[..., Awaitable[Any]]) -> dict:
        listed = (await call("session.list", {"title": BOT_CHAT_TITLE, "include_hidden": True}, timeout=30)).get("sessions") or []
        stored = next((str(r.get("id")) for r in listed if r.get("title") == BOT_CHAT_TITLE and r.get("id")), "")
        if not stored:
            return {"status": "skipped", "reason": "no chat"}
        snap = await call("session.resume", {"session_id": stored, "omit_messages": True}, timeout=60)
        if snap.get("running") or snap.get("inflight") or snap.get("pending"):
            return {"status": "skipped", "reason": "working"}
        live = str(snap.get("session_id") or stored)
        history = (await call("session.history", {"session_id": live}, timeout=60)).get("messages") or []
        tokens = history_tokens(history)
        if tokens < self.min_tokens:
            return {"status": "skipped", "reason": "small", "tokens": tokens}
        result = await call("session.mutate", {
            "session_id": live, "request_id": secrets.token_hex(16), "operation": "compress",
            "payload": {"focus": KEEP}, "expected_revision": snap.get("revision"),
            "expected_generation": snap.get("execution_generation")}, timeout=COMPRESS_TIMEOUT_S)
        summary = result.get("summary") if isinstance(result.get("summary"), dict) else {}
        status = result.get("status") or ("noop" if summary.get("noop") else "compressed")
        runway = ""
        if status == "compressed" and self.clear_runway is not None:
            try:
                await asyncio.to_thread(self.clear_runway, profile, stored)
                runway = "cleared"
            except Exception as exc:  # noqa: BLE001 - the compaction stands either way
                runway = f"kept ({str(exc)[:80]})"
        return {"status": status, "runway": runway,
                "tokens": tokens, "headline": str(summary.get("headline") or "")[:120],
                "size": str(summary.get("token_line") or "")[:120]}


PRUNE_RUNWAY_CLEAR = {"_proactive_prune_rearm_tokens": None, "_proactive_prune_cold_credit": None}


def clear_prune_runway(home: str, session_id: str) -> None:
    """Remove the trim-runway keys from a session's model_config through Hermes' storage interface (None deletes a
    key). `home` is the bot's Hermes home (the folder holding its state.db)."""
    from pathlib import Path
    from persistence_assembly import open_persistence, profile_scope
    store = open_persistence(profile_scope(home=Path(home)))
    try:
        store.sessions.patch_model_config(session_id, dict(PRUNE_RUNWAY_CLEAR))
    finally:
        store.close()


REFRESHER = Refresher()


async def refresh_loop(touched: dict[str, float], turning: set[str],
                       caller: Callable[[str], Callable[..., Awaitable[Any]]],
                       skip: Callable[[], bool] = lambda: False) -> None:
    """Every CHECK_S: refresh each bot whose chat has been quiet long enough, one at a time. `skip()` pauses rounds
    (for example while a local model is busy)."""
    while True:
        await asyncio.sleep(CHECK_S)
        if skip():
            continue
        for profile in REFRESHER.due(touched, turning):
            at = touched.get(profile)
            if at is None or profile in turning:
                continue
            await REFRESHER.refresh(profile, at, caller(profile))
