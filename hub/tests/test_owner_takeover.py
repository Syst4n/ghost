"""A take-over the owner opens himself: after the bot's turn, on a locked PC, and with more than one tab (27 Dec 2026)."""
import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from groove_hub import abilities, app, desktop, takeover


def use(activity, profile, kind="tool.start"):
    activity.observe(profile, {"type": kind, "session_id": "main", "payload": {"tool_name": "browser_exec"}})


@pytest.fixture
def world(monkeypatch):
    opened = []
    monkeypatch.setattr(takeover, "browser_port", lambda p: 7123)
    monkeypatch.setattr(takeover, "shared_browser_port", lambda p: 7123)
    monkeypatch.setattr(takeover, "pick_page", lambda *a: "tab")
    monkeypatch.setattr(takeover, "signin_page", lambda p, url: (opened.append(url), (7200, "new"))[1])
    return SimpleNamespace(opened=opened, activity=takeover.BrowserActivity(), patch=monkeypatch)


def ask(world, page=""):
    return asyncio.run(takeover.own_takeover("atlas", world.activity, page))


def test_opens_after_the_bot_ended_its_turn(world):
    use(world.activity, "atlas")
    use(world.activity, "atlas", "message.complete")
    assert ask(world) == (7123, "tab", "")


def test_another_bot_at_work_stops_it_until_it_is_done(world):
    use(world.activity, "ghost")
    assert ask(world) == (None, None, "ghost")
    use(world.activity, "ghost", "message.complete")
    assert ask(world) == (7123, "tab", "")


@pytest.mark.parametrize("page, opens", [("https://www.shop.test/cart", "https://www.shop.test/cart"), ("", takeover.START_PAGE), ("about:blank", takeover.START_PAGE)])
def test_a_closed_browser_opens_again_where_the_bot_was(world, page, opens):
    world.patch.setattr(takeover, "browser_port", lambda p: None)
    world.patch.setattr(takeover, "shared_browser_port", lambda p: None)
    assert ask(world, page) == (7200, "new", "") and world.opened == [opens]


@pytest.mark.parametrize("mode, locked", [("own", False), ("fresh", False), ("chrome", True)])
def test_only_his_own_chrome_is_called_locked(monkeypatch, mode, locked):
    monkeypatch.setattr(abilities, "browser_state", lambda p: {"mode": mode})
    assert ("locks a profile" in takeover.no_browser_reason("ghost")) is locked


def test_a_locked_pc_says_so_and_opens_nothing(monkeypatch):
    monkeypatch.setattr(app, "authorized", lambda obj: True)
    monkeypatch.setattr(app, "roster_rows", AsyncMock(return_value=[{"name": "ghost"}]))
    monkeypatch.setattr(app.desktop, "unavailable", lambda: desktop.LOCKED)
    run = AsyncMock()
    monkeypatch.setattr(takeover.DesktopSession, "run", run)
    ws = AsyncMock()
    ws.query_params = {"profile": "ghost", "mode": "desktop"}
    asyncio.run(app.takeover_ws(ws))
    run.assert_not_awaited()
    assert "locked" in json.loads(ws.send_text.await_args_list[0].args[0])["text"]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows only")
def test_a_tap_windows_refuses_is_reported(monkeypatch):
    monkeypatch.setattr(desktop, "user32", SimpleNamespace(SendInput=lambda *a: 0))
    monkeypatch.setattr(desktop, "unavailable", lambda: desktop.LOCKED)
    with pytest.raises(OSError, match="locked"):
        desktop.mouse("click", .5, .5)
