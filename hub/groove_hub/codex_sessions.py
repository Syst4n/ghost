"""What Codex itself (the ChatGPT app and CLI on this computer) used of the ChatGPT plan, beside the bots (Settings > Usage, 1 Jan 2027).

Codex writes each session to a file with running token totals. Only the time and the counts are read, never a message. ChatGPT in a
browser or on a phone leaves nothing here, so it can't be counted."""
from __future__ import annotations

import json
import os
import time
from datetime import datetime
from pathlib import Path

KEEP_S = 8 * 86400


def root() -> Path:
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "sessions"


def _when(text) -> float:
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


class Sessions:
    """Reads on from where it stopped: the files of a busy week are some 90 MB, a later look only takes what is new."""

    def __init__(self, folder: Path | None = None) -> None:
        self.folder = folder
        self._files: dict[str, dict] = {}  # path -> {at: bytes read, total, events: [(time, tokens)]}

    def _read(self, path: Path, size: int) -> None:
        seen = self._files.get(str(path))
        if seen is None or size < seen["at"]:
            seen = self._files[str(path)] = {"at": 0, "total": 0, "events": [], "plan": []}
        if size == seen["at"]:
            return
        with path.open("rb") as file:
            file.seek(seen["at"])
            for line in file:
                if not line.endswith(b"\n"):
                    break  # still being written: next time
                seen["at"] += len(line)
                if b'"token_count"' not in line:
                    continue
                try:
                    row = json.loads(line)
                    self._plan(seen, row)
                    used = row["payload"]["info"]["total_token_usage"]
                    total = int(used["input_tokens"]) - int(used.get("cached_input_tokens") or 0) + int(used["output_tokens"])
                except (ValueError, KeyError, TypeError):
                    continue  # the first event of a session has no counts yet
                new = total - seen["total"] if total >= seen["total"] else total
                seen["total"] = total
                if new > 0 and (at := _when(row.get("timestamp"))):
                    seen["events"].append((at, new))

    @staticmethod
    def _plan(seen: dict, row: dict) -> None:
        """How full the plan was then: Codex notes it with each step (plan_samples.py)."""
        limits = (row.get("payload") or {}).get("rate_limits") or {}
        for w in (limits.get("primary"), limits.get("secondary")) if limits.get("limit_id", "codex") == "codex" else ():
            if isinstance(w, dict) and w.get("window_minutes") and w.get("resets_at") and (at := _when(row.get("timestamp"))):
                seen["plan"].append([at, int(w["window_minutes"]) * 60, float(w.get("used_percent") or 0), float(w["resets_at"])])

    def plan_rows(self) -> list[list[float]]:
        """[time, seconds of the window, percent, end of the window], from the files the last `used` read."""
        return [r for f in self._files.values() for r in f["plan"]]

    def used(self, start: float, end: float) -> int:
        """Tokens between two times: read for the first time plus written, as the bots' records count them."""
        folder, oldest = self.folder or root(), time.time() - KEEP_S
        live = set()
        for path in folder.rglob("*.jsonl") if folder.is_dir() else ():
            try:
                stat = path.stat()
                if stat.st_mtime < oldest:
                    continue
                live.add(str(path))
                self._read(path, stat.st_size)
            except OSError:
                continue
        for gone in set(self._files) - live:
            del self._files[gone]
        return self.counted(start, end)

    def counted(self, start: float, end: float) -> int:
        """The same from what was read already, without looking for new files."""
        return sum(n for f in self._files.values() for at, n in f["events"] if start <= at <= end)
