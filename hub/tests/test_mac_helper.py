"""Whole-Mac take-over through the Ghost Bot helper: the socket protocol, and which program problem() names."""
from __future__ import annotations

import base64
import os
import plistlib
import socket
import sys
import threading
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import mac_helper, mac_notify  # noqa: E402

needs_unix_sockets = pytest.mark.skipif(not hasattr(socket, "AF_UNIX"), reason="the helper talks over a Unix socket (Mac)")

JPEG = b"\xff\xd8fake-jpeg\xff\xd9"


def fake_open(answers: dict[str, str], seen: list[str], token_override: str | None = None):
    """Stands in for `open -n -g -a <helper> --args --serve <socket> <token>`: a thread plays the helper."""

    def run(args, **kw):
        path, token = args[-2], args[-1]

        def helper():
            conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            conn.connect(path)
            stream = conn.makefile("rwb", buffering=0)
            stream.write(f"HELLO {token_override or token}\n".encode())
            for raw in stream:
                line = raw.decode().strip()
                seen.append(line)
                word = line.split()[0]
                if word == "screen":
                    stream.write(f"OK {len(JPEG)} 800 500\n".encode() + JPEG)
                else:
                    stream.write((answers.get(word, "ERR unknown request") + "\n").encode())
            conn.close()

        threading.Thread(target=helper, daemon=True).start()
        return SimpleNamespace(returncode=0, stdout=b"", stderr=b"")

    return run


def with_fake(answers, seen, **kw):
    return (patch.object(mac_notify, "helper", return_value=Path("/Applications/Ghost Bot.app/x.app")),
            patch.object(mac_notify, "register"),
            patch.object(mac_helper, "_can_serve", return_value=True),
            patch.object(mac_helper.subprocess, "run", side_effect=fake_open(answers, seen, **kw)))


def test_status_line_is_parsed():
    assert mac_helper._parse_status("OK screen=1 access=0") == mac_helper.Status(screen=True, access=False)
    assert mac_helper._parse_status("ERR nope") is None
    assert mac_helper._parse_status("OK screen=1") is None


@needs_unix_sockets
def test_helper_round_trip():
    seen: list[str] = []
    one, two, three, four = with_fake({"perms": "OK screen=1 access=1", "mouse": "OK", "type": "OK", "key": "OK"}, seen)
    with one, two, three, four:
        helper = mac_helper.Helper()
        assert helper.status() == mac_helper.Status(screen=True, access=True)
        assert helper.grab(1, 800, 60) == (JPEG, 800, 500)
        assert helper.mouse(1, 10.5, 20, 0, 2)
        assert helper.type_text("héllo\n")
        assert helper.key(8, 0x100000)
        helper.close()
    assert seen[:2] == ["perms", "screen 1 800 60"]
    assert seen[2] == "mouse 1 10.50 20.00 0 2"
    assert base64.b64decode(seen[3].split()[1]).decode() == "héllo\n"
    assert seen[4] == "key 8 1048576"


@needs_unix_sockets
def test_a_helper_with_the_wrong_token_is_not_used():
    seen: list[str] = []
    one, two, three, four = with_fake({"perms": "OK screen=1 access=1"}, seen, token_override="someone-else")
    with one, two, three, four:
        helper = mac_helper.Helper()
        assert helper.status() is None
        assert helper.call("ping") is None  # waits out the retry period instead of relaunching on every call
    assert seen == []


@needs_unix_sockets
def test_an_older_helper_falls_back():
    seen: list[str] = []
    one, two, three, four = with_fake({}, seen)  # answers everything with "ERR unknown request"
    with one, two, three, four:
        assert mac_helper.Helper().status() is None


def test_an_old_helper_build_is_never_launched():
    app = Path(os.environ.get("TMPDIR", "/tmp")) / "gb-test-old.app"
    (app / "Contents").mkdir(parents=True, exist_ok=True)
    with open(app / "Contents" / "Info.plist", "wb") as f:
        plistlib.dump({"CFBundleVersion": "1"}, f)
    assert not mac_helper._can_serve(app)
    with open(app / "Contents" / "Info.plist", "wb") as f:
        plistlib.dump({"GhostBotServer": 1}, f)
    assert mac_helper._can_serve(app)
    with (patch.object(mac_notify, "helper", return_value=app), patch.object(mac_helper, "_can_serve", return_value=False),
          patch.object(mac_helper.subprocess, "run") as run):
        assert mac_helper.Helper().status() is None
    run.assert_not_called()


def test_the_helper_is_found_under_its_new_and_its_old_name():
    base = Path(os.environ.get("TMPDIR", "/tmp")) / "gb-test-names"
    for name, program in mac_notify.HELPERS:
        (base / name / program).parent.mkdir(parents=True, exist_ok=True)
        (base / name / program).write_bytes(b"")
        assert mac_notify.executable(base / name) == base / name / program
    assert mac_notify.HELPERS[0] == ("Ghost Bot.app", "Contents/MacOS/Ghost Bot")


def test_problem_names_ghost_bot_when_the_helper_lacks_accessibility():
    if sys.platform != "darwin":
        return
    from groove_hub import desktop_mac

    status = mac_helper.Status(screen=True, access=False)
    with patch.object(desktop_mac.mac_helper.helper, "status", return_value=status):
        why = desktop_mac.problem()
    assert "Accessibility" in why and '"Ghost Bot"' in why and "python" not in why.lower()

    with patch.object(desktop_mac.mac_helper.helper, "status", return_value=mac_helper.Status(False, False)):
        assert "Screen & System Audio Recording" in desktop_mac.problem()

    with patch.object(desktop_mac.mac_helper.helper, "status", return_value=mac_helper.Status(True, True)):
        assert desktop_mac.problem() == ""


def test_without_a_helper_problem_names_the_hubs_python():
    if sys.platform != "darwin":
        return
    from groove_hub import desktop_mac

    with (patch.object(desktop_mac.mac_helper.helper, "status", return_value=None),
          patch.object(desktop_mac._ax, "AXIsProcessTrusted", return_value=False),
          patch.object(desktop_mac._cg, "CGPreflightScreenCaptureAccess", return_value=True)):
        why = desktop_mac.problem()
    assert "Accessibility" in why and "Ghost Bot\"" not in why and "python" in why.lower()


def test_input_goes_through_the_helper_when_ghost_bot_is_allowed():
    if sys.platform != "darwin":
        return
    from groove_hub import desktop_mac

    helper = desktop_mac.mac_helper.helper
    with (patch.object(helper, "status", return_value=mac_helper.Status(True, True)),
          patch.object(helper, "key", return_value=True) as key,
          patch.object(desktop_mac, "_post") as posted):
        desktop_mac.key("Enter")
    key.assert_called_once_with(36, 0)
    posted.assert_not_called()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("Mac helper checks: pass")
