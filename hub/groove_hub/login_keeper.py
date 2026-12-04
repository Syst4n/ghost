"""Keep the bots' website sign-ins through resets and updates (Owner, 4 Dec 2026: "no more browser resets for cookies
and logins: log in once and stay logged in, even across app updates").

Every bot browses in one shared Chrome (`~/.groovebot/browser/shared`). Its sign-ins were lost twice: once when an
older Chrome build opened the profile (a "downgrade" makes Chrome wipe it; abilities.pin_shared_browser now pins one
build), and a profile can also be lost to a crash, a Chrome update or a Hermes update that recreates the folder.

While that Chrome is open, this saves its cookies every few minutes (read over DevTools, so it works while Chrome
holds its files) into `%LOCALAPPDATA%/GrooveBot/login-backup/cookies.bin`, encrypted for this Windows user with
DPAPI, as Chrome's own store is. When the live browser suddenly has far fewer sign-ins than the backup (a reset),
the missing cookies are put back, so the bots stay signed in. A site Owner signs out of on purpose loses only its own
cookies, which the backup drops the next round because a backup only grows when the browser looks healthy.
"""
from __future__ import annotations

import contextlib
import ctypes
import json
import logging
import os
import time
import urllib.request
from pathlib import Path

log = logging.getLogger("groove.logins")

# A reset leaves a fresh profile with a handful of cookies; normal use loses a few at a time.
RESET_SHARE = 0.35       # live sites below this share of the backed-up sites looks like a reset
MIN_SITES = 15           # too small a backup to judge anything by
COOKIE_FIELDS = ("name", "value", "domain", "path", "secure", "httpOnly", "sameSite", "expires", "priority",
                 "sourceScheme", "sourcePort", "partitionKey")


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(data: bytes, protect: bool) -> bytes:
    """Encrypt or decrypt for the current Windows user (CryptProtectData). Elsewhere the bytes pass unchanged."""
    if os.name != "nt":
        return data
    crypt32, kernel32 = ctypes.windll.crypt32, ctypes.windll.kernel32  # type: ignore[attr-defined]
    buf = ctypes.create_string_buffer(data, len(data))
    src, out = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), _Blob()
    fn = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(out)):  # 0x1: no UI
        raise OSError("DPAPI failed")
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        kernel32.LocalFree(out.pbData)


def _sites(cookies: list[dict]) -> set[str]:
    return {str(c.get("domain") or "").lstrip(".") for c in cookies if not c.get("session")}


def _browser_call(port: int, method: str, params: dict | None = None) -> dict:
    from websockets.sync.client import connect
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=3) as r:  # noqa: S310 - loopback
        ws_url = json.loads(r.read())["webSocketDebuggerUrl"]
    with connect(ws_url, open_timeout=5, max_size=None) as ws:
        ws.send(json.dumps({"id": 1, "method": method, "params": params or {}}))
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            msg = json.loads(ws.recv(timeout=10))
            if msg.get("id") == 1:
                if "error" in msg:
                    raise RuntimeError(str(msg["error"])[:200])
                return msg.get("result") or {}
    raise TimeoutError(method)


def load(backup: Path) -> list[dict]:
    try:
        return json.loads(_dpapi(backup.read_bytes(), protect=False).decode("utf-8")).get("cookies") or []
    except (OSError, ValueError):
        return []


def keep(port: int | None, backup_dir: Path) -> dict:
    """One round: back up a healthy browser's cookies, or put the backup back into a browser that was reset."""
    if not port:
        return {"at": time.time(), "state": "browser closed"}
    live = _browser_call(port, "Storage.getCookies").get("cookies") or []
    backup = backup_dir / "cookies.bin"
    saved = load(backup)
    now = time.time()
    saved = [c for c in saved if c.get("session") or not c.get("expires") or c["expires"] < 0 or c["expires"] > now]
    live_sites, saved_sites = _sites(live), _sites(saved)
    report: dict = {"at": now, "sites": len(live_sites), "backed_up_sites": len(saved_sites)}
    if len(saved_sites) >= MIN_SITES and len(live_sites) < RESET_SHARE * len(saved_sites):
        have = {(c.get("name"), c.get("domain"), c.get("path")) for c in live}
        missing = [{k: c[k] for k in COOKIE_FIELDS if k in c and not (k == "expires" and c.get("session"))}
                   for c in saved if not c.get("session") and (c.get("name"), c.get("domain"), c.get("path")) not in have]
        put = 0
        for i in range(0, len(missing), 200):
            with contextlib.suppress(Exception):
                _browser_call(port, "Storage.setCookies", {"cookies": missing[i:i + 200]})
                put += len(missing[i:i + 200])
        log.warning("shared browser looked reset (%d sites, backup %d): put back %d cookies",
                    len(live_sites), len(saved_sites), put)
        report.update(state="restored", restored=put)
        return report
    backup_dir.mkdir(parents=True, exist_ok=True)
    tmp = backup.with_suffix(".tmp")
    tmp.write_bytes(_dpapi(json.dumps({"saved": now, "cookies": live}).encode("utf-8"), protect=True))
    os.replace(tmp, backup)
    report["state"] = "backed up"
    return report
