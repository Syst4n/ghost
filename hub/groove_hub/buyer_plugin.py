"""Installs the Buyer's fill tools (hermes_plugins/ghost-buyer) in the Buyer bot's Hermes home only (KHA-133), with
the Buyer-only token in its hub.json, and takes the plugin out of any other bot that somehow has it. Also points the
Buyer's browser at its own Chrome profile (abilities.browser_dir). Runs at hub start; nothing happens until a bot
called BUYER exists."""
from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

from . import abilities, buyer_asks
from .buyer import BUYER, buyer_token
from .config import PORT, STATE
from .thread_plugin import homes

log = logging.getLogger(__name__)
NAME = "ghost-buyer"
SOURCE = Path(__file__).resolve().parent.parent / "hermes_plugins" / NAME
FILES = ("plugin.yaml", "__init__.py")


def copy_into(home: Path, source: Path = SOURCE) -> bool:
    target = home / "plugins" / NAME
    target.mkdir(parents=True, exist_ok=True)
    changed = False
    for name in FILES:
        src, dst = source / name, target / name
        if not dst.exists() or dst.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dst)
            changed = True
    hub = json.dumps({"url": f"http://127.0.0.1:{PORT}", "token": STATE.token, "buyer_token": buyer_token(),
                      "profile": BUYER})
    dst = target / "hub.json"
    if not dst.exists() or dst.read_text(encoding="utf-8") != hub:
        dst.write_text(hub, encoding="utf-8")
        dst.chmod(0o600)
        changed = True
    return changed


def remove_from(home: Path) -> bool:
    target = home / "plugins" / NAME
    if not target.exists():
        return False
    shutil.rmtree(target, ignore_errors=True)  # a stray copy in another bot: its token must not stay there
    return True


def install(run_hermes) -> bool:
    """True when a gateway restart is needed to load or drop the plugin."""
    changed = False
    for profile, home in homes():
        try:
            if profile != BUYER:
                if remove_from(home):
                    log.warning("removed %s from %s: only the Buyer may have it", NAME, profile)
                    changed = True
                continue
            if abilities.browser_state(BUYER).get("mode") != "own" or not abilities.browser_state(BUYER).get("ours"):
                abilities.set_browser(BUYER, "own")  # the Buyer's own profile folder, see abilities.browser_dir
            _drop_grants(home)
            if copy_into(home):
                changed = True
                code, out = run_hermes("--profile", BUYER, "plugins", "enable", "--no-allow-tool-override", NAME, timeout=60)
                if code:
                    log.warning("enabling %s for %s failed: %s", NAME, BUYER, out[-300:])
        except (OSError, ValueError) as exc:
            log.warning("installing %s for %s failed: %s", NAME, profile, exc)
    return changed


def _drop_grants(home) -> None:
    """No stored "Always allow" for the Buyer (buyer_asks.py): Hermes' command_allowlist is emptied at hub start."""
    import yaml
    try:
        cfg = yaml.safe_load((home / "config.yaml").read_text(encoding="utf-8")) or {}
    except (OSError, ValueError, yaml.YAMLError):
        return
    if isinstance(cfg, dict) and cfg.get("command_allowlist"):
        abilities._edit_config(BUYER, buyer_asks.drop_grants)
        log.warning("dropped the Buyer's always-allow grants: every Buyer action asks")
