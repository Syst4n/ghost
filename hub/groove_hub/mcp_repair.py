"""Keep bots' local tool servers working after a Hermes update.

A server in a bot's config (`mcp_servers`) can be started with the Python of one of Hermes' per-version
environments. An update builds a new environment and removes the old one, and the server then fails to start
without a word: the bot just has no such tools ("the light tools aren't available in this session"). The hub
points those entries at Hermes' own long-lived Python.
"""
from __future__ import annotations

import re
import shutil
import time
from pathlib import Path

_VERSIONED = re.compile(r"""(?:[A-Za-z]:)?[^\s'"\r\n]*(?:\\\\|\\|/)installs(?:\\\\|\\|/)[0-9a-f]+(?:\\\\|\\|/)environments"""
                        r"""(?:\\\\|\\|/)[0-9a-f]+(?:\\\\|\\|/)venv(?:\\\\|\\|/)(?:Scripts|bin)(?:\\\\|\\|/)pythonw?(?:\.exe)?""")


def stable_python(hermes_agent: Path) -> Path | None:
    for rel in ("venv/Scripts/python.exe", "venv/bin/python"):
        if (hermes_agent / rel).is_file():
            return hermes_agent / rel
    return None


def _server_at(text: str, position: int) -> str:
    """The `mcp_servers` entry whose block holds this position ('' when it isn't inside one)."""
    names = re.findall(r"(?m)^  ([\w.-]+):[ \t]*\r?$", text[:position])
    return names[-1] if names else ""


def repair(hermes_home: Path, hermes_agent: Path) -> dict[str, list[str]]:
    """Rewrite interpreter paths that no longer exist. Returns the repaired server names of each changed bot."""
    python = stable_python(hermes_agent)
    if python is None:
        return {}
    changed = {}
    configs = [("default", hermes_home / "config.yaml"),
               *((p.parent.name, p) for p in (hermes_home / "profiles").glob("*/config.yaml"))]
    for profile, config in configs:
        try:
            text = config.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue

        servers: list[str] = []

        def fix(match: re.Match) -> str:
            found = match.group(0)
            if Path(found.replace("\\\\", "\\")).is_file():
                return found
            servers.append(_server_at(match.string, match.start()))
            return str(python).replace("\\", "\\\\") if "\\\\" in found else str(python)

        updated = _VERSIONED.sub(fix, text)
        if updated == text:
            continue
        try:
            shutil.copy2(config, config.with_name(f"config.yaml.before-repair-{time.strftime('%Y%m%d-%H%M%S')}"))
            config.write_bytes(updated.encode("utf-8"))
        except OSError:
            continue
        changed[profile] = sorted(set(filter(None, servers)))
    return changed
