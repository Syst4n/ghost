"""Whole-Mac take-over: the macOS side of desktop.py, with the same functions.

The picture comes from ScreenCaptureKit through the notifier helper (GhostBotNotifier --screen-server, kept running),
or from macOS' own `screencapture` tool when the helper can't (macOS before 14, no helper installed). Mouse and
keyboard go in as CoreGraphics events through ctypes, so the hub needs nothing beyond the standard library and Pillow.

macOS asks the person first: the hub's Python needs Screen Recording (to see the screen) and Accessibility (to move
the mouse and type) in System Settings → Privacy & Security. `unavailable()` says which one is missing and opens
the right pane once.

Coordinates: CoreGraphics works in points on one global plane whose origin is the main display's top-left corner;
screens are (left, top, right, bottom) rectangles in those points, the main one first.
"""
from __future__ import annotations

import contextlib
import ctypes
import ctypes.util
import io
import os
import select
import subprocess
import sys
import tempfile
import threading
import time

Rect = tuple[int, int, int, int]

_cg = ctypes.CDLL(ctypes.util.find_library("CoreGraphics") or "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
_cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation") or "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
_ax = ctypes.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")


class CGPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


class CGSize(ctypes.Structure):
    _fields_ = [("width", ctypes.c_double), ("height", ctypes.c_double)]


class CGRect(ctypes.Structure):
    _fields_ = [("origin", CGPoint), ("size", CGSize)]


_cg.CGMainDisplayID.restype = ctypes.c_uint32
_cg.CGGetActiveDisplayList.argtypes = (ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_uint32))
_cg.CGGetActiveDisplayList.restype = ctypes.c_int32
_cg.CGDisplayBounds.argtypes = (ctypes.c_uint32,)
_cg.CGDisplayBounds.restype = CGRect
_cg.CGEventCreateMouseEvent.argtypes = (ctypes.c_void_p, ctypes.c_uint32, CGPoint, ctypes.c_uint32)
_cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
_cg.CGEventCreateKeyboardEvent.argtypes = (ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool)
_cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
_cg.CGEventKeyboardSetUnicodeString.argtypes = (ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(ctypes.c_uint16))
_cg.CGEventSetFlags.argtypes = (ctypes.c_void_p, ctypes.c_uint64)
_cg.CGEventSetIntegerValueField.argtypes = (ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int64)
# The non-variadic scroll call: ctypes can't pass C variadic arguments correctly on Apple silicon.
_cg.CGEventCreateScrollWheelEvent2.argtypes = (ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32,
                                               ctypes.c_int32, ctypes.c_int32, ctypes.c_int32)
_cg.CGEventCreateScrollWheelEvent2.restype = ctypes.c_void_p
_cg.CGEventPost.argtypes = (ctypes.c_uint32, ctypes.c_void_p)
_cg.CGPreflightScreenCaptureAccess.restype = ctypes.c_bool
_cg.CGRequestScreenCaptureAccess.restype = ctypes.c_bool
_cf.CFRelease.argtypes = (ctypes.c_void_p,)
_ax.AXIsProcessTrusted.restype = ctypes.c_bool

HID_TAP = 0
MOVED, LEFT_DOWN, LEFT_UP, RIGHT_DOWN, RIGHT_UP, LEFT_DRAGGED, RIGHT_DRAGGED = 5, 1, 2, 3, 4, 6, 7
LEFT_BUTTON, RIGHT_BUTTON = 0, 1
CLICK_STATE = 1  # kCGMouseEventClickState
SCROLL_PIXELS = 0
COMMAND_FLAG = 0x100000
KEY_C = 8
DOUBLE_CLICK_S = 0.4

KEYCODES = {  # key name (as the viewer sends it): macOS virtual key code
    "Enter": 36, "Backspace": 51, "Tab": 48, "Escape": 53, "Delete": 117, "ArrowLeft": 123, "ArrowRight": 124,
    "ArrowDown": 125, "ArrowUp": 126, "Home": 115, "End": 119, "PageUp": 116, "PageDown": 121,
}

PRIVACY_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_{}"
_asked: set[str] = set()
_held = {"left": False, "right": False}
_last_click = {"at": 0.0, "count": 0, "where": (0.0, 0.0)}


