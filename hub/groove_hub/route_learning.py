"""What Sauron learns from Owner (KHA-140): a message he moved with Change bot, or gave to a bot himself, is kept as an
example for the bot he chose, so the next one like it goes there. Only his own choices count: a bot handing a job over
teaches nothing. The words stay in the hub's state folder on this computer, never in the repo."""
from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path

from .config import STATE_DIR

FILE = STATE_DIR / "router-learned.json"
KEEP = 300  # newest first out: enough for years of corrections, small enough to compare in a few ms
MIN_WORDS, MAX_CHARS = 3, 300
MOVE_WINDOW = 30.0  # seconds between his press and the new thread that follows it
HIS_CHOICE = ("you moved it", "you picked")  # the hand-off line's reason on threads he placed himself

_lock = threading.Lock()


def _norm(text: str) -> str:
    return re.sub(r"\W+", " ", text.lower()).strip()


def load(path: Path | None = None) -> list[dict]:
    """[{text, bot, t}], oldest first; [] when nothing was learned or the file is broken."""
    try:
        rows = json.loads((path or FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in rows if isinstance(r, dict) and r.get("text") and r.get("bot")] if isinstance(rows, list) else []


def _write(rows: list[dict], target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(target)


def forget(bot: str, path: Path | None = None) -> list[dict]:
    """The bot was deleted: take its lessons out, so its messages count for the bots that are left. Returns them."""
    target = path or FILE
    with _lock:
        rows = load(target)
        out = [r for r in rows if r["bot"] == bot]
        if out:
            _write([r for r in rows if r["bot"] != bot], target)
    return out


def learn(text: str, bot: str, path: Path | None = None) -> bool:
    """Keep this message as an example for `bot`. The same words given to another bot later replace the old lesson."""
    said = " ".join(str(text or "").split())[:MAX_CHARS]
    if len(said.split()) < MIN_WORDS or not bot:
        return False
    target = path or FILE
    with _lock:
        rows = [r for r in load(target) if _norm(r["text"]) != _norm(said)]
        rows = [*rows, {"text": said, "bot": bot, "t": round(time.time())}][-KEEP:]
        _write(rows, target)
    return True


class Moves:
    """Ties a Change bot press (which carries no text) to the thread the app opens right after it."""

    def __init__(self, now=time.time) -> None:
        self._now = now
        self._pressed: dict[str, tuple[str | None, float]] = {}  # chosen bot -> (the bot it was taken from, when)

    def pressed(self, to: str, taken_from: str | None) -> None:
        self._pressed = {**self._pressed, to: (taken_from, self._now())}

    def opened(self, profile: str) -> tuple[bool, str | None]:
        """(did he place this thread himself, the bot it was taken from). Each press counts for one thread."""
        taken_from, at = self._pressed.get(profile, (None, 0.0))
        self._pressed = {k: v for k, v in self._pressed.items() if k != profile}
        return (True, taken_from) if self._now() - at <= MOVE_WINDOW else (False, None)
