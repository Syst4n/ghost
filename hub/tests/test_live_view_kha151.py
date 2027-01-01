"""KHA-151: the live browser view stays fresh on a slow line, is sharp at rest, never resizes the bot's page while
someone only watches, and says no to a cookie box."""
from __future__ import annotations

import asyncio
import base64
import json
import shutil
import contextlib
import struct
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from groove_hub import takeover  # noqa: E402
from test_watch_kha114 import CHROME, Viewer, _chrome  # noqa: E402

needs_chrome = pytest.mark.skipif(not CHROME, reason="needs Google Chrome")


class Quiet:
    """A viewer that only collects; the test answers for it."""

    def __init__(self) -> None:
        self.got: list[dict] = []

    async def send_text(self, text: str) -> None:
        self.got.append(json.loads(text))


def _width(data: str) -> int:
    raw, i = base64.b64decode(data), 2
    while raw[i + 1] not in (0xC0, 0xC1, 0xC2):
        i += 2 + struct.unpack(">H", raw[i + 2:i + 4])[0]
    return struct.unpack(">H", raw[i + 7:i + 9])[0]


def _stream(steps):
    """Runs `steps(session, viewer)` next to a session's picture sender, without a browser."""
    async def go():
        viewer = Quiet()
        session = takeover.Session(viewer, "t", 0)
        task = asyncio.create_task(session._send_frames())
        try:
            return await steps(session, viewer)
        finally:
            task.cancel()
    return asyncio.run(go())


async def _pictures(session, count: int) -> None:
    for i in range(count):
        session._put(f"p{i}", 10, 10)
        await asyncio.sleep(0.002)


def test_unanswered_pictures_never_pile_up_and_the_newest_goes_next() -> None:
    async def steps(session, viewer):
        await _pictures(session, 30)
        assert len(viewer.got) == 2
        session._acked(1)  # only picture 1 is shown: room for few more, not for a new full load
        await asyncio.sleep(0.01)
        await _pictures(session, 30)
        assert session.sent - session.shown == session.window == 3
        assert viewer.got[2]["data"] == "p29", "the newest waiting picture goes first, older ones are dropped"
    _stream(steps)


def test_an_answer_for_an_old_picture_does_not_count_twice() -> None:
    async def steps(session, viewer):
        await _pictures(session, 5)
        session._acked(2)
        shown = session.shown
        session._acked(1)
        assert session.shown == shown == 2
        session._acked(99)
        assert session.shown <= session.sent
    _stream(steps)


def test_an_app_without_picture_numbers_still_gets_pictures() -> None:
    async def steps(session, viewer):
        await _pictures(session, 5)
        before = len(viewer.got)
        await session.handle({"t": "ack"})
        await _pictures(session, 5)
        assert len(viewer.got) > before
    _stream(steps)


def test_a_slow_line_gets_fewer_pictures_at_once() -> None:
    session = takeover.Session(Quiet(), "t", 0)
    for n in range(1, 12):
        session.sent, session.sent_at[n] = n, time.monotonic() - 1.0
        session._acked(n)
    assert session.window == takeover.Session.WINDOW[0]


@pytest.mark.parametrize("w,h,expect", [("402", "650", (402, 650)), (None, None, (393, 760)), ("9", "650", (393, 760)),
                                        ("nan", "1", (393, 760)), ("inf", "650", (393, 760)), ("x", "y", (393, 760))])
def test_phone_page_takes_the_phones_own_size_or_the_default(w, h, expect) -> None:
    metrics = takeover.phone_metrics(w, h)
    assert (metrics["width"], metrics["height"]) == expect


async def _js(port: int, expression: str):
    cdp = await takeover._connect(next(p for p in takeover.pages(port) if p["ws"])["ws"])
    try:
        await cdp.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": expression, "returnByValue": True}}))
        async for raw in cdp:
            if (msg := json.loads(raw)).get("id") == 1:
                return msg["result"]["result"].get("value")
    finally:
        await cdp.close()


