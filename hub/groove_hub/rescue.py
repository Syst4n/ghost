"""Bring back Ghost Bot files that landed in an app package's private copy of AppData.

On Windows, a program started from a packaged app (the Claude desktop app is one) has its new files under
%LOCALAPPDATA% redirected to %LOCALAPPDATA%\\Packages\\<package>\\LocalCache\\Local\\..., while edits to files
that already existed go to the real ones. A hub started that way kept bot photos, settings and saved step
messages where the normal hub can't see them.

This runs once at every hub start, before the settings are read, and only adds: a file is copied when the real
folder doesn't have it, settings and rows missing from the real
copy are added, and nothing is deleted or overwritten otherwise. Hermes' own folders are only counted and
reported, never changed. Stdlib only; never raises.
"""
from __future__ import annotations

import contextlib
import json
import os
import shutil
import sqlite3
import time
from pathlib import Path

# Folders under GrooveBot copied file by file, missing files only. Bot photos used to also copy "when newer",
# but a stale private photo then overwrote the one Owner picked later (Coordinator's kept flipping back), so the real
# folder always wins now.
COPY_DIRS = ("avatars", "notify-icons", "uploads", "soul-backups")
NEWER_WINS: tuple[str, ...] = ()
# Never carried over: the hub's own password, and pairing details tied to it.
KEEP_REAL = {"token"}
# Settings that only make sense whole: the real one stays as it is (an ntfy topic must never change under Owner).
WHOLE = {"ntfy", "vapid"}
SKIP_SUFFIX = (".tmp", "-wal", "-shm", "-journal", ".lock")

LAST: dict = {}


def private_copies(local: Path, name: str) -> list[Path]:
    """Every packaged app's private copy of %LOCALAPPDATA%\\<name>."""
    packages = local / "Packages"
    if not packages.is_dir():
        return []
    out = []
    with contextlib.suppress(OSError):
        for pkg in packages.iterdir():
            candidate = pkg / "LocalCache" / "Local" / name
            if candidate.is_dir():
                out.append(candidate)
    return out


def _union(real, extra):
    """Add what `extra` has and `real` lacks. Dicts merge key by key, lists gain missing items; real values win."""
    if isinstance(real, dict) and isinstance(extra, dict):
        out = dict(real)
        for key, value in extra.items():
            if key in KEEP_REAL or (key in WHOLE and key in real):
                continue
            out[key] = _union(real[key], value) if key in real else value
        return out
    if isinstance(real, list) and isinstance(extra, list):
        seen = [json.dumps(x, sort_keys=True, default=str) for x in real]
        out = list(real)
        for item in extra:
            mark = json.dumps(item, sort_keys=True, default=str)
            if mark not in seen:
                out.append(item)
                seen.append(mark)
        return out
    return real


