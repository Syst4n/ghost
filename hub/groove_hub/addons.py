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
import platform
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
# Apple-silicon Macs: MLX Whisper, dictation on the GPU (stt_mlx.py). mlx-whisper itself goes in without its declared
# dependencies, which pull in PyTorch (about 1 GB) for model conversion the hub never does; what it does import is here.
MLX_ADDONS: dict[str, str] = {
    "mlx": "mlx==0.32.5",
    "numba": "numba==0.68.1",
    "scipy": "scipy==1.18.1",
    "tiktoken": "tiktoken==0.14.0",
    "more_itertools": "more-itertools==11.2.1",
}
NO_DEPS: dict[str, str] = {"mlx_whisper": "mlx-whisper==0.4.3"}
if sys.platform == "darwin" and platform.machine() == "arm64":
    ADDONS = {**ADDONS, **MLX_ADDONS, **NO_DEPS}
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
    log.warning("hub add-ons missing from %s: %s", sys.executable, ", ".join(gone))
    for wanted, extra in pip_batches(gone):
        error = _pip(wanted, extra)
        if error:
            STATUS["error"] = error
            log.warning("hub add-ons could not be installed: %s", error)
            return STATUS
    importlib.invalidate_caches()
    STATUS["installed"] = [name for name in gone if importlib.util.find_spec(name) is not None]
    log.info("hub add-ons installed: %s", ", ".join(STATUS["installed"]) or "none")
    return STATUS


def pip_batches(gone: list[str]) -> list[tuple[list[str], list[str]]]:
    """The pip installs for what is missing: the usual ones first, then the ones installed without dependencies."""
    plain = [ADDONS[name] for name in gone if name not in NO_DEPS]
    bare = [ADDONS[name] for name in gone if name in NO_DEPS]
    return [batch for batch in ((plain, []), (bare, ["--no-deps"])) if batch[0]]


def _pip(wanted: list[str], extra: list[str]) -> str:
    """Install `wanted` into this Python; returns the error, or ''."""
    log.info("installing %s", " ".join(wanted))
    try:
        done = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *extra, *wanted],
                              capture_output=True, text=True, timeout=PIP_TIMEOUT_S, creationflags=_flags())
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"pip could not run: {type(exc).__name__}"
    return (done.stderr or done.stdout).strip()[-400:] if done.returncode else ""