@contextlib.contextmanager
def _folder():
    """A folder for Chrome that may stay behind: on Windows Chrome still holds its files for a moment after it closes."""
    tmp = tempfile.mkdtemp()
    try:
        yield tmp
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _live(make, during):
    """A real hidden Chrome with one session on it; `during(port, session, viewer)` runs while it streams."""
    with _folder() as tmp:
        proc, port = _chrome(str(Path(tmp) / "chrome"))
        try:
            async def go():
                viewer = Viewer([])
                session = make(viewer, port)
                run = asyncio.create_task(session.run())
                await asyncio.sleep(1.5)
                try:
                    return await during(port, session, viewer)
                finally:
                    viewer.inbox.put_nowait(json.dumps({"t": "done"}))
                    await asyncio.wait_for(run, 10)
            with patch.object(takeover.action_guard, "TAKEOVER_DIR", Path(tmp) / "leases"):
                return asyncio.run(go())
        finally:
            proc.terminate()
            proc.wait(10)


@needs_chrome
def test_watching_leaves_the_bots_page_at_its_own_size_also_when_zoomed() -> None:
    async def during(port, session, viewer):
        assert await _js(port, "innerWidth") > 600
        await _js(port, "window.changed = 0; addEventListener('resize', () => changed++)")
        viewer.inbox.put_nowait(json.dumps({"t": "zoom", "on": True}))
        await asyncio.sleep(1)
        assert await _js(port, "changed") == 0
        frames = [m for m in viewer.got if m["type"] == "frame"]
        assert _width(frames[-1]["data"]) == 2 * frames[-1]["w"], "zoomed in, the still has twice the detail"
    _live(lambda v, port: takeover.WatchSession(v, "t", port), during)


@needs_chrome
def test_takeover_on_the_phone_fits_the_screen_and_is_sharp_at_rest() -> None:
    async def during(port, session, viewer):
        await _js(port, "document.head.innerHTML = '<meta name=viewport content=\"width=device-width,initial-scale=1\">'")
        await asyncio.sleep(0.3)
        assert await _js(port, "innerWidth + 'x' + innerHeight") == "402x650"
        await _js(port, "document.body.append('changed')")
        await asyncio.sleep(1)
        frame = [m for m in viewer.got if m["type"] == "frame"][-1]
        assert (frame["w"], _width(frame["data"])) == (402, 1206)
        assert session.size == (402, 650), "taps are placed by the page's own size, not the still's"
        viewer.inbox.put_nowait(json.dumps({"t": "size", "w": 402, "h": 600}))
        await asyncio.sleep(0.5)
        assert await _js(port, "innerHeight") == 600
    _live(lambda v, port: takeover.Session(v, "t", port, phone=True, area=("402", "650")), during)


@needs_chrome
def test_a_tap_that_opens_a_tab_goes_along_and_tabs_open_and_close() -> None:
    async def during(port, session, viewer):
        first = session.page["id"]
        tabs = lambda: [m for m in viewer.got if m["type"] == "tabs"][-1]  # noqa: E731
        await _js(port, "document.body.innerHTML = '<a href=\"about:blank#second\" target=_blank style=\"position:fixed;inset:0\">open</a>'")
        await asyncio.sleep(2)
        viewer.inbox.put_nowait(json.dumps({"t": "click", "x": 0.5, "y": 0.5}))
        await asyncio.sleep(3.5)
        assert session.page["id"] != first and tabs()["current"] == session.page["id"] and len(tabs()["tabs"]) == 2
        viewer.inbox.put_nowait(json.dumps({"t": "shutTab", "id": session.page["id"]}))
        await asyncio.sleep(1.5)
        assert session.page["id"] == first and [t["id"] for t in tabs()["tabs"]] == [first]
        with patch.object(takeover.Session._shut.__globals__["new_tab"], "__defaults__", ("about:blank",)):
            viewer.inbox.put_nowait(json.dumps({"t": "shutTab", "id": first}))  # the last one: a fresh tab takes its place
            await asyncio.sleep(2)
        assert session.page["id"] != first and len(takeover.pages(port)) == 1
    _live(lambda v, port: takeover.Session(v, "t", port, phone=True), during)


BOX = ("document.body.innerHTML = `<button id=out onclick=\"hit='out'\">Reject all</button><div><p>We use cookies</p>"
       "<button onclick=\"hit='yes'\">%s</button><button onclick=\"hit='no'\">%s</button></div>`; window.hit = '';"
       "delete window.__ghostCookies; ")