def _open_privacy(pane: str) -> None:
    """Open System Settings at the pane that grants a permission, once per hub run."""
    if pane in _asked:
        return
    _asked.add(pane)
    subprocess.run(["/usr/bin/open", PRIVACY_PANE.format(pane)], capture_output=True, timeout=15)


def problem() -> str:
    """Why the whole Mac can't be shown right now, or "" when it can. Only looks: safe to call often."""
    try:
        from PIL import Image  # noqa: F401
    except ImportError:
        return "Whole-Mac take-over needs Pillow in the hub's Python."
    if not _cg.CGPreflightScreenCaptureAccess():
        return (f"macOS hasn't let Ghost Bot's hub see the screen yet. In System Settings → Privacy & Security → "
                f"Screen & System Audio Recording, turn on {hub_program()}, then try again.")
    if not _ax.AXIsProcessTrusted():
        return (f"macOS hasn't let Ghost Bot's hub use the mouse and keyboard yet. In System Settings → Privacy & "
                f"Security → Accessibility, turn on {hub_program()}, then try again.")
    return ""


def hub_program() -> str:
    """The program macOS asks about: the hub's real Python (the venv's `python` is only a link to it)."""
    real = os.path.realpath(sys.executable)
    return f"\"{os.path.basename(real)}\" ({real})"


def unavailable() -> str:
    """Like problem(), and the first time also asks macOS for the missing permission and opens its settings pane."""
    why = problem()
    if why and not _cg.CGPreflightScreenCaptureAccess():
        _cg.CGRequestScreenCaptureAccess()
        _open_privacy("ScreenCapture")
    elif why and not _ax.AXIsProcessTrusted():
        _open_privacy("Accessibility")
    return why


def _bounds(display: int) -> Rect:
    r = _cg.CGDisplayBounds(display)
    left, top = int(r.origin.x), int(r.origin.y)
    return left, top, left + int(r.size.width), top + int(r.size.height)


SCREENS_FRESH_S = 2.0  # every mouse move maps through the display layout; ask CoreGraphics at most this often
_screens_cache: dict = {"at": 0.0, "rects": []}
_display_ids: dict[Rect, int] = {}  # each screen's CoreGraphics display id, for the ScreenCaptureKit helper


def screens() -> list[Rect]:
    """Every display, the main one first (cached for a moment: a drag sends dozens of moves a second)."""
    now = time.monotonic()
    if _screens_cache["rects"] and now - _screens_cache["at"] < SCREENS_FRESH_S:
        return list(_screens_cache["rects"])
    rects = _list_screens()
    _screens_cache.update(at=now, rects=rects)
    return list(rects)


def _list_screens() -> list[Rect]:
    ids = (ctypes.c_uint32 * 16)()
    count = ctypes.c_uint32(0)
    main = _cg.CGMainDisplayID()
    if _cg.CGGetActiveDisplayList(16, ids, ctypes.byref(count)) != 0 or not count.value:
        found = [main]
    else:
        found = sorted(ids[: count.value], key=lambda d: (d != main, _bounds(d)[0], _bounds(d)[1]))
    _display_ids.clear()
    _display_ids.update({_bounds(d): d for d in found})
    return [_bounds(d) for d in found]


def virtual() -> Rect:
    rects = screens()
    return (min(r[0] for r in rects), min(r[1] for r in rects), max(r[2] for r in rects), max(r[3] for r in rects))


