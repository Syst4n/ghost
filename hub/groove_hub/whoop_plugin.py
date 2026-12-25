"""Installs Coach's WHOOP tool (hermes_plugins/ghost-whoop) in Coach's Hermes home only (KHA-130). Runs at hub start;
nothing happens until a bot called COACH exists."""
from __future__ import annotations

import json
import logging
from pathlib import Path

from .config import PORT, STATE
from .thread_plugin import SOURCE as THREADS_SOURCE
from .thread_plugin import copy_into as copy_files
from .thread_plugin import homes

log = logging.getLogger(__name__)
NAME = "ghost-whoop"
COACH = "coach"
SOURCE = THREADS_SOURCE.parent / NAME


def copy_into(home: Path) -> bool:
    changed = copy_files(home, SOURCE, NAME)
    hub = json.dumps({"url": f"http://127.0.0.1:{PORT}", "token": STATE.token})
    dst = home / "plugins" / NAME / "hub.json"
    if not dst.exists() or dst.read_text(encoding="utf-8") != hub:
        dst.touch(mode=0o600, exist_ok=True)
        dst.chmod(0o600)
        dst.write_text(hub, encoding="utf-8")
        changed = True
    return changed


def install(run_hermes) -> bool:
    """True when Coach got new files, so the gateway has to load them."""
    home = dict(homes()).get(COACH)
    if home is None or not copy_into(home):
        return False
    code, out = run_hermes("--profile", COACH, "plugins", "enable", "--no-allow-tool-override", NAME, timeout=60)
    if code:
        log.warning("enabling %s for %s failed: %s", NAME, COACH, out[-300:])
    return True
