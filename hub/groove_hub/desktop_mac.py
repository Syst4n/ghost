"""Whole-Mac take-over: the macOS side of desktop.py, with the same functions.

The notifier helper does the work when it can (mac_helper.py: GhostBotNotifier --serve, launched through Launch
Services and kept running): the picture through ScreenCaptureKit, mouse and keyboard as CoreGraphics events. macOS
then asks for Screen Recording and Accessibility for "Ghost Bot", a grant that outlives Hermes updating its Python.
Without a usable helper (a checkout that never built the app, an old build) the hub's own Python does both: the
picture through macOS' `screencapture` tool, the events through ctypes, needing Python itself to be allowed.

`problem()` says which permission is missing and for which program; `unavailable()` also shows macOS' prompt and
opens the right pane once.

Coordinates: CoreGraphics works in points on one global plane whose origin is the main display's top-left corner;
screens are (left, top, right, bottom) rectangles in those points, the main one first.
"""
from __future__ import annotations

import contextlib
import ctypes
import ctypes.util
import io
import os
import subprocess
import sys
import tempfile
import threading
import time

from . import mac_helper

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


SCREEN_PANE, ACCESS_PANE = "ScreenCapture", "Accessibility"
SCREEN_SETTING = "Screen & System Audio Recording"
GHOST_BOT = "\"Ghost Bot\""


def _missing() -> tuple[str, str] | None:
    """The first permission take-over still lacks, as (pane, program to turn on), or None when it has both. With a
    helper only Ghost Bot's own permissions count: the hub's Python stands in only on a Mac without the app."""
    status = mac_helper.helper.status(recheck=True)
    if status is None:
        if not _cg.CGPreflightScreenCaptureAccess():
            return SCREEN_PANE, hub_program()
        if not _ax.AXIsProcessTrusted():
            return ACCESS_PANE, hub_program()
        return None
    if not status.screen:
        return SCREEN_PANE, GHOST_BOT
    if not status.access:
        return ACCESS_PANE, GHOST_BOT
    return None


def problem() -> str:
    """Why the whole Mac can't be shown right now, or "" when it can. Only looks: safe to call often."""
    try:
        from PIL import Image  # noqa: F401
    except ImportError:
        return "Whole-Mac take-over needs Pillow in the hub's Python."
    missing = _missing()
    if missing is None:
        return ""
    pane, program = missing
    if pane == SCREEN_PANE:
        return (f"macOS hasn't let Ghost Bot see the screen yet. In System Settings → Privacy & Security → "
                f"{SCREEN_SETTING}, turn on {program}, then try again.")
    return (f"macOS hasn't let Ghost Bot use the mouse and keyboard yet. In System Settings → Privacy & Security → "
            f"Accessibility, turn on {program}, then try again.")


def hub_program() -> str:
    """The program macOS asks about: the hub's real Python (the venv's `python` is only a link to it)."""
    real = os.path.realpath(sys.executable)
    return f"\"{os.path.basename(real)}\" ({real})"


def unavailable() -> str:
    """Like problem(), and the first time also asks macOS for the missing permission (which lists Ghost Bot, or the
    hub's Python, in that pane) and opens its settings pane."""
    why = problem()
    missing = _missing() if why else None
    if missing is None or missing[0] in _asked:
        return why
    pane, program = missing
    if program == GHOST_BOT:
        mac_helper.helper.ask("screen" if pane == SCREEN_PANE else "access")
    elif pane == SCREEN_PANE:
        _cg.CGRequestScreenCaptureAccess()
    _open_privacy(pane)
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


def grab(screen: Rect | None = None, max_width: int = 1600, quality: int = 60) -> tuple[bytes, int, int]:
    """One display (or the main one) as JPEG: (bytes, picture width, picture height)."""
    screen = screen or screens()[0]
    display = _display_ids.get(screen)
    status = mac_helper.helper.status()
    fast = mac_helper.screens.grab(display, max_width, quality) if display is not None and status and status.screen else None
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


def _helper_input() -> mac_helper.Helper | None:
    """The helper, when macOS lets it (Ghost Bot) use the mouse and keyboard; else the hub posts events itself."""
    status = mac_helper.helper.status()
    return mac_helper.helper if status and status.access else None


def _send_mouse(kind: int, where: CGPoint, button: int, clicks: int = 1) -> None:
    via = _helper_input()
    if via and via.mouse(kind, where.x, where.y, button, clicks):
        return
    event = _cg.CGEventCreateMouseEvent(None, kind, where, button)
    if event and kind not in (MOVED, LEFT_DRAGGED, RIGHT_DRAGGED):
        _cg.CGEventSetIntegerValueField(event, CLICK_STATE, clicks)
    _post(event)


def _send_scroll(vertical: int, horizontal: int) -> None:
    via = _helper_input()
    if via and via.scroll(vertical, horizontal):
        return
    _post(_cg.CGEventCreateScrollWheelEvent2(None, SCROLL_PIXELS, 2, vertical, horizontal, 0))


def _send_key(code: int, flags: int = 0) -> None:
    via = _helper_input()
    if via and via.key(code, flags):
        return
    _post(_key_event(code, True, flags=flags))
    _post(_key_event(code, False, flags=flags))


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
        _send_mouse(dragging, where, RIGHT_BUTTON if dragging == RIGHT_DRAGGED else LEFT_BUTTON)
    elif kind == "down":
        _held["right" if right else "left"] = True
        _send_mouse(down, where, which, _click_count(where))
    elif kind == "up":
        _held["right" if right else "left"] = False
        _send_mouse(up, where, which, _last_click["count"] or 1)
    elif kind == "click":
        clicks = _click_count(where)
        _send_mouse(MOVED, where, LEFT_BUTTON)
        _send_mouse(down, where, which, clicks)
        _send_mouse(up, where, which, clicks)
    elif kind == "wheel":
        _send_mouse(MOVED, where, LEFT_BUTTON)
        # The page moves down for a positive dy; a scroll event's positive value moves it up.
        vertical = int(max(min(-dy, 1200), -1200))
        horizontal = int(max(min(-dx, 1200), -1200))
        _send_scroll(vertical, horizontal)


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
    via = _helper_input()
    if via and via.type_text(text):
        return
    for ch in text:
        if ch in "\r\n":
            key("Enter")
            continue
        _post(_key_event(0, True, ch))
        _post(_key_event(0, False, ch))


def key(name: str) -> None:
    code = KEYCODES.get(name)
    if code is not None:
        _send_key(code)


def clipboard_text() -> str:
    done = subprocess.run(["/usr/bin/pbpaste"], capture_output=True, timeout=10)
    return done.stdout.decode("utf-8", errors="replace")


def copy_selection() -> str:
    """Cmd+C in whatever has focus, then what landed on the Mac's clipboard."""
    _send_key(KEY_C, COMMAND_FLAG)
    time.sleep(0.25)
    return clipboard_text()
