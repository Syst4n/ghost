"""KHA-148: Owner hears once when the page reader gave up on its browser."""
import asyncio
import json

import pytest

from groove_hub import app, reader_watch

AT = "2026-12-24T15:00:00.123456+01:00"


@pytest.fixture
def hub(tmp_path, monkeypatch):
    """A hub with its own state; returns (write the reader's file, run one check, the notices sent)."""
    data, sent = {}, []

    class State:
        get = staticmethod(data.get)
        set = staticmethod(data.__setitem__)

    async def notice(title, body, url=""):
        sent.append((title, body, url))

    monkeypatch.setattr(app, "STATE", State)
    monkeypatch.setattr(app, "STATE_DIR", tmp_path)
    monkeypatch.setattr(app, "_workflow_notify", notice)

    def write(state, at=AT):
        (tmp_path / reader_watch.FILE).write_text(json.dumps({"state": state, "at": at, "error": "link closed"}))

    return write, lambda: asyncio.run(app._reader_round()), sent


def test_one_notice_however_often_the_hub_looks(hub):
    write, look, sent = hub
    write("gave_up")
    for _ in range(3):
        look()
    assert sent == [(reader_watch.TITLE, reader_watch.BODY, "/")]


def test_a_browser_that_stays_broken_is_one_notice_and_a_later_breakdown_a_new_one(hub):
    write, look, sent = hub
    for hour in (15, 16, 18, 20):  # each within 3 hours of the one before
        write("gave_up", f"2026-12-24T{hour}:00:00+01:00")
        look()
        write("ok")
        look()
    assert len(sent) == 1
    write("gave_up", "2026-12-24T23:30:00+01:00")
    look()
    assert len(sent) == 2


def test_a_failing_alert_does_not_repeat(hub, monkeypatch):
    write, look, _ = hub
    tries = []

    async def broken(*_args, **_kw):
        tries.append(1)
        raise OSError("no network")

    monkeypatch.setattr(app, "_workflow_notify", broken)
    write("gave_up")
    with pytest.raises(OSError):
        look()
    look()
    assert len(tries) == 1


def test_quiet_when_it_works_or_there_is_nothing_to_read(hub, tmp_path):
    write, look, sent = hub
    look()
    write("ok")
    look()
    for broken in ("", "{", "[]", '{"state": "gave_up"}'):
        (tmp_path / reader_watch.FILE).write_text(broken)
        look()
    assert sent == []


def test_a_time_that_cannot_be_read_counts_as_new():
    assert not reader_watch.same_breakdown("", AT)
    assert not reader_watch.same_breakdown(AT, "soon")
    assert not reader_watch.same_breakdown(AT, "2026-12-24T16:00:00")  # no time zone
