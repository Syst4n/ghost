"""Paths, ports and the small JSON state file (token, sections, per-bot model policy cache)."""
from __future__ import annotations

import json
import os
import secrets
import sys
from pathlib import Path

# Windows keeps Hermes in %LOCALAPPDATA%\hermes; macOS and Linux in ~/.hermes (Hermes' own default there).
_DEFAULT_HERMES = Path(os.environ["LOCALAPPDATA"]) / "hermes" if os.name == "nt" and os.environ.get("LOCALAPPDATA") else Path.home() / ".hermes"
HERMES_HOME = Path(os.environ.get("HERMES_HOME") or _DEFAULT_HERMES)
HERMES_AGENT = HERMES_HOME / "hermes-agent"
HERMES_EXE = HERMES_HOME / "bin" / ("hermes.exe" if os.name == "nt" else "hermes")

ROOT = Path(__file__).resolve().parent.parent.parent  # repo root
DIST = ROOT / "app" / "dist"
SEED_FILE = ROOT / "hub" / "seed" / "roster.json"

_DEFAULT_STATE = (Path(os.environ["LOCALAPPDATA"]) / "GrooveBot" if os.name == "nt" and os.environ.get("LOCALAPPDATA")
                  else Path.home() / "Library" / "Application Support" / "GrooveBot" if sys.platform == "darwin"
                  else Path.home() / ".local" / "share" / "GrooveBot")
STATE_DIR = Path(os.environ.get("GROOVE_STATE_DIR") or _DEFAULT_STATE)
STATE_FILE = STATE_DIR / "hub-state.json"
DB_FILE = STATE_DIR / "hub.db"
UPLOAD_DIR = STATE_DIR / "uploads"
AVATAR_DIR = STATE_DIR / "avatars"

HOST = os.environ.get("GROOVE_HUB_HOST", "127.0.0.1")
PORT = int(os.environ.get("GROOVE_HUB_PORT", "7430"))

OLLAMA_URL = os.environ.get("GROOVE_OLLAMA_URL", "http://127.0.0.1:11434")
LLAMACPP_URL = os.environ.get("GROOVE_LLAMACPP_URL", "http://127.0.0.1:8080")
# llama.cpp is off unless GROOVE_LLAMACPP_URL is set: Ollama runs the same models and unloads them when idle,
# and probing a server that is not running made every health check wait for a timeout.
LLAMACPP_ENABLED = bool(os.environ.get("GROOVE_LLAMACPP_URL"))

DEFAULT_SECTIONS: list[str] = []  # a new install starts with no groups; the owner adds their own


def add_hermes_to_path() -> None:
    """Hermes' own client library is reused to attach to its gateway."""
    if str(HERMES_AGENT) not in sys.path:
        sys.path.insert(0, str(HERMES_AGENT))


def load_seed() -> dict:
    # This PC's own team (roster.local.json, kept out of git) wins over the generic first-run team in roster.json.
    local = SEED_FILE.with_name("roster.local.json")
    try:
        return json.loads((local if local.is_file() else SEED_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"sections": list(DEFAULT_SECTIONS), "bots": {}}


class State:
    """hub-state.json: token + UI-level settings that are not Hermes' to own."""

    def __init__(self) -> None:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        try:
            self.data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        changed = False
        if not self.data.get("token"):
            self.data["token"] = secrets.token_urlsafe(32)
            changed = True
        if "sections" not in self.data:
            self.data["sections"] = load_seed().get("sections") or list(DEFAULT_SECTIONS)
            changed = True
        if changed:
            self.save()

    def save(self) -> None:
        tmp = STATE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=2), encoding="utf-8")
        tmp.replace(STATE_FILE)

    def get(self, key: str, default=None):
        return self.data.get(key, default)

    def set(self, key: str, value) -> None:
        self.data[key] = value
        self.save()

    @property
    def token(self) -> str:
        return self.data["token"]


# Files a hub started from a packaged app wrote into the package's private copy of AppData come back first.
from .rescue import merge_private_copy  # noqa: E402

merge_private_copy(STATE_DIR, HERMES_HOME)
STATE = State()


def profile_home(profile: str | None) -> Path:
    return HERMES_HOME if profile in ("", "default", None) else HERMES_HOME / "profiles" / profile


def tls_context():
    """Certificates for the hub's outbound HTTPS (ntfy, link previews, site icons). Python on Windows may point
    at a CA folder that doesn't exist, so prefer certifi's bundle (it ships with Hermes' environment)."""
    import ssl
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:  # noqa: BLE001 - no certifi: the system store
        return ssl.create_default_context()
