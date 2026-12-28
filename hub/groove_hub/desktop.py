"""Whole-PC take-over on Windows (a Mac hub uses desktop_mac.py, imported at the end): a picture of the desktop out, Owner's mouse and keyboard in.

Only the standard library (ctypes, SendInput) plus Pillow's ImageGrab, which the hub already uses for photos.
It works when the hub runs in Owner's signed-in Windows session (the watchdog task does); a locked screen or a
UAC prompt is a secure desktop no program can see or click, and the viewer says so.

The picture is one screen at a time (the main one first; the viewer can switch). Coordinates arrive as 0..1 over
that picture, become a spot on the whole virtual desktop, and go to SendInput as absolute "virtual desk" units
(0..65535). The hub process is made DPI-aware once, so screen sizes and the picture are both in real pixels.
"""
from __future__ import annotations

import io
import os
import sys
import time

IS_WINDOWS = os.name == "nt"

if IS_WINDOWS:  # pragma: no cover - Windows only
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    ULONG_PTR = ctypes.c_size_t

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                    ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]

    class _UNION(ctypes.Union):
        _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("u", _UNION)]

    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    user32.SendInput.restype = wintypes.UINT
    user32.OpenInputDesktop.restype = wintypes.HANDLE
    user32.OpenInputDesktop.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    user32.CloseDesktop.argtypes = (wintypes.HANDLE,)
    wtsapi32 = ctypes.WinDLL("wtsapi32", use_last_error=True)
    wtsapi32.WTSQuerySessionInformationW.argtypes = (wintypes.HANDLE, wintypes.DWORD, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p),
                                                     ctypes.POINTER(wintypes.DWORD))
    wtsapi32.WTSFreeMemory.argtypes = (ctypes.c_void_p,)
    user32.OpenClipboard.argtypes = (wintypes.HWND,)
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.GetClipboardData.argtypes = (wintypes.UINT,)
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = (wintypes.HGLOBAL,)
    kernel32.GlobalUnlock.argtypes = (wintypes.HGLOBAL,)

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

    MONITORENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
    user32.EnumDisplayMonitors.argtypes = (wintypes.HDC, ctypes.c_void_p, MONITORENUMPROC, wintypes.LPARAM)
    user32.GetMonitorInfoW.argtypes = (wintypes.HMONITOR, ctypes.POINTER(MONITORINFO))

    def _dpi_aware() -> None:
        # Real pixels everywhere (the hub has no windows of its own, so nothing else changes).
        try:
            if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):  # per monitor v2
                return
        except (AttributeError, OSError):
            pass
        try:
            ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
        except (AttributeError, OSError):
            pass

    _dpi_aware()

MOVE, LEFTDOWN, LEFTUP, RIGHTDOWN, RIGHTUP = 0x0001, 0x0002, 0x0004, 0x0008, 0x0010
WHEEL, HWHEEL, VIRTUALDESK, ABSOLUTE = 0x0800, 0x1000, 0x4000, 0x8000
KEYUP, UNICODE, EXTENDED = 0x0002, 0x0004, 0x0001

VK = {  # key name: (virtual key, extended)
    "Enter": (0x0D, False), "Backspace": (0x08, False), "Tab": (0x09, False), "Escape": (0x1B, False),
    "Delete": (0x2E, True), "ArrowLeft": (0x25, True), "ArrowUp": (0x26, True), "ArrowRight": (0x27, True),
    "ArrowDown": (0x28, True), "Home": (0x24, True), "End": (0x23, True), "PageUp": (0x21, True),
    "PageDown": (0x22, True),
}
CTRL, KEY_C = 0x11, 0x43


def problem() -> str:
    """Why the whole computer can't be shown right now, or "" (a Mac's version only looks, never asks)."""
    return unavailable()


LOCKED = ("Your PC is locked, so Windows shows only its lock screen and takes no clicks or keys. Unlock it on the PC first, then try "
          "again. The bot's own browser also works while the PC is locked.")


