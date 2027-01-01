"""Copy a chat's file onto this computer's clipboard, so it pastes as a file in Explorer, a mail or another app.

A web page can only put text and pictures there. The hub runs on the same computer and has the file, so it does it for
the apps on this computer (app.file_copy, loopback only).
"""
from __future__ import annotations

import ctypes
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

NAMED = Path(tempfile.gettempdir()) / "ghost-bot-copied"
KEEP_S = 24 * 3600
CF_HDROP, GMEM_MOVEABLE = 15, 0x0002


def named(path: Path, name: str, key: str) -> Path:
    """The file under the name it was sent with: an upload is stored as "<id>-<name>", and that would be pasted."""
    if path.name == name:
        return path
    for old in NAMED.glob("*"):
        if re.fullmatch(r"[0-9a-f]{16}", old.name) and time.time() - old.stat().st_mtime > KEEP_S:
            shutil.rmtree(old, ignore_errors=True)
    folder = NAMED / key
    folder.mkdir(parents=True, exist_ok=True)
    os.utime(folder)
    out = folder / name
    if not out.is_file() or out.stat().st_size != path.stat().st_size:
        shutil.copyfile(path, out)
    return out


def drop_list(paths: list[Path]) -> bytes:
    """Windows' DROPFILES: a 20-byte head, then the paths in UTF-16, each ended by a zero and the list by one more."""
    return struct.pack("<IiiII", 20, 0, 0, 0, 1) + ("".join(f"{p}\0" for p in paths) + "\0").encode("utf-16-le")


def put(path: Path) -> None:
    """Raises OSError when the clipboard didn't take it."""
    if sys.platform == "win32":
        _put_windows(path)
    elif sys.platform == "darwin":
        script = "on run argv\nset the clipboard to (POSIX file (item 1 of argv))\nend run"
        done = subprocess.run(["/usr/bin/osascript", "-e", script, str(path)], capture_output=True, timeout=10, check=False)
        if done.returncode:
            raise OSError("macOS did not take the file")
    else:
        raise OSError("not supported on this system")


def _put_windows(path: Path) -> None:
    user, kernel = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32", use_last_error=True)
    ptr = ctypes.c_void_p
    for fn, res, args in ((kernel.GlobalAlloc, ptr, [ctypes.c_uint, ctypes.c_size_t]), (kernel.GlobalLock, ptr, [ptr]),
                          (kernel.GlobalUnlock, ctypes.c_int, [ptr]), (kernel.GlobalFree, ptr, [ptr]),
                          (user.OpenClipboard, ctypes.c_int, [ptr]), (user.SetClipboardData, ptr, [ctypes.c_uint, ptr]),
                          (user.RegisterClipboardFormatW, ctypes.c_uint, [ctypes.c_wchar_p]),
                          (user.CreateWindowExW, ptr, [ctypes.c_uint, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint] + [ctypes.c_int] * 4 + [ptr] * 4),
                          (user.DestroyWindow, ctypes.c_int, [ptr])):
        fn.restype, fn.argtypes = res, args

    def give(fmt: int, data: bytes) -> bool:
        memory = kernel.GlobalAlloc(GMEM_MOVEABLE, len(data))
        at = memory and kernel.GlobalLock(memory)
        if not at:
            return False
        ctypes.memmove(at, data, len(data))
        kernel.GlobalUnlock(memory)
        if user.SetClipboardData(fmt, memory):
            return True  # Windows owns the memory now
        kernel.GlobalFree(memory)
        return False

    # The clipboard needs an owner window. It goes at once: one that stays without answering stalls the next app's copy.
    window = user.CreateWindowExW(0, "STATIC", None, 0, 0, 0, 0, 0, ptr(-3), None, None, None)  # -3: message-only
    if not window:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        for _ in range(12):
            if user.OpenClipboard(window):
                break
            time.sleep(0.03)  # another app is reading it
        else:
            raise OSError("another app is using the clipboard")
        try:
            user.EmptyClipboard()
            if not give(CF_HDROP, drop_list([path])):
                raise OSError("Windows did not take the file")
            give(user.RegisterClipboardFormatW("Preferred DropEffect"), struct.pack("<I", 1))  # paste copies, never moves
        finally:
            user.CloseClipboard()
    finally:
        user.DestroyWindow(window)