def _merge_json(real: Path, extra: Path, notes: list[str]) -> None:
    try:
        add = json.loads(extra.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    try:
        have = json.loads(real.read_text(encoding="utf-8")) if real.is_file() else {}
    except (OSError, ValueError):
        notes.append(f"{real.name}: real copy unreadable, left as is")
        return
    merged = _union(have, add)
    if merged != have:
        added = sorted(k for k in merged if k not in have or merged[k] != have[k]) if isinstance(merged, dict) else []
        tmp = real.with_suffix(".rescue-tmp")
        tmp.write_text(json.dumps(merged, indent=2), encoding="utf-8")
        tmp.replace(real)
        notes.append(f"{real.name}: added to {', '.join(added) or 'lists'}")


def _merge_db(real: Path, extra: Path, notes: list[str]) -> None:
    if not real.is_file():
        shutil.copy2(extra, real)
        notes.append("hub.db: copied whole")
        return
    con = sqlite3.connect(real, timeout=10)
    try:
        con.execute("ATTACH DATABASE ? AS v", (str(extra),))
        tables = [r[0] for r in con.execute("SELECT name FROM v.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        for table in tables:
            cols_v = [r[1] for r in con.execute(f'PRAGMA v.table_info("{table}")')]
            cols_r = [r[1] for r in con.execute(f'PRAGMA main.table_info("{table}")')]
            if not cols_r or cols_v != cols_r:
                continue
            cols = ", ".join(f'"{c}"' for c in cols_r)
            before = con.total_changes
            con.execute(f'INSERT OR IGNORE INTO main."{table}" ({cols}) SELECT {cols} FROM v."{table}" '
                        f'EXCEPT SELECT {cols} FROM main."{table}"')
            if con.total_changes > before:
                notes.append(f"hub.db {table}: +{con.total_changes - before} rows")
        con.commit()
        con.execute("DETACH DATABASE v")
    finally:
        con.close()


def _copy_tree(real: Path, extra: Path, newer_wins: bool, notes: list[str]) -> None:
    copied = 0
    for src in extra.rglob("*"):
        if not src.is_file() or src.name.endswith(SKIP_SUFFIX):
            continue
        dst = real / src.relative_to(extra)
        with contextlib.suppress(OSError):
            if dst.exists() and not (newer_wins and src.stat().st_mtime > dst.stat().st_mtime + 1):
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            copied += 1
    if copied:
        notes.append(f"{real.name}: {copied} file(s)")


def _merge_knowledge(real: Path, extra: Path, notes: list[str]) -> None:
    """Knowledge pages are dated lines that bots append to: add the lines the real page lacks."""
    for src in extra.glob("*.md"):
        dst = real / src.name
        with contextlib.suppress(OSError, UnicodeDecodeError):
            text = src.read_text(encoding="utf-8")
            if not dst.is_file():
                real.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                notes.append(f"knowledge/{src.name}: copied")
                continue
            have = dst.read_text(encoding="utf-8")
            known = set(have.splitlines())
            new = [line for line in text.splitlines() if line.strip().startswith(("-", "*")) and line not in known]
            if new:
                dst.write_text(have.rstrip("\n") + "\n" + "\n".join(new) + "\n", encoding="utf-8")
                notes.append(f"knowledge/{src.name}: +{len(new)} lines")


def _count_only(real: Path, extra: Path) -> int:
    """Files under Hermes' folder that exist only in the private copy (reported, not moved)."""
    count = 0
    for src in extra.rglob("*"):
        if src.is_file() and not src.name.endswith(SKIP_SUFFIX) and not (real / src.relative_to(extra)).exists():
            count += 1
    return count


def merge_private_copy(state_dir: Path, hermes_home: Path) -> dict:
    """Run the merge. Returns (and keeps in LAST) what was done, also written to rescue.log in state_dir."""
    notes: list[str] = []
    result = {"at": time.time(), "copies": [], "merged": notes, "hermesOnlyInPrivate": 0, "error": ""}
    try:
        local = Path(os.environ.get("LOCALAPPDATA", ""))
        # A custom state folder (GROOVE_STATE_DIR) has nothing to rescue.
        for extra in private_copies(local, state_dir.name) if local.parts and state_dir.parent == local else []:
            result["copies"].append(str(extra))
            state_dir.mkdir(parents=True, exist_ok=True)
            for name in COPY_DIRS:
                if (extra / name).is_dir():
                    _copy_tree(state_dir / name, extra / name, name in NEWER_WINS, notes)
            for name in ("hub-state.json", "push.json"):
                if (extra / name).is_file():
                    with contextlib.suppress(Exception):
                        _merge_json(state_dir / name, extra / name, notes)
            if (extra / "hub.db").is_file():
                try:
                    _merge_db(state_dir / "hub.db", extra / "hub.db", notes)
                except Exception as exc:  # noqa: BLE001
                    notes.append(f"hub.db: not merged ({exc})")
        if hermes_home.parent == local:
            for extra in private_copies(local, hermes_home.name):
                if (extra / "knowledge").is_dir():
                    _merge_knowledge(hermes_home / "knowledge", extra / "knowledge", notes)
                result["hermesOnlyInPrivate"] += _count_only(hermes_home, extra)
                result["copies"].append(str(extra))
    except Exception as exc:  # noqa: BLE001 - never stop the hub over this
        result["error"] = str(exc)[:300]
    LAST.clear()
    LAST.update(result)
    if notes or result["error"] or result["hermesOnlyInPrivate"]:
        with contextlib.suppress(OSError):
            with (state_dir / "rescue.log").open("a", encoding="utf-8") as log:
                log.write(json.dumps(result) + "\n")
    return result
