"""KHA-114: Watch shows the bot's hidden browser live with no lease, ignores input and follows a new tab.

Runs against a real headless Chrome in a throwaway folder; skipped where Chrome isn't installed."""
from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import abilities, takeover  # noqa: E402

CHROME = abilities._installed_chrome()


class Viewer:
    """Stands in for the app's WebSocket: collects what the hub sends, answers each frame with an ack."""

    def __init__(self, script: list[dict]) -> None:
        self.got: list[dict] = []
        self.inbox: asyncio.Queue = asyncio.Queue()
        for msg in script:
            self.inbox.put_nowait(json.dumps(msg))

    async def send_text(self, text: str) -> None:
        msg = json.loads(text)
        self.got.append(msg)
        if msg.get("type") == "frame":
            self.inbox.put_nowait(json.dumps({"t": "ack"}))

    async def receive_text(self) -> str:
        return await self.inbox.get()

    async def close(self, code: int = 1000) -> None:
        self.inbox.put_nowait("closed")


def _chrome(folder: str) -> tuple[subprocess.Popen, int]:
    proc = subprocess.Popen([CHROME, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={folder}",
                             "--no-first-run", "--no-default-browser-check", "data:text/html,<h1>first</h1>"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    marker = Path(folder) / "DevToolsActivePort"
    for _ in range(100):
        if marker.is_file() and (port := takeover._port_for(marker)):
            return proc, port
        time.sleep(0.1)
    proc.kill()
    raise RuntimeError("Chrome did not start")


@pytest.mark.skipif(not CHROME, reason="needs Google Chrome")
def test_watch_streams_follows_a_new_tab_and_takes_no_lease() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        proc, port = _chrome(str(Path(tmp) / "chrome"))
        leases = Path(tmp) / "leases"
        try:
            viewer = Viewer([{"t": "click", "x": 0.5, "y": 0.5}, {"t": "text", "text": "ignored"}])

            async def scenario() -> None:
                session = takeover.WatchSession(viewer, "watch-test", port)
                session.FOLLOW = 0.3
                run = asyncio.create_task(session.run())
                await asyncio.sleep(2.5)
                first = session.page.get("id")
                urllib.request.urlopen(urllib.request.Request(  # the bot opens a second tab
                    f"http://127.0.0.1:{port}/json/new?data:text/html,<h1>second</h1>", method="PUT"), timeout=5).read()
                for _ in range(40):
                    await asyncio.sleep(0.25)
                    if session.page.get("id") != first:
                        break
                assert session.page.get("id") != first, "the view did not follow the new tab"
                viewer.inbox.put_nowait(json.dumps({"t": "done"}))
                await asyncio.wait_for(run, 10)

            with patch.object(takeover.action_guard, "TAKEOVER_DIR", leases):
                asyncio.run(scenario())
            assert any(m.get("type") == "frame" for m in viewer.got)
            assert not leases.exists() or not any(leases.iterdir()), "watching must not pause the bot"
        finally:
            proc.terminate()
            proc.wait(10)


@pytest.mark.skipif(not CHROME, reason="needs Google Chrome")
def test_phone_takeover_lays_the_page_out_at_phone_size_and_leaves_it_after() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        proc, port = _chrome(str(Path(tmp) / "chrome"))
        leases = Path(tmp) / "leases"
        try:
            async def width() -> int:
                tab = next(p for p in takeover.pages(port) if p["ws"])
                cdp = await takeover._connect(tab["ws"])
                try:
                    await cdp.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": "innerWidth"}}))
                    async for raw in cdp:
                        msg = json.loads(raw)
                        if msg.get("id") == 1:
                            return int(msg["result"]["result"]["value"])
                finally:
                    await cdp.close()
                return 0

            async def scenario() -> tuple[tuple[int, int], int, int]:
                before = await width()
                viewer = Viewer([])
                session = takeover.Session(viewer, "phone-test", port, phone=True)
                run = asyncio.create_task(session.run())
                await asyncio.sleep(2.0)
                size = session.size
                viewer.inbox.put_nowait(json.dumps({"t": "done"}))
                await asyncio.wait_for(run, 10)
                await asyncio.sleep(0.5)
                return size, before, await width()

            with patch.object(takeover.action_guard, "TAKEOVER_DIR", leases):
                size, before, after = asyncio.run(scenario())
            assert size[0] == takeover.PHONE_METRICS["width"], size
            assert after == before, "the page must go back to its own size when Owner is done"
        finally:
            proc.terminate()
            proc.wait(10)
