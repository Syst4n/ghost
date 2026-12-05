"""Keep the bots' website sign-ins through resets and updates (Owner, 4 Dec 2026: "no more browser resets for cookies
and logins: log in once and stay logged in, even across app updates").

Every bot browses in one shared Chrome (`~/.groovebot/browser/shared`). Its sign-ins were lost twice: once when an
older Chrome build opened the profile (a "downgrade" makes Chrome wipe it; abilities.pin_shared_browser now pins one
build), and a profile can also be lost to a crash, a Chrome update or a Hermes update that recreates the folder.

Closing the browser also signs out of sites that use "session cookies": Chrome throws those away when it exits
(Owner, 5 Dec 2026: "if i close the bots browser not to reset and login again to everything").

While that Chrome is open, this saves its cookies every few seconds (read over DevTools, so it works while Chrome
holds its files) into `%LOCALAPPDATA%/GrooveBot/login-backup/cookies.bin`, encrypted for this Windows user with
DPAPI, as Chrome's own store is. When the browser has been closed and opened again, or suddenly has far fewer
sign-ins than the backup (a reset), the cookies it lost are put back, session cookies included. Signing out of a
site while the browser is open stays signed out: the next save no longer has those cookies. A site that ends the
sign-in on its own server (many banks) still asks again.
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
from urllib.parse import urlsplit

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


def _browser_url(port: int) -> str:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=3) as r:  # noqa: S310 - loopback
        return json.loads(r.read())["webSocketDebuggerUrl"]


def run_id(port: int | None) -> str:
    """Which launch of the browser answers on this port ('' when none): every launch gets its own DevTools address."""
    if not port:
        return ""
    try:
        return urlsplit(_browser_url(port)).path
    except (OSError, ValueError, KeyError):
        return ""


def _browser_call(port: int, method: str, params: dict | None = None) -> dict:
    from websockets.sync.client import connect
    with connect(_browser_url(port), open_timeout=5, max_size=None, proxy=None) as ws:
        ws.send(json.dumps({"id": 1, "method": method, "params": params or {}}))
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            msg = json.loads(ws.recv(timeout=10))
            if msg.get("id") == 1:
                if "error" in msg:
                    raise RuntimeError(str(msg["error"])[:200])
                return msg.get("result") or {}
    raise TimeoutError(method)


def _read(backup: Path) -> dict:
    try:
        return json.loads(_dpapi(backup.read_bytes(), protect=False).decode("utf-8"))
    except (OSError, ValueError):
        return {}


def load(backup: Path) -> list[dict]:
    return _read(backup).get("cookies") or []


def _key(cookie: dict) -> tuple:
    return (cookie.get("name"), cookie.get("domain"), cookie.get("path"),
            json.dumps(cookie.get("partitionKey"), sort_keys=True))


def _param(cookie: dict) -> dict:
    """A cookie as Storage.setCookies takes it. A session cookie carries no expiry."""
    return {k: cookie[k] for k in COOKIE_FIELDS if k in cookie and not (k == "expires" and cookie.get("session"))}


def _put_back(port: int, cookies: list[dict]) -> int:
    put = 0
    for i in range(0, len(cookies), 200):
        batch = [_param(c) for c in cookies[i:i + 200]]
        try:
            _browser_call(port, "Storage.setCookies", {"cookies": batch})
            put += len(batch)
        except Exception:  # noqa: BLE001 - one cookie Chrome refuses must not lose the other 199
            for one in batch:
                with contextlib.suppress(Exception):
                    _browser_call(port, "Storage.setCookies", {"cookies": [one]})
                    put += 1
    return put


def keep(port: int | None, backup_dir: Path) -> dict:
    """One round: put back what a closed or reset browser lost, then save what the browser has now."""
    run = run_id(port)
    if not run:
        return {"at": time.time(), "state": "browser closed"}
    live = _browser_call(port, "Storage.getCookies").get("cookies") or []
    backup = backup_dir / "cookies.bin"
    stored = _read(backup)
    now = time.time()
    saved = [c for c in stored.get("cookies") or []
             if c.get("session") or not c.get("expires") or c["expires"] < 0 or c["expires"] > now]
    live_sites, saved_sites = _sites(live), _sites(saved)
    reopened = bool(stored.get("browser")) and stored["browser"] != run
    reset = len(saved_sites) >= MIN_SITES and len(live_sites) < RESET_SHARE * len(saved_sites)
    report: dict = {"at": now, "sites": len(live_sites), "backed_up_sites": len(saved_sites), "state": "backed up"}
    if reopened or reset:
        have = {_key(c) for c in live}
        missing = [c for c in saved if _key(c) not in have]
        if missing:
            put = _put_back(port, missing)
            if not put:  # leave the backup as it is and try again next round
                raise RuntimeError(f"could not put back {len(missing)} cookies")
            log.warning("shared browser %s: put back %d of %d cookies", "was reset" if reset else "was reopened",
                        put, len(missing))
            report.update(state="restored", restored=put)
            live = _browser_call(port, "Storage.getCookies").get("cookies") or []
            report["sites"] = len(_sites(live))
    if stored.get("browser") == run and stored.get("cookies") == live:
        return report
    backup_dir.mkdir(parents=True, exist_ok=True)
    tmp = backup.with_suffix(".tmp")
    tmp.write_bytes(_dpapi(json.dumps({"saved": now, "browser": run, "cookies": live}).encode("utf-8"), protect=True))
    os.replace(tmp, backup)
    return report
