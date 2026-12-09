"""Native macOS notifications: the Mac counterpart of notify.windows_toast.

The hub runs a small helper bundled inside Ghost Bot.app (Contents/Helpers/Ghost Bot.app, bundle id
ai.groove.bot.notifier; builds before December 2026 named it GhostBotNotifier.app). It posts a
UserNotifications banner titled with the bot's name, with the bot's picture, under the "Ghost Bot" app name and
icon. A click opens groovebot://open/<profile>, which brings Ghost Bot forward on that bot's chat.

Without the helper (a hub running from a checkout that never built the app) it falls back to AppleScript's
`display notification`, which macOS files under Script Editor and which cannot open a bot on click.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

from .config import ROOT

# The helper's folder and program, newest name first: System Settings lists the helper under these names.
HELPERS = (("Ghost Bot.app", "Contents/MacOS/Ghost Bot"), ("GhostBotNotifier.app", "Contents/MacOS/GhostBotNotifier"))
HELPER, EXECUTABLE = HELPERS[0]
LSREGISTER = Path("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister")
SHOW_TIMEOUT_S = 25
REQUEST_TIMEOUT_S = 120  # the person answers the permission prompt
_registered: set[str] = set()

IS_MAC = sys.platform == "darwin"


def helper_paths() -> list[Path]:
    """Where the helper may be, best first: an override, the installed app, then this checkout's build."""
    places = []
    if os.environ.get("GROOVE_NOTIFIER"):
        places.append(Path(os.environ["GROOVE_NOTIFIER"]))
    for apps in (Path("/Applications"), Path.home() / "Applications"):
        places += [apps / "Ghost Bot.app" / "Contents" / "Helpers" / name for name, _ in HELPERS]
    places += [ROOT / "app" / "src-tauri" / "target" / "notifier" / name for name, _ in HELPERS]
    return places


def executable(app: Path) -> Path:
    """The helper's program inside its bundle, under whichever name that build used."""
    for _, program in HELPERS:
        if (app / program).is_file():
            return app / program
    return app / EXECUTABLE


def helper() -> Path | None:
    return next((p for p in helper_paths() if executable(p).is_file()), None)


def register(app: Path) -> None:
    """Tell Launch Services about the helper once, so macOS can relaunch it to deliver a click (and the hub can
    launch it through `open` for whole-Mac take-over, see mac_helper.py)."""
    key = str(app)
    if key in _registered or not LSREGISTER.is_file():
        return
    subprocess.run([str(LSREGISTER), "-f", key], capture_output=True, timeout=20)
    _registered.add(key)


def _run_helper(args: list[str], timeout: float) -> tuple[int, str]:
    app = helper()
    if app is None:
        return 127, "helper missing"
    try:
        register(app)
        done = subprocess.run([str(executable(app)), *args], capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return 4, "timeout"
    except OSError as exc:
        return 126, f"{type(exc).__name__}: {exc}"
    return done.returncode, (done.stdout + done.stderr).strip()


def _applescript_text(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _fallback(title: str, body: str) -> tuple[int, str]:
    script = f"display notification {_applescript_text(body)} with title {_applescript_text(title)}"
    try:
        done = subprocess.run(["/usr/bin/osascript", "-e", script], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 1, type(exc).__name__
    return done.returncode, (done.stdout + done.stderr).strip() or "shown (Script Editor)"


def show(profile: str, title: str, body: str, image: Path | None, *, silent: bool = False,
         approve: str = "") -> tuple[int, str]:
    """Show one notification. Returns (0, "shown") on success, otherwise a code and the reason.
    `approve` (a waiting approval's id) adds Approve and Deny buttons; a helper built before them shows it plainly."""
    if not IS_MAC:
        return 1, "not a Mac"
    safe_profile = re.sub(r"[^A-Za-z0-9_.-]", "", profile)[:60]
    args = ["--title", title[:120], "--body", body[:400], "--profile", safe_profile]
    if image and image.is_file():
        args += ["--image", str(image)]
    if silent:
        args.append("--silent")
    if approve and re.fullmatch(r"[A-Za-z0-9_-]{8,64}", approve):
        args += ["--approve", approve]
    code, out = _run_helper(args, SHOW_TIMEOUT_S)
    if code == 127:
        return _fallback(title, body)
    return code, out or ("shown" if code == 0 else "failed")


def permission() -> str:
    """'authorized', 'denied', 'not-determined', or 'missing' (no helper on this Mac)."""
    if not IS_MAC:
        return "unsupported"
    code, out = _run_helper(["--status"], SHOW_TIMEOUT_S)
    if code == 127:
        return "missing"
    return out.splitlines()[-1] if code == 0 and out else "unknown"


def request_permission() -> str:
    """Ask macOS for permission (shows the system prompt the first time)."""
    if not IS_MAC:
        return "unsupported"
    code, out = _run_helper(["--request"], REQUEST_TIMEOUT_S)
    if code == 127:
        return "missing"
    return out.splitlines()[-1] if out else ("authorized" if code == 0 else "denied")


def open_settings() -> None:
    """System Settings > Notifications, where a denied permission is turned back on."""
    subprocess.run(["/usr/bin/open", "x-apple.systempreferences:com.apple.Notifications-Settings.extension"],
                   capture_output=True, timeout=15)
