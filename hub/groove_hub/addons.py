"""Python packages the hub needs beyond what Hermes ships, put back when an update removes them.

The hub runs on Hermes' own Python environment. A few packages it relies on are not part of Hermes and were installed
into that environment by hand; a Hermes update can rebuild the environment and drop them (Mac, Dec 2026): YAML
config edits and voice messages then broke without a clear error. At start-up the hub checks for each one and
installs only what is missing, with pip, into the Python it is running on. Versions are the ones known to work.
Mac only (Owner, 7 Dec 2026): on Windows the hub never installs anything into Hermes' Python by itself.
"""
from __future__ import annotations

import importlib
import importlib.util
import logging
import subprocess
import sys
import time

log = logging.getLogger("groove.addons")

# import name: pip requirement
ADDONS: dict[str, str] = {
    "yaml": "PyYAML==6.0.3",            # reading and editing Hermes' config.yaml
    "faster_whisper": "faster-whisper==1.2.1",  # voice messages and dictation
    "av": "av==18.1.0",                 # audio decoding for faster-whisper
}
PIP_TIMEOUT_S = 900
ENABLED = sys.platform == "darwin"  # never on Windows: Hermes' environment there is left exactly as it is
STATUS: dict = {"checked": None, "missing": [], "installed": [], "error": ""}


def missing() -> list[str]:
    """The import names that this Python can't find."""
    return [name for name in ADDONS if importlib.util.find_spec(name) is None]


def _flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def ensure() -> dict:
    """Install whatever is missing (once per call). Returns STATUS: what was missing, installed, or the error."""
    if not ENABLED:
        STATUS.update(checked=time.time(), missing=[], installed=[], error="")
        return STATUS
    gone = missing()
    STATUS.update(checked=time.time(), missing=gone, installed=[], error="")
    if not gone:
        return STATUS
    wanted = [ADDONS[name] for name in gone]
    log.warning("hub add-ons missing from %s: %s; installing %s", sys.executable, ", ".join(gone), " ".join(wanted))
    try:
        done = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *wanted],
                              capture_output=True, text=True, timeout=PIP_TIMEOUT_S, creationflags=_flags())
    except (OSError, subprocess.TimeoutExpired) as exc:
        STATUS["error"] = f"pip could not run: {type(exc).__name__}"
        log.warning("hub add-ons: %s", STATUS["error"])
        return STATUS
    if done.returncode:
        STATUS["error"] = (done.stderr or done.stdout).strip()[-400:]
        log.warning("hub add-ons could not be installed: %s", STATUS["error"])
        return STATUS
    importlib.invalidate_caches()
    STATUS["installed"] = [name for name in gone if importlib.util.find_spec(name) is not None]
    log.info("hub add-ons installed: %s", ", ".join(STATUS["installed"]) or "none")
    return STATUS
