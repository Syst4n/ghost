"""Copying a chat's file as a file. Nothing here touches the real clipboard. Run: python -m pytest tests/test_file_clipboard.py"""
import asyncio
import json
import os
import time
from types import SimpleNamespace

import pytest

from groove_hub import app, file_clipboard


def test_an_upload_is_pasted_under_the_name_it_was_sent_with(tmp_path, monkeypatch):
    monkeypatch.setattr(file_clipboard, "NAMED", tmp_path / "copied")
    stored = tmp_path / "6872e86183c2ed56-Untitled document.docx"
    stored.write_bytes(b"one")
    old = tmp_path / "copied" / ("a" * 16)
    old.mkdir(parents=True)
    os.utime(old, (time.time() - 2 * file_clipboard.KEEP_S,) * 2)
    other = tmp_path / "copied" / "not ours"
    other.mkdir()
    os.utime(other, (1, 1))
    out = file_clipboard.named(stored, "Untitled document.docx", "6872e86183c2ed56")
    assert (out.name, out.read_bytes()) == ("Untitled document.docx", b"one")
    assert not old.exists() and other.exists()
    assert file_clipboard.named(out, out.name, "x") == out


def test_the_list_windows_reads():
    data = file_clipboard.drop_list(["C:\\a é.txt"])
    assert data[:4] == b"\x14\0\0\0" and data[16:20] == b"\x01\0\0\0"
    assert data[20:].decode("utf-16-le") == "C:\\a é.txt\0\0"


@pytest.fixture
def copy(monkeypatch):
    put = []
    monkeypatch.setattr(file_clipboard, "put", put.append)
    monkeypatch.setattr(app, "authorized", lambda _r: True)

    def call(url, local=True):
        monkeypatch.setattr(app, "direct_loopback", lambda _r: local)

        async def body():
            return {"url": url}
        res = asyncio.run(app.file_copy(SimpleNamespace(json=body, client=None, headers={}, query_params={})))
        return res.status_code, json.loads(res.body), put
    return call


def test_only_files_the_chat_may_show_and_only_on_this_computer(copy, tmp_path):
    note, key = tmp_path / "plan b.txt", tmp_path / ".env"
    note.write_text("x")
    key.write_text("SECRET=1")
    assert copy(f"/api/file?path={note}&token=t", local=False)[0] == 403
    assert copy(f"/api/file?path={key}")[0] == 404
    assert copy("/api/upload/0000000000000000")[0] == 404
    assert copy("https://example.com/a.png")[0] == 404
    status, _, put = copy(f"http://127.0.0.1:7430/api/file?path={str(note).replace(' ', '%20')}&token=t")
    assert status == 200 and [p.name for p in put] == ["plan b.txt"]