@needs_chrome
def test_a_cookie_box_is_refused_and_never_accepted() -> None:
    async def during(port, session, viewer):
        for yes, no in (("Acceptera alla cookies", "Avvisa alla"), ("Accept all", "Reject all"), ("OK", "Use necessary cookies only")):
            assert await _js(port, BOX % (yes, no) + takeover.COOKIE_JS + "; hit") == "no", no
        assert await _js(port, BOX % ("Accept all", "Settings") + takeover.COOKIE_JS + "; hit") == ""
        assert await _js(port, "document.body.innerHTML = '<p>Friend request</p><button onclick=\"hit=1\">Decline</button>'; hit = '';"
                               "delete window.__ghostCookies; " + takeover.COOKIE_JS + "; hit") == ""
    _live(lambda v, port: takeover.WatchSession(v, "t", port), during)


class Script:
    """A viewer whose messages the test sends itself."""

    def __init__(self) -> None:
        self.inbox: asyncio.Queue = asyncio.Queue()
        self.got: list[dict] = []

    def says(self, **msg) -> None:
        self.inbox.put_nowait(json.dumps(msg))

    async def send_text(self, text: str) -> None:
        self.got.append(json.loads(text))

    async def receive_text(self) -> str:
        return await self.inbox.get()


def _taking_over(steps, handle):
    """Runs `steps(session, viewer, running)` in a take-over whose page answers through `handle`, without a browser."""
    async def go():
        viewer = Script()
        session = takeover.Session(viewer, "t", 0)

        async def start() -> None:
            return None

        session.start, session.handle = start, handle
        with patch.object(takeover, "hold"), patch.object(takeover, "release") as release:
            running = asyncio.create_task(session.run())
            try:
                await steps(session, viewer, running)
            finally:
                running.cancel()
                await asyncio.gather(running, return_exceptions=True)
            return release.called
    return asyncio.run(go())


def test_a_tap_on_a_busy_page_does_not_stop_the_picture() -> None:
    async def stuck(msg):
        await asyncio.sleep(60)
        return True

    async def steps(session, viewer, _running):
        await asyncio.sleep(0.01)
        viewer.says(t="click", x=0.5, y=0.5)
        for i in range(12):
            session._put(f"p{i}", 10, 10)
            await asyncio.sleep(0.01)
            viewer.says(t="ack", n=session.sent)
            await asyncio.sleep(0.01)
        assert sum(m["type"] == "frame" for m in viewer.got) == 12
    _taking_over(steps, stuck)


def test_done_ends_at_once_while_the_page_is_stuck_and_gives_the_browser_back() -> None:
    async def stuck(msg):
        await asyncio.sleep(60)
        return True

    async def steps(_session, viewer, running):
        viewer.says(t="click", x=0.5, y=0.5)
        viewer.says(t="done")
        await asyncio.wait_for(asyncio.shield(running), 4)
    assert _taking_over(steps, stuck), "the bot gets its browser back"


def test_what_was_typed_before_done_still_goes_in_and_in_order() -> None:
    seen = []

    async def slow(msg):
        await asyncio.sleep(0.02)
        seen.append(msg.get("text") or msg["t"])
        return msg["t"] != "done"

    async def steps(_session, viewer, running):
        for text in "abc":
            viewer.says(t="text", text=text)
        viewer.says(t="done")
        await asyncio.wait_for(asyncio.shield(running), 4)
    _taking_over(steps, slow)
    assert seen == ["a", "b", "c", "done"]


def test_a_touch_that_never_gets_an_answer_is_given_up_quickly() -> None:
    async def go():
        session = takeover.Session(Quiet(), "t", 0)
        session.INPUT_WAIT = 0.02
        waits = []

        async def call(method, params=None, timeout=10.0):
            waits.append(timeout)
            raise asyncio.TimeoutError

        session.call = call
        assert await session.handle({"t": "click", "x": 0.5, "y": 0.5}) is True
        assert waits == [0.02] * 3
    asyncio.run(go())


def test_a_slow_sharp_still_does_not_hold_back_the_picture() -> None:
    session = takeover.Session(Quiet(), "t", 0, phone=True)
    w, h = session.metrics["width"], session.metrics["height"]
    session.shooting, session.shoot_at = True, time.monotonic()
    session._cast("early", w, h)
    assert session.frame is None, "a quick still replaces the blurry picture"
    session.shoot_at -= session.STILL_SLOW + 0.1
    session._cast("late", w, h)
    assert session.frame == ("late", w, h)
    assert session.changes == 2, "the still is taken again afterwards"
