"""The hub's last warnings and errors, kept in memory for /api/diag.

The Remote Control session runs inside the Claude app's package, so it can't read the real hub.log; this lets a
check from the PC see why something failed (a photo that wasn't sent, a bot that wasn't created)."""
from __future__ import annotations

import collections
import logging
import re
import time

RECENT: collections.deque = collections.deque(maxlen=100)
# Never keep a token, key or link in the list, even if a message carries one.
SECRET = re.compile(r"(token|key|secret|password|topic)=([^\s&]+)|(x-groove-token:\s*)\S+", re.I)


class _Keep(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        try:
            text = record.getMessage()
            if record.exc_info:
                text = f"{text}\n{logging.Formatter().formatException(record.exc_info)}"
            text = SECRET.sub(lambda m: f"{m.group(1) or m.group(3)}{'=' if m.group(1) else ''}***", text)
            RECENT.append({"at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(record.created)),
                           "level": record.levelname, "where": record.name, "text": text[-2000:]})
        except Exception:  # noqa: BLE001 - logging must never break the hub
            pass


def install() -> None:
    handler = _Keep(level=logging.WARNING)
    logging.getLogger().addHandler(handler)


def recent(limit: int = 50) -> list[dict]:
    return list(RECENT)[-limit:]
