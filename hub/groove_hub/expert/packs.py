"""Expert packs (what an expert in a topic checks) and finished research, as JSON files in the Hermes home.

A pack is made by the first research on its topic and reused after that; "too shallow" / "too long" move its depth and
length. Research on the same item is reused for REUSE_DAYS; prices and stock are always read again.
"""
from __future__ import annotations

import json
import re
import secrets
import time
from pathlib import Path

REUSE_DAYS = 30
LEVELS = (-1, 0, 1, 2)  # depth and length steps around the normal 0
KEEP_RESEARCH = 300


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-")[:50] or "general"


def _read(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _write(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


class Store:
    def __init__(self, root: Path) -> None:
        self.packs, self.research = root / "packs", root / "research"

    # ---------------------------------------------------------------- packs
    def pack(self, topic: str) -> dict | None:
        return _read(self.packs / f"{slug(topic)}.json")

    def all_packs(self) -> list[dict]:
        return [p for f in sorted(self.packs.glob("*.json")) if (p := _read(f))]

    def save_pack(self, topic: str, pack: dict) -> dict:
        """A new pack keeps the depth and length he asked for on this topic before."""
        old = self.pack(topic) or {}
        row = {"topic": slug(topic), "criteria": pack.get("criteria") or [], "sources": pack.get("sources") or [],
               "red_flags": pack.get("red_flags") or [], "depth": old.get("depth", 0), "length": old.get("length", 0),
               "used": int(old.get("used") or 0) + 1, "made": old.get("made") or time.time(), "updated": time.time()}
        _write(self.packs / f"{slug(topic)}.json", row)
        return row

    def feedback(self, topic: str, kind: str) -> dict | None:
        """"shallow" reads more and says more next time; "long" says less (it never reads less: quality stays)."""
        pack = self.pack(topic)
        if not pack or kind not in ("shallow", "long"):
            return None
        step = 1 if kind == "shallow" else -1
        changed = {**pack, "length": max(LEVELS[0], min(LEVELS[-1], pack.get("length", 0) + step)), "updated": time.time()}
        if kind == "shallow":
            changed["depth"] = min(LEVELS[-1], pack.get("depth", 0) + 1)
        _write(self.packs / f"{slug(topic)}.json", changed)
        return changed

    # ---------------------------------------------------------------- finished research
    def save(self, record: dict) -> str:
        rid = f"R{time.strftime('%y%m%d')}-{secrets.token_hex(3)}"
        _write(self.research / f"{rid}.json", {**record, "id": rid, "at": time.time()})
        for old in sorted(self.research.glob("R*.json"), key=lambda p: p.stat().st_mtime)[:-KEEP_RESEARCH]:
            old.unlink(missing_ok=True)  # only the engine's own records
        return rid

    def load(self, rid: str) -> dict | None:
        return _read(self.research / f"{rid}.json") if re.fullmatch(r"R\d{6}-[0-9a-f]{6}", str(rid or "")) else None

    def recent(self, days: float = REUSE_DAYS, limit: int = 40) -> list[dict]:
        """[{id, topic, question, days}] young enough to reuse, newest first."""
        rows = [r for f in self.research.glob("R*.json") if (r := _read(f))]
        now = time.time()
        fresh = [r for r in rows if now - float(r.get("evidence_at") or r.get("at") or 0) < days * 86400 and r.get("facts")]
        fresh.sort(key=lambda r: -r["at"])
        return [{"id": r["id"], "topic": r.get("topic", ""), "bot": r.get("bot", ""), "question": str(r.get("question") or "")[:400],
                 "days": int((now - float(r.get("evidence_at") or r["at"])) // 86400)} for r in fresh[:limit]]
