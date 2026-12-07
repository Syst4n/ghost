"""The Mac versions of the Windows-only pieces: cookie backup encryption, running Chrome copies, now playing."""
from __future__ import annotations

import os
import sys

import pytest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import login_keeper, login_sync, songs  # noqa: E402

KEY = bytes(range(32))


def test_mac_backup_is_encrypted_and_reads_back():
    with patch.object(login_keeper.sys, "platform", "darwin"), patch.object(login_keeper, "_keychain_key", return_value=KEY):
        sealed = login_keeper._protect(b'{"cookies": [{"name": "sid"}]}', protect=True)
        assert sealed.startswith(login_keeper.MAC_MAGIC) and b"sid" not in sealed
        assert login_keeper._protect(sealed, protect=False) == b'{"cookies": [{"name": "sid"}]}'
        # A backup written before encryption still opens (the next save encrypts it).
        assert login_keeper._protect(b'{"cookies": []}', protect=False) == b'{"cookies": []}'
        # A changed byte is refused, and reads as no backup rather than as garbage cookies.
        tampered = sealed[:-1] + bytes([sealed[-1] ^ 1])
        try:
            login_keeper._protect(tampered, protect=False)
        except OSError:
            pass
        else:
            raise AssertionError("a tampered backup was accepted")


def test_mac_backup_round_trip_through_files(tmp=Path(os.environ.get("TMPDIR", "/tmp"))):
    backup = tmp / "ghostbot-test-cookies.bin"
    with patch.object(login_keeper.sys, "platform", "darwin"), patch.object(login_keeper, "_keychain_key", return_value=KEY):
        backup.write_bytes(login_keeper._protect(b'{"cookies": [{"name": "a"}]}', protect=True))
        assert login_keeper.load(backup) == [{"name": "a"}]
    backup.unlink()


def test_a_locked_keychain_never_gets_a_new_key():
    """Only "no such item" (exit 44) makes a key; anything else must not replace the key the backup is sealed with."""
    calls = []

    def run(args, **kw):
        calls.append(args)
        return SimpleNamespace(returncode=51, stdout="", stderr="User interaction is not allowed.")

    with patch.object(login_keeper.subprocess, "run", side_effect=run):
        try:
            login_keeper._keychain_key(create=True)
        except OSError:
            pass
        else:
            raise AssertionError("a locked Keychain was treated as having no key")
    assert len(calls) == 1 and calls[0][1] == "find-generic-password"

    calls.clear()
    def missing(args, **kw):
        calls.append((args, kw.get("input", "")))
        return SimpleNamespace(returncode=44 if args[1] == "find-generic-password" else 0, stdout="", stderr="")

    with patch.object(login_keeper.subprocess, "run", side_effect=missing):
        key = login_keeper._keychain_key(create=True)
    assert len(key) == 32 and calls[1][0] == [login_keeper.SECURITY, "-i"]
    assert key.hex() in calls[1][1] and " -U " not in calls[1][1]  # on stdin only, and never overwriting


@pytest.mark.skipif(os.name == "nt", reason="Mac paths; Windows normalizes them its own way")
def test_running_chrome_copies_on_a_mac():
    ps = "\n".join([
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/me/Library/Application "
        "Support/GrooveBot/browser/annie --remote-debugging-port=9333",
        "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper --type=renderer "
        "--user-data-dir=/Users/me/.groovebot/browser/shared",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",  # the owner's own Chrome: no copy
        "/usr/bin/python3 -m groove_hub",
    ])
    with patch.object(login_sync.sys, "platform", "darwin"), \
            patch("subprocess.run", return_value=SimpleNamespace(stdout=ps, returncode=0)):
        found = login_sync.running_dirs()
    assert found == {"/Users/me/Library/Application Support/GrooveBot/browser/annie", "/Users/me/.groovebot/browser/shared"}


def test_now_playing_prefers_the_playing_app():
    text = "Apple Music\tpaused\tOld Song\tSomeone\tAn Album\nSpotify\tplaying\tNew Song\tArtist\tRecord\n"
    assert songs.parse_mac_now_playing(text) == {"title": "New Song", "artist": "Artist", "album": "Record",
                                                 "app": "Spotify", "playing": True}
    assert songs.parse_mac_now_playing("") is None
    # Spotify isn't installed (its script doesn't compile): Music's track still counts.
    def osascript(args, **kw):
        if 'application "Spotify"' in args[2]:
            return SimpleNamespace(stdout="", stderr="syntax error (-2741)", returncode=1)
        return SimpleNamespace(stdout="Apple Music\tplaying\tSong\tSinger\tLP\n", stderr="", returncode=0)

    with patch.object(songs.sys, "platform", "darwin"), patch.object(songs.subprocess, "run", side_effect=osascript) as run:
        assert songs.now_playing()["title"] == "Song"
    assert all(call.args[0][0] == "/usr/bin/osascript" for call in run.call_args_list)  # never PowerShell on a Mac


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("Mac parity checks: pass")
