"""Shared website sign-ins for every bot, each bot still in its own browser (Owner, 2026-11-20: "when I log in one
bot all bots should be logged in ... not all of them should see what each other's are doing").

Each bot browses in its own Chrome on its own copy of a Chrome profile (Hermes `browser.use_real_profile`), so
bots can't see each other's tabs or history. Hermes fills those copies from Owner's own Chrome, but only while his
Chrome is closed, which it never is: on 2026-11-21 six of the seven bot copies had no cookies at all.

This keeps one master cookie store (`<GrooveBot state>/login-master/Cookies`) and, for every bot copy whose
Chrome is not running, merges the copy into the master and the master back into the copy, the newest version of
each cookie winning. A site Owner or any bot signs in to in one bot's browser reaches every other bot the next time
their browser is closed (bots' browsers close when idle, or Ghost Bot closes an idle one after a take over).

Only cookies move: tabs, history, downloads and saved passwords stay in each bot's own copy. All copies come from
the same Chrome profile and share its encryption key ("Local State"), so a cookie one copy encrypted opens in the
others; a copy with a different key is left alone.
"""
from __future__ import annotations

import contextlib
import glob
import hashlib
import json
import logging
import os
import shutil
import sqlite3
import sys
import time
from pathlib import Path

log = logging.getLogger("groove.logins")

KEY_COLS = ("host_key", "top_frame_site_key", "has_cross_site_ancestor", "name", "path", "source_scheme", "source_port")
CHROME_EPOCH_OFFSET_US = 11_644_473_600 * 1_000_000  # Chrome counts microseconds from 1601


def _now_chrome() -> int:
    return int(time.time() * 1_000_000) + CHROME_EPOCH_OFFSET_US


def bot_copies(hermes_home: Path) -> dict[str, Path]:
    """profile -> its Chrome copy dir (…/browser-profile/chrome) that has a cookie store."""
    out = {}
    for d in glob.glob(str(hermes_home / "profiles" / "*" / "browser-profile" / "chrome")):
        if Path(d).parents[1].name == "buyer":
            continue  # the Buyer's shop sign-ins never reach other bots (KHA-133)
        if (Path(d) / "Default" / "Network" / "Cookies").is_file():
            out[Path(d).parents[1].name] = Path(d)
    default = hermes_home / "browser-profile" / "chrome"
    if (default / "Default" / "Network" / "Cookies").is_file():
        out["default"] = default
    return out


def key_id(copy: Path) -> str:
    """Which encryption key a copy's cookies use (a hash of it; the key itself never leaves Local State)."""
    try:
        crypt = json.loads((copy / "Local State").read_text(encoding="utf-8")).get("os_crypt", {})
    except (OSError, ValueError):
        return ""
    raw = str(crypt.get("encrypted_key", "")) + str(crypt.get("app_bound_encrypted_key", ""))
    return hashlib.sha1(raw.encode()).hexdigest() if raw else ""


def running_dirs() -> set[str]:
    """User-data dirs of Chrome browsers running now (lower case). A running Chrome holds its cookie store."""
    found: set[str] = set()
    if sys.platform == "darwin":
        return _running_dirs_mac()
    if os.name != "nt":
        return found
    try:
        import subprocess
        out = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                              "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object CommandLine"],
                             capture_output=True, text=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    except Exception:  # noqa: BLE001
        return {"*"}  # can't tell: treat every copy as busy
    import re
    for line in out.splitlines():
        m = re.search(r'--user-data-dir="?([^"]+?)"?(?:\s--|$)', line)
        if m:
            found.add(os.path.normcase(os.path.normpath(m.group(1))))
    return found