def locked() -> bool:
    """Windows' own answer. The lock screen with the clock and the picture is still the normal desktop for OpenInputDesktop, so
    the viewer opened on it: no windows to see, and every tap went nowhere (Owner, 27 Dec 2026)."""
    buf, size = ctypes.c_void_p(), wintypes.DWORD()
    if not wtsapi32.WTSQuerySessionInformationW(None, 0xFFFFFFFF, 25, ctypes.byref(buf), ctypes.byref(size)):  # this session, WTSSessionInfoEx
        return False
    try:  # WTSINFOEXW: level, padding, session, state, flags (0 = locked, 1 = unlocked)
        return size.value >= 20 and ctypes.cast(buf, ctypes.POINTER(wintypes.DWORD))[4] == 0
    finally:
        wtsapi32.WTSFreeMemory(buf)


def unavailable() -> str:
    """Why the whole PC can't be shown right now, or "" when it can."""
    if not IS_WINDOWS:
        return "Whole-computer take-over works only when the hub runs on Windows or a Mac."
    try:
        from PIL import ImageGrab  # noqa: F401
    except ImportError:
        return "Whole-PC take-over needs Pillow in the hub's Python."
    if locked():
        return LOCKED
    desk = user32.OpenInputDesktop(0, False, 0x0100)  # DESKTOP_SWITCHDESKTOP: refused while locked or on a UAC prompt
    if not desk:
        return "The PC's screen is locked (or a Windows security prompt is open), so it can't be shown. Unlock it first."
    user32.CloseDesktop(desk)
    return ""


Rect = tuple[int, int, int, int]  # left, top, right, bottom in real pixels


def virtual() -> Rect:
    x, y = user32.GetSystemMetrics(76), user32.GetSystemMetrics(77)
    return x, y, x + user32.GetSystemMetrics(78), y + user32.GetSystemMetrics(79)


def screens() -> list[Rect]:
    """Every screen, the main one first."""
    found: list[tuple[bool, Rect]] = []

    def each(handle, _hdc, _rect, _data):
        info = MONITORINFO(cbSize=ctypes.sizeof(MONITORINFO))
        if user32.GetMonitorInfoW(handle, ctypes.byref(info)):
            r = info.rcMonitor
            found.append((bool(info.dwFlags & 1), (r.left, r.top, r.right, r.bottom)))
        return True

    user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(each), 0)
    found.sort(key=lambda f: (not f[0], f[1][0], f[1][1]))
    return [r for _, r in found] or [virtual()]