class _ScreenHelper:
    """The notifier helper's ScreenCaptureKit mode (`--screen-server`), kept running between frames: a frame costs
    a few tens of milliseconds there, against a few hundred for a fresh `screencapture` run."""

    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.lock = threading.Lock()
        self.broken_until = 0.0

    def _start(self) -> subprocess.Popen | None:
        from . import mac_notify
        app = mac_notify.helper()
        if app is None:
            return None
        return subprocess.Popen([str(app / mac_notify.EXECUTABLE), "--screen-server"], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)

    def _read(self, proc: subprocess.Popen, size: int) -> bytes:
        out = b""
        while len(out) < size:
            ready, _, _ = select.select([proc.stdout], [], [], HELPER_WAIT_S)
            chunk = proc.stdout.read(size - len(out)) if ready else b""
            if not chunk:
                raise OSError("the screen helper stopped answering")
            out += chunk
        return out

    def _line(self, proc: subprocess.Popen) -> str:
        line = b""
        while not line.endswith(b"\n"):
            line += self._read(proc, 1)
        return line.decode("utf-8", errors="replace").strip()

    def grab(self, display: int, max_width: int, quality: int) -> tuple[bytes, int, int] | None:
        """A JPEG of one display, or None (no helper, too old a macOS, no permission): then the caller falls back."""
        if time.monotonic() < self.broken_until:
            return None
        with self.lock:
            try:
                if self.proc is None or self.proc.poll() is not None:
                    self.proc = self._start()
                if self.proc is None:
                    self.broken_until = time.monotonic() + HELPER_RETRY_S
                    return None
                self.proc.stdin.write(f"{display} {max_width} {quality}\n".encode())
                head = self._line(self.proc).split()
                if not head or head[0] != "OK" or len(head) != 4:
                    self.broken_until = time.monotonic() + HELPER_RETRY_S
                    return None
                size, width, height = int(head[1]), int(head[2]), int(head[3])
                return self._read(self.proc, size), width, height
            except (OSError, ValueError):
                with contextlib.suppress(OSError):
                    self.proc.kill()
                self.proc = None
                self.broken_until = time.monotonic() + HELPER_RETRY_S
                return None


HELPER_WAIT_S = 6.0
HELPER_RETRY_S = 30.0
_helper = _ScreenHelper()


def grab(screen: Rect | None = None, max_width: int = 1600, quality: int = 60) -> tuple[bytes, int, int]:
    """One display (or the main one) as JPEG: (bytes, picture width, picture height)."""
    screen = screen or screens()[0]
    display = _display_ids.get(screen)
    fast = _helper.grab(display, max_width, quality) if display is not None else None
    if fast:
        return fast
    return _grab_screencapture(screen, max_width, quality)


def _grab_screencapture(screen: Rect, max_width: int, quality: int) -> tuple[bytes, int, int]:
    """The fallback: macOS' `screencapture` tool, one run per frame."""
    from PIL import Image

    left, top, right, bottom = screen
    with tempfile.TemporaryDirectory(prefix="ghostbot-screen-") as folder:
        path = os.path.join(folder, "screen.png")
        # -x: no shutter sound; -C: include the pointer; -R: just this display's rectangle (points).
        done = subprocess.run(["/usr/sbin/screencapture", "-x", "-C", "-t", "png",
                               "-R", f"{left},{top},{right - left},{bottom - top}", path],
                              capture_output=True, text=True, timeout=15)
        if done.returncode or not os.path.isfile(path):
            raise RuntimeError("macOS refused the screen picture: " + (done.stderr or "no picture").strip()[:200])
        with Image.open(path) as shot:
            shot.load()
            real_w, real_h = shot.size
            width, height = (max_width, round(real_h * max_width / real_w)) if real_w > max_width else (real_w, real_h)
            picture = shot.convert("RGB")
    if (width, height) != (real_w, real_h):
        picture = picture.resize((width, height), Image.LANCZOS, reducing_gap=2.0)
    out = io.BytesIO()
    picture.save(out, "JPEG", quality=quality)
    return out.getvalue(), width, height


def on_desktop(x: float, y: float, screen: Rect) -> tuple[float, float]:
    """A spot given as 0..1 over one display's picture, as 0..1 over the whole desktop."""
    vx, vy, vr, vb = virtual()
    px = screen[0] + min(max(x, 0.0), 1.0) * (screen[2] - screen[0] - 1)
    py = screen[1] + min(max(y, 0.0), 1.0) * (screen[3] - screen[1] - 1)
    return (px - vx) / max(vr - vx - 1, 1), (py - vy) / max(vb - vy - 1, 1)


def _point(x: float, y: float) -> CGPoint:
    vx, vy, vr, vb = virtual()
    return CGPoint(vx + min(max(x, 0.0), 1.0) * (vr - vx - 1), vy + min(max(y, 0.0), 1.0) * (vb - vy - 1))


