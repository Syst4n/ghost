"""The hub's line to the notifier helper's server mode, for whole-Mac take-over (see notifier/server.swift).

The helper is launched through Launch Services (`open -n -g`), not as the hub's child: macOS then judges Screen
Recording and Accessibility for the helper itself, which System Settings lists as "Ghost Bot". A permission granted
there survives Hermes replacing its Python, unlike one granted to the hub's python3.14. The helper connects back to
a Unix socket the hub listens on, proves it is the one just launched with a one-time token, and serves requests
until the hub hangs up.

Every call answers None when the helper can't be used (not installed, an old build without server mode, it stopped
answering); desktop_mac then falls back to doing the job in the hub's own Python.
"""
from __future__ import annotations

import base64
import contextlib
import os
import plistlib
import secrets
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass

LAUNCH_WAIT_S = 10.0  # Launch Services starts the helper and it connects back
ANSWER_WAIT_S = 8.0  # a screen picture can take a few seconds the first time
RETRY_S = 30.0  # after a failure, use the fallback this long before trying the helper again
STATUS_FRESH_S = 3.0
RELAUNCH_FOR_PERMISSION_S = 5.0  # macOS shows a new Screen Recording grant only to a freshly started process
SOCKET_PATH_MAX = 100  # sockaddr_un holds 104 bytes
SERVER_KEY = "GhostBotServer"  # in the helper's Info.plist: this build has `--serve` (older ones would ignore it)


@dataclass(frozen=True)
class Status:
    screen: bool
    access: bool


def _parse_status(line: str) -> Status | None:
    """`OK screen=1 access=0` → Status(screen=True, access=False)."""
    parts = line.split()
    if not parts or parts[0] != "OK":
        return None
    fields = dict(p.split("=", 1) for p in parts[1:] if "=" in p)
    if "screen" not in fields or "access" not in fields:
        return None
    return Status(screen=fields["screen"] == "1", access=fields["access"] == "1")


def _can_serve(app) -> bool:
    try:
        with open(app / "Contents" / "Info.plist", "rb") as f:
            return bool(plistlib.load(f).get(SERVER_KEY))
    except (OSError, plistlib.InvalidFileException):
        return False


def _socket_folder() -> str:
    folder = tempfile.mkdtemp(prefix="gb-")
    if len(os.path.join(folder, "s")) <= SOCKET_PATH_MAX:
        return folder
    shutil.rmtree(folder, ignore_errors=True)
    return tempfile.mkdtemp(prefix="gb-", dir="/tmp")


class Helper:
    def __init__(self) -> None:
        self.conn: socket.socket | None = None
        self.stream = None
        self.lock = threading.RLock()
        self.broken_until = 0.0
        self.status_at = 0.0
        self.status_cache: Status | None = None
        self.started_at = 0.0

    # ----------------------------------------------------------------- the connection

    def _launch(self) -> bool:
        from . import mac_notify

        app = mac_notify.helper()
        if app is None or not _can_serve(app):
            return False
        folder = _socket_folder()
        path = os.path.join(folder, "s")
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            listener.bind(path)
            listener.listen(1)
            listener.settimeout(LAUNCH_WAIT_S)
            token = secrets.token_hex(16)
            mac_notify.register(app)  # Launch Services must know the bundle to open it
            opened = subprocess.run(["/usr/bin/open", "-n", "-g", "-a", str(app), "--args", "--serve", path, token],
                                    capture_output=True, timeout=LAUNCH_WAIT_S)
            if opened.returncode:
                return False
            conn, _ = listener.accept()
            conn.settimeout(ANSWER_WAIT_S)
            stream = conn.makefile("rb")
            if stream.readline().decode("utf-8", "replace").strip() != f"HELLO {token}":
                stream.close()
                conn.close()
                return False
            self.conn, self.stream, self.started_at = conn, stream, time.monotonic()
            return True
        except (OSError, subprocess.SubprocessError):
            return False
        finally:
            listener.close()
            shutil.rmtree(folder, ignore_errors=True)

    def close(self) -> None:
        """Hang up; the helper exits when it sees the socket close."""
        with self.lock:
            for part in (self.stream, self.conn):
                with contextlib.suppress(OSError):
                    if part is not None:
                        part.close()
            self.conn = self.stream = None
            self.status_cache = None

    def _fail(self) -> None:
        self.close()
        self.broken_until = time.monotonic() + RETRY_S

    def call(self, request: str, body: bool = False) -> tuple[str, bytes] | None:
        """Send one request line; the answer's first line, and with `body` the bytes its size announces."""
        if time.monotonic() < self.broken_until:
            return None
        with self.lock:
            try:
                if self.conn is None and not self._launch():
                    self._fail()
                    return None
                self.conn.sendall(request.encode("utf-8") + b"\n")
                head = self.stream.readline().decode("utf-8", "replace").strip()
                if not head:
                    raise OSError("the helper hung up")
                if head.startswith("ERR unknown request"):  # an older helper: it can't do this
                    raise OSError(head)
                data = b""
                if body and head.startswith("OK "):
                    size = int(head.split()[1])
                    data = self.stream.read(size)
                    if len(data) != size:
                        raise OSError("the helper's picture was cut short")
                return head, data
            except (OSError, ValueError, IndexError):
                self._fail()
                return None

    # ----------------------------------------------------------------- what take-over asks of it

    def status(self, *, recheck: bool = False) -> Status | None:
        """What macOS lets Ghost Bot (the helper) do, or None without a usable helper. `recheck` restarts a helper
        that lacks a permission (at most every few seconds), since a new grant only shows in a new process."""
        now = time.monotonic()
        with self.lock:
            missing = self.status_cache is not None and not (self.status_cache.screen and self.status_cache.access)
            if recheck and missing and self.conn is not None and now - self.started_at > RELAUNCH_FOR_PERMISSION_S:
                self.close()
            if self.status_cache is not None and now - self.status_at < STATUS_FRESH_S:
                return self.status_cache
            answer = self.call("perms")
            self.status_cache = _parse_status(answer[0]) if answer else None
            self.status_at = now
            return self.status_cache

    def ask(self, what: str) -> None:
        """Show macOS' prompt for 'screen' or 'access' and list Ghost Bot in that settings pane."""
        self.call(f"ask {what}")
        self.status_cache = None

    def grab(self, display: int, max_width: int, quality: int) -> tuple[bytes, int, int] | None:
        answer = self.call(f"screen {display} {max_width} {quality}", body=True)
        if answer and not answer[0].startswith("OK "):
            self.close()  # a helper started before Screen Recording was allowed stays blind: the next one won't be
        if not answer or not answer[0].startswith("OK "):
            return None
        _, _, width, height = answer[0].split()
        return answer[1], int(width), int(height)

    def mouse(self, kind: int, x: float, y: float, button: int, clicks: int) -> bool:
        return self._ok(f"mouse {kind} {x:.2f} {y:.2f} {button} {clicks}")

    def scroll(self, vertical: int, horizontal: int) -> bool:
        return self._ok(f"scroll {vertical} {horizontal}")

    def key(self, code: int, flags: int = 0) -> bool:
        return self._ok(f"key {code} {flags}")

    def type_text(self, text: str) -> bool:
        return self._ok("type " + base64.b64encode(text.encode("utf-8")).decode("ascii"))

    def _ok(self, request: str) -> bool:
        answer = self.call(request)
        return bool(answer) and answer[0] == "OK"


helper = Helper()  # permissions, mouse and keyboard
screens = Helper()  # pictures, in a second helper so a frame being taken never holds up the mouse
