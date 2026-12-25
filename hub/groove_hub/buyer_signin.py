"""Signing in to shops once, in the Buyer's own browser (KHA-133, asked for 23 Dec 2026).

Google refuses "Sign in with Google" in a browser that a program can control, so a take-over is no place for it. The
owner opens a window here instead (Settings > Buyer, "Sign in to shops"): the Buyer's own Chrome profile in a plain
Chrome window on this Mac, with no DevTools, so nothing in Ghost Bot sees or drives it. When he is done the hub quits
that window and puts the shops' sign-ins in the Buyer's encrypted backup (login_keeper), which every later start of the
Buyer's browser gets back.

Google, Apple, Microsoft and mail sign-ins are dropped at that moment: a shop keeps its own session, so the Buyer is
signed in at the shop but never in the account that opened it. The next shop asks for that account again.
"""
from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import abilities, guard, login_keeper, takeover
from .abilities import BUYER_PROFILE as BUYER
from .buyer_secrets import BuyerError
from .config import STATE_DIR

log = logging.getLogger("groove.buyer")

BACKUP_DIR = STATE_DIR / "login-backup-buyer"
MARK = STATE_DIR / "buyer-signin-window.json"  # the open window's process, so a hub restart still finishes it
GOOGLE_MARK = STATE_DIR / "buyer-google-signin"
OPEN_S = 30 * 60
HOLD_S = 60
START_S = 20
QUIT_S = 15
IDENTITY = re.compile(
    r"(?:^|\.)(?:google|gmail|youtube|googlemail|googleusercontent|apple|icloud|microsoft|microsoftonline|live|outlook|"
    r"office|yahoo|proton|protonmail|fastmail|gmx|facebook)\.[a-z.]{2,6}$", re.I)
_lock = threading.RLock()


def base_domain(host: str) -> str:
    """shop.example.com -> example.com, www.hm.co.uk -> hm.co.uk (three labels when the last two look like co.uk)."""
    parts = (host or "").lower().strip(".").removeprefix("www.").split(".")
    keep = 3 if len(parts) > 2 and len(parts[-2]) <= 3 and len(parts[-1]) == 2 else 2
    return ".".join(parts[-keep:])


def _folder() -> Path:
    return Path(abilities.browser_dir(BUYER))


def _mark() -> dict:
    try:
        data = json.loads(MARK.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def is_open() -> bool:
    return bool(_mark())


def _alive(pid: int) -> bool:
    """The window's own Chrome, not another program that got its number later."""
    done = subprocess.run(["/bin/ps", "-ww", "-p", str(int(pid)), "-o", "stat=,command="], capture_output=True, text=True, timeout=5)
    said = done.stdout.strip()
    return bool(said) and not said.startswith("Z") and f"--user-data-dir={_folder()}" in said


def _wait(check, seconds: float) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if check():
            return True
        time.sleep(0.2)
    return bool(check())


def _close_browser() -> None:
    """Close the Buyer's own running browser, its sign-ins saved first: one Chrome at a time can use the folder."""
    port = takeover._port_for(_folder() / "DevToolsActivePort")  # exactly this folder's browser
    if port:
        login_keeper.keep(port, BACKUP_DIR, saved_wins=True)
        with contextlib.suppress(Exception):  # it answers by going away
            login_keeper._browser_call(port, "Browser.close")
    def free() -> bool:
        pid = abilities._launcher()._singleton_pid(str(_folder()))
        return not pid or not _alive(pid)  # a lock left by a crash is no browser
    if not _wait(free, QUIT_S):
        raise BuyerError("The Buyer's browser is still open. Close its window, then try again.")


def _no_chrome_account(folder: Path) -> None:
    """Signing in at Google in this window signs in that website only, never Chrome itself (which would keep the account)."""
    path = folder / "Default" / "Preferences"
    try:
        prefs = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    except (OSError, ValueError):
        prefs = {}
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".ghost")
    tmp.write_text(json.dumps({**prefs, "signin": {**(prefs.get("signin") or {}), "allowed": False,
                                                    "allowed_on_next_startup": False}}), encoding="utf-8")
    os.replace(tmp, path)