def _post(event) -> None:
    if not event:
        return
    _cg.CGEventPost(HID_TAP, event)
    _cf.CFRelease(event)


def _mouse_event(kind: int, where: CGPoint, button: int, clicks: int = 1):
    event = _cg.CGEventCreateMouseEvent(None, kind, where, button)
    if event and kind not in (MOVED, LEFT_DRAGGED, RIGHT_DRAGGED):
        _cg.CGEventSetIntegerValueField(event, CLICK_STATE, clicks)
    return event


def _click_count(where: CGPoint) -> int:
    """macOS needs the click count on the event itself to see a double-click."""
    now = time.monotonic()
    near = abs(where.x - _last_click["where"][0]) < 5 and abs(where.y - _last_click["where"][1]) < 5
    count = _last_click["count"] + 1 if near and now - _last_click["at"] < DOUBLE_CLICK_S else 1
    _last_click.update(at=now, count=count, where=(where.x, where.y))
    return count


def mouse(kind: str, x: float, y: float, button: str = "left", dx: float = 0, dy: float = 0) -> None:
    """kind: move, down, up, click or wheel. x and y from 0 to 1 over the whole desktop."""
    where = _point(x, y)
    right = button == "right"
    which = RIGHT_BUTTON if right else LEFT_BUTTON
    down, up = (RIGHT_DOWN, RIGHT_UP) if right else (LEFT_DOWN, LEFT_UP)
    if kind == "move":
        dragging = LEFT_DRAGGED if _held["left"] else RIGHT_DRAGGED if _held["right"] else MOVED
        _post(_mouse_event(dragging, where, RIGHT_BUTTON if dragging == RIGHT_DRAGGED else LEFT_BUTTON))
    elif kind == "down":
        _held["right" if right else "left"] = True
        _post(_mouse_event(down, where, which, _click_count(where)))
    elif kind == "up":
        _held["right" if right else "left"] = False
        _post(_mouse_event(up, where, which, _last_click["count"] or 1))
    elif kind == "click":
        clicks = _click_count(where)
        _post(_mouse_event(MOVED, where, LEFT_BUTTON))
        _post(_mouse_event(down, where, which, clicks))
        _post(_mouse_event(up, where, which, clicks))
    elif kind == "wheel":
        _post(_mouse_event(MOVED, where, LEFT_BUTTON))
        # The page moves down for a positive dy; a scroll event's positive value moves it up.
        vertical = int(max(min(-dy, 1200), -1200))
        horizontal = int(max(min(-dx, 1200), -1200))
        _post(_cg.CGEventCreateScrollWheelEvent2(None, SCROLL_PIXELS, 2, vertical, horizontal, 0))


def _key_event(code: int, down: bool, text: str = "", flags: int = 0):
    event = _cg.CGEventCreateKeyboardEvent(None, code, down)
    if event and text:
        units = text.encode("utf-16-le")
        buffer = (ctypes.c_uint16 * (len(units) // 2)).from_buffer_copy(units)
        _cg.CGEventKeyboardSetUnicodeString(event, len(units) // 2, buffer)
    if event and flags:
        _cg.CGEventSetFlags(event, flags)
    return event


def type_text(text: str) -> None:
    for ch in text:
        if ch in "\r\n":
            key("Enter")
            continue
        _post(_key_event(0, True, ch))
        _post(_key_event(0, False, ch))


def key(name: str) -> None:
    code = KEYCODES.get(name)
    if code is None:
        return
    _post(_key_event(code, True))
    _post(_key_event(code, False))


def clipboard_text() -> str:
    done = subprocess.run(["/usr/bin/pbpaste"], capture_output=True, timeout=10)
    return done.stdout.decode("utf-8", errors="replace")


def copy_selection() -> str:
    """Cmd+C in whatever has focus, then what landed on the Mac's clipboard."""
    _post(_key_event(KEY_C, True, flags=COMMAND_FLAG))
    _post(_key_event(KEY_C, False, flags=COMMAND_FLAG))
    time.sleep(0.25)
    return clipboard_text()
