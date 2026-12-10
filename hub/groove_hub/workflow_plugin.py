"""Gives every bot the workflow tools (KHA-67; every bot since 9 Dec 2026, Owner: "all bots should be aware of what the
workflow page does and how to use it"): copies hermes_plugins/ghost-workflows into each bot's Hermes home, writes
hub.json beside it (the hub's address and token, and which bot it is) and enables it there. Runs at hub start; a
changed plugin is copied again. A gateway restart loads changed plugin files."""
from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

from .config import PORT, STATE
from .thread_plugin import homes

log = logging.getLogger(__name__)
NAME = "ghost-workflows"
SOURCE = Path(__file__).resolve().parent.parent / "hermes_plugins" / NAME
FILES = ("plugin.yaml", "__init__.py")


def copy_into(home: Path, profile: str, source: Path = SOURCE) -> bool:
    """True when a file was new or different."""
    target = home / "plugins" / NAME
    target.mkdir(parents=True, exist_ok=True)
    changed = False
    for name in FILES:
        src, dst = source / name, target / name
        if not dst.exists() or dst.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dst)
            changed = True
    hub = json.dumps({"url": f"http://127.0.0.1:{PORT}", "token": STATE.token, "profile": profile})
    dst = target / "hub.json"
    if not dst.exists() or dst.read_text(encoding="utf-8") != hub:
        dst.write_text(hub, encoding="utf-8")
        dst.chmod(0o600)
        changed = True
    return changed


def install(run_hermes) -> bool:
    """True when any bot got new files, so the gateway needs a restart to load them."""
    changed_any = False
    for profile, home in homes():
        try:
            if not copy_into(home, profile):
                continue
            changed_any = True
            args = ("plugins", "enable", "--no-allow-tool-override", NAME)
            code, out = run_hermes(*(args if profile == "default" else ("--profile", profile, *args)), timeout=60)
            if code:
                log.warning("enabling %s for %s failed: %s", NAME, profile, out[-300:])
        except OSError as exc:
            log.warning("installing %s for %s failed: %s", NAME, profile, exc)
    return changed_any