def grab(screen: Rect | None = None, max_width: int = 1600, quality: int = 60) -> tuple[bytes, int, int]:
    """One screen (or the whole desktop) as JPEG: (bytes, picture width, picture height).

    Only that screen is copied (a bbox, not every monitor then a crop). With OpenCV in the hub's Python (Hermes ships
    it) the shrink is INTER_AREA and the JPEG is libjpeg-turbo: text stays readable at 1600 px where the old bilinear
    1200 px picture was blurry (Owner, 4 Dec 2026), and a frame costs ~55 ms, so the viewer can run at ~15 fps."""
    from PIL import Image, ImageGrab

    shot = ImageGrab.grab(bbox=screen, all_screens=True) if screen else ImageGrab.grab(all_screens=True)
    real_w, real_h = shot.size
    width, height = (max_width, round(real_h * max_width / real_w)) if real_w > max_width else (real_w, real_h)
    try:
        import cv2
        import numpy as np

        pixels = np.asarray(shot.convert("RGB"))[:, :, ::-1]
        if (width, height) != (real_w, real_h):
            pixels = cv2.resize(pixels, (width, height), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", pixels, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ok:
            return buf.tobytes(), width, height
    except ImportError:
        pass
    if (width, height) != (real_w, real_h):
        shot = shot.resize((width, height), Image.LANCZOS, reducing_gap=2.0)
    out = io.BytesIO()
    shot.convert("RGB").save(out, "JPEG", quality=quality)
    return out.getvalue(), width, height


def on_desktop(x: float, y: float, screen: Rect) -> tuple[float, float]:
    """A spot given as 0..1 over one screen's picture, as 0..1 over the whole virtual desktop."""
    vx, vy, vr, vb = virtual()
    px = screen[0] + min(max(x, 0.0), 1.0) * (screen[2] - screen[0] - 1)
    py = screen[1] + min(max(y, 0.0), 1.0) * (screen[3] - screen[1] - 1)
    return (px - vx) / max(vr - vx - 1, 1), (py - vy) / max(vb - vy - 1, 1)


def _send(*items) -> None:
    arr = (INPUT * len(items))(*items)
    if user32.SendInput(len(items), arr, ctypes.sizeof(INPUT)) < len(items):
        raise OSError(unavailable() or "Windows didn't take that tap or key. Try again.")


def _mouse_input(flags: int, x: float = 0, y: float = 0, data: int = 0):
    nx, ny = round(min(max(x, 0.0), 1.0) * 65535), round(min(max(y, 0.0), 1.0) * 65535)
    return INPUT(type=0, u=_UNION(mi=MOUSEINPUT(nx, ny, data & 0xFFFFFFFF, flags | ABSOLUTE | VIRTUALDESK, 0, 0)))


def _key_input(vk: int = 0, scan: int = 0, flags: int = 0):
    return INPUT(type=1, u=_UNION(ki=KEYBDINPUT(vk, scan, flags, 0, 0)))


def mouse(kind: str, x: float, y: float, button: str = "left", dx: float = 0, dy: float = 0) -> None:
    """kind: move, down, up, click or wheel. x and y from 0 to 1 over the whole desktop."""
    down, up = (RIGHTDOWN, RIGHTUP) if button == "right" else (LEFTDOWN, LEFTUP)
    if kind == "move":
        _send(_mouse_input(MOVE, x, y))
    elif kind == "down":
        _send(_mouse_input(MOVE, x, y), _mouse_input(down, x, y))
    elif kind == "up":
        _send(_mouse_input(MOVE, x, y), _mouse_input(up, x, y))
    elif kind == "click":
        _send(_mouse_input(MOVE, x, y), _mouse_input(down, x, y), _mouse_input(up, x, y))
    elif kind == "wheel":
        items = [_mouse_input(MOVE, x, y)]
        if dy:  # the page moves down for a positive dy; Windows' wheel is the other way round
            items.append(_mouse_input(WHEEL, x, y, int(max(min(-dy * 1.2, 1200), -1200))))
        if dx:
            items.append(_mouse_input(HWHEEL, x, y, int(max(min(dx * 1.2, 1200), -1200))))
        _send(*items)


def type_text(text: str) -> None:
    for ch in text:
        if ch in "\r\n":
            key("Enter")
            continue
        units = ch.encode("utf-16-le")
        for i in range(0, len(units), 2):
            unit = int.from_bytes(units[i:i + 2], "little")
            _send(_key_input(scan=unit, flags=UNICODE), _key_input(scan=unit, flags=UNICODE | KEYUP))


def key(name: str) -> None:
    if name not in VK:
        return
    vk, ext = VK[name]
    flags = EXTENDED if ext else 0
    _send(_key_input(vk, flags=flags), _key_input(vk, flags=flags | KEYUP))


def clipboard_text() -> str:
    if not user32.OpenClipboard(None):
        return ""
    try:
        handle = user32.GetClipboardData(13)  # CF_UNICODETEXT
        if not handle:
            return ""
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return ""
        try:
            return ctypes.wstring_at(ptr)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def copy_selection() -> str:
    """Ctrl+C in whatever has focus, then what landed on the PC's clipboard."""
    _send(_key_input(CTRL), _key_input(KEY_C), _key_input(KEY_C, flags=KEYUP), _key_input(CTRL, flags=KEYUP))
    time.sleep(0.25)
    return clipboard_text()


# A Mac hub uses the same functions built on macOS' own screen capture and CoreGraphics events (desktop_mac.py).
if sys.platform == "darwin":  # pragma: no cover - macOS only
    from .desktop_mac import (  # noqa: F401,E402,F811
        clipboard_text, copy_selection, grab, key, mouse, on_desktop, problem, screens, type_text, unavailable, virtual,
    )
