"""Close the bot's browser when its turn ends (item 5 of the 12 Dec handoff: "Chrome for Testing windows left open
after browser tasks").

Who opens them: Hermes' own browser launcher, one Chrome per browser session. Hermes closes a session's browser at the
end of every turn, but only in headless mode (`cleanup_task_resources` skips it when `browser.headed` is on and leaves
it to the idle reaper, `browser.inactivity_timeout`, 120 s plus its sweep). Ghost Bot's stealth mode turns headed on
and parks the window off-screen with `--window-position=-32000,-32000`. Windows keeps it there; macOS pulls it back
on screen, so on a Mac every browsing turn left a visible Chrome window for two minutes or more after the answer.

This plugin does at the end of each turn what Hermes already does for a headless browser: `cleanup_browser(task_id)`
for the turn's own sessions only. Other threads' sessions stay. A shared saved profile (KHA-93) is stopped by Hermes
only when its last session lets go, and its sign-ins come back through the hub's login keeper.

It leaves the browser open when:
  * the turn handed the page to the owner (`botctl takeover | login | code | pay | fill-card`): the card needs it;
  * the owner is driving a bot's browser or the PC right now (a take-over lease in ~/.groovebot/takeover);
  * the turn never used a browser tool;
  * the browser has no window (the hub's keep-open setup on a Mac, --headless=new);
  * on Windows, where the window stays off-screen (unchanged there).
The idle reaper still closes those later, as before."""
from __future__ import annotations

import json
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path

log = logging.getLogger(__name__)

CLOSE_ON_THIS_OS = sys.platform != "win32"
RUN_TOOLS = {"terminal", "shell", "bash", "powershell", "execute_command", "execute_code", "code"}
# botctl commands that leave a page open for the owner's card (sign-in, code, take-over, card payment).
HANDOVER = re.compile(r"botctl\S*\s+(takeover|login|code|pay|fill-card)\b", re.I)
TAKEOVER_DIR = Path(os.environ.get("GROOVE_SHARED_DIR") or Path.home() / ".groovebot") / "takeover"

_lock = threading.Lock()
_used: set[str] = set()      # task ids whose turn used a browser tool
_handed: set[str] = set()    # task ids whose turn handed a page to the owner


def _text(value) -> str:
    try:
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        return str(value)


def note_tool(tool_name: str, args, task_id: str) -> None:
    """Remember what this turn did with the browser."""
    name = str(tool_name or "")
    if not task_id:
        return
    with _lock:
        if name.startswith("browser"):
            _used.add(task_id)
        elif name in RUN_TOOLS and HANDOVER.search(_text(args)):
            _handed.add(task_id)


def owner_is_driving(now: float | None = None) -> bool:
    """Any live take-over lease: the owner is using a bot's browser (or the whole PC) right now."""
    now = time.time() if now is None else now
    try:
        leases = list(TAKEOVER_DIR.glob("*.json"))
    except OSError:
        return False
    for lease in leases:
        try:
            if float(json.loads(lease.read_text(encoding="utf-8")).get("until") or 0) > now:
                return True
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return False


def should_close(task_id: str) -> bool:
    """Pops the turn's notes; True when its browser should be closed now."""
    with _lock:
        used = task_id in _used
        handed = task_id in _handed
        _used.discard(task_id)
        _handed.discard(task_id)
    return bool(task_id) and CLOSE_ON_THIS_OS and used and not handed and not owner_is_driving()


def _cleanup_browser():
    try:
        from browser.session_lifecycle import cleanup_browser  # Hermes 1.x
    except ImportError:
        from tools.browser_tool import cleanup_browser  # older Hermes
    return cleanup_browser


def _headed() -> bool:
    try:
        from browser.session_cloud import is_headed_mode
        return bool(is_headed_mode())
    except Exception:  # noqa: BLE001 - unknown Hermes: closing an already closed session is a no-op
        return True


def _windowless() -> bool:
    """The hub's keep-open setup on a Mac: "headed" for Hermes, but started with --headless=new. There is no window to
    clean up, and closing it would lose the page the bot (or a take-over) is on. The idle reaper closes it later."""
    try:
        from browser.session_cloud import browser_cfg  # this bot's own config, like is_headed_mode
        args = browser_cfg("chromium_args", [], list) or []
        return "--headless=new" in [str(a) for a in args]
    except Exception:  # noqa: BLE001 - unknown Hermes: close as before
        return False


def _post_tool_call(tool_name=None, args=None, task_id=None, **_kw) -> None:
    try:
        note_tool(tool_name, args, str(task_id or ""))
    except Exception:  # noqa: BLE001 - an observer must never break a tool call
        log.debug("ghost-browser: post_tool_call", exc_info=True)


def _turn_end(task_id=None, **_kw) -> None:
    """Hermes fires on_session_end at the end of every turn, after its own per-turn cleanup."""
    task = str(task_id or "")
    try:
        if not should_close(task) or not _headed() or _windowless():  # headless: Hermes already closed it
            return
        _cleanup_browser()(task)
        log.info("ghost-browser: closed the browser of %s at turn end", task)
    except Exception:  # noqa: BLE001 - the idle reaper still closes it later
        log.warning("ghost-browser: could not close the browser of %s", task, exc_info=True)


def register(ctx) -> None:
    try:
        ctx.register_hook("post_tool_call", _post_tool_call)
        ctx.register_hook("on_session_end", _turn_end)
    except Exception:  # noqa: BLE001 - a Hermes change must never stop the gateway from loading
        log.warning("ghost-browser: could not register its hooks", exc_info=True)