def _running_dirs_mac() -> set[str]:
    """A Mac: the --user-data-dir of every running Chrome or Chromium (`ps` shows each process's full command)."""
    import re
    import subprocess
    try:
        out = subprocess.run(["/bin/ps", "-axww", "-o", "command="], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return {"*"}  # can't tell: treat every copy as busy
    found: set[str] = set()
    for line in out.splitlines():
        if "--user-data-dir=" not in line or not re.search(r"Chrome|Chromium|chrome", line):
            continue
        # The path may contain spaces ("Application Support"): it runs up to the next " --" option.
        m = re.search(r'--user-data-dir="?(.+?)"?(?=\s--|$)', line)
        if m:
            found.add(os.path.normcase(os.path.normpath(m.group(1))))
    return found


def _rows(db: sqlite3.Connection) -> dict[tuple, tuple]:
    cols = [r[1] for r in db.execute("pragma table_info(cookies)")]
    out = {}
    for row in db.execute(f"select {', '.join(cols)} from cookies"):
        rec = dict(zip(cols, row))
        out[tuple(rec[k] for k in KEY_COLS)] = row
    return out


def _stamp(cols: list[str], row: tuple) -> int:
    rec = dict(zip(cols, row))
    return int(rec.get("last_update_utc") or rec.get("creation_utc") or 0)


def merge(src: Path, dst: Path) -> int:
    """Copy into `dst` every unexpired cookie from `src` that `dst` lacks or has older. Returns how many."""
    with contextlib.closing(sqlite3.connect(f"file:{src}?mode=ro", uri=True, timeout=5)) as a, \
            contextlib.closing(sqlite3.connect(str(dst), timeout=5)) as b:
        cols = [r[1] for r in a.execute("pragma table_info(cookies)")]
        if cols != [r[1] for r in b.execute("pragma table_info(cookies)")]:
            raise RuntimeError("cookie stores have different layouts")
        theirs, mine = _rows(a), _rows(b)
        now = _now_chrome()
        expires_at = cols.index("expires_utc")
        persistent = cols.index("is_persistent") if "is_persistent" in cols else None
        changed = 0
        b.execute("begin immediate")
        for key, row in theirs.items():
            if persistent is not None and row[persistent] and row[expires_at] and row[expires_at] < now:
                continue
            old = mine.get(key)
            if old is not None and _stamp(cols, old) >= _stamp(cols, row):
                continue
            b.execute(f"insert or replace into cookies ({', '.join(cols)}) values ({', '.join('?' * len(cols))})", row)
            changed += 1
        b.commit()
        return changed


def sync(hermes_home: Path, master_dir: Path) -> dict:
    """One round: bring every idle bot's sign-ins into the master and the master's into every idle bot."""
    copies = bot_copies(hermes_home)
    report: dict = {"at": time.time(), "bots": {}}
    if not copies:
        return report
    busy = running_dirs()
    master_dir.mkdir(parents=True, exist_ok=True)
    master = master_dir / "Cookies"
    key_file = master_dir / "key-id.txt"
    master_key = key_file.read_text().strip() if key_file.is_file() else ""
    idle = {p: d for p, d in copies.items()
            if "*" not in busy and os.path.normcase(os.path.normpath(str(d))) not in busy}
    for profile in copies:
        if profile not in idle:
            report["bots"][profile] = "browser open, next round"
    if not master.is_file():
        seed_from = next((d for d in idle.values() if key_id(d)), None)
        if not seed_from:
            return report
        shutil.copy2(seed_from / "Default" / "Network" / "Cookies", master)
        with contextlib.closing(sqlite3.connect(str(master))) as db:
            db.execute("delete from cookies")
            db.commit()
        master_key = key_id(seed_from)
        key_file.write_text(master_key)
    for profile, copy in idle.items():
        store = copy / "Default" / "Network" / "Cookies"
        if key_id(copy) != master_key:
            report["bots"][profile] = "different encryption key, left alone"
            continue
        try:
            took = merge(store, master)
            gave = merge(master, store)
            report["bots"][profile] = f"in {took}, out {gave}"
        except Exception as exc:  # noqa: BLE001 - a locked or odd store waits for the next round
            report["bots"][profile] = f"skipped: {exc}"[:160]
    with contextlib.closing(sqlite3.connect(f"file:{master}?mode=ro", uri=True)) as db:
        report["sites"] = db.execute("select count(distinct host_key) from cookies").fetchone()[0]
    return report
