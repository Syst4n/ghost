"""Teammates from threads (KHA-75). Hermes gives a bot `message_agent` only in its one "Bot Chat" session. Ghost Bot
threads are extra sessions titled "Task: …" (hub/groove_hub/threads.py), so a bot asked in a thread to check with a
teammate had no way to. This plugin makes Hermes' own gate treat a thread like the bot's Bot Chat for that one tool:
the same delivery, attribution and chain rules run, and the teammate's answer wakes the thread it was asked from
(Hermes sends a delivery's completion to the session that started it). Nothing else about the session changes.

Faster hand-off returns (KHA-38): Hermes checks a background process every 5 s, so a teammate's answer sat for 4 to
5 s (measured) before the asking bot was woken with it. For `message_agent` delivery processes only, the gateway's
watcher now checks every 0.5 s. Other background processes keep Hermes' own cadence."""
from __future__ import annotations

import logging
import sys

log = logging.getLogger(__name__)
THREAD_PREFIX = "Task: "  # threads.SESSION_PREFIX in the hub
MARK = "_ghost_threads_gate"


def thread_title(title: str, bot_chat: str) -> str:
    """The title Hermes' message_agent gate should see: a thread counts as the bot's Bot Chat."""
    return bot_chat if str(title or "").startswith(THREAD_PREFIX) else title


def _patch() -> bool:
    import tools.message_agent_tool as tool
    from bots.roster_probe import BOT_CHAT_TITLE

    if getattr(tool, MARK, False):
        return False
    real = tool._session_title

    def session_title(agent):  # noqa: ANN001, ANN202 - Hermes' own signature
        return thread_title(real(agent), BOT_CHAT_TITLE)

    tool._session_title = session_title
    setattr(tool, MARK, True)
    return True


HANDOFF_CHECK_S = 0.5  # Hermes' default is 5 s; a check is one in-memory lookup
DELIVERY_MARKS = ("--run-delivery", "--wait-reply")  # bots/dm_delivery runner and the relay reply waiter
FAST_MARK = "_ghost_fast_handoff"


def is_delivery(command: str) -> bool:
    """True for the background process `message_agent` starts to wait for a teammate's answer."""
    return any(mark in str(command or "") for mark in DELIVERY_MARKS)


def faster(watcher: dict, command: str) -> dict:
    """The watcher to run: a hand-off's completion watcher checks every HANDOFF_CHECK_S; others are unchanged."""
    if not isinstance(watcher, dict) or not watcher.get("notify_on_complete") or not is_delivery(command):
        return watcher
    try:
        current = float(watcher.get("check_interval") or 0)
    except (TypeError, ValueError):
        return watcher
    return {**watcher, "check_interval": HANDOFF_CHECK_S} if current > HANDOFF_CHECK_S else watcher


def _patch_watcher() -> bool:
    mixin_mod = sys.modules.get("gateway.run_notifications")
    if mixin_mod is None and "gateway" in sys.argv[1:]:
        # Plugins load before the gateway imports its notification code; a CLI chat has no watcher and is left alone.
        import importlib
        mixin_mod = importlib.import_module("gateway.run_notifications")
    mixin = getattr(mixin_mod, "GatewayNotificationsMixin", None)
    if mixin is None or getattr(mixin, FAST_MARK, False):
        return False
    real = mixin._run_process_watcher

    async def run_process_watcher(self, watcher):  # noqa: ANN001, ANN202 - Hermes' own signature
        command = ""
        try:
            from terminal_backends.process_registry import process_registry
            session = process_registry.get(watcher.get("session_id")) if isinstance(watcher, dict) else None
            command = getattr(session, "command", "") or ""
        except Exception:  # noqa: BLE001 - keep Hermes' own watcher when the registry changes shape
            log.debug("ghost-threads: no process for watcher", exc_info=True)
        return await real(self, faster(watcher, command))

    mixin._run_process_watcher = run_process_watcher
    setattr(mixin, FAST_MARK, True)
    return True


def register(ctx) -> None:  # noqa: ARG001 - no tools, only the gate
    try:
        if _patch():
            log.info("ghost-threads: message_agent is open in Ghost Bot threads")
    except Exception:  # noqa: BLE001 - a Hermes change must never stop the gateway from loading
        log.warning("ghost-threads: could not open message_agent in threads", exc_info=True)
    try:
        if _patch_watcher():
            log.info("ghost-threads: teammate answers are picked up every %.1f s", HANDOFF_CHECK_S)
    except Exception:  # noqa: BLE001
        log.warning("ghost-threads: could not speed up hand-off returns", exc_info=True)
