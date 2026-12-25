"""Lets bots message teammates from threads (KHA-75): copies hermes_plugins/ghost-threads into every bot's Hermes
home and enables it there. Runs at hub start; a changed plugin is copied again."""
from __future__ import annotations

import logging
import shutil
from pathlib import Path

from .config import HERMES_HOME

log = logging.getLogger(__name__)
NAME = "ghost-threads"
SOURCE = Path(__file__).resolve().parent.parent / "hermes_plugins" / NAME
FILES = ("plugin.yaml", "__init__.py")
# Closes the browser a bot opened for a turn when the turn ends (hermes_plugins/ghost-browser).
BROWSER_PLUGIN = "ghost-browser"
BROWSER_SOURCE = SOURCE.parent / BROWSER_PLUGIN
# The expert_research tool (hermes_plugins/ghost-expert, KHA-134).
EXPERT_PLUGIN = "ghost-expert"
EXPERT_SOURCE = SOURCE.parent / EXPERT_PLUGIN


def homes(root: Path = HERMES_HOME) -> list[tuple[str, Path]]:
    """(profile, home) for the main bot and every profile folder."""
    found = [("default", root)]
    profiles = root / "profiles"
    if profiles.is_dir():
        found += [(p.name, p) for p in sorted(profiles.iterdir()) if (p / "config.yaml").is_file()]
    return found


def copy_into(home: Path, source: Path = SOURCE, name: str = NAME) -> bool:
    """True when a file was new or different."""
    target = home / "plugins" / name
    target.mkdir(parents=True, exist_ok=True)
    changed = False
    for name in FILES:
        src, dst = source / name, target / name
        if not dst.exists() or dst.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dst)
            changed = True
    return changed


def install(run_hermes, name: str = NAME, source: Path = SOURCE) -> bool:
    """True when any bot got new files, so the gateway needs a restart to load them. Also installs other tool-less
    Ghost Bot plugins (BROWSER_PLUGIN) the same way."""
    changed_any = False
    for profile, home in homes():
        try:
            if not copy_into(home, source, name):
                continue
            changed_any = True
            code, out = run_hermes("--profile", profile, "plugins", "enable", "--no-allow-tool-override", name, timeout=60)
            if code:
                log.warning("enabling %s for %s failed: %s", name, profile, out[-300:])
        except OSError as exc:
            log.warning("installing %s for %s failed: %s", name, profile, exc)
    return changed_any