def _start(*args: str) -> subprocess.Popen:
    exe = abilities._installed_chrome()
    if not exe:
        raise BuyerError("Google Chrome isn't installed on this Mac.")
    # --restore-last-session: Chrome otherwise throws away the sign-ins that end with the browser when it quits.
    return subprocess.Popen([exe, f"--user-data-dir={_folder()}", "--no-first-run", "--no-default-browser-check",  # noqa: S603
                             "--disable-background-mode", "--restore-last-session", *args],
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def open_window(url: str = "") -> dict:
    """Open the window. The Buyer's browser tools wait (a take-over lease) until it is finished."""
    if sys.platform != "darwin":
        raise BuyerError("The sign-in window only works on a Mac.")
    if url:
        abilities.https_browser_url(url)
    with _lock:
        if is_open():
            return {"ok": True, "open": True}
        if takeover.held(BUYER):
            raise BuyerError("You are using the Buyer's browser in a take-over. Finish that first.")
        if guard.card_on_page():
            raise BuyerError("The Buyer is in the middle of a payment. Try again in a few minutes.")
        folder = _folder()
        folder.mkdir(parents=True, exist_ok=True)
        _close_browser()
        _no_chrome_account(folder)
        _fill()
        proc = _start(url or "https://www.google.com/")
        MARK.write_text(json.dumps({"pid": proc.pid, "at": time.time()}), encoding="utf-8")
        threading.Thread(target=proc.wait, daemon=True).start()  # no zombie when he quits it himself
        takeover.hold(BUYER, HOLD_S)
        guard.audit(BUYER, "browser", "opened for you to sign in to shops", "the Buyer's own browser", "buyer_signin")
        return {"ok": True, "open": True}


def _drop_identity(port: int) -> int:
    """Remove Google, Apple, Microsoft and mail cookies. How many are still there."""
    def found() -> list[dict]:
        cookies = login_keeper._browser_call(port, "Storage.getCookies").get("cookies") or []
        return [c for c in cookies if IDENTITY.search(str(c.get("domain") or "").lstrip("."))]
    login_keeper._put_back(port, [{**c, "session": False, "expires": 1} for c in found()])  # expired: Chrome deletes it
    return len(found())


@contextlib.contextmanager
def _no_pages():
    """The Buyer's browser with no window and no page: a page that loads would change the sign-ins being moved."""
    marker = _folder() / "DevToolsActivePort"
    with contextlib.suppress(OSError):
        marker.unlink()
    proc = _start("--headless=new", "--remote-debugging-port=0", "--no-startup-window")
    try:
        if not _wait(lambda: takeover._port_for(marker) or proc.poll() is not None, START_S) or proc.poll() is not None:
            raise BuyerError("Chrome did not open to save the sign-ins.")
        yield takeover._port_for(marker)
    finally:
        proc.terminate()
        try:
            proc.wait(QUIT_S)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(5)


def _fill() -> None:
    """Give the window every sign-in the Buyer has. It can't read what the Buyer's hidden browser saved, so without this
    he would find himself signed out, and that would then be saved (OpenRouter, 23 Dec 2026)."""
    saved = login_keeper.load(BACKUP_DIR / "cookies.bin")
    if not saved:
        return
    with _no_pages() as port:
        login_keeper._browser_call(port, "Storage.clearCookies")
        login_keeper._put_back(port, saved)


def _collect() -> dict:
    """Read the sign-ins the window left into the Buyer's backup."""
    with _no_pages() as port:
        left = _drop_identity(port)
        if left:
            log.warning("%d account cookies could not be dropped from the Buyer's browser", left)
        cookies = login_keeper._browser_call(port, "Storage.getCookies").get("cookies") or []
        if not cookies:  # nothing readable: keep the backup there is
            log.warning("the sign-in window left nothing to read; the backup stays as it was")
            return {"sites": 0}
        return login_keeper.save(port, BACKUP_DIR)


def finish() -> dict:
    """He is done: quit the window and keep the shops' sign-ins for the Buyer."""
    with _lock:
        mark = _mark()
        if not mark:
            return {"ok": True, "open": False}
        pid = int(mark.get("pid") or 0)
        if pid and _alive(pid):
            os.kill(pid, signal.SIGTERM)  # Chrome saves and quits, like Cmd+Q
            if not _wait(lambda: not _alive(pid), QUIT_S):
                raise BuyerError("The sign-in window didn't close. Quit it with Cmd+Q, then press Done again.")
        report = _collect()
        MARK.unlink(missing_ok=True)
        takeover.release(BUYER)
        guard.audit(BUYER, "browser", "kept your shop sign-ins", f"{report.get('sites', 0)} sites", "buyer_signin")
        return {"ok": True, "open": False, "sites": report.get("sites", 0)}


def google_started() -> None:
    """The owner got this browser to sign in with Google himself. Google is signed out here again when he is done."""
    GOOGLE_MARK.write_text(str(time.time()), encoding="utf-8")


def google_done(port: int | None) -> None:
    """Sign Google, Apple and the like out of the Buyer's browser; the shop stays signed in."""
    if not GOOGLE_MARK.is_file() or not port:
        return
    left = _drop_identity(port)
    login_keeper.save(port, BACKUP_DIR)
    if left:
        log.warning("%d account cookies could not be dropped after a Google sign-in", left)
    GOOGLE_MARK.unlink(missing_ok=True)


def google_forgotten() -> bool:
    """He never said he was done: half an hour is enough."""
    try:
        return time.time() - GOOGLE_MARK.stat().st_mtime > OPEN_S
    except OSError:
        return False


def tick() -> None:
    """Every few seconds: keep the Buyer waiting while the window is open; finish when he quit it or forgot it."""
    mark = _mark()
    if not mark:
        return
    if _alive(int(mark.get("pid") or 0)) and time.time() - float(mark.get("at") or 0) < OPEN_S:
        takeover.hold(BUYER, HOLD_S)
        return
    try:
        finish()
    except Exception as exc:  # noqa: BLE001 - once is enough: trying every two seconds would keep starting Chrome
        log.warning("the sign-in window was not saved: %s", exc)
        MARK.unlink(missing_ok=True)
        takeover.release(BUYER)


def restore(port: int | None) -> bool:
    """Put back what the Buyer's browser lost since the last backup. True when it got sign-ins back."""
    with _lock:
        return not is_open() and login_keeper.keep(port, BACKUP_DIR, saved_wins=True).get("state") == "restored"
